import { create } from 'zustand'
import type { TranslationMessage } from '../../i18n/index.js'
import { ApiError } from '../api/client.js'
import { classifyApiError } from '../api/errors.js'
import { synthesize, TTS_SAMPLE_RATE } from '../api/speech.js'
import {
  bindDeviceReadAloud,
  bindReadingSession,
  DeviceStatus,
  setDeviceReadAloudPaused,
  startDeviceReadAloud,
  stopDeviceReadAloud,
  updateReadingSession,
  useDeviceFeatures,
} from '../harmony.js'
import { plainAnswer } from '../markdown/plainText.js'
import { useSettings } from '../settings.js'

/**
 * 朗读：同一时间只读一条回复。
 * 请求 TTS 的裸 PCM 流，边收边用 AudioContext 按顺序排程播放，首帧到达即出声。
 * 本机引擎按短句恢复，API 朗读通过挂起 AudioContext 在原位置恢复。
 */
export type ReadAloudStatus = 'idle' | 'loading' | 'playing' | 'paused'

type ReadAloudState = {
  /** 正在朗读的回复 id */
  messageId: string | null
  status: ReadAloudStatus
}

export const useReadAloud = create<ReadAloudState>(() => ({ messageId: null, status: 'idle' }))

/** 首帧前多缓冲一点，减少网络抖动造成的断续 */
const START_DELAY = 0.1

type Reading = {
  controller: AbortController
  token: string
  onError: (error: unknown) => void
  context?: AudioContext
  unbind?: () => void
  releaseSession?: () => void
  controls?: Promise<void>
}
let current: Reading | null = null
let serial = 0

const finish = (controller: AbortController) => {
  if (current?.controller !== controller) {
    return
  }
  void current.context?.close().catch(() => {})
  current.unbind?.()
  current.releaseSession?.()
  current = null
  useReadAloud.setState({ messageId: null, status: 'idle' })
}

/** 停止当前朗读（发送、停止生成、切换会话等场景调用） */
export const stopReadAloud = () => {
  if (current) {
    const { controller } = current
    controller.abort()
    finish(controller)
  }
}

/** 只在实际开始播放后接入系统播控。切换回答后忽略旧会话的命令和异步结果。 */
const started = (controller: AbortController) => {
  const reading = current
  if (reading?.controller !== controller) {
    return
  }
  if (__HARMONY_APP__) {
    reading.releaseSession = bindReadingSession(reading.token, (command) => {
      if (current !== reading) {
        return
      }
      if (command === 'stop') {
        stopReadAloud()
      } else {
        setReadAloudPaused(command === 'pause')
      }
    })
  }
  useReadAloud.setState({ status: 'playing' })
}

export const setReadAloudPaused = (paused: boolean) => {
  const reading = current
  if (!reading) {
    return
  }
  reading.controls = (reading.controls ?? Promise.resolve()).then(async () => {
    const { status } = useReadAloud.getState()
    if (reading !== current || status !== (paused ? 'playing' : 'paused')) {
      return
    }
    try {
      if (reading.context) {
        if (paused) {
          await reading.context.suspend()
        } else {
          await reading.context.resume()
        }
      } else if ((await setDeviceReadAloudPaused(reading.token, paused)) !== DeviceStatus.ok) {
        throw new Error('Local playback control failed')
      }
      if (reading !== current) {
        return
      }
      if (__HARMONY_APP__) {
        updateReadingSession(reading.token, paused)
      }
      useReadAloud.setState({ status: paused ? 'paused' : 'playing' })
    } catch (error) {
      if (reading !== current) {
        return
      }
      stopReadAloud()
      reading.onError(reading.context ? error : 'local-failed')
    }
  })
}

/** 16-bit 小端 PCM 转成 Float32；奇数字节留到下一段 */
const toFloat32 = (bytes: Uint8Array) => {
  const samples = new Float32Array(bytes.length >> 1)
  const view = new DataView(bytes.buffer, bytes.byteOffset, samples.length * 2)
  for (let i = 0; i < samples.length; i++) {
    samples[i] = view.getInt16(i * 2, true) / 0x8000
  }
  return samples
}

export const describeReadAloudError = (error: unknown): TranslationMessage | string => {
  if (error === 'local-unavailable') {
    return { key: 'ttsLocalUnavailable' }
  }
  if (error === 'local-failed') {
    return { key: 'ttsLocalFailed' }
  }
  if (error instanceof ApiError && error.kind === 'protocol') {
    return error.message
  }
  // 400 表示这段正文服务端无法合成，与其余失败区分开
  if (error instanceof ApiError && error.status === 400) {
    return { key: 'ttsUnavailable' }
  }
  switch (classifyApiError(error)) {
    case 'unauthorized':
      return { key: 'apiKeyInvalidRetry' }
    case 'insufficientBalance':
      return { key: 'insufficientBalance' }
    case 'rateLimited':
      return { key: 'rateLimited' }
    default:
      return { key: 'ttsFailed' }
  }
}

/**
 * 开始朗读一条回复的正文；同一条正在朗读时调用等于停止。
 * 必须在点击事件中同步调用：AudioContext 需要用户手势才能出声。
 */
export const toggleReadAloud = (
  messageId: string,
  text: string,
  onError: (error: unknown) => void
) => {
  const reading = useReadAloud.getState().messageId
  stopReadAloud()
  if (reading === messageId) {
    return
  }
  const { apiKey, ttsVoice } = useSettings.getState()
  if (__HARMONY_APP__ && ttsVoice === 'local') {
    readLocally(messageId, text, onError)
    return
  }
  const controller = new AbortController()
  const context = new AudioContext({ sampleRate: TTS_SAMPLE_RATE })
  current = { controller, context, token: String(++serial), onError }
  useReadAloud.setState({ messageId, status: 'loading' })

  void (async () => {
    let nextTime = 0
    let scheduled = false
    let activeSources = 0
    let streamDone = false
    let rest = new Uint8Array(0)
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null
    let onAbort: (() => void) | null = null
    try {
      if (context.state === 'suspended') {
        await context.resume().catch(() => {})
      }
      const stream = await synthesize(
        apiKey ?? '',
        text,
        ttsVoice === 'tide' ? 'tide' : 'stella',
        controller.signal
      )
      reader = stream.getReader()
      onAbort = () => void reader?.cancel().catch(() => {})
      controller.signal.addEventListener('abort', onAbort, { once: true })
      for (;;) {
        const { done, value } = await reader.read()
        if (done || controller.signal.aborted) {
          break
        }
        const bytes = new Uint8Array(rest.length + value.length)
        bytes.set(rest)
        bytes.set(value, rest.length)
        const samples = toFloat32(bytes)
        rest = bytes.slice(samples.length * 2)
        if (samples.length === 0) {
          continue
        }
        const buffer = context.createBuffer(1, samples.length, TTS_SAMPLE_RATE)
        buffer.copyToChannel(samples, 0)
        const source = context.createBufferSource()
        source.buffer = buffer
        source.connect(context.destination)
        // 统计未播完的片段数，防止最后一段在流结束前已播完导致永久停留在 playing。
        activeSources++
        source.onended = () => {
          activeSources--
          if (streamDone && activeSources <= 0) {
            finish(controller)
          }
        }
        // 网络慢于播放时从当前时间续上，不补播过去的时间
        nextTime = Math.max(nextTime, context.currentTime + (scheduled ? 0 : START_DELAY))
        source.start(nextTime)
        nextTime += buffer.duration
        scheduled = true
        if (useReadAloud.getState().status === 'loading') {
          started(controller)
        }
      }
      streamDone = true
      if (controller.signal.aborted || activeSources <= 0) {
        finish(controller)
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        finish(controller)
        onError(error)
      }
    } finally {
      if (onAbort) {
        controller.signal.removeEventListener('abort', onAbort)
      }
      if (reader) {
        if (!streamDone) {
          await reader.cancel().catch(() => {})
        }
        reader.releaseLock()
      }
    }
  })()
}

const readLocally = (messageId: string, text: string, onError: (error: unknown) => void) => {
  if (!useDeviceFeatures.getState().readAloud) {
    onError('local-unavailable')
    return
  }
  const controller = new AbortController()
  const token = String(++serial)
  const complete = (status: number) => {
    if (current?.controller !== controller) {
      return
    }
    finish(controller)
    if (status !== DeviceStatus.ok && status !== DeviceStatus.cancelled) {
      onError(status === DeviceStatus.unsupported ? 'local-unavailable' : 'local-failed')
    }
  }
  const unbind = bindDeviceReadAloud((id, status) => {
    if (id === token) {
      complete(status)
    }
  })
  controller.signal.addEventListener('abort', () => stopDeviceReadAloud(token), { once: true })
  current = { controller, unbind, token, onError }
  useReadAloud.setState({ messageId, status: 'loading' })
  void (async () => {
    try {
      const status = await startDeviceReadAloud(token, plainAnswer(text), controller.signal)
      if (current?.controller === controller) {
        if (status === DeviceStatus.ok) {
          started(controller)
        } else {
          complete(status)
        }
      }
    } catch {
      if (current?.controller === controller) {
        controller.abort()
        complete(DeviceStatus.failed)
      }
    }
  })()
}

import { create } from 'zustand'
import { getAbortReason, throwIfAborted } from '../utils/abort.js'
import { sanitizeHttpUrl } from '../utils/url.js'
import type { ThemePreference } from './settings.js'

const PORT_MESSAGE = 'pocket-chat-device-port'
const PORT_TIMEOUT = 4000
/** 系统授权弹窗、相机和文件选择器要等用户操作，回复超时放宽。 */
const PICKER_TIMEOUT = 30 * 60 * 1000
let connectedPort: MessagePort | undefined
let requestId = 0
let windowUiMessage: string | undefined

type WindowAction = 'sidebar' | 'new-chat' | 'back' | 'open-session'
type WindowUi = {
  mobile: boolean
  covered: boolean
  dark: boolean
  themePreference: ThemePreference
  immersiveLight: boolean
  title: string
  menuLabel: string
  newChatLabel: string
  showNewChat: boolean
  /** 有可由返回手势关闭的层 */
  canGoBack: boolean
  /** 有回答正在生成，切到后台时原生据此申请短时任务 */
  generating: boolean
}

let windowAction: ((action: WindowAction, value?: string) => void) | undefined
let pendingSessionId = ''

/** 与原生 DeviceStatus 一致；其余正数为系统错误码，-1 为通用失败。 */
export const DeviceStatus = {
  ok: 0,
  cancelled: 1,
  denied: 2,
  unsupported: 3,
  tooLarge: 4,
  failed: -1,
} as const

/** 原生连接后上报的设备能力，未连接时全部关闭。 */
export const useDeviceFeatures = create(() => ({
  ready: false,
  voice: false,
  apiVoice: false,
  readAloud: false,
  share: false,
  knockShare: false,
  gestureShare: false,
  scan: false,
  documentScan: false,
  widgets: false,
  remoteImages: false,
  immersiveScanMenu: false,
  immersiveUi: false,
  save: false,
  location: false,
  haptics: false,
  phone: false,
  holdingHand: false,
  hand: 'none' as 'left' | 'right' | 'none' | 'unavailable',
  windowPrivacy: null as boolean | null,
  updatingWindowPrivacy: false,
  /** 2in1 设备，按钮提示里附带键盘快捷键 */
  keyboard: false,
}))

/** 鸿蒙系统定位总开关关闭时的标准错误码 */
export const LOCATION_SWITCH_OFF = 3301100

export type CoarseDeviceLocation = {
  countryCode: string
  countryName: string
  province: string
  city: string
  district: string
}

export type DeviceVoiceEvent =
  | { event: 'result'; text: string; final: boolean; last: boolean }
  | { event: 'end' | 'cancel' }
  | { event: 'error'; code: number }

let readAloudListener: ((token: string, status: number) => void) | undefined
type ReadingCommand = 'play' | 'pause' | 'stop'
let readingCommand: ((token: string, command: ReadingCommand) => void) | undefined

let voiceListener: ((event: DeviceVoiceEvent) => void) | undefined

export type SharedItem =
  | { kind: 'text'; text: string }
  | { kind: 'file'; name: string; data: string }
export type SharedContent = { items: SharedItem[]; skipped: number }

const pendingShares: SharedContent[] = []
let nearbySerial = 0
let nearbyRequest: { token: string; ready: () => void } | undefined
let shareListener: ((content: SharedContent) => void) | undefined

export type QuickShortcutAction = 'new-chat' | 'voice' | 'scan' | 'incognito' | 'scan-document'
const QUICK_SHORTCUTS = new Set<string>(['new-chat', 'voice', 'scan', 'incognito', 'scan-document'])
const pendingShortcuts: QuickShortcutAction[] = []
let shortcutListener: ((action: QuickShortcutAction) => void) | undefined

const readShare = (message: { items?: unknown; skipped?: unknown }): SharedContent => {
  const items: SharedItem[] = []
  for (const item of Array.isArray(message.items) ? message.items : []) {
    if (item?.kind === 'text' && typeof item.text === 'string' && item.text) {
      items.push({ kind: 'text', text: item.text })
    } else if (
      item?.kind === 'file' &&
      typeof item.name === 'string' &&
      typeof item.data === 'string' &&
      item.data
    ) {
      items.push({ kind: 'file', name: item.name, data: item.data })
    }
  }
  const skipped = Number.isSafeInteger(message.skipped) ? (message.skipped as number) : 0
  return { items, skipped }
}
type FoldBounds = { upper: number; lower: number }
let foldBounds: FoldBounds | null = null
export const getFoldBounds = () => foldBounds

const readFoldBounds = (bounds: Partial<FoldBounds> | null | undefined) => {
  if (
    bounds &&
    typeof bounds.upper === 'number' &&
    typeof bounds.lower === 'number' &&
    Number.isFinite(bounds.upper) &&
    Number.isFinite(bounds.lower) &&
    bounds.upper > 0 &&
    bounds.lower >= bounds.upper
  ) {
    return { upper: bounds.upper, lower: bounds.lower }
  }
  return null
}

const edges = ['top', 'right', 'bottom', 'left'] as const
let horizontalInsets = 0
export const getHorizontalInsets = () => horizontalInsets

type PendingRequest = {
  resolve: (reply: DeviceReply) => void
  reject: (error: unknown) => void
  cleanup: () => void
}
const pendingRequests = new Map<number, PendingRequest>()

const rejectPendingRequests = (error: Error) => {
  for (const [id, pending] of pendingRequests) {
    pendingRequests.delete(id)
    pending.cleanup()
    pending.reject(error)
  }
}

const onWindowMessage = (event: MessageEvent<string>) => {
  try {
    const message = JSON.parse(event.data)
    if (
      Number.isInteger(message?.id) &&
      Number.isInteger(message?.status) &&
      typeof message?.value === 'string'
    ) {
      const pending = pendingRequests.get(message.id)
      if (pending) {
        pendingRequests.delete(message.id)
        pending.cleanup()
        pending.resolve(message as DeviceReply)
      }
      return
    }
    if (message?.type === 'window-action') {
      if (
        message.action === 'sidebar' ||
        message.action === 'new-chat' ||
        message.action === 'back'
      ) {
        windowAction?.(message.action)
      } else if (message.action === 'open-session' && typeof message.value === 'string') {
        if (windowAction) {
          windowAction('open-session', message.value)
        } else {
          pendingSessionId = message.value
        }
      } else if (
        message.action === 'shortcut' &&
        typeof message.value === 'string' &&
        QUICK_SHORTCUTS.has(message.value)
      ) {
        const shortcut = message.value as QuickShortcutAction
        if (shortcutListener) {
          shortcutListener(shortcut)
        } else {
          pendingShortcuts.push(shortcut)
        }
      }
    } else if (message?.type === 'font-scale') {
      const scale = Number(message.scale)
      if (Number.isFinite(scale) && scale >= 0.5 && scale <= 4) {
        document.body.style.setProperty('--app-font-scale', String(scale))
      }
    } else if (message?.type === 'holding-hand') {
      const hand = message.hand
      if (hand === 'left' || hand === 'right' || hand === 'none' || hand === 'unavailable') {
        useDeviceFeatures.setState({ hand })
      }
    } else if (message?.type === 'device-features') {
      useDeviceFeatures.setState({
        ready: true,
        voice: message.voice === true,
        apiVoice: message.apiVoice === true,
        readAloud: message.readAloud === true,
        share: message.share === true,
        knockShare: message.knockShare === true,
        gestureShare: message.gestureShare === true,
        scan: message.scan === true,
        documentScan: message.documentScan === true,
        widgets: message.widgets === true,
        remoteImages: message.remoteImages === true,
        immersiveScanMenu: message.immersiveScanMenu === true,
        immersiveUi: message.immersiveUi === true,
        save: message.save === true,
        location: message.location === true,
        haptics: message.haptics === true,
        phone: message.deviceType === 'phone',
        holdingHand: message.holdingHand === true && message.deviceType === 'phone',
        windowPrivacy: typeof message.windowPrivacy === 'boolean' ? message.windowPrivacy : null,
        keyboard: message.deviceType === '2in1',
      })
    } else if (message?.type === 'reading-command') {
      const { token, action } = message
      if (
        typeof token === 'string' &&
        (action === 'play' || action === 'pause' || action === 'stop')
      ) {
        readingCommand?.(token, action)
      }
    } else if (message?.type === 'read-aloud') {
      if (typeof message.token === 'string' && Number.isInteger(message.status)) {
        readAloudListener?.(message.token, message.status)
      }
    } else if (message?.type === 'voice') {
      if (message.event === 'result' && typeof message.text === 'string') {
        voiceListener?.({
          event: 'result',
          text: message.text,
          final: message.final === true,
          last: message.last === true,
        })
      } else if (message.event === 'end' || message.event === 'cancel') {
        voiceListener?.({ event: message.event })
      } else if (message.event === 'error') {
        voiceListener?.({ event: 'error', code: Number(message.code) || DeviceStatus.failed })
      }
    } else if (message?.type === 'nearby-ready') {
      if (nearbyRequest && message.token === nearbyRequest.token) {
        nearbyRequest.ready()
      }
    } else if (message?.type === 'share') {
      const content = readShare(message)
      if (content.items.length > 0 || content.skipped > 0) {
        if (shareListener) {
          shareListener(content)
        } else {
          pendingShares.push(content)
        }
      }
    } else if (message?.type === 'window-layout') {
      const bounds = readFoldBounds(message.foldBounds)
      if (bounds?.upper !== foldBounds?.upper || bounds?.lower !== foldBounds?.lower) {
        foldBounds = bounds
        window.dispatchEvent(new Event('pocket-chat-fold'))
      }
      const body = document.body
      body.toggleAttribute('data-native-chat-header', message.nativeHeader === true)
      for (const edge of edges) {
        const value = message.insets?.[edge]
        const name = `--native-inset-${edge}`
        // 安全区写在 body 上，整页都会继承；数值不变时跳过，避免整页样式重算。
        if (
          Number.isFinite(value) &&
          value >= 0 &&
          body.style.getPropertyValue(name) !== `${value}px`
        ) {
          body.style.setProperty(name, `${value}px`)
        }
      }
      const left = message.insets?.left
      const right = message.insets?.right
      if (
        Number.isFinite(left) &&
        left >= 0 &&
        Number.isFinite(right) &&
        right >= 0 &&
        left + right !== horizontalInsets
      ) {
        horizontalInsets = left + right
        window.dispatchEvent(new Event('pocket-chat-insets'))
      }
    }
  } catch {
    // 非窗口消息由其他监听器处理。
  }
}

const portReady = __HARMONY_APP__
  ? new Promise<MessagePort>((resolve) => {
      window.addEventListener('message', (event: MessageEvent) => {
        if (
          event.data !== PORT_MESSAGE ||
          event.ports.length !== 1 ||
          (event.origin && event.origin !== 'null' && event.origin !== window.location.origin)
        ) {
          return
        }
        rejectPendingRequests(new Error('WEB_PORT'))
        connectedPort?.close()
        useDeviceFeatures.setState({ holdingHand: false, hand: 'none' })
        connectedPort = event.ports[0]
        connectedPort.addEventListener('message', onWindowMessage)
        connectedPort.start()
        if (windowUiMessage) {
          connectedPort.postMessage(windowUiMessage)
        }
        resolve(connectedPort)
      })
    })
  : undefined

export const sendWindowUi = (state: WindowUi) => {
  windowUiMessage = JSON.stringify({ id: 0, operation: 'window-ui', value: JSON.stringify(state) })
  connectedPort?.postMessage(windowUiMessage)
}

export const bindWindowActions = (listener: (action: WindowAction, value?: string) => void) => {
  windowAction = listener
  if (pendingSessionId) {
    const id = pendingSessionId
    pendingSessionId = ''
    listener('open-session', id)
  }
  return () => {
    windowAction = undefined
  }
}

const waitForPort = () =>
  connectedPort
    ? Promise.resolve(connectedPort)
    : new Promise<MessagePort>((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error('WEB_PORT')), PORT_TIMEOUT)
        void portReady?.then((port) => {
          clearTimeout(timer)
          resolve(connectedPort ?? port)
        })
      })

type DeviceReply = { id: number; status: number; value: string }

type DeviceOperation =
  | 'widget-recents'
  | 'nearby-cancel'
  | 'read'
  | 'save'
  | 'voice'
  | 'speak-stop'
  | 'speak-pause'
  | 'speak-resume'
  | 'reading-start'
  | 'reading-pause'
  | 'reading-resume'
  | 'reading-end'
  | 'scan'
  | 'scan-source'
  | 'scan-document'
  | 'remote-images'
  | 'native-menu'
  | 'native-confirm'
  | 'native-sheet'
  | 'location'
  | 'haptic'
  | 'holding-hand'
  | 'reply-done'
  | 'notify-permission'
  | 'window-privacy'

const requestDevice = (
  operation: DeviceOperation,
  value?: string,
  timeout = PORT_TIMEOUT
): Promise<DeviceReply> => sendRequest((id) => JSON.stringify({ id, operation, value }), timeout)

/** 二进制请求：4 字节小端头长度 + JSON 头 + 内容，避免大文件转 Base64。 */
const requestDeviceFrame = (
  operation: 'save-file' | 'share-content' | 'nearby-share' | 'speak-text',
  value: string,
  data: ArrayBuffer,
  timeout: number,
  signal?: AbortSignal
): Promise<DeviceReply> =>
  sendRequest(
    (id) => {
      throwIfAborted(signal)
      const header = new TextEncoder().encode(JSON.stringify({ id, operation, value }))
      const frame = new Uint8Array(4 + header.byteLength + data.byteLength)
      new DataView(frame.buffer).setUint32(0, header.byteLength, true)
      frame.set(header, 4)
      frame.set(new Uint8Array(data), 4 + header.byteLength)
      return frame.buffer
    },
    timeout,
    signal
  )

const sendRequest = async (
  build: (id: number) => string | ArrayBuffer,
  timeout: number,
  signal?: AbortSignal
): Promise<DeviceReply> => {
  throwIfAborted(signal)
  const port = await waitForPort()
  throwIfAborted(signal)
  const id = ++requestId
  const payload = build(id)
  throwIfAborted(signal)
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    const onAbort = () => {
      if (pendingRequests.delete(id)) {
        cleanup()
        reject(signal ? getAbortReason(signal) : new DOMException('Aborted', 'AbortError'))
      }
    }
    const timer = window.setTimeout(() => {
      if (pendingRequests.delete(id)) {
        cleanup()
        reject(new Error('WEB_REPLY'))
      }
    }, timeout)
    pendingRequests.set(id, { resolve, reject, cleanup })
    signal?.addEventListener('abort', onAbort, { once: true })
    try {
      port.postMessage(payload)
    } catch {
      if (pendingRequests.delete(id)) {
        cleanup()
        reject(new Error('WEB_PORT'))
      }
    }
  })
}

export const readDeviceApiKey = async (): Promise<string | null> => {
  try {
    const reply = await requestDevice('read')
    return reply.status === 0 ? reply.value || null : null
  } catch {
    return null
  }
}

/** 保存成功返回 null，失败只返回系统状态码或固定通信错误码。 */
export const saveDeviceApiKey = async (value: string | null): Promise<string | null> => {
  try {
    const reply = await requestDevice('save', value ?? '')
    return reply.status === 0 ? null : String(reply.status)
  } catch (error) {
    return error instanceof Error && error.message === 'WEB_REPLY' ? 'WEB_REPLY' : 'WEB_PORT'
  }
}

const postDevice = (operation: DeviceOperation, value: string) => {
  const message = JSON.stringify({ id: 0, operation, value })
  if (connectedPort) {
    try {
      connectedPort.postMessage(message)
    } catch {
      // 端口可能在页面重建时关闭。
    }
    return
  }
  void waitForPort()
    .then((port) => port.postMessage(message))
    .catch(() => {})
}

export const sendWidgetRecents = (value: string) => postDevice('widget-recents', value)

export const observeDeviceHand = (enable: boolean) => {
  postDevice('holding-hand', enable ? 'on' : 'off')
}

export type HapticKind =
  | 'voice-start'
  | 'voice-cancel'
  | 'reply-first-token'
  | 'thinking-done'
  | 'copy'
  | 'menu'

/** 触发系统预置触感反馈；仅在前台且设备支持时生效，由原生按系统触感设置控制。 */
export const triggerDeviceHaptic = (kind: HapticKind) => {
  if (
    !__HARMONY_APP__ ||
    !useDeviceFeatures.getState().haptics ||
    document.visibilityState !== 'visible'
  ) {
    return
  }
  postDevice('haptic', kind)
}

/** 开始系统离线语音识别，返回 DeviceStatus；结果经 bindDeviceVoice 的监听器送达。 */
export const startDeviceVoice = async (): Promise<number> => {
  try {
    return (await requestDevice('voice', 'start', PICKER_TIMEOUT)).status
  } catch {
    return DeviceStatus.failed
  }
}

/** 停止收音，等待最后的识别结果。 */
export const stopDeviceVoice = () => postDevice('voice', 'stop')

export const cancelDeviceVoice = () => postDevice('voice', 'cancel')

export const bindDeviceVoice = (listener: (event: DeviceVoiceEvent) => void) => {
  voiceListener = listener
  return () => {
    if (voiceListener === listener) {
      voiceListener = undefined
    }
  }
}

export type ScanSource = 'camera' | 'album'

export const chooseDeviceScanSource = async (labels: {
  title: string
  camera: string
  album: string
  cancel: string
}): Promise<ScanSource | 'cancelled' | 'unavailable'> => {
  try {
    const { status, value } = await requestDevice(
      'scan-source',
      JSON.stringify(labels),
      PICKER_TIMEOUT
    )
    if (status === DeviceStatus.ok && (value === 'camera' || value === 'album')) {
      return value
    }
    if (status === DeviceStatus.cancelled) {
      return 'cancelled'
    }
  } catch {
    // 端口或原生菜单失效时仍可从网页菜单选择来源。
  }
  return 'unavailable'
}

export type NativeMenuOptionPayload = {
  key: string
  label: string
  icon?: string
  danger?: boolean
}

export const chooseDeviceMenu = async (payload: {
  title?: string
  options: NativeMenuOptionPayload[]
  cancel: string
}): Promise<string | 'cancelled' | 'unavailable'> => {
  try {
    const { status, value } = await requestDevice(
      'native-menu',
      JSON.stringify(payload),
      PICKER_TIMEOUT
    )
    if (status === DeviceStatus.ok && value) {
      return value
    }
    if (status === DeviceStatus.cancelled) {
      return 'cancelled'
    }
  } catch {
    // 端口或原生菜单不可用时回退网页菜单。
  }
  return 'unavailable'
}

export const confirmDeviceAction = async (payload: {
  title: string
  message?: string
  confirm: string
  cancel: string
  danger?: boolean
}): Promise<'confirmed' | 'cancelled' | 'unavailable'> => {
  try {
    const { status, value } = await requestDevice(
      'native-confirm',
      JSON.stringify(payload),
      PICKER_TIMEOUT
    )
    if (status === DeviceStatus.ok && value === 'confirmed') {
      return 'confirmed'
    }
    if (status === DeviceStatus.cancelled) {
      return 'cancelled'
    }
  } catch {
    // 原生确认弹窗不可用时回退网页弹窗。
  }
  return 'unavailable'
}

export type NativeSheetItemPayload = {
  key: string
  label: string
  description?: string
  icon?: string
  active?: boolean
}

export type NativeSheetSectionPayload = {
  title: string
  items: NativeSheetItemPayload[]
}

export const chooseDeviceToolsSheet = async (payload: {
  title: string
  sections: NativeSheetSectionPayload[]
  cancel: string
}): Promise<string | 'cancelled' | 'unavailable'> => {
  try {
    const { status, value } = await requestDevice(
      'native-sheet',
      JSON.stringify(payload),
      PICKER_TIMEOUT
    )
    if (status === DeviceStatus.ok && value) {
      return value
    }
    if (status === DeviceStatus.cancelled) {
      return 'cancelled'
    }
  } catch {
    // 原生半模态不可用时回退网页交互。
  }
  return 'unavailable'
}

/** 以原生窗口返回的实际状态为准，跨设置页重挂载仍只允许一个请求。 */
export const setDeviceWindowPrivacy = async (enabled: boolean): Promise<boolean> => {
  if (useDeviceFeatures.getState().updatingWindowPrivacy) {
    return false
  }
  useDeviceFeatures.setState({ updatingWindowPrivacy: true })
  try {
    const { status, value } = await requestDevice('window-privacy', String(enabled))
    if (value === 'true' || value === 'false') {
      useDeviceFeatures.setState({ windowPrivacy: value === 'true' })
    }
    return status === DeviceStatus.ok
  } catch {
    return false
  } finally {
    useDeviceFeatures.setState({ updatingWindowPrivacy: false })
  }
}

type RemoteImageLabels = {
  title: string
  hint: string
  pick: string
  accept: string
  cancel: string
}

const imageExtension = (binary: string) => {
  if (binary.startsWith('\xff\xd8\xff')) {
    return 'jpg'
  }
  if (binary.startsWith('\x89PNG\r\n\x1a\n')) {
    return 'png'
  }
  if (binary.startsWith('GIF87a') || binary.startsWith('GIF89a')) {
    return 'gif'
  }
  if (binary.startsWith('RIFF') && binary.slice(8, 12) === 'WEBP') {
    return 'webp'
  }
  throw new Error('IMAGE_FORMAT')
}

/** 一次读取整批图片，远程回传不接受 URI、文件名或非图片附件。 */
export const scanDeviceDocument = async (
  remote?: RemoteImageLabels
): Promise<{ status: number; files: File[] }> => {
  try {
    const { status, value } = remote
      ? await requestDevice('remote-images', JSON.stringify(remote), PICKER_TIMEOUT)
      : await requestDevice('scan-document', undefined, PICKER_TIMEOUT)
    if (status !== DeviceStatus.ok) {
      return { status, files: [] }
    }
    const pages: unknown = JSON.parse(value)
    if (!Array.isArray(pages) || !pages.length || pages.length > 9) {
      throw new Error('SCAN_PAGES')
    }
    const stamp = Date.now()
    let remaining = 40 * 1024 * 1024
    const files = pages.map((page, index) => {
      const data = remote ? page : page?.data
      if (
        (!remote && typeof page?.pdf !== 'boolean') ||
        typeof data !== 'string' ||
        !data ||
        data.length > Math.ceil(remaining / 3) * 4
      ) {
        throw new Error('SCAN_DATA')
      }
      const binary = atob(data)
      remaining -= binary.length
      const pdf = !remote && page.pdf
      if (remaining < 0 || (pdf && !binary.startsWith('%PDF-'))) {
        throw new Error('SCAN_FORMAT')
      }
      const ext = pdf ? 'pdf' : imageExtension(binary)
      const name = `${remote ? 'remote' : 'scan'}-${stamp}-${index + 1}.${ext}`
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < bytes.length; i++) {
        bytes[i] = binary.charCodeAt(i)
      }
      return new File([bytes], name, {
        type: pdf ? 'application/pdf' : `image/${ext === 'jpg' ? 'jpeg' : ext}`,
      })
    })
    return { status, files }
  } catch {
    return { status: DeviceStatus.failed, files: [] }
  }
}

/** 用系统相机或图库取图，在本机识别文字。 */
export const scanDeviceText = async (
  source: ScanSource
): Promise<{ status: number; text: string }> => {
  try {
    const reply = await requestDevice('scan', source, PICKER_TIMEOUT)
    return { status: reply.status, text: reply.value }
  } catch {
    return { status: DeviceStatus.failed, text: '' }
  }
}

/** 先按原生通知的显示上限裁剪，避免长回答超出消息端口的大小限制。 */
export const notifyReplyDone = ({
  sessionId,
  title,
  text,
}: {
  sessionId: string
  title: string
  text: string
}) =>
  postDevice(
    'reply-done',
    JSON.stringify({ sessionId, title: title.slice(0, 40), text: text.slice(0, 120) })
  )

/** 申请系统通知授权，返回 DeviceStatus。 */
export const requestNotificationPermission = async (openSettings = false): Promise<number> => {
  try {
    return (
      await requestDevice('notify-permission', openSettings ? 'settings' : '', PICKER_TIMEOUT)
    ).status
  } catch {
    return DeviceStatus.failed
  }
}

export const MAX_DEVICE_SAVE_BYTES = 512 * 1024 * 1024

/** 由用户在系统文件管理器里选择位置并保存，返回 DeviceStatus。 */
export const saveDeviceFile = async (name: string, blob: Blob): Promise<number> => {
  if (blob.size > MAX_DEVICE_SAVE_BYTES) {
    return DeviceStatus.tooLarge
  }
  try {
    return (await requestDeviceFrame('save-file', name, await blob.arrayBuffer(), PICKER_TIMEOUT))
      .status
  } catch {
    return DeviceStatus.failed
  }
}

/** 接收其他应用分享来的内容；绑定前收到的内容会补发。 */
export const bindSharedContent = (listener: (content: SharedContent) => void) => {
  shareListener = listener
  for (const content of pendingShares.splice(0)) {
    listener(content)
  }
  return () => {
    if (shareListener === listener) {
      shareListener = undefined
    }
  }
}

/** 接收桌面长按快捷方式动作；冷启动绑定前收到的最新一条会补发。 */
export const bindQuickShortcut = (listener: (action: QuickShortcutAction) => void) => {
  shortcutListener = listener
  const latest = pendingShortcuts.splice(0).at(-1)
  if (latest) {
    listener(latest)
  }
  return () => {
    if (shortcutListener === listener) {
      shortcutListener = undefined
    }
  }
}

const openDeviceLink = (url: URL) => {
  if (
    url.origin !== window.location.origin &&
    (url.protocol === 'https:' || url.protocol === 'http:') &&
    !url.username &&
    !url.password
  ) {
    void waitForPort()
      .then((port) =>
        port.postMessage(JSON.stringify({ id: 0, operation: 'open', value: url.href }))
      )
      .catch(() => {})
  }
}

export const openCitation = (href: string) => {
  const safeUrl = sanitizeHttpUrl(href)
  if (!safeUrl) {
    return
  }
  if (!__HARMONY_APP__) {
    window.open(safeUrl, '_blank', 'noopener,noreferrer')
    return
  }
  openDeviceLink(new URL(safeUrl))
}

export const routeDeviceLinks = () => {
  document.addEventListener('click', (event) => {
    const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null
    if (event.defaultPrevented || !(anchor instanceof HTMLAnchorElement) || !anchor.href) {
      return
    }
    const url = new URL(anchor.href, window.location.href)
    if (url.origin !== window.location.origin) {
      event.preventDefault()
      openDeviceLink(url)
    }
  })
}

export const shareNearby = async (
  mode: 'knock' | 'gesture',
  format: 'text' | 'markdown' | 'image',
  data: ArrayBuffer,
  signal: AbortSignal,
  ready: () => void
): Promise<number> => {
  if (data.byteLength > 12 * 1024 * 1024) {
    return DeviceStatus.tooLarge
  }
  if (nearbyRequest || signal.aborted || document.visibilityState !== 'visible') {
    return DeviceStatus.cancelled
  }
  const token = String(++nearbySerial)
  nearbyRequest = { token, ready }
  try {
    const reply = await requestDeviceFrame(
      'nearby-share',
      `${mode}:${format}:${token}`,
      data,
      75_000,
      signal
    )
    return reply.status
  } catch {
    postDevice('nearby-cancel', token)
    return signal.aborted ? DeviceStatus.cancelled : DeviceStatus.failed
  } finally {
    nearbyRequest = undefined
  }
}

export const shareDeviceContent = async (
  format: 'text' | 'markdown' | 'image',
  data: ArrayBuffer
): Promise<number> => {
  if (data.byteLength > 12 * 1024 * 1024) {
    return DeviceStatus.tooLarge
  }
  try {
    return (await requestDeviceFrame('share-content', format, data, PICKER_TIMEOUT)).status
  } catch {
    return DeviceStatus.failed
  }
}

export const bindDeviceReadAloud = (listener: (token: string, status: number) => void) => {
  readAloudListener = listener
  return () => {
    if (readAloudListener === listener) {
      readAloudListener = undefined
    }
  }
}

export const startDeviceReadAloud = async (
  token: string,
  text: string,
  signal: AbortSignal
): Promise<number> => {
  const data = new TextEncoder().encode(text)
  if (data.byteLength > 256 * 1024) {
    return DeviceStatus.tooLarge
  }
  return (await requestDeviceFrame('speak-text', token, data.buffer, 10_000, signal)).status
}

export const stopDeviceReadAloud = (token: string) => postDevice('speak-stop', token)

export const setDeviceReadAloudPaused = async (token: string, paused: boolean) =>
  (await requestDevice(paused ? 'speak-pause' : 'speak-resume', token)).status

export const bindReadingSession = (token: string, onCommand: (command: ReadingCommand) => void) => {
  const listener = (id: string, command: ReadingCommand) => {
    if (token === id) {
      onCommand(command)
    }
  }
  readingCommand = listener
  postDevice('reading-start', token)
  return () => {
    if (readingCommand === listener) {
      readingCommand = undefined
    }
    postDevice('reading-end', token)
  }
}

export const updateReadingSession = (token: string, paused: boolean) =>
  postDevice(paused ? 'reading-pause' : 'reading-resume', token)

const cleanLocationField = (value: unknown) =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 60) : ''

const parseCoarseLocation = (value: string): CoarseDeviceLocation | null => {
  try {
    const raw = JSON.parse(value) as Record<string, unknown> | null
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return null
    }
    const rawCode = cleanLocationField(raw.countryCode).toUpperCase()
    const parsed: CoarseDeviceLocation = {
      countryCode: /^[A-Z]{2}$/.test(rawCode) ? rawCode : '',
      countryName: cleanLocationField(raw.countryName),
      province: cleanLocationField(raw.province),
      city: cleanLocationField(raw.city),
      district: cleanLocationField(raw.district),
    }
    return parsed.countryCode ||
      parsed.countryName ||
      parsed.province ||
      parsed.city ||
      parsed.district
      ? parsed
      : null
  } catch {
    return null
  }
}

/** 仅在前台按需请求鸿蒙模糊定位，返回城市与行政区，不传递精确坐标。 */
export const requestDeviceLocation = async ({
  locale,
  openSettings = false,
}: {
  locale: string
  openSettings?: boolean
}): Promise<{ status: number; location: CoarseDeviceLocation | null }> => {
  try {
    const reply = await requestDevice(
      'location',
      JSON.stringify({ locale, openSettings }),
      PICKER_TIMEOUT
    )
    if (reply.status !== DeviceStatus.ok) {
      return { status: reply.status, location: null }
    }
    const location = parseCoarseLocation(reply.value)
    return location
      ? { status: DeviceStatus.ok, location }
      : { status: DeviceStatus.failed, location: null }
  } catch {
    return { status: DeviceStatus.failed, location: null }
  }
}

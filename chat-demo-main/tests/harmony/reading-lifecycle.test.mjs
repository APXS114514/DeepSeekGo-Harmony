import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { repoRoot } from './support.mjs'

const source = (name) =>
  readFile(join(repoRoot, 'harmony/entry/src/main/ets', name + '.ets'), 'utf8')
const index = await source('pages/Index')
const extract = (start, end) => {
  const from = index.indexOf(start)
  const to = index.indexOf(end, from)
  assert(from >= 0 && to > from)
  return index.slice(from, to)
}
assert.match(extract('  onPageHide()', '  onPageShow()'), /interruptVoice\(\)/)
assert.doesNotMatch(extract('  onPageHide()', '  onPageShow()'), /\.interrupt\(\)/)

const mocks = `
const canIUse = () => true
const hilog = { warn() {} }
const $r = () => ({ id: 1 })
export const events = []
export const actions = {}
export const engine = {
  setListener(listener) { this.listener = listener },
  speak(text, { requestId }) { this.id = requestId; this.text = text },
  stop() { this.listener.onStop(this.id) },
  shutdown() {},
}
const textToSpeech = { createEngine: async () => engine }
const wantAgent = {
  getWantAgent: async () => ({}),
  OperationType: { START_ABILITY: 0 },
  WantAgentFlags: { UPDATE_PRESENT_FLAG: 0 },
}
const avSession = {
  PlaybackState: { PLAYBACK_STATE_PLAY: 2, PLAYBACK_STATE_PAUSE: 3 },
  createAVSession: async () => ({
    on: (event, fn) => { actions[event] = fn },
    setLaunchAbility: async () => {},
    setAVMetadata: async ({ title }) => events.push(title),
    activate: async () => events.push('activate'),
    setAVPlaybackState: async ({ state }) => events.push(state),
    deactivate: async () => events.push('deactivate'),
    destroy: async () => events.push('destroy'),
  }),
}
export const backgroundTaskManager = {
  BackgroundMode: { AUDIO_PLAYBACK: 2 },
  startBackgroundRunning: async () => events.push('startTask'),
  stopBackgroundRunning: async () => events.push('stopTask'),
}
const fileIo = {
  OpenMode: {},
  open: async () => ({ fd: 1 }),
  write: async (_, chunk) => chunk.byteLength,
  close: async () => {},
  unlinkSync: () => events.push('unlink'),
}
const fileUri = { getUriFromPath: path => 'file://' + path }
export const deviceInfo = { sdkApiVersion: 12 }
const harmonyShare = {
  on(name, ...args) {
    actions[name] = args.at(-1)
    actions.registry = args.length === 2 ? args[0] : undefined
  },
  off(name, ...args) {
    if (actions[name] === args.at(-1)) delete actions[name]
  },
}
const systemShare = {
  SharedData: class { constructor(record) { this.record = record } },
  ShareController: class {
    on(_, fn) { actions.dismiss = fn }
    off() {}
    async show() { events.push('show') }
  },
}
const ShareInbox = { unsubscribe() {} }
const ScanSourceDialog = (options) => options
const NativeMenuDialog = (options) => options
const NativeConfirmDialog = (options) => options
const DialogAlignment = { Center: 0 }
class CustomDialogController {
  constructor(options) { this.options = options }
  open() { events.push('open'); this.options.onWillAppear() }
  close() {
    events.push('close')
    this.options.onWillDisappear()
    this.options.onDidDisappear()
  }
}
export class Home {
  getUIContext() { return { runScopedTask: fn => fn() } }
  finishToolsSheet() {}
  closeDevicePort() {}
  ${extract('  aboutToDisappear()', '  private getLocalResponse(')}
  ${extract('  private presentScanSource(', '  private presentToolsSheet(')}
}
`

const work = await mkdtemp(join(tmpdir(), 'deepseek-reading-'))
try {
  const input = join(work, 'native.mts')
  const modules = await Promise.all(
    ['DeviceStatus', 'ShareOut', 'ReadingSession', 'LocalSpeech'].map((name) =>
      source('services/' + name)
    )
  )
  await writeFile(input, mocks + modules.join('\n').replace(/^import .+;\r?\n/gm, ''))
  execFileSync(process.execPath, [
    join(repoRoot, 'chat-demo-main/node_modules/typescript/bin/tsc'),
    '--ignoreConfig',
    '--noCheck',
    '--target',
    'ES2022',
    '--module',
    'NodeNext',
    input,
  ])
  const {
    actions,
    deviceInfo,
    engine,
    events,
    Home,
    LocalSpeech,
    ReadingSession,
    ShareOut,
    backgroundTaskManager,
  } = await import(pathToFileURL(join(work, 'native.mjs')).href)

  // R171-04 写文件时拒绝并发，关闭后可重试，页面销毁后禁止弹出分享面板。
  const share = new ShareOut({ cacheDir: 'cache' })
  share.prepareDirectory = () => {}
  let release
  share.makeRecord = () =>
    new Promise((resolve) => {
      release = resolve
    })
  const send = () => share.share('markdown', new ArrayBuffer(4))
  const first = send()
  assert.equal(await send(), 1)
  release({})
  assert.equal(await first, 0)
  assert.equal(await send(), 1)
  actions.dismiss()
  const hold = share.makeRecord
  share.makeRecord = async () => {
    throw new Error('write failed')
  }
  assert.equal(await send(), -1)
  share.makeRecord = hold
  const pending = send()
  share.dispose()
  release({})
  assert.equal(await pending, 1)
  assert.deepEqual(events.splice(0), ['show', 'unlink', 'unlink'])

  // 近场分享只在确认后监听一次。旧设备使用碰一碰，API 20+ 绑定当前窗口。
  const nearby = new ShareOut({
    cacheDir: 'cache',
    windowStage: { getMainWindowSync: () => ({ getWindowProperties: () => ({ id: 9 }) }) },
  })
  nearby.prepareDirectory = () => {}
  const ready = []
  const arm = (value) =>
    nearby.shareNearby(value, new ArrayBuffer(4), 0, 4, (token) => ready.push(token))
  const tick = () => new Promise((resolve) => setImmediate(resolve))
  assert.equal(await arm('gesture:text:1'), 3)
  const text = arm('knock:text:2')
  await tick()
  assert.deepEqual(ready.splice(0), ['2'])
  assert.equal(actions.registry, undefined)
  const files = []
  const target = { share: async (data) => files.push(data.record) }
  actions.knockShare(target)
  actions.knockShare(target)
  assert.equal(await text, 0)
  assert.equal(actions.knockShare, undefined)
  assert.equal(files.length, 1)
  assert.equal(files[0].utd, 'general.plain-text')
  assert.match(files[0].uri, /\.txt$/)
  deviceInfo.sdkApiVersion = 20
  const gesture = arm('gesture:image:3')
  await tick()
  assert.deepEqual(actions.registry, { windowId: 9, sendOnly: true })
  assert.equal(await arm('knock:text:4'), 1)
  const stale = actions.gesturesShare
  nearby.setForeground(false)
  assert.equal(await gesture, 1)
  assert.equal(actions.gesturesShare, undefined)
  assert.equal(await arm('gesture:image:5'), 1)
  nearby.setForeground(true)
  stale(target)
  assert.equal(files.length, 1)
  const cancel = arm('knock:image:6')
  await tick()
  nearby.cancelNearby('3')
  assert.equal(typeof actions.knockShare, 'function')
  nearby.cancelNearby('6')
  assert.equal(await cancel, 1)
  const failed = arm('gesture:image:7')
  await tick()
  actions.gesturesShare({ share: () => Promise.reject(new Error('failed')) })
  assert.equal(await failed, -1)
  const retry = arm('gesture:markdown:8')
  await tick()
  actions.gesturesShare(target)
  assert.equal(await retry, 0)
  assert.match(files[1].uri, /\.md$/)
  const writing = arm('gesture:image:9')
  nearby.dispose()
  assert.equal(await writing, 1)
  assert.deepEqual(ready, ['3', '6', '7', '8'])
  assert.deepEqual(events.splice(0), ['unlink', 'unlink', 'unlink', 'unlink'])

  // R171-05 每个弹窗先结算一次取消结果，再显式关闭。
  for (const present of ['presentScanSource', 'presentNativeMenu', 'presentNativeConfirm']) {
    const home = new Home()
    const result = home[present]({})
    home.aboutToDisappear()
    assert.equal(await result, null)
    assert.deepEqual(events.splice(0), ['open', 'close'])
  }
  const normal = new Home()
  const choice = normal.presentNativeMenu({})
  normal.nativeMenuDialog.options.builder.onSelect('rename')
  normal.nativeMenuDialog.options.onWillDisappear()
  assert.equal(await choice, 'rename')
  events.length = 0

  const messages = []
  const emit = (message) => messages.push(JSON.parse(message))
  const local = new LocalSpeech(emit)
  assert.equal(await local.start('1', '一'.repeat(63) + '😃结尾'), 0)
  const old = engine.id
  assert.equal(engine.text, '一'.repeat(63))
  assert.equal(local.setPaused('1', true), 0)
  engine.listener.onComplete(old, { type: 1 })
  assert.equal(local.setPaused('1', false), 0)
  assert.notEqual(engine.id, old)
  assert.equal(engine.text, '一'.repeat(63))
  engine.listener.onStop(old)
  engine.listener.onComplete(engine.id, { type: 0 })
  assert.equal(engine.text, '一'.repeat(63))
  engine.listener.onComplete(engine.id, { type: 1 })
  assert.equal(engine.text, '😃结尾')
  engine.listener.onComplete(engine.id, { type: 1 })
  assert.deepEqual(messages.splice(0), [{ type: 'read-aloud', token: '1', status: 0 }])
  local.dispose()

  const media = new ReadingSession(
    {
      abilityInfo: {},
      resourceManager: { getStringSync: () => '回答朗读' },
    },
    emit
  )
  const update = async (op) => {
    media.update('reading-' + op, '2')
    await media.queue
  }
  await update('start')
  const late = actions.play
  actions.pause()
  await update('pause')
  actions.play()
  await update('resume')
  actions.stop()
  await update('end')
  late()
  assert.deepEqual(
    messages.map((item) => item.action),
    ['pause', 'play', 'stop']
  )
  assert.deepEqual(events.splice(0), [
    '回答朗读',
    'activate',
    2,
    'startTask',
    3,
    'stopTask',
    2,
    'startTask',
    'stopTask',
    'deactivate',
    'destroy',
  ])

  // 停止与任务申请交错也不能泄漏后台任务。
  let started
  const waiting = new Promise((resolve) => {
    started = resolve
  })
  backgroundTaskManager.startBackgroundRunning = () =>
    new Promise((resolve) => {
      release = resolve
      started()
    })
  media.update('reading-start', '3')
  await waiting
  media.close()
  release()
  await media.queue
  assert.deepEqual(events.slice(-3), ['stopTask', 'deactivate', 'destroy'])
  console.log('reading-lifecycle: PASS')
} finally {
  await rm(work, { recursive: true, force: true })
}

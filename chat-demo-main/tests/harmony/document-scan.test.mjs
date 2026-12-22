import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { repoRoot } from './support.mjs'

const source = (name) =>
  readFile(join(repoRoot, 'harmony/entry/src/main/ets/services', name + '.ets'), 'utf8')
const scanner = await source('DocumentScan')
const remote = await source('RemoteImages')
for (const filter of ['TAKE_PHOTO', 'SCAN_DOCUMENT', 'IMAGE_PICKER']) {
  assert(remote.includes('CollaborationServiceFilter.' + filter))
}
const home = await source('../pages/Index')
assert.match(home, /result === undefined && this.toolsSheetSelected === 'scan-document'/)
assert.match(
  home,
  /onDisappear:[\s\S]*?this\.finishToolsSheet\(this\.toolsSheetAppeared \? this\.toolsSheetSelected : null\)/
)
const bridge = await source('DeviceBridge')
const part = (file, start, end) => {
  const i = file.indexOf(start)
  const j = end ? file.indexOf(end, i) : file.length
  assert(i >= 0 && j > i)
  return file.slice(i, j)
}
const work = await mkdtemp(join(tmpdir(), 'deepseek-scan-'))
try {
  const input = join(work, 'scanner.mts')
  await writeFile(
    input,
    `
    ${await source('DeviceStatus')}
    ${part(bridge, 'const MAX_FRAME_HEADER', 'export class DeviceBridge')}
    export const closed = []
    export const deviceInfo = {deviceType:'phone'}
    const canIUse = () => true
    const util = {
      TextDecoder: { create: () => ({ decodeToString: b => new TextDecoder().decode(b) }) },
      Base64Helper: class { async encodeToString(bytes) { return Buffer.from(bytes).toString('base64') } }
    }
    const fileIo = {
      OpenMode: { READ_ONLY: 0 },
      open: async fd => ({fd}),
      close: async f => {closed.push(f.fd)},
      stat: async fd => ({size: fd.length, isFile: () => true}),
      read: async (fd,buffer,{offset,length}) => {
        const count = Math.min(3,length)
        new Uint8Array(buffer).set(fd.subarray(offset,offset+count))
        return count
      }
    }
    ${part(scanner, 'const PAGE_LIMIT', '@Component')}
    ${part(scanner, 'interface ScanPage')}
    ${part(remote, 'const IMAGE_LIMIT', '@Component')}
    export class Bridge {
      ui = {}
      saver = {save:async () => 0}
      reply(cb, result) {cb(result)}
      ${part(bridge, '  private async pickRemoteImages(', '  private async scanDocument(')}
      ${part(bridge, '  private async scanDocument(', '  private async chooseScanSource(')}
      ${part(bridge, '  private handleFrame(', '  private reply(')}
    }`
  )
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
  const { Bridge, closed, deviceInfo, RemoteImageBatch } = await import(
    pathToFileURL(join(work, 'scanner.mjs')).href
  )
  const api = new Bridge()
  const jpg = Buffer.from([255, 216, 255, 1, 2, 3, 4, 5])
  const pdf = Buffer.from('%PDF-1.4')
  let finish
  api.ui.scanDocument = () =>
    new Promise((resolve) => {
      finish = resolve
    })
  const pending = api.scanDocument(1)
  assert.equal((await api.scanDocument(2)).status, 1)
  finish(null)
  assert.equal((await pending).status, 1)
  api.ui.scanDocument = async () => [jpg, jpg]
  const result = await api.scanDocument(3)
  assert.deepEqual(
    JSON.parse(result.value),
    Array(2).fill({ pdf: false, data: jpg.toString('base64') })
  )
  api.ui.scanDocument = async () => [pdf]
  assert.deepEqual(JSON.parse((await api.scanDocument(4)).value), [
    { pdf: true, data: pdf.toString('base64') },
  ])
  api.ui.scanDocument = async () => [Buffer.from('wrong type')]
  assert.equal((await api.scanDocument(5)).status, -1)
  api.ui.scanDocument = async () => [{ length: 41 * 1024 * 1024 }]
  assert.equal((await api.scanDocument(6)).status, 4)
  assert.equal(closed.length, 5)
  deviceInfo.deviceType = '2in1'
  assert.equal((await api.scanDocument(7)).status, 3)

  // 跨设备文件名不作 URI 处理。失败、取消或超限时丢弃整个批次。
  const request = {
    id: 9,
    value: JSON.stringify({ title: 't', pick: 'p', hint: 'h', cancel: 'c', accept: 'a' }),
  }
  assert.equal((await api.pickRemoteImages({ id: 10, value: '{}' })).status, -1)
  const batch = new RemoteImageBatch()
  api.ui.remoteImages = () =>
    new Promise((resolve) => {
      finish = resolve
    })
  const waiting = api.pickRemoteImages(request)
  assert.equal((await api.pickRemoteImages(request)).status, 1)
  assert.equal(batch.receive(1001202004, '', null), null)
  assert.equal(batch.receive(1001202006, 'general.fileName', Buffer.from('abc.jpg')), null)
  assert.equal(batch.receive(1001202006, 'general.image', jpg), null)
  assert.equal(batch.receive(0, 'general.image', jpg), null)
  finish(batch.receive(1001202005, '', null))
  assert.deepEqual(JSON.parse((await waiting).value), Array(2).fill(jpg.toString('base64')))
  assert.equal(batch.receive(0, 'general.image', jpg), null)
  for (const [code, type, buffer, status] of [
    [1001202001, '', null, 1],
    [1001202003, 'general.fileName', null, 1],
    [1001202002, '', null, -1],
    [0, 'general.image', null, -1],
    [0, 'general.image', { byteLength: 40 * 1024 * 1024 }, 4],
  ]) {
    const current = new RemoteImageBatch()
    current.receive(0, 'general.image', jpg)
    assert.deepEqual(current.receive(code, type, buffer), { status, images: [] })
    assert.equal(current.receive(1001202005, '', null), null)
  }
  const over = new RemoteImageBatch()
  for (let i = 0; i < 9; i++) {
    assert.equal(over.receive(0, 'general.image', jpg), null)
  }
  assert.deepEqual(over.receive(0, 'general.image', jpg), { status: 4, images: [] })
  deviceInfo.deviceType = 'phone'
  assert.equal((await api.pickRemoteImages(request)).status, 3)

  // 只分配消息头，模拟原生通道收到不同大小的成品，不分配 513 MiB。
  const header = Buffer.from(JSON.stringify({ id: 8, operation: 'save-file', value: 'test.zip' }))
  for (const extra of [0, 1, 1024 * 1024]) {
    const frame = new ArrayBuffer(4 + header.length)
    new Uint8Array(frame, 4).set(header)
    new DataView(frame).setUint32(0, header.length, true)
    Object.defineProperty(frame, 'byteLength', {
      value: 4 + header.length + 512 * 1024 * 1024 + extra,
    })
    const replies = []
    api.handleFrame(frame, (reply) => replies.push(reply))
    await Promise.resolve()
    assert.deepEqual(replies, [{ id: 8, status: extra ? 4 : 0, value: '' }])
  }
} finally {
  await rm(work, { recursive: true, force: true })
}

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { repoRoot } from './support.mjs'

const source = async (file) => {
  const path = join(repoRoot, 'harmony/entry/src/main/ets/services', file + '.ets')
  return (await readFile(path, 'utf8')).replace(/^import .*$/gm, '')
}

const dir = await mkdtemp(join(tmpdir(), 'deepseek-hand-'))
try {
  const input = join(dir, 'hand.mts')
  await writeFile(
    input,
    `
    export const deviceInfo = { sdkApiVersion: 20, deviceType: 'phone', motion: true }
    const canIUse = cap => cap === 'SystemCapability.MultimodalAwareness.Motion' && deviceInfo.motion
    export const listeners = new Set()
    export const motion = {
      HoldingHandStatus: { LEFT_HAND_HELD: 1, RIGHT_HAND_HELD: 2 },
      on(event, callback) {
        if (event !== 'holdingHandChanged' || this.reject) throw new Error('801')
        listeners.add(callback)
      },
      off(event, callback) {
        if (event === 'holdingHandChanged') listeners.delete(callback)
      }
    }
    ${await source('HoldingHand')}
    ${(await source('HandLayout')).replace("import('./HoldingHand')", 'Promise.resolve({ observeHoldingHand })')}
  `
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
  const { HandLayout, listeners, motion, deviceInfo } = await import(
    pathToFileURL(join(dir, 'hand.mjs')).href
  )
  const events = []
  const layout = new HandLayout((raw) => events.push(JSON.parse(raw).hand))
  const flush = () => new Promise((resolve) => setImmediate(resolve))
  const settle = () => new Promise((resolve) => setTimeout(resolve, 400))
  for (const [key, value] of [
    ['sdkApiVersion', 19],
    ['deviceType', 'tablet'],
    ['motion', false],
  ]) {
    const original = deviceInfo[key]
    deviceInfo[key] = value
    assert.equal(HandLayout.supported(), false)
    deviceInfo[key] = original
  }
  assert.equal(HandLayout.supported(), true)
  assert.equal(listeners.size, 0)
  layout.enable(true)
  layout.setForeground(false)
  await flush()
  assert.equal(listeners.size, 0)
  layout.setForeground(true)
  layout.enable(true)
  await flush()
  assert.equal(listeners.size, 1)
  const [callback] = listeners
  callback(2)
  callback(3)
  callback(1)
  await settle()
  assert.deepEqual(events, ['none', 'left'])
  callback(2)
  layout.setForeground(false)
  assert.equal(listeners.size, 0)
  callback(1)
  await settle()
  assert.deepEqual(events, ['none', 'left', 'none'])
  layout.setForeground(true)
  await flush()
  const [resumed] = listeners
  resumed(2)
  await settle()
  assert.equal(events.at(-1), 'right')
  resumed(3)
  await settle()
  assert.equal(events.at(-1), 'none')
  layout.enable(false)
  assert.equal(listeners.size, 0)
  motion.reject = true
  layout.enable(true)
  await flush()
  assert.equal(events.at(-1), 'unavailable')
  console.log('Holding hand lifecycle: OK')
} finally {
  await rm(dir, { recursive: true, force: true })
}

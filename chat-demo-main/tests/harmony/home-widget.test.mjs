import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { repoRoot } from './support.mjs'

// 在内存中替换 FormKit 和持久化接口，执行实际的 ArkTS 生命周期、路由及刷新队列。
const source = async (file) => {
  const path = join(repoRoot, 'harmony/entry/src/main/ets', file + '.ets')
  return (await readFile(path, 'utf8')).replace(/^import .*$/gm, '')
}
const loadWidget = async (text) => {
  const work = await mkdtemp(join(tmpdir(), 'deepseek-widget-'))
  try {
    const input = join(work, 'card.mts')
    await writeFile(input, text)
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
    return await import(pathToFileURL(join(work, 'card.mjs')).href)
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}
const {
  default: Card,
  readCardAction,
  changes,
  expire,
  refreshCards,
  idle,
} = await loadWidget(
  `
  const canIUse = () => true
  const hilog = { warn: () => {} }
  const formInfo = { FormParam: { IDENTITY_KEY: 'id', DIMENSION_KEY: 'size' }, FormDimension: { Dimension_2_4: 3 } }
  class FormExtensionAbility { context = {} }
  const formBindingData = { createFormBindingData: value => value }
  export const changes = []
  const formProvider = { updateForm: async (id, data) => changes.push({id, data}) }
  const files = {}
  const preferences = {
    removePreferencesFromCacheSync: () => {},
    getPreferencesSync: (_, {name}) => {
      const file = files[name] ??= {}
      return {
        putSync: (key, value) => {file[key] = value},
        getSync: (key, fallback) => file[key] ?? fallback,
        deleteSync: key => delete file[key],
        getAllSync: () => file,
        flush: async () => {}
      }
    }
  }
  export const expire = () => {
    const file = files[SNAPSHOT]
    const data = JSON.parse(file.snapshot)
    data.savedAt = 0
    file.snapshot = JSON.stringify(data)
  }
  ${await source('services/QuickShortcut')}
  ${await source('widget/RecentChats')}
  ${await source('widget/ChatFormAbility')}
  export const idle = () => updates
  `
)

const route = (params) => readCardAction({ parameters: { params: JSON.stringify(params) } })
for (const shortcut of ['new-chat', 'voice', 'scan', 'scan-document']) {
  assert.deepEqual(route({ shortcut }), { shortcut })
}
assert.deepEqual(route({ sessionId: 'a' }), { sessionId: 'a' })
assert.deepEqual(route({ sessionId: '../a' }), {})
assert.deepEqual(route({ shortcut: 'unknown' }), {})
assert.deepEqual(readCardAction({ parameters: { params: 'not-json' } }), {})

const card = new Card()
const small = card.onAddForm({ parameters: { id: '1', size: 2 } })
const large = card.onAddForm({ parameters: { id: '2', size: 3 } })
assert.equal(small.wide, false)
assert.equal(large.wide, true)
assert.equal(large.id1, '')

const input = JSON.stringify([
  { id: 'a', title: 'Title' },
  { id: 'b', title: 'Other' },
])
refreshCards(card.context, input, true)
refreshCards(card.context, input, false)
await idle()
assert.deepEqual(
  changes.map((change) => change.id),
  ['2', '2']
)
assert.equal(changes[0].data.title1, 'Title')
assert.equal(changes[1].data.title1, '')
assert.equal(changes[1].data.id2, 'b')

refreshCards(card.context, input, true)
await idle()
card.onUpdateForm('2')
assert.equal(changes.at(-1).data.title1, 'Title')
expire()
card.onUpdateForm('2')
assert.equal(changes.at(-1).data.title1, '')
assert.equal(changes.at(-1).data.id1, 'a')

refreshCards(card.context, '[]', false)
await idle()
assert.deepEqual(changes.at(-1).data, large)
card.onRemoveForm('2')
const count = changes.length
refreshCards(card.context, input, true)
await idle()
assert.equal(changes.length, count)

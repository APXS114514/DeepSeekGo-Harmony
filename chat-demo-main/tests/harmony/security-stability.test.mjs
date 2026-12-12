// 高危安全与稳定性回归：原生共享/大文件/SysCap 静态核对 + ZIP 炸弹、外链过滤、SVG/图片附件、Mermaid 清洗、视口软键盘、无 Key 分享与弹窗快捷键隔离。
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { zipSync } from 'fflate'
import { chromium, launchOptions, repoRoot } from './support.mjs'

const root = repoRoot
const origin = 'https://deepseek.local.invalid'
const assets = join(root, 'harmony/entry/src/main/resources/rawfile/chat')
const readNative = (rel) => readFile(join(root, rel), 'utf8')

// ---------- 1. 鸿蒙原生层高危修复静态核对 ----------
{
  const [entryAbility, shareInbox, indexEts, bridge, fileSaver, shareOut] = await Promise.all([
    readNative('harmony/entry/src/main/ets/entryability/EntryAbility.ets'),
    readNative('harmony/entry/src/main/ets/services/ShareInbox.ets'),
    readNative('harmony/entry/src/main/ets/pages/Index.ets'),
    readNative('harmony/entry/src/main/ets/services/DeviceBridge.ets'),
    readNative('harmony/entry/src/main/ets/services/FileSaver.ets'),
    readNative('harmony/entry/src/main/ets/services/ShareOut.ets'),
  ])
  assert.match(entryAbility, /ShareInbox\.receive\(want,\s*this\.context\.abilityInfo\.bundleName\)/)
  assert.match(shareInbox, /canIUse\('SystemCapability\.Collaboration\.SystemShare'\)/)
  assert.match(shareInbox, /isAllowedUri\(uri,\s*bundleName\)/)
  assert.match(shareInbox, /!stat\.isFile\(\)/)
  assert.match(shareInbox, /await fileIo\.read\(file\.fd,\s*chunk,\s*\{\s*offset:\s*offset,\s*length:\s*length\s*\}\)/)
  assert.match(shareInbox, /buffer\.set\(new Uint8Array\(chunk,\s*0,\s*read\),\s*offset\)/)
  assert.match(shareInbox, /await base64\.encodeToString\(buffer\)/)
  assert.match(shareInbox, /MAX_PENDING_PAYLOADS/)
  assert(!shareInbox.includes('fileIo.readSync('), 'ShareInbox should not use blocking readSync')

  assert.match(
    indexEts,
    /canIUse\('SystemCapability\.Window\.SessionManager'\)\)\s*\{\s*try\s*\{\s*mainWindow\.on\('windowStatusChange'/
  )
  assert.match(
    indexEts,
    /canIUse\('SystemCapability\.Window\.SessionManager'\)\)\s*\{\s*try\s*\{\s*this\.mainWindow\?\.off\('windowStatusChange'/
  )

  assert.match(bridge, /this\.saver\.save\(value,\s*frame,\s*payloadOffset,\s*length\)/)
  assert.match(bridge, /this\.shareOut\.share\(value,\s*frame,\s*payloadOffset,\s*length\)/)
  assert.match(fileSaver, /await fileIo\.write\(file\.fd,\s*chunk,\s*\{\s*offset:\s*offset,\s*length:\s*size\s*\}\)/)
  assert(!fileSaver.includes('writeSync('), 'FileSaver should not block UI thread with writeSync')
  assert.match(shareOut, /await fileIo\.write\(file\.fd,\s*chunk,\s*\{\s*offset:\s*offset,\s*length:\s*size\s*\}\)/)
  assert(!shareOut.includes('writeSync('), 'ShareOut should not block UI thread with writeSync')
}

const native = await readNative('harmony/entry/src/main/ets/pages/Index.ets')
const csp = native
  .match(/const PAGE_POLICY = ([\s\S]*?);\r?\n/)[1]
  .match(/"([^"]*)"/g)
  .map((part) => JSON.parse(part))
  .join('')
const media = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.png': 'image/png',
}
const nativePath = new RegExp(native.match(/const PACKAGED_PATH = \/(.+)\/;/)[1])

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

const browser = await chromium.launch({ ...launchOptions, args: ['--no-sandbox'] })

const openPage = async ({
  apiKey = 'test-key',
  viewport = { width: 390, height: 844 },
  isMobile = true,
  deviceType = 'phone',
  mockFrames,
} = {}) => {
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport,
    isMobile,
    hasTouch: isMobile,
  })
  await context.addInitScript(
    ({ apiKey, deviceType }) => {
      localStorage.setItem(
        'chat-demo:memory',
        JSON.stringify({ enabled: false, auto: false, items: [] })
      )
      window.deviceLog = []
      window.savedFiles = []
      window.addEventListener(
        'load',
        () => {
          const { port1, port2 } = new MessageChannel()
          const post = (message) => port1.postMessage(JSON.stringify(message))
          window.devicePost = post
          port1.onmessage = (event) => {
            if (event.data instanceof ArrayBuffer) {
              const view = new DataView(event.data)
              const headerLength = view.getUint32(0, true)
              const header = JSON.parse(
                new TextDecoder().decode(new Uint8Array(event.data, 4, headerLength))
              )
              const body = new Uint8Array(event.data, 4 + headerLength)
              if (header.operation === 'save-file') {
                window.savedFiles.push({ name: header.value, size: body.byteLength })
              }
              post({ id: header.id, status: window.saveStatus ?? 0, value: '' })
              return
            }
            const { id, operation, value } = JSON.parse(event.data)
            if (operation === 'window-ui') {
              window.lastWindowUi = JSON.parse(value)
              post({
                type: 'window-layout',
                insets: { top: 0, right: 0, bottom: 0, left: 0 },
                nativeHeader: false,
              })
              return
            }
            window.deviceLog.push({ operation, value })
            if (operation === 'read') post({ id, status: 0, value: apiKey })
            else if (operation === 'save') post({ id, status: 0, value: '' })
            else if (operation === 'open') window.lastOpenedLink = value
            else post({ id, status: 0, value: '' })
          }
          window.postMessage('pocket-chat-device-port', window.location.origin, [port2])
          post({
            type: 'device-features',
            voice: false,
            apiVoice: false,
            readAloud: false,
            share: true,
            scan: false,
            immersiveScanMenu: false,
            immersiveUi: false,
            save: true,
            location: false,
            haptics: false,
            windowPrivacy: null,
            deviceType,
          })
        },
        { once: true }
      )
    },
    { apiKey, deviceType }
  )
  await context.route(origin + '/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path !== '/index.html' && !nativePath.test(path)) return route.fulfill({ status: 404 })
    return route.fulfill({
      body: await readFile(assets + path),
      contentType: media[extname(path)],
      headers: { 'Content-Security-Policy': csp, 'X-Content-Type-Options': 'nosniff' },
    })
  })
  let uploadedCount = 0
  await context.route('https://api.deepseek.com/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const headers = {
      'access-control-allow-origin': origin,
      'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
      'access-control-allow-headers':
        'authorization, content-type, x-api-key, anthropic-version, anthropic-beta',
    }
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    if (path === '/user/balance') {
      return route.fulfill({ headers, json: { is_available: true, balance_infos: [] } })
    }
    if (path === '/anthropic/v1/files') {
      uploadedCount++
      return route.fulfill({
        headers,
        json: { id: `file-${uploadedCount}`, filename: 'file', size_bytes: 10 },
      })
    }
    if (path === '/anthropic/v1/messages') {
      const frames = mockFrames ? mockFrames() : [
        { type: 'message_start', message: { id: 'm1', content: [] } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '收到' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'end_turn', title: '安全测试' } },
        { type: 'message_stop' },
      ]
      return route.fulfill({
        headers,
        contentType: 'text/event-stream',
        body: frames.map((f) => `event: ${f.type}\ndata: ${JSON.stringify(f)}\n\n`).join(''),
      })
    }
    return route.fulfill({ status: 404, headers })
  })

  const page = await context.newPage()
  page.setDefaultTimeout(7000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(origin + '/index.html')
  return { context, page, errors }
}

try {
  // ---------- 2. 外部 URL 过滤 + Mermaid 清洗 + 图片应用内预览 + SVG/文档附件安全处理 ----------
  {
    const mermaidReply = [
      '请看流程图：',
      '```mermaid',
      '%%{init: {"themeCSS": "body { background-color: rgb(255, 0, 0) !important; }"}}%%',
      'flowchart LR',
      '  A["<img/src=https://evil.invalid/a onerror=window.__xss=1>正常节点"] -->|Yes| B[完成]',
      '  A -->|No| C[重试]',
      '```',
      '```mermaid',
      'stateDiagram-v2',
      '  First --> Second : Next',
      '```',
    ].join('\n')

    const { context, page, errors } = await openPage({
      mockFrames: () => [
        { type: 'message_start', message: { id: 'm-sec', content: [] } },
        {
          type: 'content_block_start',
          index: 0,
          content_block: {
            type: 'server_tool_use',
            id: 's1',
            name: 'deepseek_web_search',
            kind: 'search',
            input: { action: 'search', queries: ['安全'] },
          },
        },
        { type: 'content_block_stop', index: 0 },
        {
          type: 'content_block_start',
          index: 1,
          content_block: {
            type: 'web_search_tool_result',
            kind: 'search',
            tool_use_id: 's1',
            content: [
              {
                type: 'web_search_result',
                url: 'javascript:alert(1)',
                title: '恶意来源',
                snippet: '不应出现',
                site_name: null,
                site_icon: 'javascript:alert(2)',
                page_age: null,
              },
              {
                type: 'web_search_result',
                url: 'https://example.com/safe',
                title: '合法来源',
                snippet: '安全内容',
                site_name: 'Example',
                site_icon: 'javascript:alert(3)',
                page_age: null,
              },
            ],
          },
        },
        { type: 'content_block_stop', index: 1 },
        { type: 'content_block_start', index: 2, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 2, delta: { type: 'text_delta', text: mermaidReply } },
        {
          type: 'content_block_delta',
          index: 2,
          delta: {
            type: 'citations_delta',
            citation: {
              type: 'web_search_result_location',
              url: 'javascript:alert(4)',
              title: '坏引用',
            },
          },
        },
        { type: 'content_block_stop', index: 2 },
        { type: 'message_delta', delta: { stop_reason: 'end_turn', title: '安全验证' } },
        { type: 'message_stop' },
      ],
    })

    await page.getByText('今天想聊什么？', { exact: true }).waitFor()
    const fileInput = page.locator('input[type=file][multiple]')
    await fileInput.setInputFiles([
      { name: 'photo.png', mimeType: 'image/png', buffer: PNG_1X1 },
      {
        name: 'vector.svg',
        mimeType: 'image/svg+xml',
        buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>window.__xss=2</script></svg>'),
      },
    ])
    await page.getByText('vector.svg', { exact: true }).waitFor()
    await page.locator('textarea').fill('请检查附件与图表')
    await page.getByRole('button', { name: '发送', exact: true }).click()

    // Mermaid 渲染完成，且不含危险标签与全局样式注入
    const diagrams = page.locator('.md-mermaid-diagram svg')
    await diagrams.nth(1).waitFor()
    const labels = await diagrams.locator('.edgeLabel').allTextContents()
    for (const label of ['Yes', 'No', 'Next']) {
      assert.ok(labels.some((text) => text.trim() === label), label)
    }
    const mermaidCheck = await page.evaluate(() => {
      const svg = document.querySelector('.md-mermaid-diagram svg')
      return {
        xss: Boolean(window.__xss),
        badTags: svg.querySelectorAll('script, foreignObject, img, image, iframe').length,
        hasEventAttr: [svg, ...svg.querySelectorAll('*')].some((el) =>
          Array.from(el.attributes).some((attr) => attr.name.toLowerCase().startsWith('on'))
        ),
        bodyBg: getComputedStyle(document.body).backgroundColor,
      }
    })
    assert.equal(mermaidCheck.xss, false)
    assert.equal(mermaidCheck.badTags, 0)
    assert.equal(mermaidCheck.hasEventAttr, false)
    assert.notEqual(mermaidCheck.bodyBg, 'rgb(255, 0, 0)')

    // 恶意 javascript: 搜索来源被过滤，只保留合法来源
    await page.getByText('1 个网页', { exact: true }).click()
    const panel = page.locator('aside[class^="panel-"]')
    await panel.getByText('合法来源', { exact: true }).waitFor()
    assert.equal(await panel.getByText('恶意来源').count(), 0)
    await panel.getByRole('button', { name: '关闭' }).click()
    await panel.waitFor({ state: 'detached' })

    // 鸿蒙端点击图片缩略图打开应用内预览弹窗，按 Escape 关闭
    const thumbBtn = page.getByRole('button', { name: 'photo.png', exact: true })
    await thumbBtn.click()
    const previewDialog = page.getByRole('dialog', { name: 'photo.png' })
    await previewDialog.waitFor()
    await page.keyboard.press('Escape')
    await previewDialog.waitFor({ state: 'detached' })

    // SVG 按普通文件卡片展示，鸿蒙端点击走原生 save-file 而非死链 window.open
    const documentCard = page.getByText('vector.svg', { exact: true })
    const saveError = page.getByText('保存失败，请重新选择位置')
    await page.evaluate(() => { window.saveStatus = 1 })
    await documentCard.click()
    await page.waitForFunction(() => window.savedFiles.length === 1)
    assert.equal(await saveError.count(), 0)
    await page.evaluate(() => { window.saveStatus = -1 })
    await documentCard.click()
    await saveError.waitFor()
    await page.evaluate(() => { window.saveStatus = 0 })
    await documentCard.click()
    await page.getByText('已保存到所选位置').waitFor()
    assert.deepEqual(await page.evaluate(() => window.savedFiles.map((f) => f.name)), [
      'vector.svg', 'vector.svg', 'vector.svg',
    ])
    assert.equal(await page.evaluate(() => Boolean(window.__xss)), false)
    assert.deepEqual(errors, [])
    await context.close()
  }

  // ---------- 3. ZIP 炸弹体积与压缩比拦截 ----------
  {
    const { context, page, errors } = await openPage({
      viewport: { width: 1024, height: 768 },
      isMobile: false,
      deviceType: '2in1',
    })
    await page.getByText('今天想聊什么？', { exact: true }).waitFor()
    // 1) 超过 64 KiB 的超大 manifest.json 压缩包  2) 压缩比 > 100x 的 5 MiB 零字节 ZIP 炸弹
    const hugeManifest = new TextEncoder().encode(' '.repeat(80 * 1024) + '{"version":1}')
    const ratioBomb = new Uint8Array(5 * 1024 * 1024)
    for (const entries of [
      { 'manifest.json': [hugeManifest, { level: 9 }] },
      {
        'manifest.json': [new TextEncoder().encode('{"version":1}'), { level: 0 }],
        'chat_sessions/bomb.json': [ratioBomb, { level: 9 }],
      },
    ]) {
      const zipBuffer = Buffer.from(zipSync(entries))
      await page.getByRole('button', { name: '设置', exact: true }).click()
      const settings = page.getByRole('dialog', { name: '设置' })
      await settings.getByRole('tab', { name: '数据管理' }).click()
      await settings
        .locator('input[type=file]')
        .setInputFiles({ name: 'bomb.zip', mimeType: 'application/zip', buffer: zipBuffer })
      await page
        .getByRole('dialog', { name: '确认导入历史对话？' })
        .getByRole('button', { name: '合并导入' })
        .click()
      await settings.getByText(/文件内容不完整|导入失败/).waitFor()
      await page.keyboard.press('Escape')
      await settings.waitFor({ state: 'hidden' })
    }
    assert.deepEqual(errors, [])
    await context.close()
  }

  // ---------- 4. 垂直缩放不锁死软键盘 + 旋转保持软键盘 ----------
  {
    const { context, page, errors } = await openPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      deviceType: 'phone',
    })
    await page.getByText('今天想聊什么？', { exact: true }).waitFor()
    await page.locator('textarea').focus()
    // 仅垂直缩小窗口（模拟分屏/悬浮窗拖拽），不应锁死 data-soft-keyboard
    await page.setViewportSize({ width: 390, height: 500 })
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    assert.equal(
      await page.evaluate(() => document.body.hasAttribute('data-soft-keyboard')),
      false
    )
    // 真实软键盘弹出（仅 visualViewport.height 缩小，innerHeight 保持 500）
    await page.evaluate(async () => {
      Object.defineProperty(window.visualViewport, 'height', { configurable: true, value: 240 })
      window.visualViewport.dispatchEvent(new Event('resize'))
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    })
    assert.equal(
      await page.evaluate(() => document.body.hasAttribute('data-soft-keyboard')),
      true
    )
    // 旋转窗口同时键盘仍打开（innerHeight=410, visualViewport.height=200），仍应保持 soft-keyboard
    await page.setViewportSize({ width: 740, height: 410 })
    await page.evaluate(async () => {
      Object.defineProperty(window.visualViewport, 'height', { configurable: true, value: 200 })
      window.visualViewport.dispatchEvent(new Event('resize'))
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    })
    assert.equal(
      await page.evaluate(() => document.body.hasAttribute('data-soft-keyboard')),
      true
    )
    assert.deepEqual(errors, [])
    await context.close()
  }

  // ---------- 5. 无 Key 外部文件分享不误提示 + 分享退出无痕 + 2in1 弹窗屏蔽快捷键 ----------
  {
    const { context, page, errors } = await openPage({
      apiKey: '',
      viewport: { width: 1024, height: 768 },
      isMobile: false,
      deviceType: '2in1',
    })
    const settings = page.getByRole('dialog', { name: '设置' })
    await settings.waitFor()
    // 弹窗打开时按 Ctrl+N 不应穿透触发新对话或关闭侧栏
    await page.keyboard.press('Control+b')
    assert.equal(await settings.isVisible(), true)
    await settings.getByRole('button', { name: '关闭', exact: true }).click()
    await settings.waitFor({ state: 'detached' })

    // 无 API Key 时收到仅文件的外部分享：打开设置，不弹出「已填入新对话」
    await page.evaluate((b64) => {
      window.devicePost({
        type: 'share',
        items: [{ kind: 'file', name: 'note.txt', data: b64 }],
        skipped: 0,
      })
    }, Buffer.from('hello').toString('base64'))
    await settings.waitFor()
    await page.waitForTimeout(200)
    assert.equal(await page.getByText('已填入新对话').count(), 0)
    await context.close()
  }

  {
    const { context, page, errors } = await openPage({
      apiKey: 'test-key',
      viewport: { width: 1024, height: 768 },
      isMobile: false,
      deviceType: '2in1',
    })
    await page.getByText('今天想聊什么？', { exact: true }).waitFor()
    const input = page.locator('textarea')
    await input.fill('普通草稿')
    await page.getByRole('button', { name: '无痕对话', exact: true }).click()
    await page.getByText('本对话不保存记录，也不使用或更新记忆。').waitFor()
    await input.fill('private-draft')
    await page
      .locator('input[type=file]')
      .first()
      .setInputFiles({
        name: 'private.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('private'),
      })
    await page.getByText('private.txt').first().waitFor()
    await page.evaluate(() => window.devicePost({ type: 'share', items: [], skipped: 1 }))
    await page.getByText('已跳过 1 项过大或无法读取的内容').waitFor()
    assert.equal(await input.inputValue(), 'private-draft')
    assert.equal(await page.getByRole('button', { name: '退出无痕对话' }).count(), 1)
    await page.getByRole('button', { name: '设置', exact: true }).click()
    const settings = page.getByRole('dialog', { name: '设置' })
    await settings.waitFor()
    // 设置页打开时按 Ctrl+N 不应取消无痕对话或触发新对话
    await page.keyboard.press('Control+n')
    await page.waitForTimeout(100)
    assert.equal(await settings.isVisible(), true)
    assert.equal(await page.getByText('本对话不保存记录，也不使用或更新记忆。').count(), 1)

    // 收到外部文本分享：自动退出无痕、关闭设置页、填入草稿并提示「已填入新对话」
    await page.evaluate(() => {
      window.devicePost({
        type: 'share',
        items: [{ kind: 'text', text: '来自外部分享的段落' }],
        skipped: 0,
      })
    })
    await settings.waitFor({ state: 'detached' })
    await page.getByText('已填入新对话').waitFor()
    assert.equal(await input.inputValue(), '普通草稿\n\n来自外部分享的段落')
    assert.equal(await page.getByText('private.txt').count(), 0)
    await page.getByRole('button', { name: '无痕对话', exact: true }).click()
    assert.equal(await input.inputValue(), 'private-draft')
    await page.getByText('private.txt').first().waitFor()
    await page.getByRole('button', { name: '退出无痕对话' }).click()
    const request = page.waitForRequest(
      (r) => r.method() === 'POST' && r.url().endsWith('/messages')
    )
    await page.getByRole('button', { name: '发送', exact: true }).click()
    const body = (await request).postData()
    assert.match(body, /普通草稿/)
    assert.doesNotMatch(body, /private-draft|file-1/)
    await page.getByText('收到', { exact: true }).first().waitFor()
    const saved = await page.evaluate(async () => {
      const read = (request) =>
        new Promise((resolve, reject) => {
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })
      const db = await read(indexedDB.open('chat-demo'))
      const tx = db.transaction(['sessions', 'files'])
      const sessions = read(tx.objectStore('sessions').getAll())
      const files = read(tx.objectStore('files').count())
      db.close()
      return { sessions: JSON.stringify(await sessions), files: await files }
    })
    assert.match(saved.sessions, /普通草稿/)
    assert.doesNotMatch(saved.sessions, /private-draft|private.txt/)
    assert.equal(saved.files, 0)
    assert.equal(await page.getByText('本对话不保存记录，也不使用或更新记忆。').count(), 0)
    assert.deepEqual(errors, [])
    await context.close()
  }

  console.log('PASS high-severity security and stability regressions')
} finally {
  await browser.close()
}

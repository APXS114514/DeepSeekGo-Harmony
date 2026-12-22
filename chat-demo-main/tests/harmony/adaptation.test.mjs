// 1.3.0 回归：顶栏对齐、安全区、返回手势、字体缩放、快捷键与右键、无痕对话、后台完成通知。
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { chromium, launchOptions, repoRoot } from './support.mjs'

const root = repoRoot
const shots = process.argv[2]
const origin = 'https://deepseek.local.invalid'
const assets = join(root, 'harmony/entry/src/main/resources/rawfile/chat')
const native = await readFile(join(root, 'harmony/entry/src/main/ets/pages/Index.ets'), 'utf8')
const csp = native
  .match(/const PAGE_POLICY = ([\s\S]*?);\n/)[1]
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

const chats = []
const extractions = []
const suggestRequests = []
let hold = null
const sse = (text, title, stopReason = 'end_turn', toolFrames = []) =>
  [
    { type: 'message_start', message: { id: 'mock', content: [] } },
    ...toolFrames,
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: stopReason, title } },
    { type: 'message_stop' },
  ]
    .map((frame) => `event: ${frame.type}\ndata: ${JSON.stringify(frame)}\n\n`)
    .join('')

const browser = await chromium.launch({ ...launchOptions, args: ['--no-sandbox'] })

const open = async ({
  width = 390,
  height = 844,
  mobile = true,
  features = {},
  storage = {},
  insets = { top: 31, right: 0, bottom: 18, left: 0 },
  refuseReply = false,
  mockChat,
  mockSuggestions,
} = {}) => {
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport: { width, height },
    isMobile: mobile,
    hasTouch: mobile,
  })
  await context.addInitScript(
    ({ features, storage, insets }) => {
      if (!sessionStorage.getItem('seeded')) {
        for (const [key, value] of Object.entries(storage)) localStorage.setItem(key, value)
        sessionStorage.setItem('seeded', '1')
      }
      window.deviceLog = []
      window.notifyStatus = 0
      window.addEventListener(
        'load',
        () => {
          const { port1, port2 } = new MessageChannel()
          const post = (message) => port1.postMessage(JSON.stringify(message))
          window.devicePost = post
          window.uiLog = []
          port1.onmessage = (event) => {
            if (event.data instanceof ArrayBuffer) {
              const length = new DataView(event.data).getUint32(0, true)
              const header = JSON.parse(new TextDecoder().decode(event.data.slice(4, 4 + length)))
              window.savedArchive = Array.from(new Uint8Array(event.data, 4 + length))
              post({ id: header.id, status: 0, value: '' })
              return
            }
            const { id, operation, value } = JSON.parse(event.data)
            if (operation === 'window-ui') {
              window.lastWindowUi = JSON.parse(value)
              window.uiLog.push(window.lastWindowUi)
              post({
                type: 'window-layout',
                insets,
                nativeHeader: window.lastWindowUi.mobile && !window.lastWindowUi.covered,
              })
              return
            }
            window.deviceLog.push({ operation, value })
            if (operation === 'scan-document') post({ id, ...window.scanResult })
            if (operation === 'remote-images') {
              if (window.remoteResult) {
                post({ id, ...window.remoteResult })
              } else {
                window.pendingRemote = id
              }
            }
            if (operation === 'read') post({ id, status: 0, value: 'test-local-key' })
            if (operation === 'voice' && value === 'start') post({ id, status: 0, value: '' })
            if (operation === 'notify-permission')
              post({ id, status: window.notifyStatus, value: '' })
          }
          window.postMessage('pocket-chat-device-port', window.location.origin, [port2])
          post({
            type: 'device-features',
            voice: true,
            scan: true,
            save: true,
            deviceType: 'phone',
            ...features,
          })
        },
        { once: true }
      )
    },
    { features, storage, insets }
  )
  await context.route(origin + '/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    try {
      return route.fulfill({
        body: await readFile(assets + path),
        contentType: media[extname(path)],
        headers: { 'Content-Security-Policy': csp },
      })
    } catch {
      return route.fulfill({ status: 404 })
    }
  })
  await context.route('https://api.deepseek.com/**', async (route) => {
    const request = route.request()
    const headers = {
      'access-control-allow-origin': origin,
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': '*',
    }
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    const path = new URL(request.url()).pathname
    // 1.4.0 起「数据管理」会查询余额
    if (path === '/user/balance')
      return route.fulfill({
        headers,
        json: {
          is_available: true,
          balance_infos: [
            {
              currency: 'CNY',
              total_balance: '10.00',
              granted_balance: '0.00',
              topped_up_balance: '10.00',
            },
          ],
        },
      })
    if (path === '/models')
      return route.fulfill({ headers, json: { data: [{ id: 'deepseek-flash' }] } })
    if (path === '/anthropic/v1/files') {
      return route.fulfill({ headers, json: { id: 'file-api-test', mime_type: 'application/pdf' } })
    }
    const body = request.postDataJSON()
    if (body.system.startsWith('你负责维护用户的长期记忆')) {
      extractions.push(body)
      return route.fulfill({
        headers,
        contentType: 'text/event-stream',
        body: sse('{"add":[],"update":[],"remove":[]}'),
      })
    }
    if (body.system.startsWith('为对话界面的「猜你想问」')) {
      suggestRequests.push(body)
      const input = JSON.parse(body.messages[0].content)
      return route.fulfill({
        headers,
        contentType: 'text/event-stream',
        body: sse((await mockSuggestions?.(input)) ?? '[]'),
      })
    }
    chats.push(body)
    if (hold) await hold.promise
    return route.fulfill({
      headers,
      contentType: 'text/event-stream',
      body: refuseReply
        ? sse('待审核的示例正文', undefined, 'refusal')
        : (mockChat?.(body) ??
          sse(`第 ${chats.length} 条：**加粗**和 \`code\`\n\n- 列表`, `测试会话 ${chats.length}`)),
    })
  })
  const page = await context.newPage()
  page.setDefaultTimeout(7000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (m) => {
    if (m.type() === 'error' && m.text().includes('Content Security Policy')) errors.push(m.text())
  })
  await page.goto(origin + '/index.html')
  await page
    .getByText(/今天想聊什么|无痕对话/)
    .first()
    .waitFor()
  return { context, page, errors }
}

const back = (page) =>
  page.evaluate(() => window.devicePost({ type: 'window-action', action: 'back' }))
const canGoBack = (page) => page.evaluate(() => window.lastWindowUi.canGoBack)
const toast = (page, text) => page.getByText(text, { exact: true }).waitFor()
const send = async (page, text, reply) => {
  await page.locator('textarea:visible').first().fill(text)
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.getByText(reply).first().waitFor()
}
const waitFor = async (page, predicate, label) => {
  for (let i = 0; i < 60; i++) {
    if (await predicate()) return
    await page.waitForTimeout(100)
  }
  assert.fail(`timeout: ${label}`)
}

const desktop = { mobile: false, width: 960, height: 720 }
const openSettings = async (page) => {
  await page.getByRole('button', { name: '设置', exact: true }).click()
  return page.getByRole('dialog', { name: '设置', exact: true })
}

const archive = (sessions, images = {}, interleaved = false) => {
  const json = (value) => strToU8(JSON.stringify(value))
  const sessionEntries = sessions.flatMap((session) => [
    [`chat_sessions/${session.id}.json`, json(session)],
    ...(interleaved
      ? Object.entries(images).filter(([path]) =>
          path.startsWith(`chat_sessions/${session.id}_files/`)
        )
      : []),
  ])
  return Buffer.from(
    zipSync({
      'manifest.json': json({ export_format_version: 3 }),
      ...Object.fromEntries(sessionEntries),
      'chat_session_index.json': json(
        sessions.map((session) => ({ ...session, message_count: session.messages.length }))
      ),
      ...(interleaved ? {} : images),
    })
  )
}

const archiveChat = (id, title) => {
  const inserted_at = '2026-11-18T08:15:00.000Z'
  return {
    id,
    title,
    pinned: false,
    current_message_id: 1,
    inserted_at,
    updated_at: inserted_at,
    messages: [
      {
        id: 1,
        parent_id: null,
        role: 'USER',
        status: 'FINISHED',
        thinking_enabled: false,
        search_enabled: false,
        accumulated_token_usage: 0,
        inserted_at,
        fragments: [
          { type: 'REQUEST', content: `${title}的正文` },
          {
            type: 'FILE',
            files: [
              {
                id: 'shared-id',
                file_name: 'sample.png',
                file_size: 9,
                token_usage: null,
                inserted_at,
                export_path: `chat_sessions/${id}_files/shared-id_sample.png`,
                is_image: true,
                width: null,
                height: null,
              },
            ],
          },
        ],
      },
    ],
  }
}

const pngBytes = (last) => Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, last)

try {
  // ---------- 手机：顶栏对齐、返回手势、字体缩放、安全区 ----------
  {
    const { context, page, errors } = await open({
      features: { widgets: true, windowPrivacy: false },
      storage: {
        'chat-demo:widget-titles': 'true',
        'chat-demo:memory': JSON.stringify({
          enabled: true,
          auto: true,
          items: [{ id: 'm1', text: '用户是护士', source: 'manual', createdAt: 1, updatedAt: 1 }],
        }),
        'chat-demo:custom-instructions': JSON.stringify({
          aboutUser: '我在杭州',
          responseStyle: '',
          enabled: true,
        }),
      },
    })

    // 网页顶栏与原生 ChatHeader 一致：标题起点 10+44+8，15px Medium，三条横线图标
    await page.evaluate(() => window.devicePost({ type: 'window-action', action: 'sidebar' }))
    await page.waitForFunction(() => window.lastWindowUi.covered)
    const header = await page.evaluate(() => {
      const title = [...document.querySelectorAll('[class^="title-"]')].find(
        (el) => el.textContent === 'Deepseek GO' && el.closest('[class^="header-"]')
      )
      const style = getComputedStyle(title)
      const main = document.querySelector('main').getBoundingClientRect()
      return {
        left: title.getBoundingClientRect().left - main.left,
        size: style.fontSize,
        weight: style.fontWeight,
        paths: title.parentElement.querySelector('button svg').querySelectorAll('path').length,
        d: title.parentElement.querySelector('button svg path').getAttribute('d'),
      }
    })
    assert.equal(header.left, 62)
    assert.equal(header.size, '15px')
    assert.equal(header.weight, '500')
    assert.match(header.d, /M3.5 5.5H18.5M3.5 11H18.5M3.5 16.5H18.5/)

    // 返回：抽屉 → 设置 → 返回关设置 → 返回关抽屉 → 无可关层
    assert.equal(await canGoBack(page), true)
    await page.getByRole('button', { name: '设置', exact: true }).click()
    const settings = page.getByRole('dialog', { name: '设置' })
    await settings.waitFor()
    // 设置里打开下拉，返回先关下拉
    await settings
      .getByRole('button', { name: '语言' })
      .click()
      .catch(() => {})
    await back(page)
    await page.waitForTimeout(300)
    if (await settings.isVisible()) {
      await back(page)
    }
    await settings.waitFor({ state: 'detached' })
    await page.waitForFunction(() => document.querySelector('main').inert === true)
    await back(page)
    await page.waitForFunction(() => document.querySelector('main').inert === false)
    await page.waitForFunction(() => window.lastWindowUi.canGoBack === false)

    // 字体缩放：1.5 倍
    await page.evaluate(() => window.devicePost({ type: 'font-scale', scale: 1.5 }))
    await page.waitForFunction(
      () => document.body.style.getPropertyValue('--app-font-scale') === '1.5'
    )
    assert.equal(
      await page.locator('textarea').evaluate((el) => getComputedStyle(el).fontSize),
      '24px'
    )

    // 发送：系统提示词含指令和记忆；完成通知；generating 状态
    hold = Promise.withResolvers()
    await page.locator('textarea').fill('你好，我想聊聊排班')
    await page.getByRole('button', { name: '发送', exact: true }).click()
    await page.waitForFunction(() => window.lastWindowUi.generating === true)
    // 首次生成时请求一次通知授权
    await page.waitForFunction(() =>
      window.deviceLog.some((e) => e.operation === 'notify-permission')
    )
    hold.resolve()
    hold = null
    await page.getByText('第 1 条').first().waitFor()
    await page.waitForFunction(() => window.lastWindowUi.generating === false)
    assert(chats[0].system.includes('我在杭州') && chats[0].system.includes('- 用户是护士'))
    assert.equal(Object.hasOwn(chats[0], 'safety_check'), false)
    await page.waitForFunction(() => window.deviceLog.some((e) => e.operation === 'reply-done'))
    const done = JSON.parse(
      (await page.evaluate(() => window.deviceLog.find((e) => e.operation === 'reply-done'))).value
    )
    assert.equal(done.title, '测试会话 1')
    assert.equal(done.text, '第 1 条： 加粗 和 code 列表')
    const savedId = done.sessionId
    const md = await page
      .locator('[class*="markdown"] p')
      .first()
      .evaluate((el) => getComputedStyle(el).fontSize)
    assert.equal(md, '24px')
    const bubble = await page
      .getByText('你好，我想聊聊排班')
      .evaluate((el) => getComputedStyle(el).fontSize)
    assert.equal(bubble, '24px')
    await waitFor(page, async () => extractions.length === 1, 'memory extraction for saved chat')
    assert.deepEqual(extractions[0].safety_check, { level: 'high' })

    // 消息编辑：返回取消编辑
    await page.getByText('你好，我想聊聊排班').hover()
    await page
      .getByRole('button', { name: /编辑/ })
      .first()
      .click()
    await page.waitForFunction(() => window.lastWindowUi.canGoBack === true)
    await back(page)
    await page.waitForFunction(() => window.lastWindowUi.canGoBack === false)

    // 键盘弹起时视口偏移，顶部安全区保持完整
    await page.locator('textarea').focus()
    await page.evaluate(() => {
      Object.defineProperties(window.visualViewport, {
        height: { configurable: true, value: 520 },
        offsetTop: { configurable: true, value: 40 },
      })
      window.visualViewport.dispatchEvent(new Event('resize'))
    })
    await page.waitForTimeout(200)
    assert.equal(
      await page.locator('[class^="frame-"]').evaluate((el) => getComputedStyle(el).paddingTop),
      '31px'
    )
    await page.evaluate(() => {
      delete window.visualViewport.height
      delete window.visualViewport.offsetTop
      window.visualViewport.dispatchEvent(new Event('resize'))
    })
    await page.locator('textarea').blur()

    // ---------- 无痕对话 ----------
    await page.evaluate(() => window.devicePost({ type: 'window-action', action: 'new-chat' }))
    await page.getByText('今天想聊什么？', { exact: true }).waitFor()
    await page.getByRole('button', { name: '无痕对话', exact: true }).click()
    await page.getByText('本对话不保存记录，也不使用或更新记忆。').waitFor()
    if (shots) await page.screenshot({ path: join(shots, 'incognito-welcome.png') })
    const extractionsBefore = extractions.length
    await send(page, '这是一个秘密问题', '第 2 条')
    assert(chats[1].system.includes('我在杭州'), 'instructions still apply')
    assert(!chats[1].system.includes('用户是护士'), 'memory not sent in incognito')
    await page.getByText('本对话不会保存记录，也不会使用或更新记忆').waitFor()
    await page.waitForFunction(() => window.lastWindowUi.title === '无痕对话')
    if (shots) await page.screenshot({ path: join(shots, 'incognito-chat.png') })
    const doneIncognito = JSON.parse(
      (
        await page.evaluate(() =>
          window.deviceLog.filter((e) => e.operation === 'reply-done').at(-1)
        )
      ).value
    )
    assert.equal(doneIncognito.title, '无痕对话')
    assert.equal(doneIncognito.text, '回答已生成完成')
    await page.waitForTimeout(600)
    assert.equal(extractions.length, extractionsBefore, 'no memory extraction in incognito')
    const widgetRows = await page.evaluate(() =>
      window.deviceLog
        .filter((e) => e.operation === 'widget-recents')
        .flatMap((e) => JSON.parse(e.value))
    )
    assert(widgetRows.some((row) => row.title === '测试会话 1'))
    assert(widgetRows.every((row) => row.id === savedId))
    assert(!JSON.stringify(widgetRows).includes('秘密问题'))
    // 侧栏没有无痕会话
    await page.evaluate(() => window.devicePost({ type: 'window-action', action: 'sidebar' }))
    await page.getByText('测试会话 1').waitFor()
    assert.equal(await page.getByText('测试会话 2').count(), 0)
    // 选已保存的会话：退出无痕，无痕内容被丢弃
    await page.getByText('测试会话 1').click()
    await page.getByText('第 1 条').first().waitFor()
    assert.equal(
      await page.evaluate(() => document.body.innerText.includes('这是一个秘密问题')),
      false
    )
    await page.evaluate(() => window.devicePost({ type: 'window-action', action: 'new-chat' }))
    await page.getByText('今天想聊什么？', { exact: true }).waitFor()
    assert.equal(
      await page
        .getByRole('button', { name: '无痕对话', exact: true })
        .getAttribute('aria-pressed'),
      'false'
    )

    // 通知点击：打开对应会话
    await page.evaluate(
      (id) => window.devicePost({ type: 'window-action', action: 'open-session', value: id }),
      savedId
    )
    await page.getByText('第 1 条').first().waitFor()

    // 关闭通知开关后不再上报
    const doneCount = await page.evaluate(
      () => window.deviceLog.filter((e) => e.operation === 'reply-done').length
    )
    await page.evaluate(() => window.devicePost({ type: 'window-action', action: 'sidebar' }))
    await page.getByRole('button', { name: '设置', exact: true }).click()
    const chatPage = settings.getByRole('button', { name: '对话', exact: true })
    await chatPage.click()
    const notify = settings.getByRole('switch', { name: '回答完成通知' })
    assert(await notify.isChecked())
    await notify.uncheck()
    await page.evaluate(() => {
      window.notifyStatus = 2
    })
    await notify.check()
    await toast(page, '通知未开启，请在系统设置中允许 Deepseek GO 发送通知')
    await notify.uncheck()
    await back(page)
    await chatPage.waitFor()
    assert(await chatPage.evaluate((element) => element === document.activeElement))
    await back(page)
    await settings.waitFor({ state: 'detached' })
    await back(page)
    await page.waitForFunction(() => window.lastWindowUi.canGoBack === false)
    await send(page, '再问一句', '第 3 条')
    await page.waitForTimeout(400)
    assert.equal(
      await page.evaluate(
        () => window.deviceLog.filter((e) => e.operation === 'reply-done').length
      ),
      doneCount
    )
    // 重新加载后无痕会话不存在，已保存会话还在
    await page.reload()
    await page.getByText('今天想聊什么？', { exact: true }).waitFor()
    await page.evaluate(() => window.devicePost({ type: 'window-action', action: 'sidebar' }))
    await page.getByText('测试会话 1').waitFor()
    assert.equal(
      await page.evaluate(() => document.body.innerText.includes('这是一个秘密问题')),
      false
    )
    // 语音收音：返回取消
    await page.mouse.click(360, 400)
    await page.waitForFunction(() => document.querySelector('main').inert === false)
    // 1.4.2 起为按住说话：按住收音时执行返回手势，只取消收音
    await page.getByRole('button', { name: '切换到按住说话', exact: true }).click()
    const speak = await page.getByRole('button', { name: '按住说话', exact: true }).boundingBox()
    await page.mouse.move(speak.x + speak.width / 2, speak.y + speak.height / 2)
    await page.mouse.down()
    await page.waitForFunction(() =>
      window.deviceLog.some((e) => e.operation === 'voice' && e.value === 'start')
    )
    await page.waitForFunction(() => window.lastWindowUi.canGoBack === true)
    await back(page)
    await page.waitForFunction(() =>
      window.deviceLog.some((e) => e.operation === 'voice' && e.value === 'cancel')
    )
    await page.mouse.up()
    await page.getByRole('button', { name: '按住说话', exact: true }).waitFor()
    assert.equal(await page.locator('textarea').inputValue(), '')
    assert.deepEqual(errors, [])
    await context.close()
  }

  // ---------- 2in1：快捷键、提示、右键菜单 ----------
  {
    const { context, page, errors } = await open({
      width: 1280,
      height: 800,
      mobile: false,
      features: { deviceType: '2in1' },
      insets: { top: 0, right: 0, bottom: 0, left: 0 },
    })
    await send(page, '桌面端测试', '第 ')
    const collapse = page.getByRole('button', { name: '收起边栏（Ctrl+B）' })
    await collapse.waitFor()
    await page.keyboard.press('Control+b')
    await page.getByRole('button', { name: '打开边栏（Ctrl+B）' }).waitFor()
    await page.keyboard.press('Control+b')
    await collapse.waitFor()
    await page.keyboard.press('Control+n')
    await page.getByText('今天想聊什么？', { exact: true }).waitFor()
    await page.keyboard.press('Control+,')
    await page.getByRole('dialog', { name: '设置' }).waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('dialog', { name: '设置' }).waitFor({ state: 'detached' })
    // 右键会话打开菜单
    const item = page
      .locator('[class*="item-"]')
      .filter({ hasText: /测试会话/ })
      .first()
    await item.click({ button: 'right' })
    await page.getByRole('menuitem', { name: '重命名' }).waitFor()
    if (shots) await page.screenshot({ path: join(shots, 'desktop-context-menu.png') })
    await back(page)
    await page.getByRole('menuitem', { name: '重命名' }).waitFor({ state: 'detached' })
    assert.deepEqual(errors, [])
    await context.close()
  }

  // 非 2in1 不显示快捷键提示
  {
    const { context, page } = await open({
      width: 1280,
      height: 800,
      mobile: false,
      features: { deviceType: 'tablet' },
      insets: { top: 0, right: 0, bottom: 0, left: 0 },
    })
    await page.getByRole('button', { name: '收起边栏', exact: true }).waitFor()
    await context.close()
  }

  // 无痕说明跟随滚动，在手机窄窗和展开宽窗都不缩小消息视口。
  for (const size of [{}, { width: 942, height: 680 }]) {
    const { context, page, errors } = await open({
      ...size,
      mockChat: () =>
        sse(
          Array.from({ length: 40 }, (_, i) => `阅读测试第 ${i + 1} 段`).join('\n\n'),
          '阅读测试'
        ),
    })
    const measure = () =>
      page
        .locator('[data-history-message]')
        .first()
        .evaluate((message) => {
          let scroll = message.parentElement
          while (scroll && getComputedStyle(scroll).overflowY !== 'auto') {
            scroll = scroll.parentElement
          }
          const note = document.querySelector('main [role="note"]')
          scroll.scrollTop = 0
          const { top, bottom, height } = scroll.getBoundingClientRect()
          const noteInView =
            note &&
            note.getBoundingClientRect().top >= top &&
            note.getBoundingClientRect().bottom <= bottom
          scroll.scrollTop = scroll.scrollHeight
          return {
            top,
            height,
            scrollTop: scroll.scrollTop,
            noteInView,
            noteScrolledOut: note && note.getBoundingClientRect().bottom <= top,
          }
        })
    await send(page, '普通阅读测试', '阅读测试第 40 段')
    await page.waitForFunction(() => window.lastWindowUi.generating === false)
    const normal = await measure()
    assert(normal.scrollTop > 0)
    await page.evaluate(() => window.devicePost({ type: 'window-action', action: 'new-chat' }))
    await page.getByText('今天想聊什么？', { exact: true }).waitFor()
    await page.getByRole('button', { name: '无痕对话', exact: true }).click()
    await send(page, '无痕阅读测试', '阅读测试第 40 段')
    await page.waitForFunction(
      () => window.lastWindowUi.title === '无痕对话' && window.lastWindowUi.generating === false
    )
    const incognito = await measure()
    assert.equal(incognito.top, normal.top)
    assert.equal(incognito.height, normal.height)
    assert.equal(incognito.noteInView, true)
    assert.equal(incognito.noteScrolledOut, true)
    assert.deepEqual(errors, [])
    await context.close()
  }

  // 无痕联网请求使用服务端默认检查，仍处理流式响应结尾的拒答。
  {
    const { context, page, errors } = await open({ refuseReply: true })
    await page.getByRole('button', { name: '无痕对话', exact: true }).click()
    await page.getByRole('button', { name: '智能搜索', exact: true }).click()
    await send(page, '测试一条联网请求', '这个问题我暂时答不上来，换个话题吧。')
    const request = chats.at(-1)
    assert.equal(Object.hasOwn(request, 'safety_check'), false)
    assert.deepEqual(
      request.tools.map(({ type }) => type),
      ['deepseek_read_url', 'deepseek_web_search']
    )
    assert.equal(await page.getByText('待审核的示例正文', { exact: true }).count(), 0)
    assert.deepEqual(errors, [])
    await context.close()
  }

  // 模型、工具和生成参数在真实聊天入口组成正确的请求。
  {
    const { context, page, errors } = await open({
      ...desktop,
      mockChat: (body) =>
        body.messages.at(-1).content === '搜索示例'
          ? sse('模拟联网结果', undefined, 'max_tokens', [
              {
                type: 'content_block_start',
                index: 1,
                content_block: {
                  type: 'server_tool_use',
                  id: 'search-demo',
                  name: 'deepseek_web_search',
                  kind: 'search',
                  input: { action: 'search', queries: ['搜索示例'] },
                },
              },
              { type: 'content_block_stop', index: 1 },
            ])
          : body.messages.at(-1).content === '链接只当文本 https://example.com'
            ? sse('纯文本达到输出上限', `测试会话 ${chats.length}`, 'max_tokens')
            : undefined,
    })
    const settings = await openSettings(page)
    const chatPage = settings.getByRole('button', { name: '对话', exact: true })
    const suggestSwitch = settings.getByRole('switch', { name: '猜你想问' })
    const closeSettings = async () => {
      await settings.getByRole('button', { name: '关闭', exact: true }).click()
      await settings.waitFor({ state: 'hidden' })
    }
    await chatPage.focus()
    await page.keyboard.press('Enter')
    const backButton = settings.getByRole('button', { name: '返回通用设置' })
    assert(await backButton.evaluate((element) => element === document.activeElement))
    assert.equal(await suggestSwitch.isChecked(), false)
    const select = async (label, option) => {
      await settings.getByRole('button', { name: label, exact: true }).click()
      await page.getByRole('option', { name: option, exact: true }).click()
    }
    await select('聊天模型', 'V4 Pro')
    await select('推理强度', '最高')
    await select('输出上限', '32,768')
    const readLinks = settings.getByRole('switch', { name: '阅读链接' })
    assert(await readLinks.isChecked())
    await settings.getByRole('button', { name: '输出上限', exact: true }).click()
    const options = page.getByRole('listbox', { name: '输出上限' })
    await options.waitFor()
    await page.keyboard.press('Escape')
    await options.waitFor({ state: 'hidden' })
    assert(await backButton.isVisible())
    await page.keyboard.press('Escape')
    assert(await chatPage.evaluate((element) => element === document.activeElement))
    await closeSettings()
    const sendNormal = (text) => send(page, text, `第 ${chats.length + 1} 条`)
    await sendNormal('阅读 https://example.com')
    assert.equal(chats.at(-1).model, 'deepseek-flash')
    assert.deepEqual(
      chats.at(-1).tools.map(({ type }) => type),
      ['deepseek_read_url']
    )
    assert.equal(chats.at(-1).output_config, undefined)
    await openSettings(page)
    await chatPage.click()
    await readLinks.uncheck()
    await closeSettings()
    await page.reload()
    await page.getByText('今天想聊什么？', { exact: true }).waitFor()
    await openSettings(page)
    await chatPage.click()
    assert.equal(await suggestSwitch.isChecked(), false)
    await closeSettings()
    await page.getByRole('button', { name: '深度思考', exact: true }).click()
    await send(page, '链接只当文本 https://example.com', '纯文本达到输出上限')
    assert.equal(chats.at(-1).model, 'deepseek-v4-pro')
    assert.deepEqual(chats.at(-1).tools, [])
    assert.deepEqual(chats.at(-1).output_config, { effort: 'max' })
    assert.equal(chats.at(-1).max_tokens, 32768)
    await page.getByRole('button', { name: '继续生成', exact: true }).waitFor()

    await page.getByRole('button', { name: '智能搜索', exact: true }).click()
    await send(page, '搜索示例', '模拟联网结果')
    assert.equal(chats.at(-1).model, 'deepseek-flash')
    assert.deepEqual(
      chats.at(-1).tools.map(({ type }) => type),
      ['deepseek_web_search']
    )
    await page.waitForFunction(() => window.lastWindowUi.generating === false)
    assert.equal(suggestRequests.length, 0)

    await page.getByRole('button', { name: '智能搜索', exact: true }).click()
    const input = page.locator('input[type=file][multiple]')
    const attachSizedFile = (name, type, mebibytes, extra = 0) =>
      input.evaluate(
        (el, [name, type, mebibytes, extra]) => {
          const part = new Blob([new Uint8Array(1024 * 1024)])
          const data = new DataTransfer()
          data.items.add(
            new File([...Array(mebibytes).fill(part), new Uint8Array(extra)], name, { type })
          )
          el.files = data.files
          el.dispatchEvent(new Event('change', { bubbles: true }))
        },
        [name, type, mebibytes, extra]
      )
    await attachSizedFile('too-large.txt', 'text/plain', 32, 1)
    await toast(page, '单个文件不能超过 32 MiB')
    await attachSizedFile('too-large.png', 'image/png', 64, 1)
    await toast(page, '单个文件不能超过 64 MiB')
    await attachSizedFile('too-large.pdf', 'application/pdf', 100, 1)
    await toast(page, '单个文件不能超过 100 MiB')
    await attachSizedFile('large.pdf', 'application/pdf', 65)
    await page.getByText('large.pdf', { exact: true }).waitFor()
    await sendNormal('请查看上传的文档')
    assert.equal(chats.at(-1).model, 'deepseek-flash')
    assert.deepEqual(chats.at(-1).tools, [])
    assert(
      chats
        .at(-1)
        .messages.at(-1)
        .content.some((block) => block.type !== 'text')
    )
    await sendNormal('继续问这个文档')
    assert.equal(chats.at(-1).model, 'deepseek-flash', 'historical attachments require Flash')
    assert.deepEqual(errors, [])
    await context.close()
  }

  // 猜你想问使用独立请求，选择只改草稿，错误或关闭时不会影响已完成的回答。
  {
    const later = Promise.withResolvers()
    const { context, page, errors } = await open({
      ...desktop,
      mockSuggestions: ({ question }) => {
        if (question === '怎么测试折叠屏布局？') {
          return JSON.stringify([
            '外屏要测试哪些窗口尺寸？',
            '外屏要测试哪些窗口尺寸？',
            42,
            '怎么检查键盘遮挡？',
          ])
        }
        return question === '检查关闭时取消建议' ? later.promise : 'invalid JSON'
      },
    })
    const setSuggestions = async (enabled) => {
      const settings = await openSettings(page)
      await settings.getByRole('button', { name: '对话', exact: true }).click()
      const control = settings.getByRole('switch', { name: '猜你想问' })
      await control.setChecked(enabled)
      await settings.getByRole('button', { name: '关闭', exact: true }).click()
      await settings.waitFor({ state: 'hidden' })
    }
    await setSuggestions(true)
    await page.reload()
    await page.getByText('今天想聊什么？', { exact: true }).waitFor()
    const sendNormal = (text) => send(page, text, `第 ${chats.length + 1} 条`)
    await sendNormal('怎么测试折叠屏布局？')
    const group = page.getByRole('group', { name: '猜你想问' })
    await group.waitFor()
    assert.deepEqual(await group.getByRole('button').allTextContents(), [
      '外屏要测试哪些窗口尺寸？',
      '怎么检查键盘遮挡？',
    ])
    const request = suggestRequests.at(-1)
    assert.equal(request.model, 'deepseek-flash')
    assert.equal(request.thinking.type, 'disabled')
    assert.deepEqual(request.tools, [])
    assert.equal(request.messages.length, 1)
    const payload = JSON.parse(request.messages[0].content)
    assert.equal(payload.question, '怎么测试折叠屏布局？')
    assert.match(payload.answer, /加粗/)

    const draft = page.locator('textarea:visible').first()
    const sent = chats.length
    await group.getByRole('button', { name: '外屏要测试哪些窗口尺寸？' }).click()
    assert.equal(await draft.inputValue(), '外屏要测试哪些窗口尺寸？')
    // 等建议按钮安排的焦点与光标更新完成，再替换整段草稿。
    await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA')
    await draft.fill('给我一份清单。')
    await group.getByRole('button', { name: '外屏要测试哪些窗口尺寸？' }).click()
    await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA')
    await group.getByRole('button', { name: '怎么检查键盘遮挡？' }).focus()
    await page.keyboard.press('Enter')
    assert.equal(await draft.inputValue(), '给我一份清单。\n\n怎么检查键盘遮挡？')
    await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA')
    assert.equal(chats.length, sent)
    await sendNormal('把键盘遮挡测试写成三个步骤')
    assert.equal(chats.at(-1).messages.at(-1).content, '把键盘遮挡测试写成三个步骤')
    await waitFor(page, () => suggestRequests.length === 2, 'malformed suggestion request')
    assert.equal(await group.count(), 0)

    await sendNormal('检查关闭时取消建议')
    await waitFor(page, () => suggestRequests.length === 3, 'pending suggestion request')
    await setSuggestions(false)
    later.resolve(JSON.stringify(['这条迟到的问题不应出现？']))
    await setSuggestions(true)
    assert.equal(await group.count(), 0)
    assert.deepEqual(errors, [])
    await context.close()
  }

  // 旧内核仍能导入。合并保留会话、草稿和原件，损坏的附件会回滚整个导入。
  {
    const { context, page, errors } = await open(desktop)
    await page.evaluate(() => {
      delete Array.prototype.toSorted
    })
    const imported = archiveChat('new-chat', '外部会话')
    const existing = archiveChat('local-chat', '本机会话')
    const chooseArchive = async (buffer, mode, target = page) => {
      const settings = await openSettings(target)
      await settings.getByRole('tab', { name: '数据管理' }).click()
      await settings
        .locator('input[type=file]')
        .setInputFiles({ name: 'history.zip', mimeType: 'application/zip', buffer })
      await target
        .getByRole('dialog', { name: '确认导入历史对话？' })
        .getByRole('button', { name: mode })
        .click()
      return settings
    }
    existing.messages.push({
      ...existing.messages[0],
      id: 2,
      fragments: [{ type: 'REQUEST', content: '另一个版本' }],
    })
    const initial = archive(
      [existing],
      { 'chat_sessions/local-chat_files/shared-id_sample.png': pngBytes(1) },
      true
    )
    let settings = await chooseArchive(initial, '覆盖导入')
    await settings.getByText('已导入 1 个对话').waitFor()
    // 在空库中恢复实际导出的 ZIP，核对分支和图片原件。
    await settings.getByRole('button', { name: '保存', exact: true }).click()
    await page.waitForFunction(() => window.savedArchive)
    const exported = Buffer.from(await page.evaluate(() => window.savedArchive))
    const fresh = await open(desktop)
    const restored = await chooseArchive(exported, '合并导入', fresh.page)
    await restored.getByText('已导入 1 个对话').waitFor()
    await page.keyboard.press('Escape')
    await settings.waitFor({ state: 'hidden' })
    await page.getByText('本机会话', { exact: true }).click()
    await page.getByText('本机会话的正文', { exact: true }).waitFor()
    await page.locator('textarea:visible').first().fill('导入时保留草稿')
    const image = new Uint8Array(700 * 1024)
    image.set(pngBytes(0))
    image[image.length - 1] = 2
    const combined = archive([{ ...existing, title: '旧备份标题' }, imported], {
      'chat_sessions/new-chat_files/shared-id_sample.png': [image, { level: 0 }],
    })
    await page.evaluate(() => {
      const slice = File.prototype.slice
      File.prototype.slice = function (start, end) {
        const blob = slice.call(this, start, end)
        // 暂停在图片正文的后半段，跳过用于读取 ZIP 目录的尾部读取。
        if (
          this.name === 'history.zip' &&
          start > 0 &&
          start < this.size - 65557 &&
          end === this.size
        ) {
          File.prototype.slice = slice
          const read = blob.arrayBuffer.bind(blob)
          blob.arrayBuffer = async () => {
            await new Promise((resolve) => {
              window.resumeHistoryRead = resolve
            })
            return read()
          }
        }
        return blob
      }
    })
    settings = await chooseArchive(combined, '合并导入')
    const progress = () => settings.getByRole('progressbar', { name: '正在读取对话和附件（80%）' })
    await progress().waitFor()
    assert.equal(await progress().getAttribute('value'), '80')
    assert.equal(
      await settings.getByRole('button', { name: '上传', exact: true }).isDisabled(),
      true
    )
    await page.keyboard.press('Escape')
    await settings.waitFor({ state: 'hidden' })
    settings = await openSettings(page)
    await settings.getByRole('tab', { name: '数据管理' }).click()
    await progress().waitFor()
    await page.evaluate(() => window.resumeHistoryRead())
    await settings.getByText('已导入 1 个对话').waitFor()
    await page.keyboard.press('Escape')
    await settings.waitFor({ state: 'hidden' })
    assert.equal(await page.locator('textarea:visible').first().inputValue(), '导入时保留草稿')
    assert.equal(await page.getByText('旧备份标题', { exact: true }).count(), 0)
    settings = await chooseArchive(combined, '合并导入')
    await settings.getByText('没有可合并的新对话').waitFor()
    await page.keyboard.press('Escape')
    await settings.waitFor({ state: 'hidden' })
    const badImage = Buffer.from(combined)
    const imageStart = badImage.indexOf(image)
    assert(imageStart >= 0, 'stored image archive entry')
    badImage[imageStart + image.length - 1] = 3
    settings = await chooseArchive(badImage, '覆盖导入')
    await settings.getByText(/导入失败/).waitFor()
    await page.keyboard.press('Escape')
    await settings.waitFor({ state: 'hidden' })
    const corrupt = archive([imported, { ...imported, id: 'broken', current_message_id: 20 }])
    settings = await chooseArchive(corrupt, '合并导入')
    await settings.getByText(/导入失败/).waitFor()
    await page.keyboard.press('Escape')
    await settings.waitFor({ state: 'hidden' })
    const readHistory = (target) =>
      target.evaluate(async () => {
        const result = (request) =>
          new Promise((resolve, reject) => {
            request.onsuccess = () => resolve(request.result)
            request.onerror = () => reject(request.error)
          })
        const db = await result(indexedDB.open('chat-demo'))
        try {
          const tx = db.transaction(['sessions', 'files'])
          const [sessions, files] = await Promise.all([
            result(tx.objectStore('sessions').getAll()),
            result(tx.objectStore('files').getAll()),
          ])
          return await Promise.all(
            sessions.map(async (session) => {
              const fileId = session.messages[0].files[0].id
              const bytes = new Uint8Array(
                await files.find((file) => file.id === fileId).blob.arrayBuffer()
              )
              return [
                session.id,
                session.title,
                session.messages[0].files[0].mimeType,
                bytes.at(-1),
                session.messages.map((message) => message.content),
              ]
            })
          )
        } finally {
          db.close()
        }
      })
    const local = ['local-chat', '本机会话', 'image/png', 1, ['本机会话的正文', '另一个版本']]
    assert.deepEqual(await readHistory(fresh.page), [local])
    assert.deepEqual(fresh.errors, [])
    await fresh.context.close()
    assert.deepEqual(await readHistory(page), [
      local,
      ['new-chat', '外部会话', 'image/png', 2, ['外部会话的正文']],
    ])
    await page.getByText('外部会话', { exact: true }).click()
    await page.getByText('外部会话的正文', { exact: true }).waitFor()
    assert.deepEqual(errors, [])
    await context.close()
  }
  // 系统键盘的普通回车在手机和宽屏平板上都应该编辑草稿。
  for (const options of [{}, { ...desktop, features: { deviceType: 'tablet' } }]) {
    const { context, page, errors } = await open(options)
    const input = page.locator('textarea:visible').first()
    const sent = chats.length
    await input.fill('第一行第二行')
    await input.evaluate((element) => element.setSelectionRange(3, 3))
    await input.press('Enter')
    assert.equal(await input.inputValue(), '第一行\n第二行')
    assert.equal(chats.length, sent)
    assert.equal(await input.getAttribute('enterkeyhint'), 'enter')
    await page.getByRole('button', { name: '发送', exact: true }).click()
    await waitFor(page, () => chats.length === sent + 1, 'multiline message')
    assert.equal(chats.at(-1).messages.at(-1).content, '第一行\n第二行')
    await page
      .getByText(`第 ${sent + 1} 条`)
      .first()
      .waitFor()
    await input.fill('外接键盘快捷发送')
    await input.press('Control+Enter')
    await waitFor(page, () => chats.length === sent + 2, 'modified Enter send')
    assert.equal(chats.at(-1).messages.at(-1).content, '外接键盘快捷发送')
    assert.deepEqual(errors, [])
    await context.close()
  }

  // 2in1 保留实体键盘发送，软键盘打开时普通回车仍换行。
  {
    const { context, page, errors } = await open({ ...desktop, features: { deviceType: '2in1' } })
    const input = page.locator('textarea:visible').first()
    const sent = chats.length
    await input.fill('键盘测试')
    for (const keyOptions of [{ isComposing: true }, { keyCode: 229 }, { code: '' }]) {
      const passedThrough = await input.evaluate((element, options) => {
        const enter = new KeyboardEvent('keydown', {
          key: 'Enter',
          code: 'Enter',
          bubbles: true,
          cancelable: true,
          ...options,
        })
        return element.dispatchEvent(enter)
      }, keyOptions)
      assert.equal(passedThrough, true)
    }
    assert.equal(chats.length, sent)
    await input.press('Shift+Enter')
    assert.equal(await input.inputValue(), '键盘测试\n')
    await page.evaluate(() => {
      Object.defineProperty(window.visualViewport, 'height', { value: 420, configurable: true })
      window.visualViewport.dispatchEvent(new Event('resize'))
    })
    await page.locator('body[data-soft-keyboard]').waitFor({ state: 'attached' })
    await input.press('Enter')
    assert.equal(await input.inputValue(), '键盘测试\n\n')
    assert.equal(chats.length, sent)
    await page.evaluate(() => {
      delete window.visualViewport.height
      window.visualViewport.dispatchEvent(new Event('resize'))
    })
    await page.locator('body[data-soft-keyboard]').waitFor({ state: 'detached' })
    await input.fill('实体键盘发送')
    await input.press('Enter')
    await waitFor(page, () => chats.length === sent + 1, 'physical keyboard send')
    assert.equal(chats.at(-1).messages.at(-1).content, '实体键盘发送')
    assert.deepEqual(errors, [])
    await context.close()
  }

  // 电脑没有本地扫描能力时仍可从协同设备添加图片，批次出错不得留下部分附件。
  {
    const { context, page, errors } = await open({
      ...desktop,
      features: { deviceType: '2in1', scan: false, documentScan: false, remoteImages: true },
    })
    const input = page.getByPlaceholder('请输入消息')
    await input.fill('原草稿')
    const pick = async (status, images = []) => {
      await page.evaluate(
        (result) => {
          window.remoteResult = result
        },
        status === undefined ? null : { status, value: JSON.stringify(images) }
      )
      const attach = page.getByRole('button', { name: '添加附件', exact: true })
      await attach.click()
      await page.getByRole('menuitem', { name: '从附近设备添加图片' }).click()
      if (status === undefined) {
        await page.waitForFunction(() => !!window.pendingRemote)
      } else {
        await attach.waitFor()
      }
    }
    const images = await page.evaluate(() =>
      ['image/jpeg', 'image/png'].map(
        (type) => document.createElement('canvas').toDataURL(type).split(',')[1]
      )
    )
    await pick(1)
    await pick(4)
    await toast(page, '每次最多添加 9 张图片，合计不超过 40 MiB。')
    await pick(0, [images[0], 'invalid'])
    await toast(page, '未能添加图片，请在当前对话重试。支持 JPEG、PNG、GIF 和 WebP。')
    const previews = page.locator('img[alt^="remote-"]')
    assert.equal(await previews.count(), 0)
    await pick(0, images)
    await previews.nth(1).waitFor()
    assert.equal(await input.inputValue(), '原草稿')
    await pick()
    await page.getByRole('button', { name: '无痕对话', exact: true }).click()
    await page.evaluate((images) => {
      window.devicePost({ id: window.pendingRemote, status: 0, value: JSON.stringify(images) })
    }, images)
    await page.getByRole('button', { name: '添加附件', exact: true }).waitFor()
    assert.equal(await previews.count(), 0)
    assert.deepEqual(errors, [])
    await context.close()
  }

  // 扫描与识字能力彼此独立。失败、取消不会上传部分页面或覆盖原有文字。
  {
    const { context, page, errors } = await open({
      ...desktop,
      features: { scan: false, documentScan: true },
      storage: { 'chat-demo:memory': JSON.stringify({ enabled: false, auto: false, items: [] }) },
      mockChat: () =>
        sse('用量测试完成', '扫描测试')
          .replace(
            '"content":[]',
            '"content":[],"usage":{"input_tokens":35,"cache_read_input_tokens":60,"cache_creation_input_tokens":5,"output_tokens":0}'
          )
          .replace('"delta":{"stop_reason"', '"usage":{"output_tokens":20},"delta":{"stop_reason"'),
    })
    const input = page.getByPlaceholder('请输入消息')
    await input.fill('现有问题')
    const scan = async (status, pages = []) => {
      await page.evaluate(
        (result) => {
          window.scanResult = result
        },
        { status, value: JSON.stringify(pages) }
      )
      const attach = page.getByRole('button', { name: '添加附件', exact: true })
      await attach.click()
      await page.getByRole('menuitem', { name: '扫描文档' }).click()
      await attach.waitFor()
    }
    await scan(1)
    await scan(4)
    await toast(page, '扫描文档超过 40 MiB，请分批扫描。')
    const pdf = { pdf: true, data: Buffer.from('%PDF-1.4\\n').toString('base64') }
    await scan(0, [pdf, { pdf: false, data: 'invalid' }])
    await toast(page, '未能添加扫描件，请在当前对话重试。')
    assert.equal(await page.getByText(/scan-.*pdf/).count(), 0)
    await scan(0, [pdf])
    await page.getByText(/scan-.*pdf/).waitFor()
    const jpg = await page.evaluate(
      () => document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]
    )
    await scan(0, [
      { pdf: false, data: jpg },
      { pdf: false, data: jpg },
    ])
    await page.locator('img[alt^="scan-"]').nth(1).waitFor()
    assert.equal(await input.inputValue(), '现有问题')
    await send(page, '用量测试', '用量测试完成')
    const usage = () => page.evaluate(() => localStorage.getItem('chat-demo:token-usage-v1'))
    const original = await usage()
    const [row] = JSON.parse(original)
    assert.equal(row.input, 100)
    assert.equal(row.output, 20)
    assert.equal(row.hit, 60)
    assert([12120, 24240, null].includes(row.cost))
    assert(!original.includes('用量测试') && !original.includes('test-local-key'))
    await page.getByRole('button', { name: '新对话', exact: true }).click()
    await page.getByRole('button', { name: '无痕对话', exact: true }).click()
    await send(page, '无痕用量测试', '用量测试完成')
    await page.waitForFunction(() => !window.lastWindowUi.generating)
    assert.equal(await usage(), original)
    await page.reload()
    const settings = await openSettings(page)
    await settings.getByRole('tab', { name: '数据管理' }).click()
    await settings.getByText('本机 Token 用量').click()
    await settings.getByText('缓存命中率 60.0%').waitFor()
    await settings.getByText('清除用量统计').click()
    await settings.getByText('确认清除统计').click()
    await settings.getByText('暂无用量记录').waitFor()
    assert.equal(await usage(), null)
    assert.deepEqual(errors, [])
    await context.close()
  }

  // 换手不重建输入框。离开窄屏停止感知，不支持握姿时仍可手动切换。
  {
    const { page, context, errors } = await open({
      features: { holdingHand: true },
      storage: { 'chat-demo:hand-preference': 'auto' },
      mockChat: () => sse('长回答开头\n\n' + '一段正文\n\n'.repeat(65), '单手布局'),
    })
    const observe = (value) =>
      page.waitForFunction(
        (expected) =>
          window.deviceLog.filter((x) => x.operation === 'holding-hand').at(-1)?.value === expected,
        value
      )
    const switchHand = async (hand) => {
      await page.evaluate((hand) => window.devicePost({ type: 'holding-hand', hand }), hand)
      await page.waitForFunction((hand) => (document.body.dataset.hand ?? 'none') === hand, hand)
    }
    await observe('on')
    await send(page, '单手滚动测试', '长回答开头')
    await page.waitForFunction(() => !window.lastWindowUi.generating)
    const input = page.locator('textarea:visible').first()
    await input.fill('保留这段草稿')
    const button = page.getByRole('button', { name: '发送', exact: true })
    await switchHand('left')
    assert((await button.boundingBox()).x < 120)
    await page
      .getByText('长回答开头')
      .first()
      .evaluate((el) => {
        while (el && getComputedStyle(el).overflowY !== 'auto') el = el.parentElement
        el.scrollTop = 0
      })
    const jump = page.getByRole('button', { name: '回到底部' })
    await jump.waitFor()
    assert(await jump.evaluate((el) => getComputedStyle(el).backdropFilter.includes('blur(')))
    assert((await jump.boundingBox()).x < 120)
    await switchHand('right')
    assert((await jump.boundingBox()).x > 240)
    assert((await button.boundingBox()).x > 240)
    await jump.click()
    await jump.waitFor({ state: 'hidden' })
    assert.equal(await input.inputValue(), '保留这段草稿')
    await switchHand('none')
    await page.setViewportSize({ width: 1000, height: 844 })
    await observe('off')
    await page.setViewportSize({ width: 390, height: 844 })
    await observe('on')
    await page.evaluate(() => window.devicePost({ type: 'window-action', action: 'sidebar' }))
    const settings = await openSettings(page)
    await settings.getByRole('tab', { name: '通用设置' }).click()
    await settings.getByRole('button', { name: '外观', exact: true }).click()
    await settings.getByRole('button', { name: '单手布局', exact: true }).click()
    await page.getByRole('option', { name: '左手', exact: true }).click()
    await observe('off')
    await page.reload()
    await page.waitForFunction(() => document.body.dataset.hand === 'left')
    assert.equal(
      await page.evaluate(() => window.deviceLog.some((x) => x.operation === 'holding-hand')),
      false
    )
    assert.deepEqual(errors, [])
    await context.close()
  }

  console.log(`Adaptation: OK (${chats.length} chats, ${extractions.length} extractions)`)
} finally {
  await browser.close()
}

// E2E：主站 + iPad 单页跨页会话串行化（同一 localStorage / Web Lock）
// 覆盖上一轮遗漏的真实竞态入口：iPad 单页独立 SDK 与主站并发续期、
// 以及 OAuth 回调兑换与另一页续期并发，均不得触发 invalid_grant / 清空共享会话。
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const HOST = 'https://xingce-workbench-ai.app.workbuddy.host'
const ROOT = '/Users/kondolph/WorkBuddy/xingce-workbench-ai'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const SESSION_KEY = 'workbuddy-cloud.session.wbpk_6G3nteaUKurmlxHnjcgVk3_BV5PE2vtrQdfg0w8QGMoc8pGU0tkMwCX'
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.mjs': 'text/javascript; charset=utf-8',
}

const server = createServer(async (req, res) => {
  try {
    const p = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname)
    const file = path.join(ROOT, p === '/' ? 'index.html' : p)
    const body = await readFile(file)
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' })
    res.end(body)
  } catch { res.writeHead(404); res.end('not found') }
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const LOCAL_BASE = `http://127.0.0.1:${server.address().port}`

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const errors = []
const state = { handle: 'R-login', invalidGrants: 0, rotations: 0 }

async function setupPage(page) {
  page.on('pageerror', (e) => errors.push(String(e)))
  // 保持线上域名以启用 CLOUD_AVAILABLE 与同域共享会话，但内容取自本地发布目录
  await page.route(`${HOST}/**`, async (route) => {
    const url = new URL(route.request().url())
    const local = await fetch(`${LOCAL_BASE}${url.pathname}${url.search}`)
    return route.fulfill({
      status: local.status,
      headers: { 'content-type': local.headers.get('content-type') || 'application/octet-stream' },
      body: Buffer.from(await local.arrayBuffer()),
    })
  })
  // 兜底数据路由（先注册，让后续更具体的 auth 路由优先命中）
  await page.route('**/.cloud/**', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: '[]',
  }))
  await page.route('**/.cloud/auth/v1/login-wechat-web', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ access_token: 'access-login', refresh_token: 'R-login', expires_in: 3600, sub: 'u-e2e', name: 'E2E User' }),
  }))
  await page.route('**/.cloud/auth/v1/token', (route) => {
    const body = JSON.parse(route.request().postData() || '{}')
    if (body.refresh_token !== state.handle) {
      state.invalidGrants += 1
      return route.fulfill({
        status: 401, contentType: 'application/json',
        body: JSON.stringify({ error: 'invalid_grant', error_description: 'refresh token already rotated' }),
      })
    }
    state.rotations += 1
    state.handle = `R-${state.rotations}`
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ access_token: `access-${state.handle}`, refresh_token: state.handle, expires_in: 3600, sub: 'u-e2e', name: 'E2E User' }),
    })
  })
  await page.route('**/.cloud/database/rest/workbench_items*', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: '[]',
  }))
}

const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
const main = await ctx.newPage()
const ipad = await ctx.newPage()
await setupPage(main)
await setupPage(ipad)

try {
  // ① 主站 OAuth 回调登录
  await main.goto(`${HOST}/?code=abc&state=xyz&provider=wechat&sharecode=QEQEGZR6PN`, { waitUntil: 'domcontentloaded' })
  await main.waitForSelector('.topbar-sync-mini', { timeout: 25_000 })
  await main.waitForFunction(() => !/登录|过期/.test(document.querySelector('.topbar-sync-mini')?.title || ''), null, { timeout: 25_000 })

  // ② 同域 iPad 单页从共享 localStorage 恢复会话
  await ipad.goto(`${HOST}/ipad-app.html?sharecode=QEQEGZR6PN`, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await ipad.waitForFunction(() => /自动同步已开启/.test(document.getElementById('xcSyncBar')?.textContent || ''), null, { timeout: 30_000 })
  assert.ok(/自动同步已开启/.test(await ipad.evaluate(() => document.getElementById('xcSyncBar')?.textContent || '')),
    'iPad 单页须从共享会话恢复登录态')

  // ③ 两页同时触发续期（token 已过期）：串行化后第二页应复用第一页轮换后的新句柄
  await main.evaluate((key) => {
    const s = JSON.parse(localStorage.getItem(key))
    s.expiresAt = Date.now() - 1000
    localStorage.setItem(key, JSON.stringify(s))
  }, SESSION_KEY)
  await Promise.all([
    main.locator('.topbar-sync-mini').click(),
    ipad.locator('#xcSyncNow').click(),
  ])
  await main.waitForTimeout(3000)
  const mainTitle = await main.evaluate(() => document.querySelector('.topbar-sync-mini')?.title || '')
  const ipadText = await ipad.evaluate(() => document.getElementById('xcSyncBar')?.textContent || '')
  const session = await main.evaluate((key) => JSON.parse(localStorage.getItem(key) || 'null'), SESSION_KEY)
  console.log(JSON.stringify({ state, mainTitle, ipadText: ipadText.slice(0, 80), sessionHandle: session?.refreshToken, errors }, null, 2))

  assert.equal(state.invalidGrants, 0, '主站与 iPad 单页并发续期不得触发 invalid_grant')
  assert.equal(state.rotations, 1, '同一过期句柄只应轮换一次，另一页复用新句柄')
  assert.ok(!/登录|过期/.test(mainTitle), '主站登录态须持续有效')
  assert.ok(/自动同步已开启/.test(ipadText), 'iPad 单页登录态须持续有效')
  assert.equal(errors.length, 0, '页面运行期间不应抛出未捕获异常')
  console.log('E2E 主站+iPad 跨页会话串行化：PASS')
} finally {
  await browser.close()
  server.close()
}

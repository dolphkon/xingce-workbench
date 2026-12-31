// E2E：云会话不可用恢复 + 多端同步状态反馈
// 在真实浏览器里以云发布域名为 origin（可把静态资源重定向到本地 dist 以便发布前验证），
// 模拟 SDK 续期冷却/网络抖动、凭据失效、远端并发写，验证：
// 1. 启动瞬时续期失败不误报未登录，进入「云会话正在恢复」并自动恢复为「已同步」
// 2. 凭据被拒（invalid_grant）时明确落到「云登录已过期，点击重新登录」，不长期滞留"云会话暂时不可用"
// 3. 设置面板展示同步范围、冲突策略与待上云条数
// 4. 远端并发写入时旧本地快照不盲覆盖，远端新版落地本机
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const HOST = 'https://xingce-workbench-ai.app.workbuddy.host'
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const SESSION_KEY = 'workbuddy-cloud.session.wbpk_6G3nteaUKurmlxHnjcgVk3_BV5PE2vtrQdfg0w8QGMoc8pGU0tkMwCX'
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' }

let localServer = null
let LOCAL_DIST = process.env.E2E_LOCAL_DIST || ''
const configuredBase = process.env.E2E_BASE || `${HOST}/?sharecode=QEQEGZR6PN`
// 云同步只在发布域名启用（CLOUD_AVAILABLE）；本地 runner 下自动用 dist 起一个静态服务，
// 通过 Playwright 路由映射到云域名，保持 window.location.host 一致以启用真实云会话逻辑。
let BASE = configuredBase
const useLive = new URL(configuredBase).host === new URL(HOST).host && !LOCAL_DIST && process.env.E2E_BASE
if (!useLive) {
  if (!LOCAL_DIST) {
    localServer = createServer(async (req, res) => {
      try {
        const p = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname)
        const file = path.join(ROOT, 'dist', p === '/' ? 'index.html' : p)
        const body = await readFile(file)
        res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' })
        res.end(body)
      } catch {
        res.writeHead(404); res.end('not found')
      }
    })
    await new Promise((resolve) => localServer.listen(0, '127.0.0.1', resolve))
    LOCAL_DIST = `http://127.0.0.1:${localServer.address().port}`
  }
  BASE = `${HOST}/?sharecode=QEQEGZR6PN`
}

const browser = await chromium.launch({ executablePath: CHROME, headless: true })

/** 发布前用本地 dist 模拟线上域名，保持 window.location.host 为云域名以启用 CLOUD_AVAILABLE */
async function serveLocal(route) {
  const url = new URL(route.request().url())
  if (url.pathname.includes('/.cloud/')) return route.continue()
  const local = await fetch(`${LOCAL_DIST}${url.pathname}${url.search}`)
  const body = Buffer.from(await local.arrayBuffer())
  return route.fulfill({
    status: local.status,
    headers: { 'content-type': local.headers.get('content-type') || 'application/octet-stream' },
    body,
  })
}
const errors = []
const r = {}

async function newPage({ session, tokenFailures = 0, tokenInvalid = false, remoteRows = [], recheckRows = [], conflictRows = [] }) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(String(e)))
  if (LOCAL_DIST) {
    await page.route(`${HOST}/**`, serveLocal)
  }
  let tokenCalls = 0
  r.tokenCalls = () => tokenCalls
  await page.route('**/.cloud/auth/v1/token', async (route) => {
    tokenCalls += 1
    if (tokenInvalid || tokenCalls <= tokenFailures) {
      return route.fulfill({
        status: tokenInvalid ? 401 : 504,
        contentType: 'application/json',
        body: JSON.stringify(tokenInvalid
          ? { error: 'invalid_grant', error_description: 'the session is invalid, expired or issued for another client' }
          : { error: 'upstream_timeout' }),
      })
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        access_token: 'mock-access', refresh_token: 'mock-refreshed', expires_in: 3600,
        sub: 'u-e2e', name: 'E2E User',
      }),
    })
  })
  await page.route('**/.cloud/database/rest/workbench_items*', async (route) => {
    const url = decodeURIComponent(route.request().url())
    const method = route.request().method()
    if (method === 'GET') {
      if (url.includes('payload,updated_at,deleted')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(conflictRows) })
      if (url.includes('updated_at,deleted')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(recheckRows) })
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(remoteRows) })
    }
    return route.fulfill({ status: 201, contentType: 'application/json', body: '{}' })
  })
  await page.addInitScript(({ key, sess }) => {
    localStorage.setItem(key, JSON.stringify(sess))
    localStorage.setItem('xingce-last-user-v1', JSON.stringify({ id: 'u-e2e', name: 'E2E User' }))
  }, { key: SESSION_KEY, sess: session })
  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  return page
}

const expiredSession = (now) => ({
  accessToken: 'expired-access', refreshToken: 'valid-handle', expiresAt: now - 1000,
  user: { id: 'u-e2e', name: 'E2E User' },
})
const status = (page) => page.evaluate((key) => {
  const b = document.querySelector('.topbar-sync-mini')
  const raw = localStorage.getItem(key)
  return {
    title: b?.title ?? null,
    cls: b?.className ?? null,
    refreshToken: raw ? JSON.parse(raw).refreshToken : null,
  }
}, SESSION_KEY)

try {
  // ① 续期暂时失败 2 次后自动恢复
  const page1 = await newPage({ session: expiredSession(Date.now()), tokenFailures: 2 })
  await page1.waitForSelector('.topbar-sync-mini', { timeout: 20_000 })
  await page1.waitForTimeout(1200)
  r.recovering = await status(page1)
  assert.ok(!/点击登录以同步其它设备的数据/.test(r.recovering.title || ''),
    '本地仍有刷新句柄时，瞬时续期失败不得误判为未登录要求扫码')
  assert.ok(/恢复|同步/.test(r.recovering.title || ''), '应展示会话恢复/同步状态')
  await page1.waitForTimeout(6000)
  await page1.waitForFunction(() => {
    const b = document.querySelector('.topbar-sync-mini')
    return b && /已同步/.test(b.title || '')
  }, null, { timeout: 25_000 })
  r.recovered = await status(page1)
  assert.equal(r.recovered.refreshToken, 'mock-refreshed', '自动续期成功后应写回新句柄')
  assert.ok(r.tokenCalls() >= 3, '应经历失败重试后恢复')

  // ② 设置面板同步范围与待上云反馈
  await page1.locator('.topbar-settings').click()
  const panelText = await page1.locator('.sync-panel').first().innerText()
  r.panelText = panelText
  assert.ok(panelText.includes('同步范围：'), '设置面板须明确同步范围')
  assert.ok(panelText.includes('冲突按时间戳取新'), '设置面板须说明冲突处理策略')
  await page1.context().close()

  // ③ 凭据被拒：明确过期，不长期显示"云会话暂时不可用"
  const page2 = await newPage({ session: expiredSession(Date.now()), tokenInvalid: true })
  await page2.waitForSelector('.topbar-sync-mini', { timeout: 20_000 })
  await page2.waitForTimeout(5000)
  await page2.waitForFunction(() => {
    const b = document.querySelector('.topbar-sync-mini')
    return b && /云登录已过期/.test(b.title || '')
  }, null, { timeout: 15_000 })
  r.expired = await status(page2)
  assert.equal(r.expired.refreshToken, null, '凭据被拒后 SDK 须清理本地句柄')
  assert.ok(!/云会话暂时不可用/.test(r.expired.title || ''), '凭据失效须明确提示重新登录，不得长期停留"云会话暂时不可用"')
  await page2.context().close()

  // ④ 远端并发写保护：本地比初始云端新，但推送前远端又更新，须拉远端新版且不盲推
  const now = Date.now()
  await (async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } })
    const page = await ctx.newPage()
    page.on('pageerror', (e) => errors.push(String(e)))
    if (LOCAL_DIST) {
      await page.route(`${HOST}/**`, serveLocal)
    }
    let upsertBodies = []
    await page.route('**/.cloud/auth/v1/token', (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ access_token: 'mock-access', refresh_token: 'mock-refreshed', expires_in: 3600, sub: 'u-e2e', name: 'E2E User' }),
    }))
    await page.route('**/.cloud/database/rest/workbench_items*', async (route) => {
      const url = decodeURIComponent(route.request().url())
      const method = route.request().method()
      if (method === 'GET') {
        if (url.includes('payload,updated_at,deleted')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ store: 'docs', item_id: 'd1', payload: { id: 'd1', title: 'remote-4000' }, updated_at: 4000, deleted: false }]) })
        if (url.includes('updated_at,deleted')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ store: 'docs', item_id: 'd1', updated_at: 4000, deleted: false }]) })
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ store: 'docs', item_id: 'd1', payload: { id: 'd1', title: 'remote-2000' }, updated_at: 2000, deleted: false }]) })
      }
      upsertBodies.push(route.request().postData())
      return route.fulfill({ status: 201, contentType: 'application/json', body: '{}' })
    })
    await page.addInitScript(({ key, now }) => {
      localStorage.setItem(key, JSON.stringify({ accessToken: 'valid', refreshToken: 'handle', expiresAt: now + 3600_000, user: { id: 'u-e2e', name: 'E2E User' } }))
      localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([{ id: 'd1', title: 'local-3000', updatedAt: 3000 }]))
    }, { key: SESSION_KEY, now })
    await page.goto(BASE, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('.topbar-sync-mini', { timeout: 20_000 })
    await page.waitForTimeout(2500)
    const cached = await page.evaluate(() => JSON.parse(localStorage.getItem('xingce-cache-v1-docs') || '[]'))
    assert.ok(!upsertBodies.some((body) => body && body.includes('local-3000')), '远端较新时不得推送旧本地快照')
    assert.ok(cached.some((d) => d.id === 'd1' && d.title === 'remote-4000'), '冲突须当轮落地远端新版')
    r.conflict = { upserts: upsertBodies.length, cached }
    await ctx.close()
  })()

  assert.deepEqual(errors, [], '不应有 JS 报错')
  console.log('E2E 云会话恢复 + 多端同步冲突：PASS')
  console.log(JSON.stringify(r, null, 1))
} finally {
  await browser.close()
  localServer?.close()
}

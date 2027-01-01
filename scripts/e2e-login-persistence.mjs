// E2E：登录态保持（刚登录不重复要求登录）
// 1. OAuth 回调登录成功后持续有效，不出现「重新登录」；
// 2. 刚登录后收到 SIGNED_OUT（跨页刷新令牌竞态），另一标签页写入新句柄后本页自动恢复；
// 3. 凭据确实被拒且无其它页恢复时，仍明确提示「云登录已过期，点击重新登录」；
// 4. 同域双标签页 token 临期并发续期时，Web Locks 串行化，不触发 invalid_grant。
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
      } catch { res.writeHead(404); res.end('not found') }
    })
    await new Promise((r) => localServer.listen(0, '127.0.0.1', r))
    LOCAL_DIST = `http://127.0.0.1:${localServer.address().port}`
  }
}
const BASE = `${HOST}/?sharecode=QEQEGZR6PN`

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const errors = []
const r = {}

const status = (page) => page.evaluate((key) => {
  const b = document.querySelector('.topbar-sync-mini')
  let session = null
  try { session = JSON.parse(localStorage.getItem(key) || 'null') } catch { /* ignore */ }
  return { title: b?.title ?? null, cls: b?.className ?? null, refreshToken: session?.refreshToken ?? null }
}, SESSION_KEY)

async function setupPage(page, { onToken, onLoginWeb } = {}) {
  page.on('pageerror', (e) => errors.push(String(e)))
  if (LOCAL_DIST) {
    await page.route(`${HOST}/**`, async (route) => {
      const url = new URL(route.request().url())
      const local = await fetch(`${LOCAL_DIST}${url.pathname}${url.search}`)
      return route.fulfill({
        status: local.status,
        headers: { 'content-type': local.headers.get('content-type') || 'application/octet-stream' },
        body: Buffer.from(await local.arrayBuffer()),
      })
    })
  }
  await page.route('**/.cloud/auth/v1/login-wechat-web', (route) => {
    if (onLoginWeb) return onLoginWeb(route)
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ access_token: 'login-access', refresh_token: 'R-login', expires_in: 3600, sub: 'u-e2e', name: 'E2E User' }),
    })
  })
  await page.route('**/.cloud/auth/v1/token', (route) => {
    if (onToken) return onToken(route)
    const body = JSON.parse(route.request().postData() || '{}')
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ access_token: `access-${body.refresh_token}`, refresh_token: body.refresh_token, expires_in: 3600, sub: 'u-e2e', name: 'E2E User' }),
    })
  })
  await page.route('**/.cloud/database/rest/workbench_items*', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: '[]',
  }))
}

try {
  const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 860 } })
  const p1 = await ctx1.newPage()
  await setupPage(p1)
  await p1.goto(`${HOST}/?code=abc&state=xyz&provider=wechat&sharecode=QEQEGZR6PN`, { waitUntil: 'domcontentloaded' })
  await p1.waitForSelector('.topbar-sync-mini', { timeout: 20_000 })
  await p1.waitForFunction(() => /已同步|同步中/.test(document.querySelector('.topbar-sync-mini')?.title || ''), null, { timeout: 20_000 })
  r.afterLogin = await status(p1)
  assert.ok(!/登录|过期/.test(r.afterLogin.title || ''), 'OAuth 回调登录成功后应保持登录态')

  // 持续交互（同步/聚焦/前台）不应把用户打回登录页
  await p1.locator('.topbar-sync-mini').click()
  await p1.evaluate(() => window.dispatchEvent(new Event('focus')))
  await p1.waitForTimeout(1800)
  r.afterActivity = await status(p1)
  assert.ok(!/登录|过期/.test(r.afterActivity.title || ''), '登录成功后持续使用不应要求重新登录')
  assert.equal(r.afterActivity.refreshToken, 'R-login', '正常会话内不应无故轮换刷新句柄')
  await ctx1.close()

  // ② 刚登录后 SIGNED_OUT 竞态：本地句柄被清空后，另一标签页写入新句柄 → 自动恢复
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 860 } })
  const p2 = await ctx2.newPage()
  let rejectOnce = true
  await setupPage(p2, {
    onToken: (route) => {
      if (rejectOnce) {
        rejectOnce = false
        return route.fulfill({
          status: 401, contentType: 'application/json',
          body: JSON.stringify({ error: 'invalid_grant', error_description: 'refresh token already rotated by another tab' }),
        })
      }
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ access_token: 'access-R-new', refresh_token: 'R-new', expires_in: 3600, sub: 'u-e2e', name: 'E2E User' }),
      })
    },
  })
  await p2.goto(`${HOST}/?code=abc&state=xyz&provider=wechat&sharecode=QEQEGZR6PN`, { waitUntil: 'domcontentloaded' })
  await p2.waitForSelector('.topbar-sync-mini', { timeout: 20_000 })
  await p2.waitForFunction(() => /已同步/.test(document.querySelector('.topbar-sync-mini')?.title || ''), null, { timeout: 20_000 })
  // 触发一次 SDK 续期失败 → abandon() → SIGNED_OUT（模拟跨页单次轮换冲突）
  await p2.evaluate((key) => {
    const s = JSON.parse(localStorage.getItem(key))
    s.refreshToken = 'R-stale'
    s.expiresAt = Date.now() - 1000
    localStorage.setItem(key, JSON.stringify(s))
  }, SESSION_KEY)
  await p2.locator('.topbar-sync-mini').click()
  await p2.waitForFunction((key) => {
    const raw = localStorage.getItem(key)
    if (!raw) return true
    try { return JSON.parse(raw).refreshToken !== 'R-stale' } catch { return true }
  }, SESSION_KEY, { timeout: 10_000 })
  // 另一标签页在 900ms 后写入已轮换成功的新会话
  await p2.waitForTimeout(900)
  await p2.evaluate((key) => {
    localStorage.setItem(key, JSON.stringify({
      accessToken: 'access-R-new', refreshToken: 'R-new', expiresAt: Date.now() + 3600_000,
      user: { id: 'u-e2e', name: 'E2E User' },
    }))
  }, SESSION_KEY)
  await p2.waitForTimeout(3500)
  r.raceRecovered = await status(p2)
  assert.ok(!/云登录已过期|点击重新登录/.test(r.raceRecovered.title || ''),
    '刚登录后 SIGNED_OUT 若其他标签页已写入新句柄，本页须自动恢复而非要求重新登录')
  assert.ok(/已同步|同步中|待同步|恢复/.test(r.raceRecovered.title || ''), '恢复后应回到同步态')
  await ctx2.close()

  // ③ 真实凭据失效且无其他页恢复：仍明确提示重新登录
  const ctx3 = await browser.newContext({ viewport: { width: 1280, height: 860 } })
  const p3 = await ctx3.newPage()
  await setupPage(p3, {
    onToken: (route) => route.fulfill({
      status: 401, contentType: 'application/json',
      body: JSON.stringify({ error: 'invalid_grant', error_description: 'session revoked' }),
    }),
  })
  await p3.addInitScript((key) => {
    localStorage.setItem(key, JSON.stringify({
      accessToken: 'expired', refreshToken: 'R-revoked', expiresAt: Date.now() - 1000,
      user: { id: 'u-e2e', name: 'E2E User' },
    }))
    localStorage.setItem('xingce-last-user-v1', JSON.stringify({ id: 'u-e2e', name: 'E2E User' }))
  }, SESSION_KEY)
  await p3.goto(BASE, { waitUntil: 'domcontentloaded' })
  await p3.waitForSelector('.topbar-sync-mini', { timeout: 20_000 })
  await p3.waitForFunction(() => /云登录已过期/.test(document.querySelector('.topbar-sync-mini')?.title || ''), null, { timeout: 15_000 })
  r.revoked = await status(p3)
  assert.equal(r.revoked.refreshToken, null, '凭据被拒后 SDK 须清理本地句柄')
  await ctx3.close()

  // ④ 同域双标签页 token 临期并发续期：单次轮换语义下不得出现 invalid_grant
  const ctx4 = await browser.newContext({ viewport: { width: 1280, height: 860 } })
  const used = new Set()
  let invalidGrants = 0
  let seq = 0
  const onSharedToken = (route) => {
    const body = JSON.parse(route.request().postData() || '{}')
    const handle = body.refresh_token
    if (used.has(handle)) {
      invalidGrants += 1
      return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'invalid_grant' }) })
    }
    used.add(handle)
    const next = `R-concurrent-${++seq}`
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ access_token: `access-${next}`, refresh_token: next, expires_in: 3600, sub: 'u-e2e', name: 'E2E User' }),
    })
  }
  const q1 = await ctx4.newPage()
  const q2 = await ctx4.newPage()
  await Promise.all([setupPage(q1, { onToken: onSharedToken }), setupPage(q2, { onToken: onSharedToken })])
  await Promise.all([q1.addInitScript((key) => {
    localStorage.setItem(key, JSON.stringify({
      accessToken: 'nearly-expired', refreshToken: 'R-shared', expiresAt: Date.now() + 30_000,
      user: { id: 'u-e2e', name: 'E2E User' },
    }))
    localStorage.setItem('xingce-last-user-v1', JSON.stringify({ id: 'u-e2e', name: 'E2E User' }))
  }, SESSION_KEY), q2.addInitScript((key) => {
    localStorage.setItem(key, JSON.stringify({
      accessToken: 'nearly-expired', refreshToken: 'R-shared', expiresAt: Date.now() + 30_000,
      user: { id: 'u-e2e', name: 'E2E User' },
    }))
    localStorage.setItem('xingce-last-user-v1', JSON.stringify({ id: 'u-e2e', name: 'E2E User' }))
  }, SESSION_KEY)])
  await Promise.all([q1.goto(BASE, { waitUntil: 'domcontentloaded' }), q2.goto(BASE, { waitUntil: 'domcontentloaded' })])
  await Promise.all([q1.waitForSelector('.topbar-sync-mini', { timeout: 20_000 }), q2.waitForSelector('.topbar-sync-mini', { timeout: 20_000 })])
  await Promise.all([q1.waitForTimeout(2500), q2.waitForTimeout(2500)])
  r.concurrent = { p1: await status(q1), p2: await status(q2), invalidGrants, rotations: used.size }
  assert.equal(invalidGrants, 0, '跨标签页并发续期不得触发 invalid_grant')
  assert.ok(!/云登录已过期|点击重新登录/.test(r.concurrent.p1.title + r.concurrent.p2.title), '双开场景中两页均应保持登录态')
  await ctx4.close()

  // ⑤ 真实故障复现：刚登录后 /v1/token 一次 401 invalid_grant 触发 SDK abandon()，
  // 须用备份句柄自愈恢复，绝不能显示「云登录已过期，点击重新登录」
  const ctx5 = await browser.newContext({ viewport: { width: 1280, height: 860 } })
  const p5 = await ctx5.newPage()
  let tokenAttempts = 0
  await setupPage(p5, {
    onToken: (route) => {
      const body = JSON.parse(route.request().postData() || '{}')
      tokenAttempts += 1
      if (tokenAttempts === 1) {
        return route.fulfill({
          status: 401, contentType: 'application/json',
          body: JSON.stringify({ error: 'invalid_grant', error_description: 'the session is invalid, expired or issued for another client' }),
        })
      }
      const next = `R-healed-${tokenAttempts}`
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ access_token: `access-${next}`, refresh_token: next, expires_in: 3600, sub: 'u-e2e', name: 'E2E User' }),
      })
    },
  })
  await p5.goto(`${HOST}/?code=heal&state=xyz&provider=wechat&sharecode=QEQEGZR6PN`, { waitUntil: 'domcontentloaded' })
  await p5.waitForSelector('.topbar-sync-mini', { timeout: 20_000 })
  await p5.waitForFunction(() => /已同步|同步中/.test(document.querySelector('.topbar-sync-mini')?.title || ''), null, { timeout: 20_000 })
  const backup = await p5.evaluate(() => JSON.parse(localStorage.getItem('xingce-cloud-session-backup-v1') || 'null'))
  assert.equal(backup?.refreshToken, 'R-login', '登录成功后须落盘备份句柄')
  await p5.evaluate((key) => {
    const s = JSON.parse(localStorage.getItem(key))
    s.expiresAt = Date.now() - 1000
    localStorage.setItem(key, JSON.stringify(s))
  }, SESSION_KEY)
  await p5.locator('.topbar-sync-mini').click({ force: true })
  await p5.waitForTimeout(4500)
  r.backupHeal = { ...(await status(p5)), tokenAttempts }
  assert.ok(!/云登录已过期|点击重新登录/.test(r.backupHeal.title || ''), 'SDK abandon 后须用备份句柄自愈，不得误报「云登录已过期」')
  assert.ok(/R-healed-/.test(r.backupHeal.refreshToken || ''), '自愈后须写回续期得到的新句柄')
  await ctx5.close()

  // ⑥ 不支持 Web Locks 的旧 WebView：localStorage 租约锁降级仍须串行化跨页续期
  const ctx6 = await browser.newContext({ viewport: { width: 1280, height: 860 } })
  await ctx6.addInitScript(() => {
    try { Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true }) } catch { /* ignore */ }
  })
  const used6 = new Set()
  let invalidGrants6 = 0
  let seq6 = 0
  const onSharedToken6 = (route) => {
    const body = JSON.parse(route.request().postData() || '{}')
    const handle = body.refresh_token
    if (used6.has(handle)) {
      invalidGrants6 += 1
      return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'invalid_grant' }) })
    }
    used6.add(handle)
    const next = `R-lease-${++seq6}`
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ access_token: `access-${next}`, refresh_token: next, expires_in: 3600, sub: 'u-e2e', name: 'E2E User' }),
    })
  }
  const z1 = await ctx6.newPage()
  const z2 = await ctx6.newPage()
  await Promise.all([setupPage(z1, { onToken: onSharedToken6 }), setupPage(z2, { onToken: onSharedToken6 })])
  const seed = (key) => {
    localStorage.setItem(key, JSON.stringify({
      accessToken: 'nearly-expired', refreshToken: 'R-lease-shared', expiresAt: Date.now() - 1000,
      user: { id: 'u-e2e', name: 'E2E User' },
    }))
    localStorage.setItem('xingce-last-user-v1', JSON.stringify({ id: 'u-e2e', name: 'E2E User' }))
  }
  await Promise.all([z1.addInitScript(seed, SESSION_KEY), z2.addInitScript(seed, SESSION_KEY)])
  await Promise.all([z1.goto(BASE, { waitUntil: 'domcontentloaded' }), z2.goto(BASE, { waitUntil: 'domcontentloaded' })])
  await Promise.all([z1.waitForSelector('.topbar-sync-mini', { timeout: 20_000 }), z2.waitForSelector('.topbar-sync-mini', { timeout: 20_000 })])
  await Promise.all([z1.waitForTimeout(2500), z2.waitForTimeout(2500)])
  r.leaseLock = { p1: await status(z1), p2: await status(z2), invalidGrants: invalidGrants6, rotations: used6.size }
  assert.equal(invalidGrants6, 0, '无 Web Locks 时租约锁降级须避免 invalid_grant')
  assert.ok(!/云登录已过期|点击重新登录/.test(r.leaseLock.p1.title + r.leaseLock.p2.title), '无 Web Locks 时两页仍应保持登录态')
  await ctx6.close()

  // ⑦ 根因场景：服务端 token 响应不返回 expires_in（真实线上表现）。
  // SDK parseSession 对缺失 expires_in 默认按 0 秒落盘 → 登录即过期 → 每次数据请求
  // 都触发 /v1/token 轮换 → 并发轮换 invalid_grant → abandon 清会话 → 误报「登录过期」。
  // 落盘出口须修正为默认 TTL：登录后会话有效，且点击同步不再无故轮换刷新句柄。
  const ctx7 = await browser.newContext({ viewport: { width: 1280, height: 860 } })
  const p7 = await ctx7.newPage()
  let tokenCalls7 = 0
  await setupPage(p7, {
    onLoginWeb: (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      // 刻意不带 expires_in，复现真实服务端响应
      body: JSON.stringify({ access_token: 'login-access-7', refresh_token: 'R-no-ttl', sub: 'u-e2e', name: 'E2E User' }),
    }),
    onToken: (route) => {
      tokenCalls7 += 1
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ access_token: `access-7-${tokenCalls7}`, refresh_token: `R-no-ttl-${tokenCalls7}`, sub: 'u-e2e', name: 'E2E User' }),
      })
    },
  })
  await p7.goto(`${HOST}/?code=abc&state=xyz&provider=wechat&sharecode=QEQEGZR6PN`, { waitUntil: 'domcontentloaded' })
  await p7.waitForSelector('.topbar-sync-mini', { timeout: 20_000 })
  await p7.waitForFunction(() => /已同步|同步中/.test(document.querySelector('.topbar-sync-mini')?.title || ''), null, { timeout: 20_000 })
  r.noTtl = await status(p7)
  assert.ok(!/登录|过期/.test(r.noTtl.title || ''), '服务端不返回 expires_in 时，登录成功后仍须保持登录态')
  // 会话落盘须被修正为有效 TTL，不得一落盘即过期
  const ttl7 = await p7.evaluate((key) => {
    const s = JSON.parse(localStorage.getItem(key) || '{}')
    return { expiresAt: s.expiresAt || 0, refreshToken: s.refreshToken || null }
  }, SESSION_KEY)
  assert.ok(ttl7.expiresAt > Date.now() + 5 * 60 * 1000,
    `缺失 expires_in 时落盘会话须修正为有效 TTL（剩余 ${Math.round((ttl7.expiresAt - Date.now()) / 1000)}s）`)
  assert.equal(ttl7.refreshToken, 'R-no-ttl', '登录落盘须保留原始刷新句柄，不被无故替换')
  // 登录后会话有效 → 点击同步不应再触发 /v1/token 轮换（根因消除的关键证据）
  await p7.locator('.topbar-sync-mini').click({ force: true })
  await p7.waitForTimeout(1500)
  r.noTtlAfterSync = { ...(await status(p7)), tokenCalls: tokenCalls7 }
  assert.equal(tokenCalls7, 0, '会话有效时数据请求不得反复触发 /v1/token 轮换（根因已消除）')
  assert.ok(!/云登录已过期|点击重新登录/.test(r.noTtlAfterSync.title || ''), '同步后仍须保持登录态，不得误报过期')
  await ctx7.close()

  assert.deepEqual(errors, [], '不应有 JS 报错')
  console.log('E2E 登录态保持：PASS')
  console.log(JSON.stringify(r, null, 1))
} finally {
  await browser.close()
  localServer?.close()
}

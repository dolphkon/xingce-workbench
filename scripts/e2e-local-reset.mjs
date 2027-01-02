// E2E：清除本地数据并同步云端最新数据
// 1. 设置-数据管理入口 + 确认弹窗明确清理范围与风险
// 2. 清除仅影响本项目 localStorage/sessionStorage/IndexedDB（其他站点键保留、重置标记保留）
// 3. 清除后进入重新登录态，OAuth 回调返回后自动拉取并覆盖本地
// 4. 拉取失败提示原因、保持应用锁定且不半清本地；重试成功后以云端数据覆盖，全程不上传本地旧数据
// 5. 完成后进入应用：云端数据落地、旧本地数据消失、多标签页同步进入门禁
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
const MARKER_KEY = 'xingce-cloud-reset-v1'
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
      } catch {
        res.writeHead(404); res.end('not found')
      }
    })
    await new Promise((resolve) => localServer.listen(0, '127.0.0.1', resolve))
    LOCAL_DIST = `http://127.0.0.1:${localServer.address().port}`
  }
}
const BASE = `${HOST}/?sharecode=QEQEGZR6PN`
const CALLBACK_URL = `${HOST}/?code=mock-code&state=mock-state&provider=wechat&sharecode=QEQEGZR6PN`

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const errors = []
const r = {}
const NOW = Date.now()
const CLOUD_DOC = {
  id: 'doc-cloud-1', title: '云端最新文档',
  blocks: [{ id: 'cb1', type: 'text', html: '云端写入的最新内容', text: '云端写入的最新内容' }],
  content: '云端写入的最新内容', category: '', tags: [], kind: 'md',
  createdAt: NOW + 1000, updatedAt: NOW + 5000,
}
const OLD_LOCAL_DOC = {
  id: 'doc-old-local', title: '旧本地文档',
  blocks: [{ id: 'ob1', type: 'text', html: '旧本地内容', text: '旧本地内容' }],
  content: '旧本地内容', category: '', tags: [], kind: 'md',
  createdAt: 1000, updatedAt: 1000,
}
const CLOUD_ROWS = [
  { store: 'docs', item_id: CLOUD_DOC.id, payload: CLOUD_DOC, updated_at: CLOUD_DOC.updatedAt, deleted: false },
  { store: 'docs', item_id: 'doc-remote-deleted', payload: {}, updated_at: NOW + 6000, deleted: true },
]

async function setupPage(page) {
  const state = { getCount: 0, upserts: [], failFetch: 0, rows: CLOUD_ROWS.map((row) => ({ ...row })) }
  page.on('pageerror', (e) => errors.push(String(e)))
  if (LOCAL_DIST) {
    await page.route(`${HOST}/**`, async (route) => {
      const url = new URL(route.request().url())
      if (url.pathname.includes('/.cloud/')) return route.continue()
      const local = await fetch(`${LOCAL_DIST}${url.pathname}${url.search}`)
      return route.fulfill({
        status: local.status,
        headers: { 'content-type': local.headers.get('content-type') || 'application/octet-stream' },
        body: Buffer.from(await local.arrayBuffer()),
      })
    })
  }
  await page.route('**/.cloud/auth/v1/login-wechat-web', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ access_token: 'login-access', refresh_token: 'R-reset-login', expires_in: 3600, sub: 'u-reset', name: 'Reset User' }),
  }))
  await page.route('**/.cloud/auth/v1/token', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ access_token: 'refreshed-access', refresh_token: 'R-reset-login', expires_in: 3600, sub: 'u-reset', name: 'Reset User' }),
  }))
  await page.route('**/.cloud/database/rest/workbench_items*', async (route) => {
    const url = decodeURIComponent(route.request().url())
    const method = route.request().method()
    if (method === 'GET') {
      state.getCount += 1
      if (state.failFetch > 0) {
        state.failFetch -= 1
        return route.fulfill({
          status: 500, contentType: 'application/json',
          body: JSON.stringify({ message: '模拟云端故障', code: '500', hint: '请稍后重试' }),
        })
      }
      if (url.includes('item_id=in.')) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(state.rows) })
    }
    state.upserts.push({ url, body: route.request().postData() })
    return route.fulfill({ status: 201, contentType: 'application/json', body: '{}' })
  })
  await page.addInitScript(({ key, doc }) => {
    // 只在标签页首次加载时注入旧数据：window.name 跨导航保留且不会被本地清理抹掉
    if (String(window.name || '').includes('e2e-local-reset-seeded')) return
    window.name = 'e2e-local-reset-seeded'
    localStorage.setItem(key, JSON.stringify({
      accessToken: 'access-1', refreshToken: 'R-reset-login', expiresAt: Date.now() + 3600_000,
      user: { id: 'u-reset', name: 'Reset User' },
    }))
    localStorage.setItem('xingce-last-user-v1', JSON.stringify({ id: 'u-reset', name: 'Reset User' }))
    localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([doc]))
    localStorage.setItem('xingce-theme', 'dark')
    localStorage.setItem('xingce-pending-push-v1', JSON.stringify([{ store: 'docs', id: doc.id, payload: doc, updatedAt: doc.updatedAt, deleted: false }]))
    localStorage.setItem('other-site-pref', 'keep-me')
    sessionStorage.setItem('xingce-paper-session-v1', '{}')
    sessionStorage.setItem('unrelated-session-key', 'keep-session')
  }, { key: SESSION_KEY, doc: OLD_LOCAL_DOC })
  return state
}

const snapshot = (page) => page.evaluate(({ markerKey, sessionKey }) => {
  const keys = []
  for (let i = 0; i < localStorage.length; i += 1) keys.push(localStorage.key(i))
  const sKeys = []
  for (let i = 0; i < sessionStorage.length; i += 1) sKeys.push(sessionStorage.key(i))
  let marker = null
  try { marker = JSON.parse(localStorage.getItem(markerKey) || 'null') } catch { /* ignore */ }
  const docsCache = (() => { try { return JSON.parse(localStorage.getItem('xingce-cache-v1-docs') || '[]') } catch { return [] } })()
  return {
    keys, sKeys, marker,
    session: localStorage.getItem(sessionKey),
    cacheDocs: docsCache.map((d) => d.id),
    theme: localStorage.getItem('xingce-theme'),
    lastUser: localStorage.getItem('xingce-last-user-v1'),
    pending: localStorage.getItem('xingce-pending-push-v1'),
    other: localStorage.getItem('other-site-pref'),
    otherSession: sessionStorage.getItem('unrelated-session-key'),
    gate: document.querySelector('.cloud-reset-gate')?.getAttribute('data-phase') || null,
    stage: document.querySelector('.cloud-reset-gate')?.getAttribute('data-stage') || null,
    hasTopbar: Boolean(document.querySelector('.topbar-settings')),
  }
}, { markerKey: MARKER_KEY, sessionKey: SESSION_KEY })

async function idbDocIds(page) {
  return page.evaluate(() => new Promise((resolve) => {
    const req = indexedDB.open('xingce-workbench')
    req.onerror = () => resolve([])
    req.onsuccess = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('docs')) { db.close(); resolve([]); return }
      const tx = db.transaction(['docs'], 'readonly')
      const g = tx.objectStore('docs').getAll()
      g.onsuccess = () => { db.close(); resolve((g.result || []).map((d) => d.id)) }
      g.onerror = () => { db.close(); resolve([]) }
    }
  }))
}

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } })
  const page = await ctx.newPage()
  const state = await setupPage(page)
  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.topbar-sync-mini', { timeout: 25_000 })
  await page.waitForTimeout(1200)

  // 构造真实存在的旧本地数据：IndexedDB 旧文档 + 独立项目库（验证按 xingce- 前缀整库清理）
  await page.evaluate((doc) => new Promise((resolve, reject) => {
    const seed = () => new Promise((res, rej) => {
      const req = indexedDB.open('xingce-workbench')
      req.onerror = () => rej(req.error)
      req.onsuccess = () => {
        const db = req.result
        if (!db.objectStoreNames.contains('docs')) { db.close(); res(false); return }
        const tx = db.transaction(['docs'], 'readwrite')
        tx.objectStore('docs').put(doc)
        tx.oncomplete = () => { db.close(); res(true) }
        tx.onerror = () => rej(tx.error)
      }
    })
    const extra = () => new Promise((res) => {
      const req = indexedDB.open('xingce-test-seed', 1)
      req.onupgradeneeded = () => { req.result.createObjectStore('junk') }
      req.onsuccess = () => {
        const db = req.result
        const tx = db.transaction(['junk'], 'readwrite')
        tx.objectStore('junk').put({ x: 1 }, 'k')
        tx.oncomplete = () => { db.close(); res(true) }
      }
      req.onerror = () => res(false)
    })
    seed().then(extra).then(() => resolve(true)).catch(reject)
  }), OLD_LOCAL_DOC)

  // 记录重置前的正常同步基线（启动种子合并等正常上传），之后断言不得再有新增上传
  await page.waitForTimeout(1800)
  const upsertBaseline = state.upserts.length

  // ---------- 1. 设置入口与确认弹窗 ----------
  await page.locator('.topbar-settings').click()
  const resetBtn = page.locator('.settings-data-reset')
  await resetBtn.waitFor({ state: 'visible', timeout: 5000 })
  r.entryLabel = (await resetBtn.textContent() || '').trim()
  assert.ok(/清除本地缓存并同步云端/.test(r.entryLabel), '设置-数据管理应有清除本地缓存并同步云端入口')
  await resetBtn.click()
  const confirmBox = page.locator('.data-reset-confirm')
  await confirmBox.waitFor({ state: 'visible', timeout: 5000 })
  r.confirmText = await confirmBox.textContent() || ''
  assert.ok(/仅限本项目/.test(r.confirmText) && /不影响其他网站/.test(r.confirmText) && /也不会删除云端数据/.test(r.confirmText),
    '确认弹窗须明确清理范围仅限本项目、不影响其他站点、不删云端')
  assert.ok(/重新微信登录/.test(r.confirmText) && /自动从云端拉取最新数据并覆盖本地/.test(r.confirmText),
    '确认弹窗须说明重新登录并自动覆盖恢复')
  assert.ok(/导出备份/.test(r.confirmText), '确认弹窗须提示先导出备份')

  // ---------- 2. 触发清除 → 门禁页等待重新登录 ----------
  await page.locator('.data-reset-confirm-btn').click()
  await page.waitForSelector('.cloud-reset-gate[data-phase="awaiting-login"]', { timeout: 20_000 })
  await page.waitForTimeout(600)
  r.afterClear = await snapshot(page)
  assert.ok(r.afterClear.marker && r.afterClear.marker.phase === 'awaiting-login', '清除完成后应进入等待重新登录态')
  assert.equal(r.afterClear.gate, 'awaiting-login', '门禁页应展示等待登录状态')
  assert.equal(r.afterClear.hasTopbar, false, '恢复完成前不得渲染主应用')
  assert.equal(r.afterClear.session, null, '本地登录会话应被清除（要求重新微信登录）')
  assert.equal(r.afterClear.lastUser, null, '上次登录用户缓存应清除')
  assert.equal(r.afterClear.pending, null, '待推送队列应清除')
  assert.equal(r.afterClear.theme, null, '本项目界面偏好应清除')
  assert.equal(r.afterClear.cacheDocs.length, 0, '项目本地缓存应清除')
  assert.equal(r.afterClear.other, 'keep-me', '其他站点/应用键不得被清除')
  assert.equal(r.afterClear.otherSession, 'keep-session', 'sessionStorage 无关键不得被清除')
  assert.ok(r.afterClear.sKeys.every((k) => !k.startsWith('xingce-') && !k.startsWith('workbuddy-cloud.')), 'sessionStorage 项目键应清除')
  assert.ok(r.afterClear.keys.every((k) => !k.startsWith('xingce-') || k === MARKER_KEY), 'localStorage 仅保留重置流程标记')
  const dbsAfterClear = await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name).filter(Boolean))
  r.dbsAfterClear = dbsAfterClear
  assert.ok(!dbsAfterClear.includes('xingce-workbench'), '项目主 IndexedDB 应被删除')
  assert.ok(!dbsAfterClear.includes('xingce-test-seed'), '按 xingce- 前缀命名的项目库应一并删除')
  const loginBtnText = (await page.locator('.cloud-reset-login').textContent() || '').trim()
  assert.ok(/微信登录并继续/.test(loginBtnText), '清除后应提供微信登录按钮引导重新登录')
  r.getCountDuringGate = state.getCount
  r.upsertsAfterClear = state.upserts.length - upsertBaseline
  assert.equal(state.upserts.length - upsertBaseline, 0, '清除与等待登录期间不得向云端推送旧本地数据')

  // ---------- 3. OAuth 回调返回 → 自动拉取，首次失败提示并可重试 ----------
  state.failFetch = 1
  await page.goto(CALLBACK_URL, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.cloud-reset-gate[data-phase="error"][data-stage="pull"]', { timeout: 25_000 })
  await page.waitForTimeout(300)
  r.pullError = await snapshot(page)
  const errText = (await page.locator('.cloud-reset-error').first().textContent() || '').trim()
  r.errorText = errText
  assert.ok(/模拟云端故障/.test(errText), '拉取失败须展示具体失败原因')
  assert.equal(r.pullError.hasTopbar, false, '失败时应用须保持锁定，不得进入未恢复完成的应用')
  assert.equal(r.pullError.cacheDocs.length, 0, '拉取失败时本地仍保持已清除状态，不得混入半截数据')
  assert.ok(await page.locator('.cloud-reset-retry').isVisible(), '失败后须提供重试按钮')
  assert.ok(await page.locator('.cloud-reset-relogin').isVisible(), '失败后须提供重新微信登录入口')
  assert.equal(state.upserts.length - upsertBaseline, 0, '拉取失败期间不得上传本地数据')

  // 失败态刷新页面后仍保持锁定并保留错误态（不进入半同步应用）
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.cloud-reset-gate[data-phase="error"][data-stage="pull"]', { timeout: 20_000 })
  r.errorAfterReload = await snapshot(page)
  assert.equal(r.errorAfterReload.hasTopbar, false, '刷新后仍须停留在失败门禁页')

  // ---------- 4. 重试成功 → 云端覆盖本地，不上传本地旧数据 ----------
  await page.locator('.cloud-reset-retry').click()
  await page.waitForSelector('.cloud-reset-gate[data-phase="done"]', { timeout: 25_000 })
  r.done = await snapshot(page)
  const resultText = (await page.locator('.cloud-reset-result').textContent() || '').trim()
  r.resultText = resultText
  assert.ok(/已从云端恢复 1 项最新数据/.test(resultText) && /同步云端删除 1 项/.test(resultText), '完成态须反馈恢复条数')
  assert.equal(r.done.gate, 'done', '恢复完成应进入完成态')
  assert.equal(r.done.marker.phase, 'done', '标记应记录完成态')
  assert.deepEqual(r.done.cacheDocs, ['doc-cloud-1'], '本地缓存应被云端数据覆盖（旧本地文档消失）')
  assert.equal(state.upserts.length - upsertBaseline, 0, '覆盖恢复全程不得推送任何本地数据（含旧待推送队列）')
  assert.equal(r.done.hasTopbar, false, '同步完成瞬间仍由门禁页接管，随后自动进入')
  const idbAfterDone = await idbDocIds(page)
  r.idbAfterDone = idbAfterDone
  assert.ok(idbAfterDone.includes('doc-cloud-1') && !idbAfterDone.includes('doc-old-local'), 'IndexedDB 应被云端数据覆盖')

  // ---------- 5. 自动进入应用（无需手动点击按钮） ----------
  await page.waitForSelector('.topbar-settings', { timeout: 12_000 })
  r.autoEntered = true
  await page.waitForTimeout(800)
  r.afterEnter = await snapshot(page)
  assert.equal(r.afterEnter.marker, null, '进入应用后重置标记应移除')
  assert.equal(r.afterEnter.gate, null, '应回到正常应用界面')
  assert.equal(r.afterEnter.other, 'keep-me', '整个流程后其他站点键仍完好')
  const docsAfterEnter = await page.evaluate(() => JSON.parse(localStorage.getItem('xingce-cache-v1-docs') || '[]').map((d) => d.id))
  r.docsAfterEnter = docsAfterEnter
  assert.ok(docsAfterEnter.includes('doc-cloud-1') && !docsAfterEnter.includes('doc-old-local'), '进入应用后本地文档仍为云端最新数据')
  await ctx.close()

  // ---------- 6. 多标签页：另一页触发重置，旧页面立即进入重置门禁，避免继续写旧数据 ----------
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 860 } })
  const p1 = await ctx2.newPage()
  const s1 = await setupPage(p1)
  const p2 = await ctx2.newPage()
  await setupPage(p2)
  await Promise.all([
    p1.goto(BASE, { waitUntil: 'domcontentloaded' }),
    p2.goto(BASE, { waitUntil: 'domcontentloaded' }),
  ])
  await Promise.all([
    p1.waitForSelector('.topbar-settings', { timeout: 25_000 }),
    p2.waitForSelector('.topbar-settings', { timeout: 25_000 }),
  ])
  await p1.waitForTimeout(1800)
  await p1.locator('.topbar-settings').click()
  await p1.locator('.settings-data-reset').click()
  await p1.locator('.data-reset-confirm-btn').click()
  await p2.waitForSelector('.cloud-reset-gate', { timeout: 15_000 })
  r.otherTabGate = await p2.evaluate(() => ({
    phase: document.querySelector('.cloud-reset-gate')?.getAttribute('data-phase') || null,
    hasTopbar: Boolean(document.querySelector('.topbar-settings')),
  }))
  assert.equal(r.otherTabGate.hasTopbar, false, '其他标签页收到重置标记后须立即刷新进入门禁，不得停留在旧应用继续写入')
  await p1.waitForSelector('.cloud-reset-gate', { timeout: 15_000 })
  await p1.waitForTimeout(300)
  const s1GateBaseline = s1.upserts.length
  await p1.waitForTimeout(1200)
  assert.equal(s1.upserts.length, s1GateBaseline, '标签页进入门禁后不得继续向云端推送旧本地数据')
  await ctx2.close()

  r.errors = errors
  assert.deepEqual(errors, [], '不应有页面 JS 报错')
  console.log('e2e-local-reset PASS ' + JSON.stringify(r))
} finally {
  await browser.close()
  if (localServer) localServer.close()
}

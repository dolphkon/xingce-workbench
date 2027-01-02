// E2E：全局按钮显示效果（尺寸 / 间距 / 对齐 / 对比度 / 状态 / 响应式）
// 覆盖：
// 1. 桌面端按钮默认、悬停、按下、焦点、禁用五态与 WCAG 对比度（浅色 + 深色主题）
// 2. 设置-数据管理按钮组在窄屏与超大字号下的对齐、换行与不溢出
// 3. 确认弹窗底部按钮在桌面端左右分离对齐、移动端底部吸底且等宽、可点按高度 ≥ 44px
// 4. 重置门禁页 awaiting-login / error / done 三态按钮尺寸、对齐、对比度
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

const configuredBase = process.env.E2E_BASE || `${HOST}/?sharecode=QEQEGZR6PN`
const useLive = new URL(configuredBase).host === new URL(HOST).host && Boolean(process.env.E2E_BASE)
let localServer = null
let LOCAL_DIST = ''
if (!useLive) {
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
const BASE = `${HOST}/?sharecode=QEQEGZR6PN`

// ---------- 颜色与对比度工具 ----------
function toRgb(color) {
  const m = String(color).match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/)
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0]
}
function luminance([r, g, b]) {
  const f = (v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}
function contrast(fg, bg) {
  const l1 = luminance(toRgb(fg))
  const l2 = luminance(toRgb(bg))
  const hi = Math.max(l1, l2)
  const lo = Math.min(l1, l2)
  return (hi + 0.05) / (lo + 0.05)
}

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const errors = []
const r = {}

async function prep(page) {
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
  await page.route('**/.cloud/auth/v1/token', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ access_token: 'a', refresh_token: 'r', expires_in: 3600, sub: 'u', name: '测试用户' }),
  }))
  await page.route('**/.cloud/database/rest/workbench_items*', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: '[]',
  }))
  await page.addInitScript(({ sessionKey }) => {
    localStorage.setItem(sessionKey, JSON.stringify({
      accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 3600_000, user: { id: 'u', name: '测试用户' },
    }))
  }, { sessionKey: SESSION_KEY })
}

const styleOf = (page, selector, props) => page.locator(selector).first().evaluate((el, keys) => {
  const cs = getComputedStyle(el)
  const out = {}
  for (const key of keys) out[key] = cs[key]
  return out
}, props)

const rectOf = (locator) => locator.evaluate((el) => {
  const r = el.getBoundingClientRect()
  return { x: r.x, y: r.y, left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }
})

try {
  // ==================== 1. 桌面端：按钮五态与对比度 ====================
  const dctx = await browser.newContext({ viewport: { width: 1280, height: 860 } })
  const dpage = await dctx.newPage()
  await prep(dpage)
  await dpage.goto(BASE, { waitUntil: 'domcontentloaded' })
  await dpage.waitForSelector('.topbar-settings', { timeout: 25_000 })
  await dpage.waitForTimeout(1200)

  // 注入探针按钮（固定在左下角、不影响应用布局）
  await dpage.evaluate(() => {
    const host = document.createElement('div')
    host.id = 'btn-probe'
    host.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:99999;display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:10px;background:#fff;border:1px solid #ddd;border-radius:12px'
    host.innerHTML = `
      <button id="probe-default" class="btn">默认按钮</button>
      <button id="probe-primary" class="btn btn-primary">主要按钮</button>
      <button id="probe-danger" class="btn btn-danger">危险按钮</button>
      <button id="probe-sm" class="btn btn-sm">小按钮</button>
      <button id="probe-disabled" class="btn btn-primary" disabled>禁用按钮</button>
    `
    document.body.appendChild(host)
  })

  const states = {}
  for (const [key, sel] of [['default', '#probe-default'], ['primary', '#probe-primary'], ['danger', '#probe-danger']]) {
    const base = await styleOf(dpage, sel, ['backgroundColor', 'color', 'borderColor', 'height', 'fontSize', 'fontWeight'])
    const baseContrast = contrast(base.color, base.backgroundColor)
    assert.ok(baseContrast >= 4.5, `${key} 按钮默认态文字对比度不足：${baseContrast.toFixed(2)}`)
    assert.ok(parseFloat(base.height) >= 40, `${key} 按钮默认高度应 ≥ 40px，实际 ${base.height}`)
    assert.ok(Number(base.fontWeight) >= 600, `${key} 按钮字重应 ≥ 600，实际 ${base.fontWeight}`)

    await dpage.locator(sel).hover()
    await dpage.waitForTimeout(220)
    const hover = await styleOf(dpage, sel, ['backgroundColor', 'borderColor', 'color'])
    assert.notEqual(hover.backgroundColor, base.backgroundColor, `${key} 按钮悬停态背景应有可感知变化`)
    const hoverContrast = contrast(hover.color, hover.backgroundColor)
    assert.ok(hoverContrast >= 4.5, `${key} 按钮悬停态文字对比度不足：${hoverContrast.toFixed(2)}`)

    const box = await rectOf(dpage.locator(sel))
    await dpage.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await dpage.mouse.down()
    await dpage.waitForTimeout(180)
    const active = await styleOf(dpage, sel, ['backgroundColor', 'transform'])
    await dpage.mouse.up()
    assert.notEqual(active.backgroundColor, base.backgroundColor, `${key} 按钮按下态背景应有变化`)
    assert.ok(/matrix\(1,\s*0,\s*0,\s*1,\s*0,\s*1\)/.test(active.transform), `${key} 按钮按下态应有 1px 下沉反馈，实际 ${active.transform}`)
    states[key] = { base, hover, active, baseContrast: Number(baseContrast.toFixed(2)), hoverContrast: Number(hoverContrast.toFixed(2)) }
    await dpage.mouse.move(10, 10)
    await dpage.waitForTimeout(160)
  }

  // 焦点可见环（键盘导航）
  await dpage.keyboard.press('Tab')
  await dpage.evaluate(() => document.getElementById('probe-primary').focus())
  await dpage.waitForTimeout(260)
  const focusInfo = await dpage.evaluate(() => {
    const el = document.getElementById('probe-primary')
    const cs = getComputedStyle(el)
    return { focusVisible: el.matches(':focus-visible'), boxShadow: cs.boxShadow, outline: cs.outlineStyle }
  })
  assert.ok(focusInfo.focusVisible, '键盘聚焦时按钮应命中 :focus-visible')
  assert.ok(/0px 0px 0px 4px/.test(focusInfo.boxShadow) && focusInfo.boxShadow.includes('rgb(22, 104, 224)'), `聚焦态应显示清晰焦点环，实际 ${focusInfo.boxShadow}`)
  r.focusInfo = focusInfo

  // 禁用态：不透明塌陷、文字仍可读、悬停不变色、禁止光标
  const disBase = await styleOf(dpage, '#probe-disabled', ['backgroundColor', 'color', 'borderColor', 'opacity', 'cursor', 'height'])
  assert.equal(disBase.opacity, '1', '禁用按钮不应靠 opacity 降低可读性')
  assert.equal(disBase.cursor, 'not-allowed', '禁用按钮应显示禁止光标')
  assert.equal(disBase.height, states.primary.base.height, '禁用按钮与可用按钮高度应保持一致')
  const disContrast = contrast(disBase.color, disBase.backgroundColor)
  assert.ok(disContrast >= 3, `禁用按钮文字对比度不足：${disContrast.toFixed(2)}`)
  await dpage.locator('#probe-disabled').hover({ force: true })
  await dpage.waitForTimeout(200)
  const disHover = await styleOf(dpage, '#probe-disabled', ['backgroundColor', 'color'])
  assert.equal(disHover.backgroundColor, disBase.backgroundColor, '禁用按钮悬停不得改变背景色')
  assert.equal(disHover.color, disBase.color, '禁用按钮悬停不得改变文字色')
  r.disabled = { ...disBase, contrast: Number(disContrast.toFixed(2)) }

  // 小按钮：高度层级清晰且不溢出文字
  const smInfo = await styleOf(dpage, '#probe-sm', ['height', 'fontSize'])
  const smOverflow = await dpage.locator('#probe-sm').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
  assert.ok(parseFloat(smInfo.height) < parseFloat(states.default.base.height), '小按钮应明显矮于默认按钮')
  assert.ok(parseFloat(smInfo.height) >= 32, '小按钮高度应 ≥ 32px')
  assert.ok(smOverflow, '小按钮文字不得被截断')
  r.sizes = { default: states.default.base.height, sm: smInfo.height }

  // 深色主题对比度
  await dpage.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
  await dpage.waitForTimeout(200)
  const dark = {}
  for (const [key, sel] of [['primary', '#probe-primary'], ['danger', '#probe-danger'], ['default', '#probe-default']]) {
    const s = await styleOf(dpage, sel, ['backgroundColor', 'color'])
    const c = contrast(s.color, s.backgroundColor)
    assert.ok(c >= 4.5, `深色主题 ${key} 按钮对比度不足：${c.toFixed(2)}`)
    dark[key] = Number(c.toFixed(2))
  }
  const darkDisabled = await styleOf(dpage, '#probe-disabled', ['backgroundColor', 'color'])
  assert.ok(contrast(darkDisabled.color, darkDisabled.backgroundColor) >= 3, '深色主题禁用按钮文字对比度不足')
  r.darkContrast = dark
  await dpage.evaluate(() => { document.documentElement.dataset.theme = 'light' })
  await dpage.waitForTimeout(200)

  // 设置-数据管理按钮组（桌面端）：网格对齐、间距一致、不溢出设置面板
  await dpage.locator('.topbar-settings').click()
  await dpage.locator('.settings-data-actions').waitFor({ state: 'visible', timeout: 5000 })
  const panel = await rectOf(dpage.locator('.settings-panel'))
  const actionInfo = await dpage.locator('.settings-data-actions .btn').evaluateAll((els) => els.map((el) => {
    const r = el.getBoundingClientRect()
    return { text: (el.textContent || '').trim(), left: r.left, right: r.right, top: r.top, width: r.width, height: r.height, scrollable: el.scrollWidth > el.clientWidth + 1 }
  }))
  assert.equal(actionInfo.length, 4, '数据管理应有 4 个操作按钮')
  for (const b of actionInfo) {
    assert.ok(b.left >= panel.left + 8 && b.right <= panel.right - 8, `按钮「${b.text}」超出设置面板边界`)
    assert.ok(!b.scrollable, `按钮「${b.text}」文字溢出`)
    assert.ok(b.height >= 38, `按钮「${b.text}」高度不足：${b.height}`)
  }
  assert.ok(Math.abs(actionInfo[0].width - actionInfo[1].width) <= 1.5, '导出/导入按钮应等宽对齐')
  assert.ok(Math.abs(actionInfo[0].top - actionInfo[1].top) <= 1, '导出/导入按钮应同行对齐')
  assert.ok(Math.abs(actionInfo[2].width - actionInfo[3].width) <= 1.5, '两个危险操作按钮应等宽')
  assert.ok(actionInfo[2].width > actionInfo[0].width * 1.8, '危险操作按钮应整行铺满')

  // 确认弹窗：桌面端底部按钮左右分布、右侧危险按钮对齐弹窗右侧
  await dpage.locator('.settings-data-reset').click()
  await dpage.locator('.data-reset-confirm').waitFor({ state: 'visible', timeout: 5000 })
  const modal = await rectOf(dpage.locator('.modal'))
  const footer = await rectOf(dpage.locator('.modal-footer'))
  const cancelBtn = await rectOf(dpage.locator('.modal-footer .btn').first())
  const confirmBtn = await rectOf(dpage.locator('.modal-footer .btn').last())
  assert.ok(Math.abs(cancelBtn.height - confirmBtn.height) <= 1, '弹窗底部两个按钮高度应一致')
  assert.ok(cancelBtn.left < modal.left + modal.width / 2 && confirmBtn.left > modal.left + modal.width / 2, '桌面端取消应靠左、确认应靠右')
  assert.ok(confirmBtn.right <= modal.right - 16 && confirmBtn.right >= modal.right - 28, '确认按钮应与弹窗右内边距对齐')
  assert.ok(confirmBtn.left - cancelBtn.right >= 10, '弹窗底部按钮间距应 ≥ 10px')
  assert.ok(Math.abs(footer.bottom - modal.bottom) <= 1, '弹窗底部操作区应贴在弹窗底部')
  const warn = await styleOf(dpage, '.data-reset-warning', ['color', 'backgroundColor', 'borderLeftWidth', 'fontSize'])
  const warnContrast = contrast(warn.color, warn.backgroundColor)
  assert.ok(warnContrast >= 4.5, `风险提示文字对比度不足：${warnContrast.toFixed(2)}`)
  assert.ok(parseFloat(warn.borderLeftWidth) >= 3, '风险提示应有左侧强调条')
  r.desktopModal = {
    cancel: { left: cancelBtn.left, width: cancelBtn.width, height: cancelBtn.height },
    confirm: { left: confirmBtn.left, width: confirmBtn.width, height: confirmBtn.height },
    warningContrast: Number(warnContrast.toFixed(2)),
    warningFontSize: warn.fontSize,
  }
  await dctx.close()

  // ==================== 2. 移动端：弹窗、设置、门禁三态 ====================
  const mctx = await browser.newContext({ viewport: { width: 375, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
  const mpage = await mctx.newPage()
  await prep(mpage)
  await mpage.goto(BASE, { waitUntil: 'domcontentloaded' })
  await mpage.waitForSelector('.topbar-settings', { timeout: 25_000 })
  await mpage.waitForTimeout(1200)

  // 超大字号下设置按钮仍不溢出面板
  await mpage.evaluate(() => { document.documentElement.dataset.fontSize = 'xlarge' })
  await mpage.waitForTimeout(200)
  await mpage.locator('.topbar-settings').click()
  await mpage.locator('.settings-data-actions').waitFor({ state: 'visible', timeout: 5000 })
  const mPanel = await rectOf(mpage.locator('.settings-panel'))
  const mActions = await mpage.locator('.settings-data-actions .btn').evaluateAll((els) => els.map((el) => {
    const r = el.getBoundingClientRect()
    return { text: (el.textContent || '').trim(), left: r.left, right: r.right, width: r.width, height: r.height, overflow: el.scrollWidth > el.clientWidth + 1 }
  }))
  for (const b of mActions) {
    assert.ok(b.left >= mPanel.left + 8 && b.right <= mPanel.right - 8, `移动端按钮「${b.text}」超出设置面板`)
    assert.ok(!b.overflow, `移动端 xlarge 字号下按钮「${b.text}」溢出`)
    assert.ok(b.height >= 40, `移动端按钮「${b.text}」高度应 ≥ 40px，实际 ${b.height}`)
  }
  assert.ok(mActions[3].height >= 44, '移动端「清除本地缓存并同步云端」高度应 ≥ 44px')
  assert.ok(mActions[0].width > 0 && mActions.every((b) => b.width > 120), '移动端按钮宽度应保持可读可点')
  r.mobileActions = mActions.map((b) => ({ text: b.text, width: Number(b.width.toFixed(1)), height: Number(b.height.toFixed(1)) }))
  await mpage.evaluate(() => { document.documentElement.dataset.fontSize = 'large' })
  await mpage.waitForTimeout(200)

  // 确认弹窗（移动端全屏抽屉）
  await mpage.locator('.settings-data-reset').click()
  await mpage.locator('.data-reset-confirm').waitFor({ state: 'visible', timeout: 5000 })
  await mpage.waitForTimeout(300)
  const mFooter = await rectOf(mpage.locator('.modal-footer'))
  const mCancel = await rectOf(mpage.locator('.modal-footer .btn').first())
  const mConfirm = await rectOf(mpage.locator('.modal-footer .btn').last())
  assert.ok(Math.abs(mFooter.bottom - 780) <= 1, `移动端弹窗底部操作区应吸底，实际 bottom=${mFooter.bottom}`)
  assert.ok(mCancel.height >= 44 && mConfirm.height >= 44, '移动端弹窗按钮可点按高度应 ≥ 44px')
  assert.ok(mCancel.width >= 100 && mConfirm.width >= 100, '移动端弹窗按钮应等宽且足够宽')
  assert.ok(Math.abs(mCancel.width - mConfirm.width) <= 2, '移动端弹窗按钮应等宽对齐')
  assert.ok(mCancel.right <= mConfirm.left - 8, '移动端弹窗按钮间距应 ≥ 8px')
  assert.ok(mConfirm.right <= 375 - 12 && mCancel.left >= 12, '移动端弹窗按钮应保留左右安全边距')
  const mOverflow = await mpage.locator('.modal-footer .btn').evaluateAll((els) => els.map((el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1))
  assert.ok(mOverflow.every(Boolean), '移动端弹窗按钮文字不得被裁切')
  r.mobileModal = { cancel: { width: Number(mCancel.width.toFixed(1)), height: mCancel.height }, confirm: { width: Number(mConfirm.width.toFixed(1)), height: mConfirm.height }, footerBottom: mFooter.bottom }

  // 320px 窄屏仍不溢出
  await mpage.setViewportSize({ width: 320, height: 640 })
  await mpage.waitForTimeout(250)
  const narrow = await mpage.locator('.modal-footer .btn').evaluateAll((els) => els.map((el) => {
    const r = el.getBoundingClientRect()
    return { left: r.left, right: r.right, height: r.height, clipped: el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1 }
  }))
  assert.ok(narrow.every((b) => b.left >= 8 && b.right <= 312 && !b.clipped && b.height >= 44), `320px 窄屏弹窗按钮异常：${JSON.stringify(narrow)}`)
  await mpage.setViewportSize({ width: 375, height: 780 })

  // 触发清除 → 门禁 awaiting-login 态
  await mpage.locator('.data-reset-confirm-btn').click()
  await mpage.waitForSelector('.cloud-reset-gate[data-phase="awaiting-login"]', { timeout: 20_000 })
  await mpage.waitForTimeout(400)
  const gateCard = await rectOf(mpage.locator('.cloud-reset-card'))
  const loginBtn = await rectOf(mpage.locator('.cloud-reset-login'))
  const loginStyle = await styleOf(mpage, '.cloud-reset-login', ['backgroundColor', 'color'])
  const loginContrast = contrast(loginStyle.color, loginStyle.backgroundColor)
  assert.ok(loginContrast >= 4.5, `门禁登录按钮对比度不足：${loginContrast.toFixed(2)}`)
  assert.ok(loginBtn.height >= 44, '门禁登录按钮高度应 ≥ 44px')
  assert.ok(loginBtn.width >= gateCard.width - 40, '门禁登录按钮应整行铺满卡片')
  assert.ok(Math.abs((gateCard.left + gateCard.width / 2) - (loginBtn.left + loginBtn.width / 2)) <= 1.5, '门禁登录按钮应在卡片内水平居中')
  const scope = await styleOf(mpage, '.cloud-reset-scope', ['color', 'backgroundColor'])
  const cardBg = await styleOf(mpage, '.cloud-reset-card', ['backgroundColor'])
  const scopeContrast = contrast(scope.color, cardBg.backgroundColor)
  assert.ok(scopeContrast >= 4.5, `清理范围说明文字对比度不足：${scopeContrast.toFixed(2)}`)
  r.gateAwaiting = { login: { width: Number(loginBtn.width.toFixed(1)), height: loginBtn.height, contrast: Number(loginContrast.toFixed(2)) }, scopeContrast: Number(scopeContrast.toFixed(2)) }

  // 门禁 error 态：错误提示可读、重试/重新登录按钮等宽堆叠、不溢出
  await mpage.evaluate(({ markerKey }) => {
    localStorage.setItem(markerKey, JSON.stringify({ phase: 'error', stage: 'pull', error: '模拟云端故障 · 请稍后重试 · 错误码 500', startedAt: Date.now(), updatedAt: Date.now() }))
  }, { markerKey: MARKER_KEY })
  await mpage.reload({ waitUntil: 'domcontentloaded' })
  await mpage.waitForSelector('.cloud-reset-gate[data-phase="error"]', { timeout: 20_000 })
  await mpage.waitForTimeout(400)
  const errBox = await styleOf(mpage, '.cloud-reset-error', ['color', 'backgroundColor'])
  const errContrast = contrast(errBox.color, errBox.backgroundColor)
  assert.ok(errContrast >= 4.5, `错误提示文字对比度不足：${errContrast.toFixed(2)}`)
  const retry = await rectOf(mpage.locator('.cloud-reset-retry'))
  const relogin = await rectOf(mpage.locator('.cloud-reset-relogin'))
  assert.ok(retry.height >= 44 && relogin.height >= 44, '错误态重试/重新登录按钮高度应 ≥ 44px')
  assert.ok(Math.abs(retry.width - relogin.width) <= 2, '错误态两个按钮应等宽')
  assert.ok(retry.right <= 375 - 12 && relogin.left >= 12, '错误态按钮应保留安全边距')
  assert.ok(retry.bottom <= relogin.top || relogin.bottom <= retry.top || Math.abs(retry.top - relogin.top) <= 1, '错误态按钮应整齐排列')
  assert.ok(relogin.top > retry.top + 10 || Math.abs(relogin.top - retry.top) <= 1, '错误态按钮不应重叠')
  r.gateError = { errorContrast: Number(errContrast.toFixed(2)), retry: { width: Number(retry.width.toFixed(1)), height: retry.height }, relogin: { width: Number(relogin.width.toFixed(1)), height: relogin.height } }

  // 门禁 done 态：进入应用按钮整行铺满且状态文字对比度达标
  await mpage.evaluate(({ markerKey }) => {
    localStorage.setItem(markerKey, JSON.stringify({ phase: 'done', pulled: 3, user: { id: 'u', name: '测试用户' }, startedAt: Date.now() - 5000, updatedAt: Date.now(), completedAt: Date.now(), message: '已从云端恢复 3 项最新数据' }))
  }, { markerKey: MARKER_KEY })
  await mpage.reload({ waitUntil: 'domcontentloaded' })
  await mpage.waitForSelector('.cloud-reset-gate[data-phase="done"]', { timeout: 20_000 })
  await mpage.waitForTimeout(400)
  const doneCard = await rectOf(mpage.locator('.cloud-reset-card'))
  const enter = await rectOf(mpage.locator('.cloud-reset-enter'))
  const doneStatus = await styleOf(mpage, '.cloud-reset-status-done', ['color'])
  const doneCardBg = await styleOf(mpage, '.cloud-reset-card', ['backgroundColor'])
  const doneContrast = contrast(doneStatus.color, doneCardBg.backgroundColor)
  assert.ok(doneContrast >= 4.5, `同步完成状态文字对比度不足：${doneContrast.toFixed(2)}`)
  assert.ok(enter.height >= 44 && enter.width >= doneCard.width - 40, '进入应用按钮应整行铺满且高度 ≥ 44px')
  r.gateDone = { enter: { width: Number(enter.width.toFixed(1)), height: enter.height }, statusContrast: Number(doneContrast.toFixed(2)) }

  // 完成态手动「立即进入应用」按钮仍可提前跳过等待
  await mpage.locator('.cloud-reset-enter').click()
  await mpage.waitForSelector('.topbar-settings', { timeout: 20_000 })
  assert.equal(await mpage.evaluate((key) => localStorage.getItem(key), MARKER_KEY), null, '点击立即进入应用后应移除重置标记')

  await mctx.close()
  assert.deepEqual(errors, [], `页面运行期不应报错：${errors.join(' | ')}`)
  console.log('e2e-button-system PASS', JSON.stringify(r))
} catch (err) {
  console.error('e2e-button-system FAIL', err)
  process.exitCode = 1
} finally {
  await browser.close()
  if (localServer) await new Promise((resolve) => localServer.close(resolve))
}

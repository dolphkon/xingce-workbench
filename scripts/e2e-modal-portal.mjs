// E2E：弹窗挂载与层级防遮挡回归
// 覆盖：
// 1. 设置-数据管理弹出的「清除本地缓存并同步云端」确认弹窗挂载在 body，不受设置面板 overflow/层叠上下文裁剪
// 2. 全屏遮罩覆盖整个视口、弹窗居中且完整可见，位于所有业务浮层之上
// 3. 弹窗打开时背景滚动锁定，关闭后恢复
// 4. 窄屏（390 / 320）与桌面端一致，清空数据确认弹窗同样走 Portal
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

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const errors = []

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

async function measureModal(page) {
  return page.evaluate(() => {
    const overlay = document.querySelector('.modal-overlay')
    const modal = document.querySelector('.modal')
    const panel = document.querySelector('.settings-panel')
    if (!overlay || !modal) return { missing: true }
    const o = overlay.getBoundingClientRect()
    const m = modal.getBoundingClientRect()
    const p = panel?.getBoundingClientRect()
    const btns = [...modal.querySelectorAll('.modal-footer .btn')].map((el) => {
      const r = el.getBoundingClientRect()
      return { text: (el.textContent || '').trim(), left: r.left, right: r.right, top: r.top, bottom: r.bottom }
    })
    return {
      parent: overlay.parentElement?.tagName,
      isPortal: overlay.parentElement === document.body,
      role: overlay.getAttribute('role'),
      zIndex: Number(getComputedStyle(overlay).zIndex),
      panelZ: panel ? Number(getComputedStyle(panel).zIndex) : 0,
      bodyOverflow: getComputedStyle(document.body).overflow,
      viewport: { w: innerWidth, h: innerHeight },
      overlay: { x: o.x, y: o.y, w: o.width, h: o.height },
      modal: { x: m.x, y: m.y, w: m.width, h: m.height, right: m.right, bottom: m.bottom },
      title: modal.querySelector('.modal-header h2')?.textContent?.trim(),
      btns,
      panel: p ? { x: p.x, right: p.right } : null,
    }
  })
}

function assertModalHealthy(info, label) {
  assert.ok(!info.missing, `${label}：弹窗应存在`)
  assert.equal(info.isPortal, true, `${label}：弹窗必须挂载到 body（当前父节点 ${info.parent}）`)
  assert.equal(info.role, 'dialog', `${label}：弹窗应声明 dialog 语义`)
  assert.ok(info.zIndex > info.panelZ, `${label}：弹窗层级必须高于设置面板`)
  assert.equal(info.bodyOverflow, 'hidden', `${label}：弹窗打开时应锁定背景滚动`)
  assert.ok(Math.abs(info.overlay.x) <= 1 && Math.abs(info.overlay.y) <= 1, `${label}：遮罩应覆盖视口左上角`)
  assert.ok(Math.abs(info.overlay.w - info.viewport.w) <= 1 && Math.abs(info.overlay.h - info.viewport.h) <= 1, `${label}：遮罩应覆盖整个视口`)
  assert.ok(info.modal.x >= -1 && info.modal.y >= -1, `${label}：弹窗不得偏移到视口外`)
  assert.ok(info.modal.right <= info.viewport.w + 1 && info.modal.bottom <= info.viewport.h + 1, `${label}：弹窗不得被视口裁切`)
  assert.ok(info.modal.w >= Math.min(info.viewport.w - 32, 340), `${label}：弹窗宽度应与视口匹配，实际 ${info.modal.w}`)
  for (const btn of info.btns) {
    assert.ok(btn.left >= -1 && btn.right <= info.viewport.w + 1, `${label}：底部按钮「${btn.text}」不得被裁切`)
  }
}

try {
  for (const vp of [{ width: 1280, height: 860 }, { width: 390, height: 844 }, { width: 320, height: 640 }]) {
    const label = `${vp.width}x${vp.height}`
    const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: vp.width < 500 ? 2 : 1 })
    const page = await ctx.newPage()
    await prep(page)
    await page.goto(BASE, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('.topbar-settings', { timeout: 25_000 })
    await page.waitForTimeout(1000)

    // 模拟业务中更高层的 fixed 浮层，验证弹窗始终在其之上
    await page.evaluate(() => {
      const el = document.createElement('div')
      el.id = 'competing-layer'
      el.style.cssText = 'position:fixed;left:0;top:0;width:50vw;height:100vh;background:#fff;z-index:1400;pointer-events:none'
      document.body.appendChild(el)
    })

    await page.locator('.topbar-settings').click()
    await page.waitForTimeout(250)
    await page.locator('.settings-data-actions').scrollIntoViewIfNeeded()
    await page.locator('.settings-data-reset').click()
    await page.waitForTimeout(300)
    const info = await measureModal(page)
    assert.equal(info.title, '清除本地缓存并同步云端', `${label}：应打开清除本地缓存确认弹窗`)
    assertModalHealthy(info, label)
    assert.ok(info.zIndex > 1400, `${label}：弹窗应高于编辑器浮层(z-index 1400)`)

    await page.locator('.modal-header .icon-btn').click()
    await page.waitForTimeout(200)
    assert.equal(await page.locator('.modal-overlay').count(), 0, `${label}：关闭后弹窗应移除`)
    assert.notEqual(await page.evaluate(() => getComputedStyle(document.body).overflow), 'hidden', `${label}：关闭后应恢复背景滚动`)

    // 清空数据确认弹窗也走同一 Portal
    await page.locator('.settings-data-danger').click()
    await page.waitForTimeout(250)
    const clearInfo = await measureModal(page)
    assert.equal(clearInfo.title, '请确认', `${label}：应打开清空数据确认弹窗`)
    assertModalHealthy(clearInfo, `${label}/清空数据`)

    await ctx.close()
  }
  assert.deepEqual(errors, [], `页面不应出现运行时异常：${errors.join(' | ')}`)
  console.log('e2e-modal-portal PASS (desktop 1280 + mobile 390/320, portal + z-index + full viewport + scroll lock)')
} finally {
  await browser.close()
  if (localServer) localServer.close()
}

// E2E：同步入口收敛——错题库页面不再显示醒目的云同步蓝色横幅
// 顶部极简同步按钮的渲染/点击逻辑由 test-sync-entry.mjs 单测覆盖（本地 dev 环境 CLOUD_AVAILABLE=false，按钮不渲染属预期）
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1366, height: 900 } })
const errors = []
page.on('pageerror', (e) => {
  const msg = String(e)
  if (/tesseract|worker\.min\.js|importScripts/i.test(msg)) return
  errors.push(msg)
})

await page.goto(BASE + '#/mistakes', { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(2000)
const r = {}

// 1. 错题库页面主体不再有蓝色同步 notice 横幅
r.pageNoticeCount = await page.locator('main.page .notice').count()
assert.equal(r.pageNoticeCount, 0, '错题库页面不应再有云同步蓝色横幅')

// 2. 页面无「登录并同步 / 云同步已开启 / 立即同步」等横幅文案
const bodyText = await page.locator('body').textContent() || ''
r.bannerTexts = ['登录并同步', '重新登录并同步', '云同步已开启', '正在同步云端错题'].filter((t) => bodyText.includes(t))
assert.deepEqual(r.bannerTexts, [], '不应残留旧横幅按钮/提示文案')

// 3. 顶部设置入口仍在（同步的完整操作仍在设置面板）
r.settingsCount = await page.locator('.topbar-settings').count()
assert.equal(r.settingsCount, 1, '顶部设置入口应保留')

// 4. 同步中旋转动画 CSS 生效：注入同 class 元素，读取计算样式的 animation-name
const anim = await page.evaluate(() => {
  const el = document.createElement('div')
  el.className = 'topbar-sync-mini syncing'
  el.innerHTML = '<svg></svg>'
  document.body.appendChild(el)
  const name = getComputedStyle(el.querySelector('svg')).animationName
  el.remove()
  return name
})
r.syncAnimationName = anim
assert.equal(anim, 'tsb-spin', '同步中图标应应用 tsb-spin 旋转动画')

// 5. 无 JS 报错
r.errors = errors
assert.deepEqual(errors, [], '不应有 JS 报错')

console.log('E2E 同步入口收敛：PASS')
console.log(JSON.stringify(r, null, 2))
await browser.close()

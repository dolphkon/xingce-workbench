// 取消独立全屏：左侧面板展开/折叠后正文占满；折叠态仍可编辑、大纲跳转与超链接持久化
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
await page.goto(BASE + '#/knowledge')
await page.waitForSelector('.fw-new-doc', { timeout: 8000 })
const r = {}

r.fullscreenEntry = await page.locator('[title="全屏阅读"]').count()
await page.locator('.fw-new-doc').click()
await page.waitForSelector('.kb-be-editor .kb-be-content', { timeout: 8000 })
await page.locator('.kb-be-content').first().click()
await page.keyboard.type('# 折叠大纲标题')
await page.waitForTimeout(200)
await page.keyboard.press('Enter')
await page.keyboard.type('正文文字')
await page.waitForTimeout(150)

// 折叠左侧面板：面板宽度归零、正文占满、保留重新展开的入口
const mainBefore = await page.locator('.fw-main').evaluate((el) => Math.round(el.getBoundingClientRect().width))
await page.locator('.fw-side-toggle').click()
await page.waitForTimeout(280)
r.collapsed = await page.evaluate(() => ({
  sidebarWidth: Math.round(document.querySelector('.fw-sidebar').getBoundingClientRect().width),
  mainWidth: Math.round(document.querySelector('.fw-main').getBoundingClientRect().width),
  restore: document.querySelectorAll('.fw-side-restore').length,
  saved: localStorage.getItem('xingce-kb-sidebar'),
  immersive: document.querySelectorAll('.kb-immersive').length,
  editors: document.querySelectorAll('.kb-be-editor').length,
  outline: document.querySelectorAll('.fw-doc-outline').length,
}))
r.mainBefore = mainBefore

// 折叠态：大纲跳转与超链接仍然可用，且编辑器实例只有 1 个
const outlineItems = await page.locator('.fw-doc-outline .fw-outline-item').allInnerTexts()
r.outlineItems = outlineItems
if (outlineItems.length) {
  await page.locator('.fw-doc-outline .fw-outline-item').first().click()
  await page.waitForTimeout(150)
  r.outlineActive = await page.locator('.fw-doc-outline .fw-outline-item.active').count()
}
const paper = page.locator('.kb-be-editor .kb-be-content').last()
const box = await paper.boundingBox()
// 正文段落顶格（无首行缩进）；按实际缩进计算拖拽起点，保证选中完整文字
const indent = await paper.evaluate((el) => parseFloat(getComputedStyle(el).textIndent) || 0)
await page.mouse.move(box.x + indent + 2, box.y + box.height / 2)
await page.mouse.down()
await page.mouse.move(box.x + indent + 80, box.y + box.height / 2, { steps: 8 })
await page.mouse.up()
await page.waitForTimeout(150)
r.sel = await page.evaluate(() => window.getSelection()?.toString())
await page.locator('.kb-be-toolbar button[title^="超链接"]').click()
await page.locator('.kb-be-popover input').first().fill('example.com')
await page.locator('.kb-be-popover button.btn-primary').click()
await page.waitForTimeout(200)
r.linkOk = await page.locator('.kb-be-editor a[href="https://example.com"]').count()
// 等待 800ms 自动保存落盘后再刷新
await page.waitForTimeout(1100)

// 刷新后折叠状态保持；重新展开恢复宽度与文件树
await page.reload()
await page.waitForSelector('.kb-be-editor .kb-be-content', { timeout: 8000 })
await page.waitForTimeout(220)
r.afterReloadCollapsed = await page.evaluate(() => ({
  sidebarWidth: Math.round(document.querySelector('.fw-sidebar').getBoundingClientRect().width),
  restore: document.querySelectorAll('.fw-side-restore').length,
  editors: document.querySelectorAll('.kb-be-editor').length,
}))
await page.locator('.fw-side-restore').click()
await page.waitForTimeout(260)
r.expanded = await page.evaluate(() => ({
  sidebarWidth: Math.round(document.querySelector('.fw-sidebar').getBoundingClientRect().width),
  mainWidth: Math.round(document.querySelector('.fw-main').getBoundingClientRect().width),
  tree: document.querySelectorAll('.fw-tree').length,
}))
r.mainHasLink = await page.locator('.kb-be-editor a[href="https://example.com"]').count()
r.errors = errors

console.log(JSON.stringify(r, null, 2))
await browser.close()
const ok = errors.length === 0
  && r.fullscreenEntry === 0
  && r.collapsed.sidebarWidth === 0 && r.collapsed.mainWidth > r.mainBefore
  && r.collapsed.restore === 1 && r.collapsed.saved === '0' && r.collapsed.immersive === 0
  && r.collapsed.editors === 1 && r.collapsed.outline === 1
  && r.outlineItems.includes('折叠大纲标题') && r.outlineActive === 1
  && r.sel === '正文文字' && r.linkOk === 1
  && r.afterReloadCollapsed.sidebarWidth === 0 && r.afterReloadCollapsed.restore === 1 && r.afterReloadCollapsed.editors === 1
  && r.expanded.sidebarWidth > 200 && r.expanded.mainWidth < r.collapsed.mainWidth && r.expanded.tree === 1
  && r.mainHasLink === 1
console.log(ok ? '\nE2E PASS: 侧栏折叠占满 + 单编辑器 + 大纲/超链接持久化验证通过' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)

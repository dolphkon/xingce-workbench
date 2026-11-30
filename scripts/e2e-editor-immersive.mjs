// 临时探针：全屏阅读 单实例 / 大纲 / 空块正文模式 / 超链接
import { chromium } from 'playwright-core'
const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
await page.goto(BASE + '#/knowledge')
await page.waitForSelector('.fw-new-doc', { timeout: 8000 })
await page.locator('.fw-new-doc').click()
await page.waitForSelector('.kb-be-editor .kb-be-content', { timeout: 8000 })
const r = {}
// 造一个带标题的文档
await page.locator('.kb-be-content').first().click()
await page.keyboard.type('# 全屏大纲标题')
await page.waitForTimeout(200)
await page.keyboard.press('Enter')
await page.keyboard.type('正文文字')
await page.waitForTimeout(150)
// 进全屏
await page.locator('.fw-action[title="全屏阅读"]').click()
await page.waitForTimeout(300)
r.immersiveVisible = await page.locator('.kb-immersive').count()
r.editorCount = await page.locator('.kb-be-editor').count()   // 应为 1（单实例）
r.outlineInImmersive = await page.locator('.kb-immersive .fw-doc-outline').count()
r.outlineItems = await page.locator('.kb-immersive .fw-outline-item').allInnerTexts()
// 大纲跳转高亮
if (r.outlineItems.length) {
  await page.locator('.kb-immersive .fw-outline-item').first().click()
  await page.waitForTimeout(200)
  r.outlineActive = await page.locator('.kb-immersive .fw-outline-item.active').count()
}
// 超链接：全屏里选正文文字插入
const paper = page.locator('.kb-immersive-paper .kb-be-content').last()
const box = await paper.boundingBox()
await page.mouse.move(box.x + 2, box.y + box.height / 2)
await page.mouse.down()
await page.mouse.move(box.x + 80, box.y + box.height / 2, { steps: 8 })
await page.mouse.up()
await page.waitForTimeout(150)
r.sel = await page.evaluate(() => window.getSelection()?.toString())
await page.locator('.kb-be-toolbar button[title^="超链接"]').click()
await page.locator('.kb-be-popover input').first().fill('example.com')
await page.locator('.kb-be-popover button.btn-primary').click()
await page.waitForTimeout(200)
r.linkHtml = await paper.innerHTML()
r.linkOk = /<a[^>]+href="https:\/\/example\.com"[^>]*>/.test(r.linkHtml)
// 退出全屏，确认主界面单实例恢复且内容保留
await page.locator('.kb-immersive-close').click()
await page.waitForTimeout(300)
r.editorCountAfterExit = await page.locator('.kb-be-editor').count()
r.mainHasLink = await page.locator('.kb-be-editor a[href="https://example.com"]').count()
r.errors = errors
console.log(JSON.stringify(r, null, 2))
await browser.close()
const ok = errors.length === 0
  && r.immersiveVisible === 1
  && r.editorCount === 1                       // 全屏时只有一个编辑器实例（无双实例竞争）
  && r.outlineInImmersive === 1
  && r.outlineItems.includes('全屏大纲标题')
  && r.outlineActive === 1
  && r.sel === '正文文字'
  && r.linkOk === true
  && r.editorCountAfterExit === 1
  && r.mainHasLink === 1                       // 退出全屏后内容持久化
console.log(ok ? '\nE2E PASS: 全屏单实例 + 大纲跳转 + 超链接插入与持久化验证通过' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)

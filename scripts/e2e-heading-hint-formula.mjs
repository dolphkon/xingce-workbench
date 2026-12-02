// 标题级别轻量注释 + 公式插入（图片识别入口与可读性）E2E
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
page.on('console', (m) => {
  if (m.type() !== 'error') return
  const text = m.text()
  if (/Failed to load resource|ERR_CONNECTION|status of 404/.test(text)) return
  errors.push('console: ' + text)
})

const BN = '.kb-be-editor [contenteditable]'
const r = {}
const resetDoc = async (title) => {
  await page.goto(BASE + '#/knowledge')
  await page.waitForSelector('.fw-new-doc', { timeout: 8000 })
  await page.locator('.fw-new-doc').click()
  await page.waitForSelector(BN, { timeout: 8000 })
  await page.locator('.fw-doc-title').fill(title)
  await page.locator(BN).first().click()
  await page.waitForTimeout(150)
}
const hintText = () => page.locator('.kb-be-level-hint').first().textContent().catch(() => '')

// ── 标题级别注释：只在段首/选区出现，正文中间不出现 ──
await resetDoc('标题级别注释')
await page.keyboard.type('# 一级标题')
await page.waitForTimeout(250)
r.h1Type = await page.locator('.kb-be-block').first().getAttribute('class')
r.hintAtEnd = await page.locator('.kb-be-level-hint').count()
await page.keyboard.press('Home')
await page.waitForTimeout(180)
r.hintAtStart = await page.locator('.kb-be-level-hint').count()
r.hintTextAtStart = await hintText()
await page.keyboard.press('End')
await page.waitForTimeout(180)
r.hintAfterEnd = await page.locator('.kb-be-level-hint').count()
await page.keyboard.down('Shift')
for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowLeft')
await page.keyboard.up('Shift')
await page.waitForTimeout(180)
r.hintWithSelection = await page.locator('.kb-be-level-hint').count()
r.selectionIsActive = await page.evaluate(() => !window.getSelection()?.isCollapsed)
await page.keyboard.press('ArrowRight')
await page.keyboard.press('Enter')
await page.keyboard.type('普通正文')
await page.waitForTimeout(150)
await page.keyboard.press('Home')
await page.waitForTimeout(180)
r.hintOnPlainBlock = await page.locator('.kb-be-level-hint').count()
await page.keyboard.press('End')
await page.keyboard.press('Enter')
await page.waitForTimeout(200)
await page.keyboard.type('### 三级标题')
await page.waitForTimeout(250)
r.h3Type = await page.locator('.kb-be-block').last().getAttribute('class')
await page.keyboard.press('Home')
await page.waitForTimeout(180)
r.hintH3Text = await hintText()

// ── 公式：图片识别入口 + 输入渲染可读性 + 插入持久化 ──
await resetDoc('公式图片识别与可读性')
await page.keyboard.type('ABC')
await page.keyboard.down('Shift')
for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft')
await page.keyboard.up('Shift')
await page.waitForTimeout(200)
await page.locator('.kb-be-toolbar button[title="行内公式"]').click()
await page.waitForSelector('.kb-be-popover', { timeout: 5000 })
r.formulaTitle = await page.locator('.kb-be-popover-title').textContent()
r.ocrButton = await page.locator('.kb-be-popover button:has-text("图片识别")').count()
r.ocrFileAccept = await page.locator('.kb-be-popover input[type="file"]').getAttribute('accept')
await page.locator('.kb-be-popover input.kb-be-input').fill('x^2 + \\frac{a}{b} + \\alpha')
await page.waitForTimeout(150)
r.previewHtml = await page.locator('.kb-be-formula-preview').innerHTML()
r.previewFontSize = await page.locator('.kb-be-formula-preview .kb-be-formula').evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
r.bodyFontSize = await page.locator('.kb-be-content').first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
await page.locator('.kb-be-popover button.btn-primary').click()
await page.waitForTimeout(250)
r.formulaInBody = await page.locator('.kb-be-content .kb-be-formula').count()
r.formulaData = await page.locator('.kb-be-content .kb-be-formula').first().getAttribute('data-formula')
r.popoverClosed = await page.locator('.kb-be-popover').count()
// 编辑器的自动保存是 800ms debounce，等落盘后再刷新
await page.waitForTimeout(1300)
await page.reload()
await page.waitForSelector(BN, { timeout: 8000 })
await page.waitForTimeout(300)
r.formulaAfterReload = await page.locator('.kb-be-content .kb-be-formula').count()
r.formulaRenderedAfterReload = await page.locator('.kb-be-content .kb-be-formula sup').count()

r.errors = errors
const ok =
  r.h1Type.includes('kb-be-number') === false && /kb-be-h1/.test(r.h1Type)
  && r.hintAtEnd === 0 && r.hintAtStart === 1 && r.hintTextAtStart === 'H1'
  && r.hintAfterEnd === 0 && r.hintWithSelection === 1 && r.selectionIsActive === true
  && r.hintOnPlainBlock === 0 && r.hintH3Text === 'H3'
  && /图片|截图/.test(r.formulaTitle || '') && r.ocrButton === 1 && r.ocrFileAccept === 'image/*'
  && /<sup>2<\/sup>/.test(r.previewHtml) && r.previewHtml.includes('kb-be-frac') && r.previewHtml.includes('α')
  && r.previewFontSize > r.bodyFontSize
  && r.formulaInBody === 1 && (r.formulaData || '').includes('frac') && r.popoverClosed === 0
  && r.formulaAfterReload === 1 && r.formulaRenderedAfterReload >= 1
  && r.errors.length === 0

console.log(JSON.stringify(r, null, 2))
console.log(ok ? '\nE2E PASS: 标题级别注释与公式识别入口/可读性验证通过' : '\nE2E FAIL')
await browser.close()
process.exit(ok ? 0 : 1)

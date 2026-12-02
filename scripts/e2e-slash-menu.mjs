/**
 * 斜杠工具列表：触发与隐藏
 * 1) 只在「行首输入 /」时弹出（行中 24/7、路径 a/b 一律不弹）
 * 2) 弹出后继续输入匹配字符 → 收窄筛选、弹窗保留
 * 3) 弹出后输入不匹配字符 → 立即收起，且文字/光标一字不差
 * 4) 删除斜杠 → 收起
 * 5) Esc → 收起，之后继续打字不再弹
 * 6) 弹窗内 ↵ 仍能插入块
 */
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE ?? 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const BN = '.kb-be-editor [contenteditable]'

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
const page = await ctx.newPage()
const errors = []
page.on('console', (msg) => {
  if (msg.type() !== 'error') return
  const text = msg.text()
  if (/Failed to load resource|ERR_CONNECTION|status of 404/.test(text)) return
  errors.push(text)
})
page.on('pageerror', (err) => errors.push(String(err)))

await page.goto(`${BASE}#/knowledge`)
await page.waitForSelector('.fw-new-doc', { timeout: 10000 })
await page.locator('.fw-new-doc').click()
await page.waitForSelector(BN, { timeout: 10000 })
await page.locator('.fw-doc-title').fill('slash-e2e')
await page.waitForTimeout(300)

const wait = (ms = 200) => page.waitForTimeout(ms)
const menuCount = () => page.locator('.kb-be-slash').count()
const names = () => page.locator('.kb-be-slash-item .kb-be-slash-name').allInnerTexts()
const firstText = () => page.locator(BN).first().innerText()
const lastText = () => page.locator(BN).last().innerText()
const clearFirst = async () => {
  const el = page.locator(BN).first()
  await el.click()
  await el.evaluate((node) => { node.innerHTML = ''; node.dispatchEvent(new Event('input', { bubbles: true })) })
  await page.keyboard.press('Home')
  await wait(120)
}
const caretInfo = () => page.evaluate(() => {
  const sel = window.getSelection()
  if (!sel?.rangeCount) return null
  return { text: String(sel.getRangeAt(0).startContainer.textContent ?? ''), offset: sel.getRangeAt(0).startOffset }
})

const r = {}

// 1) 行首 / 弹出，标题不带查询词
await clearFirst()
await page.keyboard.type('/')
await wait()
r.openOnSlash = await menuCount()
r.headPlain = (await page.locator('.kb-be-slash-head').first().innerText()).replace(/\s+/g, ' ').trim()

// 2) 继续输入「标」→ 筛选保留，标题带查询词
await page.keyboard.type('标')
await wait()
r.openOnFilter = await menuCount()
r.filterNames = await names()
r.headFiltered = (await page.locator('.kb-be-slash-head').first().innerText()).replace(/\s+/g, ' ').trim()

// 3) 继续输入不匹配字符 a → 立即收起，文字与光标都正确
await page.keyboard.type('a')
await wait()
r.closeOnPlainTyping = await menuCount()
r.textAfterPlainTyping = await firstText()
r.caretAfterPlainTyping = await caretInfo()
await page.keyboard.type('bc')
await wait()
r.stayClosed = await menuCount()
r.textAfterMoreTyping = await firstText()

// 4) 数字输入同样算打字：/24 → 收起且顺序正确
await clearFirst()
await page.keyboard.type('/24')
await wait()
r.closeOnNumber = await menuCount()
r.textAfterNumber = await firstText()

// 5) 行中斜杠不弹：24/7 与 a/b
await clearFirst()
await page.keyboard.type('日期24/7和3/4')
await wait()
r.midLineSlash = await menuCount()
r.midLineText = await firstText()
await clearFirst()
await page.keyboard.type('a/b')
await page.keyboard.press('Home')
await page.keyboard.type('/代')
await wait()
r.lineHeadAfterHome = await menuCount()
r.lineHeadText = await firstText()

// 6) 删除斜杠 → 收起
await clearFirst()
await page.keyboard.type('/标')
await wait()
r.beforeBackspace = await menuCount()
await page.keyboard.press('Backspace')
await page.keyboard.press('Backspace')
await wait()
r.afterBackspace = await menuCount()

// 7) Esc 收起 + 之后继续打字不再弹
await clearFirst()
await page.keyboard.type('/标')
await wait()
await page.keyboard.press('Escape')
await wait(120)
r.escapeClosed = await menuCount()
await page.keyboard.type('题')
await wait()
r.afterEscapeTyping = await menuCount()
r.afterEscapeText = await firstText()

// 8) 弹窗内 ↵ 插入：/有序 → 有序列表
await clearFirst()
await page.keyboard.type('/有序')
await wait()
r.enterNames = await names()
await page.keyboard.press('Enter')
await wait(250)
r.enterClosed = await menuCount()
r.enterType = await page.locator('.kb-be-block').first().evaluate((el) =>
  [...el.classList].filter((c) => c.startsWith('kb-be-') && c !== 'kb-be-block').join(','))

// 9) 新块（第二块）行首 /图片 仍能弹出并插入图片块
await page.locator(BN).last().click()
await page.keyboard.press('End')
await page.keyboard.press('Enter')
await wait(150)
await page.keyboard.type('/图片')
await wait()
r.secondBlockMenu = await menuCount()
r.secondBlockNames = await names()
await page.keyboard.press('Escape')

console.log(JSON.stringify({ r, errors }, null, 2))
await browser.close()

const ok = errors.length === 0
  && r.openOnSlash === 1 && r.headPlain === '工具列表'
  && r.openOnFilter === 1 && r.filterNames.length > 0 && /\/标/.test(r.headFiltered)
  && r.closeOnPlainTyping === 0 && r.textAfterPlainTyping.trim() === '/标a'
  && r.caretAfterPlainTyping && r.caretAfterPlainTyping.offset === 3
  && r.stayClosed === 0 && r.textAfterMoreTyping.trim() === '/标abc'
  && r.closeOnNumber === 0 && r.textAfterNumber.trim() === '/24'
  && r.midLineSlash === 0 && r.midLineText.trim() === '日期24/7和3/4'
  && r.lineHeadAfterHome === 1 && r.lineHeadText.trim() === '/代a/b'
  && r.beforeBackspace === 1 && r.afterBackspace === 0
  && r.escapeClosed === 0 && r.afterEscapeTyping === 0 && r.afterEscapeText.trim() === '/标题'
  && r.enterNames.includes('有序列表') && r.enterClosed === 0 && r.enterType === 'kb-be-number'
  && r.secondBlockMenu === 1 && r.secondBlockNames.includes('插入图片')
console.log(ok ? '\nE2E PASS' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)

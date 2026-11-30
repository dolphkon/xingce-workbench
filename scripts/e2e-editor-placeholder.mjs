// 知识库块编辑器：空块占位提示收敛 + 空文本块回车不叠加空块
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

const placeholder = (locator) => locator.evaluate((el) => getComputedStyle(el, '::before').content)

await page.goto(BASE)
await page.goto(BASE + '#/knowledge')
await page.waitForSelector('.fw-new-doc', { timeout: 8000 })
await page.locator('.fw-new-doc').click()
await page.waitForSelector('.kb-be-editor .kb-be-content', { timeout: 8000 })

const r = {}
const blocks = page.locator('.kb-be-editor .kb-be-block')
r.initialBlocks = await blocks.count()
await page.locator('.kb-be-content').first().click()
await page.keyboard.type('第一行内容')
await page.keyboard.press('Enter')
await page.waitForTimeout(150)
r.afterEnterBlocks = await blocks.count()
const second = blocks.nth(1).locator('.kb-be-content')
r.focusedPlaceholder = await placeholder(second)

// 在空文本块上反复回车：不应再叠加空块，光标停留在原块
for (let i = 0; i < 4; i += 1) await page.keyboard.press('Enter')
await page.waitForTimeout(150)
r.afterEmptyEnters = await blocks.count()
r.stillFocused = await second.evaluate((el) => document.activeElement === el)

// 用「+」插入另一个空块，验证上方未聚焦的空块不再显示占位提示
await blocks.nth(1).locator('.kb-be-add').click({ force: true })
await page.waitForTimeout(150)
r.afterAddBlocks = await blocks.count()
r.unfocusedPlaceholder = await placeholder(second)
r.lastPlaceholder = await placeholder(blocks.last().locator('.kb-be-content'))

// 点击标题失焦后，文档末尾仍保留淡淡的入口提示
await page.locator('.fw-doc-title, .kb-doc-title').first().click({ force: true }).catch(() => {})
await page.waitForTimeout(100)
r.lastAfterBlur = await placeholder(blocks.last().locator('.kb-be-content'))

console.log(JSON.stringify({ r, errors }, null, 2))
await browser.close()
const ok = errors.length === 0
  && r.initialBlocks === 1
  && r.afterEnterBlocks === 2
  && String(r.focusedPlaceholder).includes('输入内容')
  && r.afterEmptyEnters === 2
  && r.stillFocused === true
  && r.afterAddBlocks === 3
  && (r.unfocusedPlaceholder === '""' || r.unfocusedPlaceholder === 'none' || r.unfocusedPlaceholder === 'normal')
  && String(r.lastPlaceholder).includes('输入内容')
  && String(r.lastAfterBlur).includes('输入内容')
console.log(ok ? '\nE2E PASS' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)

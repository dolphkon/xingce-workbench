// 知识库块编辑器：空块只显示光标一行 + 空块回车支持留空行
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

// 在空文本块上连续回车：每按一次留一个空行，块数累加；所有空块无占位提示
// 逐次等待焦点转移（focusBlock 走 rAF），模拟真实打字节奏
for (let i = 0; i < 4; i += 1) {
  await page.keyboard.press('Enter')
  await page.waitForTimeout(80)
}
await page.waitForTimeout(150)
r.afterEmptyEnters = await blocks.count()
r.lastFocused = await blocks.last().locator('.kb-be-content').evaluate((el) => document.activeElement === el)
r.emptyPlaceholders = await page.locator('.kb-be-content:empty').evaluateAll((els) =>
  els.map((el) => getComputedStyle(el, '::before').content))

// 空文本行只保留光标：hover 时块操作 gutter 仍隐藏（拖拽手柄 / + 不干扰）
const lastBlock = blocks.last()
await lastBlock.locator('.kb-be-content').hover()
await page.waitForTimeout(150)
r.emptyGutterOpacity = await lastBlock.locator('.kb-be-gutter').evaluate((el) => getComputedStyle(el).opacity)
r.emptyLineClass = await lastBlock.evaluate((el) => el.classList.contains('kb-be-empty-line'))

// 空块输入 / 仍能唤出基础块菜单（唯一调起入口）
await lastBlock.locator('.kb-be-content').click()
await page.keyboard.type('/')
await page.waitForTimeout(150)
r.slashMenuOnEmpty = await page.locator('.kb-be-slash').count()

console.log(JSON.stringify({ r, errors }, null, 2))
await browser.close()
const noHints = r.emptyPlaceholders.every((c) => c === '""' || c === 'none' || c === 'normal' || c === '')
const ok = errors.length === 0
  && r.initialBlocks === 1
  && r.afterEnterBlocks === 2
  && noHints
  && r.afterEmptyEnters === 6
  && r.lastFocused === true
  && r.emptyGutterOpacity === '0'
  && r.emptyLineClass === true
  && r.slashMenuOnEmpty === 1
console.log(ok ? '\nE2E PASS' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)

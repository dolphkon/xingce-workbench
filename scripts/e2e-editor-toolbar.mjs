// 编辑器文字工具栏：样式下拉（正文 + 1~6 级标题）+ 清除格式 + 紧凑符号按钮
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

const DOC_ID = 'e2e-toolbar-doc'
await page.addInitScript((id) => {
  // 只在首次加载注入；reload 时要保留编辑后的真实数据
  if (sessionStorage.getItem('e2e-toolbar-seeded')) return
  sessionStorage.setItem('e2e-toolbar-seeded', '1')
  localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([{
    id, title: '工具栏 E2E', content: '', category: '', tags: [], kind: 'page',
    createdAt: Date.now(), updatedAt: Date.now(),
    blocks: [{ id: 'tb1', type: 'text', html: '测试文字样式', text: '测试文字样式' }],
  }]))
  localStorage.setItem('xingce-kb-selected', id)
}, DOC_ID)

await page.goto(`${BASE}/#/knowledge?doc=${DOC_ID}`)
await page.waitForSelector('.kb-be-content')
const body = page.locator('.kb-be-content').first()
const r = {}

// 1) 选中文字 → 工具条含样式按钮 / 清除格式 / 紧凑符号按钮（无「符号」文字）
await body.click()
await page.keyboard.press('ControlOrMeta+A')
await page.waitForTimeout(180)
r.toolbarButtons = await page.locator('.kb-be-toolbar button').allInnerTexts()
r.styleBtn = await page.locator('.kb-be-style-btn').count()
r.clearBtn = await page.locator('.kb-be-toolbar button[title="清除格式"]').count()
r.symbolCompact = await page.locator('.symbol-picker .rte-tool.symbol-compact').count()
r.symbolLabel = await page.locator('.symbol-picker .symbol-label').count()

// 2) 样式下拉：正文 + 1~6 级标题，点三级标题就地转换
await page.locator('.kb-be-style-btn').click()
await page.waitForTimeout(120)
r.styleItems = await page.locator('.kb-be-style-option').allInnerTexts()
await page.locator('.kb-be-style-option', { hasText: '三级标题' }).click()
await page.waitForTimeout(180)
r.afterStyleClass = await body.evaluate((el) => el.className)
r.afterStyleText = await body.innerText()

// 3) 加粗 → 清除格式：行内样式被剥离，文字保留
await body.click()
await page.keyboard.press('ControlOrMeta+A')
await page.keyboard.press('ControlOrMeta+b')
await page.waitForTimeout(120)
r.htmlBeforeClear = await body.innerHTML()
await page.locator('.kb-be-toolbar button[title="清除格式"]').click()
await page.waitForTimeout(150)
r.htmlAfterClear = await body.innerHTML()
r.textAfterClear = await body.innerText()
r.classAfterClear = await body.evaluate((el) => el.className)

// 4) 选中文字后符号按钮仍弹出面板，点击插入带圈数字
await body.click()
await page.keyboard.press('ControlOrMeta+A')
await page.waitForTimeout(150)
await page.locator('.symbol-picker button').click()
await page.waitForTimeout(120)
r.symbolPanel = await page.locator('.symbol-panel').count()
await page.locator('.symbol-group', { hasText: '带圈数字' }).locator('.symbol-cell', { hasText: '①' }).first().click()
await page.waitForTimeout(150)
r.textAfterSymbol = await body.innerText()

// 5) 保存重载：h3 块类型与正文都在
await page.keyboard.press('ControlOrMeta+s')
await page.waitForTimeout(250)
await page.reload()
await page.waitForSelector('.kb-be-content')
r.persistedClass = await page.locator('.kb-be-content').first().evaluate((el) => el.className)
r.persistedText = await page.locator('.kb-be-content').first().innerText()

console.log(JSON.stringify({ r, errors }, null, 2))
await browser.close()

const ok = errors.length === 0
  && r.styleBtn === 1 && r.clearBtn === 1 && r.symbolCompact === 1 && r.symbolLabel === 0
  && r.styleItems.length === 7
  && /kb-be-content-h3/.test(r.afterStyleClass) && r.afterStyleText === '测试文字样式'
  && /font-weight/.test(r.htmlBeforeClear) && !/font-weight/.test(r.htmlAfterClear)
  && r.textAfterClear === '测试文字样式' && r.classAfterClear === 'kb-be-content kb-be-content-text'
  && r.symbolPanel === 1 && /①/.test(r.textAfterSymbol)
  && r.persistedClass === 'kb-be-content kb-be-content-text' && /①/.test(r.persistedText)
console.log(ok ? '\nE2E PASS' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)

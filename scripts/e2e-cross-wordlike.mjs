// Word 式跨段选区回归：段间以块边界连续覆盖，不依赖段间空格、不插入额外字符，
// 高亮纯色贴字（空段/零长段不涂色），段落换行与排版保持不变。
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
const BN = '.kb-be-editor [contenteditable]'

const LINES = [
  '是改革开放以来我们党的全部理论和实践的鲜明主题，也是核心要义。',
  '1982 年召开的中共　　　，邓小平提出：“走自己的道路。”',
  '',
  '党的　　　以来，以习近平同志为核心的党中央开创了新时代。',
  '1、中国特色社会主义进入新时代的内涵',
]
const body = () => page.evaluate(() => [...document.querySelectorAll('.kb-be-editor [contenteditable]')].map((el) => el.textContent))
const clip = () => page.evaluate(() => navigator.clipboard.readText())
const highlight = () => page.evaluate(() => [...(CSS.highlights?.get('kb-cross-selection') ?? [])].map((r) => r.toString()))
const marks = () => page.evaluate(() => [...document.querySelectorAll('.kb-cross-mark')].map((m) => parseFloat(m.style.width)))

await page.goto(BASE + '#/knowledge')
await page.waitForSelector('.fw-new-doc', { timeout: 8000 })
await page.locator('.fw-new-doc').click()
await page.waitForSelector(BN, { timeout: 8000 })
await page.locator('.fw-doc-title').fill('Word 式跨段选区')
await page.locator(BN).first().click()
for (const t of LINES) { await page.keyboard.type(t); await page.keyboard.press('Enter'); await page.waitForTimeout(60) }
await page.waitForTimeout(250)

/** 块内字符中心坐标：offset 为字符索引 */
const point = (index, charOffset) => page.evaluate(({ index, charOffset }) => {
  const el = document.querySelectorAll('.kb-be-editor .kb-be-content')[index]
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let node = w.nextNode()
  while (node && !node.textContent.length) node = w.nextNode()
  const len = node?.textContent?.length ?? 0
  const o = Math.min(charOffset, len - 1)
  const rg = document.createRange()
  rg.setStart(node, o); rg.setEnd(node, o + 1)
  const q = rg.getBoundingClientRect()
  return { x: Math.round(q.left + 1), y: Math.round(q.top + q.height / 2) }
}, { index, charOffset })

const drag = async (from, to) => {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 25 })
  await page.mouse.up()
  await page.waitForTimeout(160)
}

const r = {}
const before = await body()

// ① 鼠标拖选：从段 0 中间跨空段到段 3 中间
await drag(await point(0, 5), await point(3, 12))
r.hl = await highlight()
r.hlText = r.hl.join('\n')
r.hlContinuous = r.hl.length === 3
  && r.hl[0] === LINES[0].slice(5)
  && r.hl[1] === LINES[1]
  && r.hl[2] === LINES[3].slice(0, 12)
// 高亮不含零长段/空段，且没有把字符替换成空格
r.noBlankHighlight = r.hl.every((t) => t.trim().length > 0)
r.noExtraSpaces = r.hlText === [LINES[0].slice(5), LINES[1], LINES[3].slice(0, 12)].join('\n')

// ② 复制文本：段间恰好一个换行，空段保留，不插入空格
await page.keyboard.press('Meta+c')
await page.waitForTimeout(150)
r.clip = await clip()
r.clipExact = r.clip === [LINES[0].slice(5), LINES[1], '', LINES[3].slice(0, 12)].join('\n')

// ③ 段落换行与排版在选区操作前后完全不变
r.layoutUnchanged = JSON.stringify(await body()) === JSON.stringify(before)

// ④ 全选后粘贴回文档：按换行还原为独立块，内容逐字一致，无额外空格
await page.keyboard.press('Meta+a')
await page.waitForTimeout(120)
await page.keyboard.press('Meta+v')
await page.waitForTimeout(350)
const after = await body()
r.pasted = after.filter((_, i) => i < after.length - 1 || after[i] !== '')
r.pasteExact = r.pasted.join('\n') === r.clip

// ⑤ Shift+↓ 首次即跨段，连续两次锚点不丢
await page.goto(BASE + '#/knowledge')
await page.waitForSelector('.fw-new-doc', { timeout: 8000 })
await page.locator('.fw-new-doc').click()
await page.waitForSelector(BN, { timeout: 8000 })
await page.locator('.fw-doc-title').fill('Word 式键盘跨段')
await page.locator(BN).first().click()
for (const t of ['第一段开头ALPHA结尾', '第二段开头BRAVO结尾', '第三段开头CHARLIE结尾']) {
  await page.keyboard.type(t); await page.keyboard.press('Enter'); await page.waitForTimeout(60)
}
await page.waitForTimeout(200)
const first = await point(0, 0)
await page.mouse.click(first.x, first.y)
await page.waitForTimeout(80)
await page.keyboard.press('Shift+ArrowDown')
await page.waitForTimeout(120)
r.arrowOnce = await highlight()
await page.keyboard.press('Shift+ArrowDown')
await page.waitForTimeout(120)
r.arrowTwice = await highlight()
r.arrowOk = r.arrowOnce.join('') === '第一段开头ALPHA结尾'
  && r.arrowTwice.join('') === '第一段开头ALPHA结尾第二段开头BRAVO结尾'

// ⑥ 高亮为 Word 式纯色背景（无底线/投影）
r.hlStyle = await page.evaluate(() => {
  for (const sheet of document.styleSheets) {
    let rules; try { rules = sheet.cssRules } catch { continue }
    for (const rule of rules) {
      if ((rule.selectorText || '').includes('highlight') && (rule.selectorText || '').includes('kb-cross-selection')) {
        return { background: rule.style.background, boxShadow: rule.style.boxShadow }
      }
    }
  }
  return {}
})
r.wordLikeStyle = Boolean(r.hlStyle.background) && !r.hlStyle.boxShadow

console.log(JSON.stringify({ r, errors }, null, 2))
await browser.close()
const ok = errors.length === 0 && r.hlContinuous && r.noBlankHighlight && r.noExtraSpaces
  && r.clipExact && r.layoutUnchanged && r.pasteExact && r.arrowOk && r.wordLikeStyle
console.log(ok ? 'E2E PASS' : 'E2E FAIL')
process.exit(ok ? 0 : 1)

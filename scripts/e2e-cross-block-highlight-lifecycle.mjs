// 跨块高亮的「生命周期收尾」：鼠标松手只是开始，任何重新落光标/放弃选区的操作都必须把自绘高亮收回，
// 否则会留下「鼠标早松手了、文字还蓝着」的残留。本用例固化这几条退出路径。
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

await page.goto(BASE + '#/knowledge')
await page.waitForSelector('.fw-new-doc', { timeout: 8000 })
await page.locator('.fw-new-doc').click()
await page.waitForSelector('.kb-be-editor .kb-be-content', { timeout: 8000 })
await page.locator('.fw-doc-title').fill('高亮收尾 E2E')
await page.locator('.kb-be-editor .kb-be-content').first().click()
for (const text of ['第一段 ALPHA BRAVO', '第二段 CHARLIE DELTA', '第三段 ECHO FOXTROT']) {
  await page.keyboard.type(text)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(20)
}
await page.waitForTimeout(200)

const point = (index, atEnd) => page.evaluate(({ index, atEnd }) => {
  const el = document.querySelectorAll('.kb-be-editor .kb-be-content')[index]
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let node = walker.nextNode()
  while (node && !node.textContent.trim()) node = walker.nextNode()
  const len = node?.textContent?.length ?? 0
  const range = document.createRange()
  range.setStart(node, atEnd ? len - 1 : 0)
  range.setEnd(node, atEnd ? len : 1)
  const rect = range.getBoundingClientRect()
  return { x: Math.round(atEnd ? rect.right - 1 : rect.left + 1), y: Math.round(rect.top + rect.height / 2) }
}, { index, atEnd })

/** 当前跨块高亮文本（Highlight 优先，其次覆盖层标记数量） */
const hl = () => page.evaluate(() => {
  const highlight = CSS.highlights?.get('kb-cross-selection')
  const text = highlight ? [...highlight].map((r) => r.toString()).filter(Boolean).join('\n') : ''
  return { text, marks: document.querySelectorAll('.kb-cross-mark').length }
})

const drag = async (from, to) => {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 12 })
  await page.mouse.up()
  await page.waitForTimeout(150)
}
const crossDrag = async () => drag(await point(0, false), await point(1, true))

const r = {}

// 0) 基线：拖选完成，高亮必须存在（否则说明「收尾」逻辑把正常选区也清掉了）
await crossDrag()
r.afterDrag = (await hl()).text

// 1) 拖选后点编辑器下方留白：高亮收回
await crossDrag()
const blank = await page.evaluate(() => {
  const rect = document.querySelector('.fw-doc-scroll').getBoundingClientRect()
  return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.bottom - 25) }
})
await page.mouse.click(blank.x, blank.y)
await page.waitForTimeout(200)
r.clickBlank = (await hl()).text

// 2) 拖选后点文档标题：高亮收回
await crossDrag()
await page.locator('.fw-doc-title').click()
await page.waitForTimeout(200)
r.clickTitle = (await hl()).text

// 3) 拖选后点另一个块的文字：高亮收回并落新光标
await crossDrag()
const p2 = await point(2, false)
await page.mouse.click(p2.x, p2.y)
await page.waitForTimeout(200)
r.clickBlock = (await hl()).text

// 4) 拖选后按无 Shift 的方向键：高亮收回，光标能正常移动
await crossDrag()
await page.keyboard.press('ArrowLeft')
await page.waitForTimeout(200)
const afterArrow = await hl()
r.arrow = afterArrow.text
r.arrowMarks = afterArrow.marks

// 5) 拖选后按 Home / End：高亮收回
await crossDrag()
await page.keyboard.press('Home')
await page.waitForTimeout(200)
r.home = (await hl()).text

// 6) 拖选后窗口失焦（切页签）：高亮收回
await crossDrag()
await page.evaluate(() => window.dispatchEvent(new Event('blur')))
await page.waitForTimeout(200)
r.blur = (await hl()).text

// 7) Esc 仍然可用
await crossDrag()
await page.keyboard.press('Escape')
await page.waitForTimeout(150)
r.escape = (await hl()).text

// 8) 收回后再拖选，功能不受影响（没有把状态机玩坏）
await crossDrag()
r.redraw = (await hl()).text


// 9) 快捷键复制后：高亮立刻收回（剪贴板内容不受影响）
await crossDrag()
await page.keyboard.press('Meta+c')
await page.waitForTimeout(250)
r.copyShortcut = (await hl()).text
r.copyClipboard = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''))

// 10) 剪切后：高亮收回且内容被删掉
await crossDrag()
await page.keyboard.press('Meta+x')
await page.waitForTimeout(250)
r.cutShortcut = (await hl()).text
r.cutBody = await page.evaluate(() => document.querySelector('.kb-be-editor').innerText)

// 11) 收回后仍能重新拖选
await page.reload()
await page.waitForSelector('.kb-be-editor .kb-be-content', { timeout: 8000 })
await page.waitForTimeout(400)
await crossDrag()
r.copyRedraw = (await hl()).text

r.errors = errors

const ok = r.afterDrag.includes('第一段 ALPHA BRAVO') && r.afterDrag.includes('第二段 CHARLIE')
  && r.clickBlank === '' && r.clickTitle === '' && r.clickBlock === ''
  && r.arrow === '' && r.arrowMarks === 0 && r.home === '' && r.blur === '' && r.escape === ''
  && r.redraw.includes('第一段 ALPHA BRAVO') && r.redraw.includes('第二段 CHARLIE')
  && r.copyShortcut === ''
  && r.cutShortcut === '' && !r.cutBody.includes('ALPHA')
  && r.copyRedraw.includes('第一段') && r.copyRedraw.includes('第二段')
  && r.errors.length === 0

console.log(JSON.stringify(r, null, 2))
console.log(ok ? '\nE2E PASS: 跨块高亮在点空白/标题/其他块、方向键、Home、失焦、Esc、复制/剪切后均正确收回' : '\nE2E FAIL')
await browser.close()
process.exit(ok ? 0 : 1)

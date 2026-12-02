// 无 CSS Custom Highlight API 的 WebView（如 WorkBuddy 内嵌）跨块选区回归：
// 覆盖层必须替代 ::highlight 画出完整跨段高亮，复制/删除/方向键/滚动全部保持可用。
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] })
const page = await context.newPage({ viewport: { width: 1280, height: 320 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

// 关键：模拟 WorkBuddy 内嵌 WebView 缺失 CSS Custom Highlight API
await page.addInitScript(() => {
  try { Object.defineProperty(CSS, 'highlights', { value: undefined, configurable: true }) } catch { /* 只读时忽略 */ }
  try { delete window.Highlight } catch { /* 无法删除时忽略 */ }
})

await page.goto(BASE)
await page.goto(BASE + '#/knowledge')
await page.waitForSelector('.fw-new-doc', { timeout: 8000 })
await page.locator('.fw-new-doc').click()
await page.waitForSelector('.kb-be-editor .kb-be-content', { timeout: 8000 })
await page.locator('.fw-doc-title').fill('无高亮 API 跨块选区 E2E')
await page.locator('.kb-be-editor .kb-be-content').first().click()
for (const text of ['第一段 ALPHA BRAVO', '第二段 CHARLIE DELTA', '第三段 ECHO FOXTROT']) {
  await page.keyboard.type(text)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(30)
}
await page.waitForTimeout(300)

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
  return { x: Math.round((atEnd ? rect.right - 1 : rect.left + 1)), y: Math.round(rect.top + rect.height / 2) }
}, { index, atEnd })

const click = async (p) => { await page.mouse.click(p.x, p.y); await page.waitForTimeout(80) }
const shiftClick = async (p) => {
  await page.keyboard.down('Shift')
  await page.mouse.click(p.x, p.y)
  await page.keyboard.up('Shift')
  await page.waitForTimeout(100)
}
const drag = async (from, to) => {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 12 })
  await page.mouse.up()
  await page.waitForTimeout(120)
}
const marks = () => page.locator('.kb-cross-mark').count()
const markRects = () => page.evaluate(() => [...document.querySelectorAll('.kb-cross-mark')].map((el) => ({
  left: Math.round(parseFloat(el.style.left)), width: Math.round(parseFloat(el.style.width)),
})))
const blocks = () => page.evaluate(() => [...document.querySelectorAll('.kb-be-editor .kb-be-content')].map((el) => el.innerText))
const scrollTop = () => page.evaluate(() => Math.round(document.querySelector('.fw-doc-scroll').scrollTop))
const clipboard = async () => {
  await page.keyboard.press('Meta+c')
  await page.waitForTimeout(100)
  return page.evaluate(() => navigator.clipboard.readText())
}

const r = {}
r.envNoHighlight = await page.evaluate(() => !('highlights' in CSS) || !CSS.highlights)

// 1) Shift+点击跨块：覆盖层必须有 2 段高亮且剪贴板含完整两段
await click(await point(0, false))
await shiftClick(await point(1, true))
r.shiftMarks = await marks()
r.shiftClipboard = await clipboard()

// 2) 反向拖拽跨块：覆盖层高亮 + 剪贴板完整
await drag(await point(2, true), await point(0, false))
r.dragMarks = await marks()
r.dragClipboard = await clipboard()

// 3) 连续 Shift+点击扩展：高亮块数继续增加
await click(await point(0, false))
await shiftClick(await point(1, true))
const beforeExtend = await marks()
await shiftClick(await point(2, true))
r.extendBefore = beforeExtend
r.extendAfter = await marks()

// 4) 跨块选区上 Shift+方向键扩展
await click(await point(0, false))
await shiftClick(await point(1, true))
const beforeArrow = await marks()
await page.keyboard.down('Shift')
for (let i = 0; i < 6; i += 1) await page.keyboard.press('ArrowRight')
await page.keyboard.up('Shift')
await page.waitForTimeout(120)
r.arrowBefore = beforeArrow
r.arrowAfter = await marks()

// 4.5) Ctrl+A 全选全文（跨块）
await click(await point(0, false))
await page.keyboard.press('ControlOrMeta+A')
await page.waitForTimeout(120)
r.selectAllMarks = await marks()
r.selectAllClipboard = await clipboard()

// 5) 滚动时覆盖层跟随：坐标应随 scrollTop 变化
await click(await point(0, false))
await shiftClick(await point(1, true))
const rectsBefore = await markRects()
await page.evaluate(() => { const s = document.querySelector('.fw-doc-scroll'); s.style.height = '180px'; s.scrollTop = 60 })
await page.waitForTimeout(150)
const rectsAfter = await markRects()
r.scrollMoved = (await scrollTop()) > 0
// 覆盖层高亮必须继续存在：滚动后 CSS Highlight 消失时不能出现空白
r.overlayFollows = rectsBefore.length >= 2 && rectsAfter.length >= 2

// 6) 跨块删除：两块清空，第三块保留，滚动不跳
await page.evaluate(() => { const s = document.querySelector('.fw-doc-scroll'); s.style.height = ''; s.scrollTop = 0 })
await click(await point(0, false))
await shiftClick(await point(1, true))
const beforeDeleteScroll = await scrollTop()
await page.keyboard.press('Backspace')
await page.waitForTimeout(1200)
r.afterDelete = await blocks()
r.deleteScrollStable = (await scrollTop()) === beforeDeleteScroll

// 7) 刷新持久化
await page.reload()
await page.waitForSelector('.kb-be-editor .kb-be-content', { timeout: 8000 })
await page.waitForTimeout(200)
r.afterReload = await blocks()
r.errors = errors

const ok = r.envNoHighlight
  && r.shiftMarks >= 2 && r.shiftClipboard.includes('第一段 ALPHA BRAVO') && r.shiftClipboard.includes('第二段 CHARLIE')
  && r.dragMarks >= 2 && r.dragClipboard.includes('第三段 ECHO') && r.dragClipboard.includes('第一段 ALPHA')
  && r.extendAfter > r.extendBefore && r.arrowAfter > r.arrowBefore
  && r.selectAllMarks >= 4 && r.selectAllClipboard.includes('第一段 ALPHA BRAVO') && r.selectAllClipboard.includes('第三段 ECHO')
  && r.scrollMoved && r.overlayFollows
  && r.afterDelete[0] === '' && !r.afterDelete[1].includes('CHARLIE') && r.afterDelete[2].includes('第三段 ECHO FOXTROT')
  && r.deleteScrollStable && r.afterReload[1] === r.afterDelete[1] && r.errors.length === 0

console.log(JSON.stringify(r, null, 2))
console.log(ok ? '\nE2E PASS: 无 CSS Highlight API 环境下跨块选区覆盖层/复制/删除/滚动全部通过' : '\nE2E FAIL')
await browser.close()
process.exit(ok ? 0 : 1)

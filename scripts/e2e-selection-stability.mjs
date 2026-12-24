// 知识库编辑器：反向拖选/跨块拖选/标题拖选/图片拖拽后光标与滚动位置稳定
// 回归「从末到始选中抬起鼠标，页面自动跳到底部正文空白」的问题。
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

await page.goto(BASE)
await page.goto(BASE + '#/knowledge')
await page.waitForSelector('.fw-new-doc', { timeout: 8000 })
await page.locator('.fw-new-doc').click()
await page.waitForSelector('.kb-be-editor .kb-be-content', { timeout: 8000 })
await page.locator('.fw-doc-title').fill('选区稳定性测试')
const first = page.locator('.kb-be-editor .kb-be-content').first()
await first.click()
// 换行不再附带段间距，需更多段落保证文档超过视口高度以验证滚动稳定
for (let i = 0; i < 28; i += 1) {
  await page.keyboard.type(`第${i + 1}段：这是一段用于测试反向拖选的正文内容。`)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(20)
}
await page.waitForTimeout(300)

const scrollTop = () => page.evaluate(() => Math.round(document.querySelector('.fw-doc-scroll').scrollTop))
const maxScroll = () => page.evaluate(() => {
  const s = document.querySelector('.fw-doc-scroll')
  return Math.round(s.scrollHeight - s.clientHeight)
})
const setScroll = (value) => page.evaluate((v) => { document.querySelector('.fw-doc-scroll').scrollTop = v }, value)
/** 取块内首/末字符中心的屏幕坐标，用真实 mouse 事件模拟浏览器原生选区 */
const charPoint = (index, atEnd) => page.evaluate(({ index, atEnd }) => {
  const el = document.querySelectorAll('.kb-be-editor .kb-be-content')[index]
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let node = walker.nextNode()
  while (node && !node.textContent.trim()) node = walker.nextNode()
  const len = node?.textContent?.length ?? 0
  const range = document.createRange()
  range.setStart(node, atEnd ? len - 1 : 0)
  range.setEnd(node, atEnd ? len : 1)
  const rect = range.getBoundingClientRect()
  return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) }
}, { index, atEnd })
const drag = async (from, to) => {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 12 })
  await page.mouse.up()
  await page.waitForTimeout(180)
}

const r = {}
const blocksBefore = await page.locator('.kb-be-editor .kb-be-block').count()
r.maxScroll = await maxScroll()

// 1) 块内从末到始反向拖选：应保留选区，滚动位置不变
await setScroll(0)
let from = await charPoint(1, true)
let to = await charPoint(1, false)
await drag(from, to)
r.inlineDragScroll = await scrollTop()
r.inlineDragSelection = await page.evaluate(() => window.getSelection()?.toString().length ?? 0)

// 2) 跨块反向拖选：click 落在共同祖先 .kb-be-editor，旧实现会误判「点击空白」跳到底部
await setScroll(0)
from = await charPoint(2, true)
to = await charPoint(0, false)
await drag(from, to)
r.crossDragScroll = await scrollTop()
r.crossDragBlocks = await page.locator('.kb-be-editor .kb-be-block').count()

// 3) 文档中部滚动位置跨块反向拖选：滚动位置必须原样保持
const mid = Math.round(r.maxScroll / 2)
await setScroll(mid)
from = await charPoint(8, true)
to = await charPoint(6, false)
await drag(from, to)
r.midDragBefore = mid
r.midDragAfter = await scrollTop()
// 清掉跨块选区浮动工具栏，避免其固定定位遮挡后续标题/首部块拖选
await page.keyboard.press('Escape')
await page.waitForTimeout(120)

// 4) 标题内反向拖选：input 选区保留且页面不动
await setScroll(0)
const titleBox = await page.locator('.fw-doc-title').boundingBox()
await drag({ x: titleBox.x + 420, y: titleBox.y + titleBox.height / 2 },
  { x: titleBox.x + 60, y: titleBox.y + titleBox.height / 2 })
r.titleDragScroll = await scrollTop()
r.titleSelection = await page.locator('.fw-doc-title').evaluate((el) => el.value.substring(el.selectionStart, el.selectionEnd))

// 5) 标题拖选到正文区域外抬起：click 落在 .fw-doc-canvas，同样不能跳到底部
await setScroll(0)
await drag({ x: titleBox.x + 420, y: titleBox.y + titleBox.height / 2 },
  { x: titleBox.x + 60, y: titleBox.y + titleBox.height + 50 })
r.titleOutsideScroll = await scrollTop()

// 6) 内嵌图片拖拽缩放：pointerup 与 pointerdown 不在同一元素，不能触发跳转
const tinySvg = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#4f80ff"/></svg>')
await page.evaluate((url) => {
  const el = document.querySelectorAll('.kb-be-editor .kb-be-content')[3]
  if (el) {
    el.innerHTML = `<img src="${url}" alt="选区测试图">`
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
}, tinySvg)
await page.waitForTimeout(300)
await setScroll(0)
r.imageCount = await page.locator('.kb-inline-img').count()
const grip = await page.locator('.kb-inline-img-grip').first().boundingBox()
await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
await page.mouse.down()
await page.mouse.move(grip.x + grip.width / 2 + 80, grip.y + grip.height / 2, { steps: 8 })
await page.mouse.up()
await page.waitForTimeout(200)
r.imageDragScroll = await scrollTop()
r.imageWidth = await page.locator('.kb-inline-img').first().evaluate((el) => Number(el.dataset.w))

// 7) 键盘复制 / 剪切 / 粘贴：快捷键派发的 copy/cut/paste 事件不能触发跳转
await setScroll(0)
from = await charPoint(2, true)
to = await charPoint(2, false)
await drag(from, to)
r.copySelected = await page.evaluate(() => (window.getSelection()?.toString().length ?? 0) > 0)
await page.keyboard.press('ControlOrMeta+c')
await page.waitForTimeout(80)
await page.keyboard.press('ControlOrMeta+v')
await page.waitForTimeout(250)
r.copyPasteScroll = await scrollTop()

await setScroll(0)
from = await charPoint(5, true)
to = await charPoint(5, false)
await drag(from, to)
await page.keyboard.press('ControlOrMeta+x')
await page.waitForTimeout(80)
await page.keyboard.press('ControlOrMeta+v')
await page.waitForTimeout(250)
r.cutPasteScroll = await scrollTop()

// 复制后点击另一块再粘贴：连续鼠标/键盘事件组合也不能触发跳转
await setScroll(0)
from = await charPoint(6, true)
to = await charPoint(6, false)
await drag(from, to)
await page.keyboard.press('ControlOrMeta+c')
await page.waitForTimeout(80)
const targetPoint = await charPoint(8, false)
await page.mouse.click(targetPoint.x, targetPoint.y)
await page.waitForTimeout(80)
await page.keyboard.press('ControlOrMeta+v')
await page.waitForTimeout(250)
r.copyClickPasteScroll = await scrollTop()

// 8) 真实「点击空白」仍要落光标到末尾并可直接输入，但页面不能滚动
await setScroll(0)
const scrollBox = await page.locator('.fw-doc-scroll').boundingBox()
await page.mouse.click(scrollBox.x + 30, scrollBox.y + scrollBox.height / 2)
await page.waitForTimeout(200)
r.blankScroll = await scrollTop()
r.blankActive = await page.evaluate(() => Boolean(document.activeElement?.classList.contains('kb-be-content')))
await page.keyboard.type('空白点击可输入')
await page.waitForTimeout(200)
r.blankText = await page.locator('.kb-be-editor').innerText()
r.blankBlocks = await page.locator('.kb-be-editor .kb-be-block').count()

console.log(JSON.stringify({ r, errors }, null, 2))
await browser.close()

const ok = errors.length === 0
  && r.maxScroll > 100
  && r.inlineDragScroll === 0 && r.inlineDragSelection > 0
  && r.crossDragScroll === 0 && r.crossDragBlocks === blocksBefore
  && r.midDragAfter === r.midDragBefore
  && r.titleDragScroll === 0 && r.titleSelection.length > 0
  && r.titleOutsideScroll === 0
  && r.imageCount === 1 && r.imageDragScroll === 0 && r.imageWidth > 100
  && r.copySelected === true && r.copyPasteScroll === 0 && r.cutPasteScroll === 0 && r.copyClickPasteScroll === 0
  && r.blankScroll === 0 && r.blankActive === true && r.blankText.includes('空白点击可输入') && r.blankBlocks >= blocksBefore
console.log(ok ? '\nE2E PASS: 反向拖选/复制粘贴/标题/图片拖拽不跳底部，空白点击可落光标且不滚动' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)

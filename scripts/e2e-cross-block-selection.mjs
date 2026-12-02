// 正文跨块自由选区：点起点 + Shift 点击任意位置、Shift 方向键扩展、跨块复制/剪切/删除、滚动稳定。
// 块编辑器每块是独立 editing host，浏览器原生选区无法跨块；本 E2E 固化 CSS Highlight + Range 增强方案。
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] })
const page = await context.newPage({ viewport: { width: 1280, height: 800 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

await page.goto(BASE)
await page.goto(BASE + '#/knowledge')
await page.waitForSelector('.fw-new-doc', { timeout: 8000 })
await page.locator('.fw-new-doc').click()
await page.waitForSelector('.kb-be-editor .kb-be-content', { timeout: 8000 })
await page.locator('.fw-doc-title').fill('跨块选区 E2E')
await page.locator('.kb-be-editor .kb-be-content').first().click()
for (const text of ['第一段 ALPHA BRAVO', '第二段 CHARLIE DELTA', '第三段 ECHO FOXTROT']) {
  await page.keyboard.type(text)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(30)
}
await page.waitForTimeout(300)

/** 取某块首/末字符中心的屏幕坐标 */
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
  // 取字符外侧边缘而非中心：段落顶格后中心点会被浏览器吸附到相邻字符边界，导致首尾字符漏选
  const x = atEnd ? rect.right - 1 : rect.left + 1
  return { x: Math.round(x), y: Math.round(rect.top + rect.height / 2) }
}, { index, atEnd })
const click = async (p) => { await page.mouse.click(p.x, p.y); await page.waitForTimeout(80) }
const shiftClick = async (p) => {
  await page.keyboard.down('Shift')
  await page.mouse.click(p.x, p.y)
  await page.keyboard.up('Shift')
  await page.waitForTimeout(80)
}
/** 跨块选区的完整文本取自 CSS Highlight 的 Range（原生 selection 跨 host 会被截断） */
const crossText = () => page.evaluate(() => {
  const highlight = CSS.highlights?.get('kb-cross-selection')
  if (!highlight?.size) return ''
  // Highlight 是 Range 集合，逐个取文本后拼接（块间补换行，与复制行为一致）
  return [...highlight].map((range) => range.toString()).filter(Boolean).join('\n')
})
const blocks = () => page.evaluate(() => [...document.querySelectorAll('.kb-be-editor .kb-be-content')].map((el) => el.innerText))
const scrollTop = () => page.evaluate(() => Math.round(document.querySelector('.fw-doc-scroll').scrollTop))

const r = {}
const scrollBefore = await scrollTop()

// 1) 块内原生 Shift+点击仍正常（不受增强层影响）
await click(await point(0, false))
await shiftClick(await point(0, true))
await page.waitForTimeout(100)
// 块内 Shift+点击走浏览器原生选区（跨块增强层不介入）
r.inlineSelection = await page.evaluate(() => window.getSelection()?.toString() ?? '')

// 2) 跨块 Shift+点击：块0 起点 → 块1 末尾，高亮 Range 应含两段完整文本
await click(await point(0, false))
await shiftClick(await point(1, true))
await page.waitForTimeout(100)
r.crossClick = await crossText()

// 3) 反向跨块 Shift+点击：块2 末尾 → 块0 起点
await click(await point(2, true))
await shiftClick(await point(0, false))
await page.waitForTimeout(100)
r.reverseCrossClick = await crossText()

// 4) Shift+方向键扩展：先做块内 Shift 选区，再越界推进到下一块
await click(await point(0, false))
await shiftClick(await point(0, true))
await page.waitForTimeout(80)
const beforeArrow = await page.evaluate(() => window.getSelection()?.toString() ?? '')
await page.keyboard.down('Shift')
for (let i = 0; i < 8; i += 1) await page.keyboard.press('ArrowRight')
await page.keyboard.up('Shift')
await page.waitForTimeout(120)
r.arrowBefore = beforeArrow.length
r.arrowAfter = (await crossText()).length
r.arrowText = await crossText()

// 5) 连续 Shift+点击扩展：块0 首 → 块1 末 → 块2 末，锚点不丢
await click(await point(0, false))
await shiftClick(await point(1, true))
await shiftClick(await point(2, true))
r.shiftExtend = await crossText()

// 6) 跨块复制：剪贴板应拿到完整两段文本
await click(await point(0, false))
await shiftClick(await point(1, true))
await page.waitForTimeout(80)
await page.keyboard.press('Meta+c')
await page.waitForTimeout(100)
r.clipboard = await page.evaluate(() => navigator.clipboard.readText())

/** 按住左键拖拽：块内走浏览器原生，跨块由 Highlight 接管 */
const drag = async (from, to) => {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 12 })
  await page.mouse.up()
  await page.waitForTimeout(120)
}

// 7) 鼠标拖拽跨块：块0 首 → 块1 末，Highlight 应含两段完整文本
await drag(await point(0, false), await point(1, true))
r.dragCross = await crossText()

// 8) 反向拖拽跨块：块2 末 → 块0 首，Highlight 应含三段
await drag(await point(2, true), await point(0, false))
r.dragCrossReverse = await crossText()

// 9) 拖拽后跨块复制：剪贴板应拿到完整两段
await drag(await point(0, false), await point(1, true))
await page.keyboard.press('Meta+c')
await page.waitForTimeout(100)
r.dragClipboard = await page.evaluate(() => navigator.clipboard.readText())

// 10) 块内拖拽仍走浏览器原生选区（跨块增强不干扰既有行为）
await drag(await point(0, false), await point(0, true))
r.dragInline = await page.evaluate(() => window.getSelection()?.toString() ?? '')

// 11) 跨块删除：两块都被清掉选中部分，未选中块保留
await click(await point(0, false))
await shiftClick(await point(1, true))
await page.waitForTimeout(80)
await page.keyboard.press('Backspace')
await page.waitForTimeout(1200)
r.afterDelete = await blocks()

// 12) 删除后刷新持久化正确
await page.reload()
await page.waitForSelector('.kb-be-editor .kb-be-content', { timeout: 8000 })
await page.waitForTimeout(200)
r.afterReload = await blocks()
r.scrollStable = (await scrollTop()) === scrollBefore
r.errors = errors

const ok = r.inlineSelection === '第一段 ALPHA BRAVO'
  && r.crossClick.includes('第一段 ALPHA BRAVO') && r.crossClick.includes('第二段 CHARLIE')
  && r.reverseCrossClick.includes('第三段 ECHO') && r.reverseCrossClick.includes('第一段 ALPHA')
  && r.arrowAfter > r.arrowBefore && r.arrowText.includes('第二段')
  && r.shiftExtend.includes('第一段 ALPHA') && r.shiftExtend.includes('第三段 ECHO')
  && r.clipboard.includes('第一段 ALPHA BRAVO') && r.clipboard.includes('第二段 CHARLIE')
  && r.dragCross.includes('第一段 ALPHA BRAVO') && r.dragCross.includes('第二段 CHARLIE')
  && r.dragCrossReverse.includes('第三段 ECHO FOXTROT') && r.dragCrossReverse.includes('第一段 ALPHA')
  && r.dragClipboard.includes('第一段 ALPHA BRAVO') && r.dragClipboard.includes('第二段 CHARLIE')
  && r.dragInline === '第一段 ALPHA BRAVO'
  && r.afterDelete[0] === '' && !r.afterDelete[1].includes('CHARLIE')
  && r.afterDelete[2].includes('第三段 ECHO FOXTROT')
  && r.afterReload[1] === r.afterDelete[1] && r.afterReload[2].includes('第三段')
  && r.scrollStable && r.errors.length === 0

console.log(JSON.stringify(r, null, 2))
console.log(ok ? '\nE2E PASS: 跨块 Shift 自由选区/复制/删除/持久化全部验证通过' : '\nE2E FAIL')
await browser.close()
process.exit(ok ? 0 : 1)

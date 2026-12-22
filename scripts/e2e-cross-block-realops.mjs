// 跨块选区的「真实操作序列」回归：不测孤立动作，而是按用户实际使用顺序连贯操作，
// 覆盖此前线上反复出问题的三条链路——跨块剪切、Cmd+A 全选、各种退出动作后的高亮残留。
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
// 只把应用级报错计入：测试环境的静态资源 404/连接重置与本次功能无关
page.on('console', (m) => {
  if (m.type() !== 'error') return
  const text = m.text()
  if (/Failed to load resource|ERR_CONNECTION|status of 404/.test(text)) return
  errors.push('console: ' + text)
})

const r = {}
const BN = '.kb-be-editor [contenteditable]'

/** 用新文档重置编辑器内容 */
const resetDoc = async (lines) => {
  await page.goto(BASE + '#/knowledge')
  await page.waitForSelector('.fw-new-doc', { timeout: 8000 })
  await page.locator('.fw-new-doc').click()
  await page.waitForSelector(BN, { timeout: 8000 })
  await page.locator('.fw-doc-title').fill('跨块选区真实序列')
  await page.locator(BN).first().click()
  for (const text of lines) {
    await page.keyboard.type(text)
    await page.keyboard.press('Enter')
    // 回车后焦点切换走 requestAnimationFrame，等待过短会让下一行前几个字落到上一块
    await page.waitForTimeout(120)
  }
  await page.waitForTimeout(250)
}
const LINES = ['第一段 ALPHA BRAVO', '第二段 CHARLIE DELTA', '第三段 ECHO FOXTROT']

/** 某块首/尾的屏幕坐标（取第一个非空文本节点，避开零宽字符） */
const point = (index, atEnd) => page.evaluate(({ index, atEnd, sel }) => {
  const el = document.querySelectorAll(sel)[index]
  const walker = document.createTreeWalker(el, 4)
  let node = walker.nextNode()
  while (node && !node.textContent.trim()) node = walker.nextNode()
  if (!node) { const b = el.getBoundingClientRect(); return { x: Math.round(b.left + 2), y: Math.round(b.top + b.height / 2) } }
  const len = node.textContent.length
  const range = document.createRange()
  range.setStart(node, atEnd ? Math.max(0, len - 1) : 0)
  range.setEnd(node, atEnd ? len : Math.min(1, len))
  const rect = range.getBoundingClientRect()
  return { x: Math.round(atEnd ? rect.right - 1 : rect.left + 1), y: Math.round(rect.top + rect.height / 2) }
}, { index, atEnd, sel: BN })

const hlText = () => page.evaluate(() => {
  const highlight = CSS.highlights?.get('kb-cross-selection')
  const text = highlight ? [...highlight].map((seg) => seg.toString()).filter(Boolean).join('\n') : ''
  return text
})
const marks = () => page.evaluate(() => document.querySelectorAll('.kb-cross-mark').length)
const bodyText = () => page.evaluate(() => [...document.querySelectorAll('.kb-be-editor [contenteditable]')].map((el) => el.textContent))
const clip = () => page.evaluate(() => navigator.clipboard.readText().catch(() => '') )

const drag = async (from, to) => {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 14 })
  await page.mouse.up()
  await page.waitForTimeout(180)
}
const crossDrag = async () => drag(await point(0, false), await point(1, true))

// ── 1. 跨块剪切：内容必须整体删除、剪贴板拿到完整文本、高亮收回、光标落在起点 ──
await resetDoc(LINES)
await crossDrag()
r.cutBeforeHl = await hlText()
await page.keyboard.press('Meta+x')
await page.waitForTimeout(350)
r.cutHl = await hlText()
r.cutMarks = await marks()
r.cutClip = await clip()
r.cutBlocks = await bodyText()
// 剪切后立刻打字：必须写在原选区起点（第一段位置），不能在别处乱插
await page.keyboard.type('NEW')
await page.waitForTimeout(300)
r.cutThenType = await bodyText()

// ── 2. 反向拖选（从下往上）后剪切 ──
await resetDoc(LINES)
await drag(await point(1, true), await point(0, false))
r.reverseHl = await hlText()
await page.keyboard.press('Meta+x')
await page.waitForTimeout(350)
r.reverseClip = await clip()
r.reverseHlAfter = await hlText()

// ── 3. Cmd+A 之后接着 Cmd+X（全选删除）：最常用、也最容易踩坑的连贯操作 ──
await resetDoc(LINES)
await page.keyboard.press('Meta+a')
await page.waitForTimeout(250)
r.selectAllHl = await hlText()
await page.keyboard.press('Meta+x')
await page.waitForTimeout(400)
r.selectAllCutClip = await clip()
r.selectAllCutHl = await hlText()
r.selectAllCutBlocks = await bodyText()

// ── 4. 点过页面空白（焦点离开编辑器）后再 Cmd+A：仍须全选整篇 ──
await resetDoc(LINES)
await page.locator('.fw-doc-title').click()
await page.waitForTimeout(150)
await page.keyboard.press('Meta+a')
await page.waitForTimeout(250)
r.selectAllFromTitleHl = await hlText()
await page.keyboard.press('Meta+c')
await page.waitForTimeout(250)
r.selectAllFromTitleClip = await clip()

// ── 5. 拖选 → 复制 → 剪贴板内容必须完整，且高亮收回 ──
await resetDoc(LINES)
await crossDrag()
await page.keyboard.press('Meta+c')
await page.waitForTimeout(250)
r.copyClip = await clip()
r.copyHl = await hlText()

// ── 6. 高亮退出动作全覆盖：每一个都必须收回 ──
const exits = {}
const exitCases = [
  ['clickBlank', async () => { const box = await page.evaluate(() => { const rect = document.querySelector('.fw-doc-scroll').getBoundingClientRect(); return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.bottom - 20) } }); await page.mouse.click(box.x, box.y) }],
  ['clickTitle', async () => { await page.locator('.fw-doc-title').click() }],
  ['clickOtherBlock', async () => { const p = await point(2, false); await page.mouse.click(p.x, p.y) }],
  ['arrowLeft', async () => { await page.keyboard.press('ArrowLeft') }],
  ['metaArrowDown', async () => { await page.keyboard.press('Meta+ArrowDown') }],
  ['metaArrowUp', async () => { await page.keyboard.press('Meta+ArrowUp') }],
  ['home', async () => { await page.keyboard.press('Home') }],
  ['escape', async () => { await page.keyboard.press('Escape') }],
  ['blur', async () => { await page.evaluate(() => window.dispatchEvent(new Event('blur'))) }],
  ['dblclick', async () => { const p = await point(2, false); await page.mouse.dblclick(p.x, p.y) }],
]
for (const [name, act] of exitCases) {
  await resetDoc(LINES)
  await crossDrag()
  const before = await hlText()
  await act()
  await page.waitForTimeout(280)
  exits[name] = { before: Boolean(before), after: await hlText(), marks: await marks() }
}
r.exits = exits

// ── 6b. 长文档滚动：内容可滚动时，滚动必须让高亮收回（短文档无法滚动，不适用） ──
await resetDoc(Array.from({ length: 25 }, (_, i) => `第 ${i} 段 SCROLL LINE ${i}`))
const scrollable = await page.evaluate(() => {
  const el = document.querySelector('.fw-doc-scroll')
  return Boolean(el && el.scrollHeight > el.clientHeight + 40)
})
// 先把前两块滚到视口内再拖（长文档下 getBoundingClientRect 可能落在别的块上）
await page.evaluate(() => document.querySelectorAll('.kb-be-editor [contenteditable]')[0].scrollIntoView({ block: 'start' }))
await page.waitForTimeout(250)
await drag(await point(0, false), await point(1, true))
const scrollHlBefore = await hlText()
await page.mouse.move(400, 400)
await page.mouse.wheel(0, 240)
await page.waitForTimeout(450)
r.scrollCase = { scrollable, before: Boolean(scrollHlBefore), after: await hlText(), marks: await marks() }

// ── 7. 收回之后还能重新拖选（状态机没被玩坏） ──
await resetDoc(LINES)
await crossDrag()
await page.keyboard.press('Escape')
await page.waitForTimeout(150)
await crossDrag()
r.redrawAfterEscape = await hlText()

// ── 8. 剪切后再全选再剪切（连续两轮），不能残留、不能漏删 ──
await resetDoc(['AAA aaa', 'BBB bbb', 'CCC ccc'])
await crossDrag()
await page.keyboard.press('Meta+x')
await page.waitForTimeout(300)
await page.keyboard.press('Meta+a')
await page.waitForTimeout(250)
await page.keyboard.press('Meta+x')
await page.waitForTimeout(350)
r.doubleCutBlocks = await bodyText()
r.doubleCutHl = await hlText()

r.errors = errors

const ok =
  r.cutBeforeHl.includes('第一段') && r.cutBeforeHl.includes('第二段')
  && r.cutHl === '' && r.cutMarks === 0
  && r.cutClip.includes('第一段 ALPHA BRAVO') && r.cutClip.includes('第二段 CHARLIE DELTA')
  && !r.cutBlocks.join('').includes('ALPHA') && !r.cutBlocks.join('').includes('CHARLIE')
  && r.cutBlocks.some((t) => t.includes('第三段'))
  && r.cutThenType[0].includes('NEW')
  && r.reverseHl.includes('第一段') && r.reverseClip.includes('第一段') && r.reverseHlAfter === ''
  && r.selectAllHl.includes('第一段') && r.selectAllHl.includes('第三段')
  && r.selectAllCutClip.includes('第三段') && r.selectAllCutHl === ''
  && !r.selectAllCutBlocks.join('').includes('ALPHA') && !r.selectAllCutBlocks.join('').includes('FOXTROT')
  && r.selectAllFromTitleHl.includes('第一段') && r.selectAllFromTitleHl.includes('第三段')
  && r.selectAllFromTitleClip.includes('第三段')
  && r.copyClip.includes('第一段') && r.copyClip.includes('第二段') && r.copyHl === ''
  && Object.values(exits).every((item) => item.before && item.after === '' && item.marks === 0)
  && r.scrollCase.scrollable && r.scrollCase.before && r.scrollCase.after === '' && r.scrollCase.marks === 0
  && r.redrawAfterEscape.includes('第一段') && r.redrawAfterEscape.includes('第二段')
  && !r.doubleCutBlocks.join('').includes('AAA') && !r.doubleCutBlocks.join('').includes('CCC')
  && r.doubleCutHl === ''
  && r.errors.length === 0

console.log(JSON.stringify(r, null, 2))
console.log(ok
  ? '\nE2E PASS: 跨块剪切/全选/复制/11 种退出动作在真实操作序列下全部正确'
  : '\nE2E FAIL')
await browser.close()
process.exit(ok ? 0 : 1)

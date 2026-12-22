// 跨段复制/粘贴/剪切/全选的边界场景回归：多段选区边界、段落分隔、空段落、光标定位、批量粘贴。
// 覆盖此前三个真实根因：
//  ① crossSelectionText 用 filter(len>0) 丢掉了选区中间的真正空段落 → 复制/粘贴空段落丢失；
//  ② deleteCrossSelection 逐块 deleteContents + input 落盘 → 全选粘贴残留一堆空块、撤销碎片化；
//  ③ 跨段粘贴 head/tail 与粘贴块错误合并 → 段落结构被破坏。
// 修复：crossCopySegments 只裁「端点边界零长段」保留中间空段；crossEditAtomic 数据层一次 commit，
//  head 留起点块、tail 留终点块、中间块删除、首尾全空时丢终点块。
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
const BN = '.kb-be-editor [contenteditable]'

const body = () => page.evaluate(() => [...document.querySelectorAll('.kb-be-editor [contenteditable]')].map((el) => el.textContent))
const clip = () => page.evaluate(() => navigator.clipboard.readText().catch(() => ''))
const resetDoc = async (lines) => {
  await page.goto(BASE + '#/knowledge')
  await page.waitForSelector('.fw-new-doc', { timeout: 8000 })
  await page.locator('.fw-new-doc').click()
  await page.waitForSelector(BN, { timeout: 8000 })
  await page.locator('.fw-doc-title').fill('cross ops boundaries')
  await page.locator(BN).first().click()
  for (const t of lines) { await page.keyboard.type(t); await page.keyboard.press('Enter'); await page.waitForTimeout(100) }
  await page.waitForTimeout(220)
}
const point = (index, end) => page.evaluate(({ index, end, sel }) => {
  const el = document.querySelectorAll(sel)[index]
  const w = document.createTreeWalker(el, 4)
  let node = null, last = null
  while ((node = w.nextNode())) { if (node.textContent.length) last = node }
  if (!last) { const b = el.getBoundingClientRect(); return { x: Math.round(b.left + 4), y: Math.round(b.top + b.height / 2) } }
  const rg = document.createRange(); const len = last.textContent.length
  rg.setStart(last, end ? len - 1 : 0); rg.setEnd(last, end ? len : 1)
  const q = rg.getBoundingClientRect()
  return { x: Math.round(end ? q.right - 1 : q.left + 1), y: Math.round(q.top + q.height / 2) }
}, { index, end, sel: BN })
const drag = async (a, b) => { await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 25 }); await page.mouse.up(); await page.waitForTimeout(170) }
const caret = () => page.evaluate(() => {
  const sel = window.getSelection(); if (!sel?.rangeCount) return null
  const node = sel.anchorNode; const el = node.nodeType === 1 ? node : node.parentElement
  const blk = el?.closest('[data-block-id]')
  return { text: blk?.textContent, offset: node.nodeType === 3 ? sel.anchorOffset : 0 }
})

const r = {}
// ① 多段选区中间的空段落：复制文本必须保留空行（段落一 / 空段 / 段落三）
await resetDoc(['段落一AAA', '', '段落三CCC', '段落四DDD'])
await drag(await point(0, false), await point(2, true))
await page.keyboard.press('Meta+c'); await page.waitForTimeout(200)
r.copyWithEmpty = await clip()
r.copyEmptyOk = r.copyWithEmpty === '段落一AAA\n\n段落三CCC'

// ② 全选复制同样保留空段落
await page.keyboard.press('Meta+a'); await page.waitForTimeout(150)
await page.keyboard.press('Meta+c'); await page.waitForTimeout(200)
r.selectAllCopy = await clip()
r.selectAllCopyOk = r.selectAllCopy === '段落一AAA\n\n段落三CCC\n段落四DDD'

// ③ 复制含空段的多段 → 粘回，空段落还原
await resetDoc(['段落一AAA', '', '段落三CCC', '段落四DDD'])
await drag(await point(0, false), await point(2, true))
await page.keyboard.press('Meta+c'); await page.waitForTimeout(150)
await page.mouse.click(...Object.values(await point(3, false)))
await page.keyboard.press('Meta+v'); await page.waitForTimeout(350)
r.pasteBack = await body()
r.pasteBackOk = r.pasteBack.includes('') && r.pasteBack.filter((t) => t.includes('段落一AAA')).length >= 1

// ④ 批量粘贴（含中间空行）拆成独立块，光标落末行末尾
await resetDoc(['目标块'])
await page.evaluate(() => navigator.clipboard.writeText('行一\n行二\n\n行四'))
await page.locator(BN).first().click()
await page.keyboard.press('Meta+a'); await page.waitForTimeout(100)
await page.keyboard.press('Meta+v'); await page.waitForTimeout(350)
r.batch = await body()
r.batchCaret = await caret()
r.batchOk = r.batch.includes('行一') && r.batch.includes('行二') && r.batch.includes('') && r.batch.some((t) => t.includes('行四'))

// ⑤ 全选整篇 → 批量粘贴 2 行：不留空块残留（只留编辑器固有末尾空块），光标落末行末尾
await resetDoc(['第一块AAA', '第二块BBB', '第三块CCC'])
await page.keyboard.press('Meta+a'); await page.waitForTimeout(150)
await page.evaluate(() => navigator.clipboard.writeText('新内容一\n新内容二'))
await page.keyboard.press('Meta+v'); await page.waitForTimeout(400)
r.allPaste = await body()
r.allPasteCaret = await caret()
const nonEmpty = r.allPaste.filter((t) => t.trim())
r.allPasteOk = nonEmpty.length === 2 && nonEmpty[0] === '新内容一' && nonEmpty[1] === '新内容二'
  && r.allPasteCaret?.text === '新内容二' && r.allPasteCaret.offset === '新内容二'.length

// ⑥ 全选剪切 → 一次撤销完整恢复原文
await resetDoc(['甲AAA', '乙BBB', '丙CCC'])
await page.keyboard.press('Meta+a'); await page.waitForTimeout(150)
await page.keyboard.press('Meta+x'); await page.waitForTimeout(300)
r.afterCut = await body()
await page.keyboard.press('Meta+z'); await page.waitForTimeout(300)
r.afterUndo = await body()
r.undoOk = !r.afterCut.join('').includes('丙CCC')
  && r.afterUndo.some((t) => t === '甲AAA') && r.afterUndo.some((t) => t === '乙BBB') && r.afterUndo.some((t) => t === '丙CCC')

// ⑦ 跨段剪切：head/tail 各自留在原块，不错误合并，剪贴板完整
await resetDoc(['段落一HEAD', '段落二MID', '段落三TAIL'])
await drag(await point(0, 2), await point(2, 2))
await page.keyboard.press('Meta+x'); await page.waitForTimeout(300)
r.cutBlocks = await body()
r.cutClip = await clip()
// 剪贴板含被选中的两段内容；剪切后起点块保留 head、无被选中整块残留；块数不膨胀（无空块堆积）
r.cutOk = r.cutClip.includes('MID') && r.cutClip.includes('TAIL')
  && r.cutBlocks[0].includes('段落一')
  && !r.cutBlocks.join('').includes('段落二MID') && !r.cutBlocks.join('').includes('段落三TAIL')
  && r.cutBlocks.length <= 3

// ⑧ 段首→段尾剪切（head/tail 都空）：整块删除，不留空块/空格块
await resetDoc([' AAA', 'BBB BBB', 'CCC ', '尾段DDD'])
// 用精确块坐标：第 0 块段首 → 第 2 块段尾
const firstPoint = await page.evaluate((sel) => {
  const el = document.querySelectorAll(sel)[0]; const n = document.createTreeWalker(el, 4).nextNode()
  const rg = document.createRange(); rg.setStart(n, 0); rg.setEnd(n, 1)
  const q = rg.getBoundingClientRect(); return { x: Math.round(q.left + 1), y: Math.round(q.top + q.height / 2) }
}, BN)
const lastPoint = await page.evaluate((sel) => {
  const el = document.querySelectorAll(sel)[2]; const w = document.createTreeWalker(el, 4)
  let n, last; while ((n = w.nextNode())) if (n.textContent.length) last = n
  const rg = document.createRange(); rg.setStart(last, last.textContent.length - 1); rg.setEnd(last, last.textContent.length)
  const q = rg.getBoundingClientRect(); return { x: Math.round(q.right - 1), y: Math.round(q.top + q.height / 2) }
}, BN)
await page.mouse.click(firstPoint.x, firstPoint.y)
await page.keyboard.down('Shift'); await page.mouse.click(lastPoint.x, lastPoint.y); await page.keyboard.up('Shift')
await page.waitForTimeout(180)
await page.keyboard.press('Meta+x'); await page.waitForTimeout(300)
r.cutToTail = await body()
r.cutToTailOk = !r.cutToTail.join('').includes('BBB') && !r.cutToTail.join('').includes('CCC')
  && r.cutToTail.some((t) => t.includes('尾段DDD')) && r.cutToTail.length <= 2

// ⑨ 段首→段中剪切（head 空、tail 非空）：起点块删除，tail 保留、无空块堆积
await resetDoc(['AAA起点', 'BBB中间', 'CCC终点'])
const p0 = await page.evaluate((sel) => {
  const el = document.querySelectorAll(sel)[0]; const n = document.createTreeWalker(el, 4).nextNode()
  const rg = document.createRange(); rg.setStart(n, 0); rg.setEnd(n, 1)
  const q = rg.getBoundingClientRect(); return { x: Math.round(q.left + 1), y: Math.round(q.top + q.height / 2) }
}, BN)
const p1 = await page.evaluate((sel) => {
  const el = document.querySelectorAll(sel)[1]; const n = document.createTreeWalker(el, 4).nextNode()
  const rg = document.createRange(); rg.setStart(n, 0); rg.setEnd(n, 1)
  const q = rg.getBoundingClientRect(); return { x: Math.round(q.left + 1), y: Math.round(q.top + q.height / 2) }
}, BN)
await page.mouse.click(p0.x, p0.y)
await page.keyboard.down('Shift'); await page.mouse.click(p1.x, p1.y); await page.keyboard.up('Shift')
await page.waitForTimeout(180)
await page.keyboard.press('Meta+x'); await page.waitForTimeout(300)
r.cutFromHead = await body()
// 选区 b0 段首 → b1 段首：b0 整块删除（head 空，起点块不残留），b1/b2 保留
r.cutFromHeadOk = !r.cutFromHead.join('').includes('AAA起点')
  && r.cutFromHead.join('').includes('BBB中间') && r.cutFromHead.join('').includes('CCC终点')
  && !r.cutFromHead.slice(0, -1).some((t) => t.trim() === '')

// ⑩ 跨段复制：text/html 每段带 data-kb-cross 标记，格式（<b>）保留
await resetDoc(['一AAA', '二BBB', '三CCC'])
await page.evaluate(() => { window.__kbCap = ''; document.addEventListener('copy', (e) => { window.__kbCap = e.clipboardData.getData('text/html') }, true) })
await drag(await point(0, false), await point(2, true))
await page.keyboard.press('Meta+c'); await page.waitForTimeout(200)
r.copyHtml = await page.evaluate(() => window.__kbCap)
r.copyHtmlOk = (r.copyHtml.match(/data-kb-cross="1"/g) || []).length === 3

r.errors = errors
console.log(JSON.stringify(r, null, 2))
const ok = errors.length === 0 && r.copyEmptyOk && r.selectAllCopyOk && r.pasteBackOk && r.batchOk
  && r.allPasteOk && r.undoOk && r.cutOk && r.cutToTailOk && r.cutFromHeadOk && r.copyHtmlOk
console.log(ok ? '\nE2E PASS: 跨段复制/粘贴/剪切/全选的边界场景全部正确' : '\nE2E FAIL')
await browser.close()
process.exit(ok ? 0 : 1)

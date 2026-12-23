// 统一选区引擎专项回归：任意字符位置起止、混合行内格式、空段落/段落边界、
// 拖选/Shift+点击/快捷键、反向选区、选区取消后输入、剪切/复制/粘贴与一步撤销。
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const DOC = 'e2e-selection-unified'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const errors = []
let page
let ctx

// 每个用例独立上下文 + 固定种子文档：避免 IndexedDB 中的编辑结果串味
const reset = async () => {
  if (ctx) await ctx.close()
  ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] })
  page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.addInitScript(({ id }) => {
    const now = Date.now()
    localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([{
      id, title: '统一选区引擎 E2E', content: '', category: '', tags: [], kind: 'page', createdAt: now, updatedAt: now,
      blocks: [
        { id: 'b1', type: 'text', html: '甲<b>乙丙</b>丁<code>戊</code>己', text: '甲乙丙丁戊己' },
        { id: 'b2', type: 'text', html: '', text: '' },
        { id: 'b3', type: 'text', html: '第二<i>段</i>文字', text: '第二段文字' },
        { id: 'b4', type: 'text', html: '尾段 ALPHA', text: '尾段 ALPHA' },
      ],
    }]))
    localStorage.setItem('xingce-kb-selected', id)
  }, { id: DOC })
  await page.goto(`${BASE}#/knowledge?doc=${DOC}`)
  await page.waitForSelector('.kb-be-editor .kb-be-content')
  await page.waitForTimeout(250)
}
const body = () => page.evaluate(() => [...document.querySelectorAll('.kb-be-editor .kb-be-content')].map((el) => el.textContent))
const clip = () => page.evaluate(() => navigator.clipboard.readText().catch(() => ''))
const hl = () => page.evaluate(() => [...(CSS.highlights?.get('kb-cross-selection') ?? [])].map((r) => r.toString()).filter(Boolean).join('\n'))
const toolbar = () => page.locator('.kb-be-toolbar').count()
/** 精确字符边界坐标：offset=0 取首字符左侧，offset>0 取前一字符右侧 */
const point = (blockId, offset) => page.evaluate(({ blockId, offset }) => {
  const root = document.querySelector(`.kb-be-block[data-block-id="${blockId}"] .kb-be-content`)
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const nodes = []
  let node
  while ((node = w.nextNode())) nodes.push(node)
  const total = nodes.reduce((s, n) => s + n.textContent.length, 0)
  const o = Math.max(0, Math.min(offset, total))
  if (o === 0) {
    const first = nodes.find((n) => n.textContent.length)
    if (!first) { const b = root.getBoundingClientRect(); return { x: Math.round(b.left + 4), y: Math.round(b.top + b.height / 2) } }
    const rg = document.createRange(); rg.setStart(first, 0); rg.setEnd(first, 1)
    const q = rg.getBoundingClientRect()
    return { x: Math.round(q.left + 1), y: Math.round(q.top + q.height / 2) }
  }
  let rest = o
  for (const n of nodes) {
    const len = n.textContent.length
    if (rest <= len) {
      const rg = document.createRange(); rg.setStart(n, rest - 1); rg.setEnd(n, rest)
      const q = rg.getBoundingClientRect()
      return { x: Math.round(q.right - 1), y: Math.round(q.top + q.height / 2) }
    }
    rest -= len
  }
  const b = root.getBoundingClientRect()
  return { x: Math.round(b.left + 4), y: Math.round(b.top + b.height / 2) }
}, { blockId, offset })
const drag = async (a, b) => {
  await page.mouse.move(a.x, a.y); await page.mouse.down()
  await page.mouse.move(b.x, b.y, { steps: 20 }); await page.mouse.up()
  await page.waitForTimeout(150)
}
const shiftClick = async (p) => {
  await page.keyboard.down('Shift'); await page.mouse.click(p.x, p.y); await page.keyboard.up('Shift')
  await page.waitForTimeout(120)
}
const caret = () => page.evaluate(() => {
  const s = window.getSelection()
  const el = s?.anchorNode?.nodeType === 1 ? s.anchorNode : s?.anchorNode?.parentElement
  const root = el?.closest('.kb-be-content')
  const blk = root?.closest('[data-block-id]')
  if (!blk) return null
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let n, sum = 0
  while ((n = w.nextNode())) {
    if (n === s.anchorNode) return { blockId: blk.dataset.blockId, offset: sum + s.anchorOffset }
    sum += n.textContent.length
  }
  return { blockId: blk.dataset.blockId, offset: s.anchorNode === root ? s.anchorOffset : sum }
})

const r = {}
const original = await (async () => { await reset(); return body() })()
r.original = original

// ① 任意字符位置拖选：b1 偏移 2（含 <b> 内）→ b3 偏移 4（含 <i> 后），跨空段落连续覆盖
await drag(await point('b1', 2), await point('b3', 4))
r.dragHl = await hl()
r.dragOk = r.dragHl === '丙丁戊己\n第二段文'
await page.keyboard.press('Meta+c'); await page.waitForTimeout(120)
r.dragClip = await clip()
r.dragClipOk = r.dragClip === '丙丁戊己\n\n第二段文'

// ② Shift+点击任意字符位置（正向 + 反向）
await reset()
await page.mouse.click(...Object.values(await point('b1', 1)))
await shiftClick(await point('b3', 3))
r.shiftHl = await hl()
r.shiftOk = r.shiftHl === '乙丙丁戊己\n第二段'
await shiftClick(await point('b4', 2))
r.shiftExtendHl = await hl()
r.shiftExtendOk = r.shiftExtendHl === '乙丙丁戊己\n第二段文字\n尾段'

// ③ 反向拖选（从后往前）
await reset()
await drag(await point('b3', 4), await point('b1', 2))
r.reverseHl = await hl()
r.reverseOk = r.reverseHl === '丙丁戊己\n第二段文'

// ④ 空段落作为选区端点 + Shift+方向键穿过空段落
await reset()
await drag(await point('b2', 0), await point('b3', 2))
r.emptyEndpointHl = await hl()
r.emptyEndpointOk = r.emptyEndpointHl === '第二'
await reset()
await page.mouse.click(...Object.values(await point('b1', 6)))
await page.keyboard.down('Shift')
for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight')
await page.keyboard.up('Shift'); await page.waitForTimeout(120)
r.arrowEmptyHl = await hl()
r.arrowEmptyOk = r.arrowEmptyHl === '第二'

// ⑤ 选区取消后输入：Escape 后光标在焦点端，输入不残留高亮；点块外后输入不影响正文
await reset()
await drag(await point('b1', 2), await point('b3', 4))
await page.keyboard.press('Escape'); await page.waitForTimeout(120)
r.afterEscHl = await hl()
r.afterEscCaret = await caret()
await page.keyboard.type('Z'); await page.waitForTimeout(150)
r.afterEscBody = await body()
r.afterEscOk = r.afterEscHl === '' && r.afterEscCaret?.blockId === 'b3' && r.afterEscCaret?.offset === 4
  && r.afterEscBody[2] === '第二段文Z字'
await reset()
await drag(await point('b1', 2), await point('b3', 4))
await page.mouse.click(20, 700); await page.waitForTimeout(120)
await page.keyboard.type('Q'); await page.waitForTimeout(150)
r.afterOutsideBody = await body()
r.afterOutsideOk = (await hl()) === '' && (await toolbar()) === 0 && r.afterOutsideBody.slice(0, original.length).join('\n') === original.join('\n')

// ⑥ 剪切 + 一步撤销完整恢复
await reset()
await drag(await point('b1', 2), await point('b3', 4))
await page.keyboard.press('Meta+x'); await page.waitForTimeout(220)
r.cutBody = await body()
r.cutClip = await clip()
await page.keyboard.press('Meta+z'); await page.waitForTimeout(250)
r.undoBody = await body()
r.cutUndoOk = r.cutClip === '丙丁戊己\n\n第二段文'
  && r.cutBody[0] === '甲乙' && r.cutBody[1] === '字'
  && JSON.stringify(r.undoBody) === JSON.stringify(original)

// ⑦ 选区上直接打字替换 + 连续输入无错位 + 一步撤销
await reset()
await drag(await point('b1', 2), await point('b3', 4))
await page.keyboard.type('Z'); await page.waitForTimeout(180)
await page.keyboard.type('ab'); await page.waitForTimeout(180)
r.typingBody = await body()
r.typingHl = await hl()
await page.keyboard.press('Meta+z'); await page.waitForTimeout(250)
r.typingUndoBody = await body()
r.typingOk = r.typingBody[0] === '甲乙Zab' && r.typingBody[1] === '字' && r.typingHl === ''
  && r.typingUndoBody[0] === original[0] && r.typingUndoBody[1] === '' && r.typingUndoBody[2] === original[2]

// ⑧ 全选 + 粘贴替换：逐字一致无额外空格；全选 + 复制：剪贴板含空段落
await reset()
await page.mouse.click(...Object.values(await point('b1', 0)))
await page.evaluate(() => navigator.clipboard.writeText('替换一\n替换二'))
await page.keyboard.press('Meta+a'); await page.waitForTimeout(120)
r.selectAllHl = await hl()
await page.keyboard.press('Meta+v'); await page.waitForTimeout(280)
r.selectAllPaste = await body()
await reset()
await page.mouse.click(...Object.values(await point('b1', 0)))
await page.keyboard.press('Meta+a'); await page.waitForTimeout(120)
await page.keyboard.press('Meta+c'); await page.waitForTimeout(120)
r.selectAllClip = await clip()
r.selectAllOk = r.selectAllHl === '甲乙丙丁戊己\n第二段文字\n尾段 ALPHA'
  && r.selectAllClip === '甲乙丙丁戊己\n\n第二段文字\n尾段 ALPHA'
  && r.selectAllPaste.filter((t) => t.trim()).join('\n') === '替换一\n替换二'

r.errors = errors
console.log(JSON.stringify({ r }, null, 2))
const ok = errors.length === 0 && r.dragOk && r.dragClipOk && r.shiftOk && r.shiftExtendOk
  && r.reverseOk && r.emptyEndpointOk && r.arrowEmptyOk && r.afterEscOk && r.afterOutsideOk
  && r.cutUndoOk && r.typingOk && r.selectAllOk
console.log(ok ? '\nE2E PASS: 统一选区引擎全部边界场景通过' : '\nE2E FAIL')
await browser.close()
process.exit(ok ? 0 : 1)

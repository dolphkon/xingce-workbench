// 取消选中可靠性 + 选中背景色加深回归。
// 根因①：自绘跨段选区建立时原生选区被折叠到焦点端，点击编辑器「外部」非控件区域
//   （页面空白 / 大纲 / 顶栏 / 侧栏）不会再触发 selectionchange，而 onDown 只监听编辑器内部，
//   WebView 下高亮/选中态永久残留（用户截图现象）。
// 根因②（本次新发现）：crossIgnored() 把 button/input/textarea/a 全部豁免，
//   点击标题输入框 / 大纲按钮等「控件」时选区被错误保留；WebView 又不补发
//   selectionchange，于是高亮永久残留——即用户反复反馈的「无法取消」。
// 修复：document 捕获阶段统一兜底，但把「保留选区」的豁免收窄到真正的格式化浮层/工具栏；
//   并补 pointerdown/touchstart/focusin 三道雷达，覆盖 iPad 触摸与键盘聚焦路径；
//   同时三处选中态（::selection / ::highlight / 覆盖层 .kb-cross-mark）统一加深到 30% 蓝。
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const DOC = 'e2e-selection-cancel'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

// 关键：屏蔽 selectionchange 监听，模拟 WebView 下点击编辑器外不补发事件（残留根因）
await page.addInitScript(() => {
  const orig = document.addEventListener.bind(document)
  document.addEventListener = (type, ...rest) => {
    if (type === 'selectionchange') return
    return orig(type, ...rest)
  }
  try { delete window.Highlight; delete window.CSS.highlights } catch {}
})
await page.addInitScript(({ id }) => {
  if (sessionStorage.getItem('e2e-sc')) return
  sessionStorage.setItem('e2e-sc', '1')
  const now = Date.now()
  const long = '党的以来，以习近平同志为核心的党中央领导全党全国各族人民开创了中国特色社会主义新时代，实现了具有里程碑意义的伟大变革。'
  localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([{
    id, title: 'selection cancel E2E', content: '', category: '', tags: [], kind: 'page', createdAt: now, updatedAt: now,
    blocks: [
      { id: 'h1', type: 'h1', html: '第三章 思想', text: '第三章 思想' },
      { id: 'b1', type: 'text', html: long, text: long },
      { id: 'b2', type: 'text', html: '第二段文字甲乙丙丁戊己庚辛。', text: '第二段文字甲乙丙丁戊己庚辛。' },
      { id: 'b3', type: 'text', html: '第三段文字子丑寅卯辰巳午未。', text: '第三段文字子丑寅卯辰巳午未。' },
    ],
  }]))
  localStorage.setItem('xingce-kb-selected', id)
}, { id: DOC })

await page.goto(`${BASE}#/knowledge?doc=${DOC}`)
await page.waitForSelector('.kb-be-editor')
await page.waitForTimeout(300)

const r = {}
const state = () => page.evaluate(() => ({
  marks: document.querySelectorAll('.kb-cross-mark').length,
  overlays: document.querySelectorAll('.kb-cross-overlay').length,
  toolbar: Boolean(document.querySelector('.kb-be-toolbar')),
}))
const box = async (id, off) => await page.evaluate(({ id, off }) => {
  const el = document.querySelector(`.kb-be-block[data-block-id="${id}"] .kb-be-content`)
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let node, seen = 0
  while ((node = w.nextNode())) {
    const len = node.textContent.length
    if (seen + len >= off) {
      const rg = document.createRange(); rg.setStart(node, off - seen); rg.collapse(true)
      const q = rg.getClientRects()[0] || el.getBoundingClientRect()
      return { x: q.left, y: q.top + q.height / 2 }
    }
    seen += len
  }
  const q = el.getBoundingClientRect(); return { x: q.left, y: q.top + q.height / 2 }
}, { id, off })
const drag = async () => {
  const a = await box('b1', 2), b = await box('b2', 6)
  await page.mouse.move(a.x, a.y); await page.mouse.down()
  await page.mouse.move(b.x, b.y, { steps: 25 }); await page.mouse.up()
  await page.waitForTimeout(120)
}
const cleared = (s) => s.marks === 0 && s.overlays === 0 && !s.toolbar
const hasSelection = (s) => s.marks > 0 || s.overlays > 0

// 前置：拖选确实产生高亮（证明探针有效，不是「本来就没选中」）
await drag()
r.dragProduced = hasSelection(await state())

// ① 点击编辑器外空白 → 取消选中，恢复默认背景（无高亮节点）
await drag(); await page.mouse.click(30, 780); await page.waitForTimeout(150)
r.outsideBlank = await state()
r.outsideBlankOk = cleared(r.outsideBlank)

// ② 点击右侧大纲区 → 取消选中
await drag(); await page.mouse.click(1380, 300); await page.waitForTimeout(150)
r.outlineClick = await state()
r.outlineClickOk = cleared(r.outlineClick)

// ③ 点击顶部标题/面包屑区 → 取消选中
await drag(); await page.mouse.click(200, 40); await page.waitForTimeout(150)
r.topClick = await state()
r.topClickOk = cleared(r.topClick)

// ④ Esc → 取消选中
await drag(); await page.keyboard.press('Escape'); await page.waitForTimeout(150)
r.escape = await state()
r.escapeOk = cleared(r.escape)

// ⑤ 点击编辑器内其它块 → 取消旧选区（onDown 路径未被 document 兜底破坏）
await drag(); const p = await box('b3', 3); await page.mouse.click(p.x, p.y); await page.waitForTimeout(150)
r.otherBlock = await state()
r.otherBlockOk = cleared(r.otherBlock)

// ⑤b 点击标题输入框 → 取消选中（本次根因：crossIgnored 曾豁免 input，WebView 下不补发 selectionchange 导致永久残留）
await drag(); await page.locator('.fw-doc-title').click(); await page.waitForTimeout(150)
r.titleInput = await state()
r.titleInputOk = cleared(r.titleInput)

// ⑤c 键盘 Tab 聚焦到编辑器外的控件 → 取消选中（focusin 兜底雷达）
await drag(); await page.keyboard.press('Tab'); await page.waitForTimeout(150)
r.tabFocus = await state()
r.tabFocusOk = cleared(r.tabFocus)

// ⑥ 选中背景色加深：三处选中态统一为 30%（alpha ≥ 0.28），且与未选默认背景（透明）区分
r.colors = await page.evaluate(() => {
  const out = {}
  for (const sheet of document.styleSheets) {
    let rules; try { rules = sheet.cssRules } catch { continue }
    for (const rule of rules) {
      const sel = rule.selectorText || ''
      if (sel.includes('highlight') && sel.includes('kb-cross-selection')) out.highlight = rule.style.background
      if (sel.includes('kb-be-editor') && sel.includes('selection')) out.selection = rule.style.background
      if (sel === '.kb-cross-mark') out.mark = rule.style.background
    }
  }
  return out
})
const alphaOf = (s = '') => {
  const m = s.match(/rgba?\([^)]*,\s*([\d.]+)\)/)
  return m ? Number(m[1]) : 0
}
r.colorOk = alphaOf(r.colors.highlight) >= 0.28 && alphaOf(r.colors.selection) >= 0.28 && alphaOf(r.colors.mark) >= 0.28

console.log(JSON.stringify({ r, errors }, null, 2))
await browser.close()
const ok = errors.length === 0 && r.dragProduced && r.outsideBlankOk && r.outlineClickOk
  && r.topClickOk && r.escapeOk && r.otherBlockOk && r.titleInputOk && r.tabFocusOk && r.colorOk
console.log(ok ? 'E2E PASS' : 'E2E FAIL')
process.exit(ok ? 0 : 1)

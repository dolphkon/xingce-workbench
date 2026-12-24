// macOS 鼠标选择取消异常专项回归：取消后自绘高亮、原生 ::selection 与工具栏必须全部清除。
// 根因：
//  ① contextMenuHold 冻结选区状态后缺少「下一次用户手势即解冻」路径，macOS 右键/Control+点击、
//     菜单关闭、窗口失焦时 selectionchange/blur 被长期拦截；定时器 clear() 又只清自绘高亮、
//     不折叠原生 Range，导致 ::selection 蓝底残留。
//  ② onMouseDown 普通点击只清引擎高亮，依赖浏览器默认折叠原生选区；macOS WebKit 未折叠或
//     延迟补发旧 selectionchange 时，旧跨段选区会被 onSelectionChange 重新采纳并自绘回来。
//  ③ onCopy/onPaste 在同块原生选区时提前 return，未释放 contextMenuHold。
// 修复：统一 cancelSelection() 入口（解冻+解锁+清高亮+折叠原生选区），取消后短时拦截迟到回声，
//  右键菜单冻结由后续点击/Esc/失焦立即解除；同时保持右键复制、双击选词、拖选/剪贴板等正常行为。
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const DOC = 'e2e-macos-selection-cancel'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const errors = []
const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, permissions: ['clipboard-read', 'clipboard-write'] })
const page = await ctx.newPage()
page.on('pageerror', (e) => errors.push(String(e)))

const T1 = '（1）中国特色社会主义进入新时代，是我国社会主要矛盾发生变化的反映，我国社会主要矛盾的变化是我们党作出中国特色社会主义进入新时代重大判断的依据。党的十九大报告指出，我国社会主要矛盾已经转化为人民日益增长的美好生活需要和不平衡不充分的发展之间的矛盾。'
const T2 = '（2）中国特色社会主义进入新时代，是党的根本任务发生变化的反映党的十八大后，党面临的主要任务是，实现第一个百年奋斗目标，开启实现第二个百年奋斗目标新征程。'
const T3 = '（3）中国特色社会主义进入新时代，是中国和世界关系发生变化的反映当今时代，世界进入新的动荡变革期。'
const LINES = [
  { id: 'b1', type: 'text', html: `（1）中国特色社会主义进入新时代，是我国社会主要矛盾发生变化的反映，我国社会主要矛盾的变化是我们党作出中国特色社会主义进入新时代重大判断的<strong>依据</strong>。党的十九大报告指出，我国社会主要矛盾已经转化为人民日益增长的美好生活需要和不平衡不充分的发展之间的矛盾。`, text: T1 },
  { id: 'b2', type: 'text', html: T2, text: T2 },
  { id: 'b3', type: 'text', html: T3, text: T3 },
  { id: 'b4', type: 'text', html: '', text: '' },
]
await page.addInitScript(({ id, blocks }) => {
  const now = Date.now()
  localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([{
    id, title: 'macOS 取消选区 E2E', content: '', category: '', tags: [], kind: 'page', createdAt: now, updatedAt: now, blocks,
  }]))
  localStorage.setItem('xingce-kb-selected', id)
}, { id: DOC, blocks: LINES })
await page.goto(`${BASE}#/knowledge?doc=${DOC}`)
await page.waitForSelector('.kb-be-editor .kb-be-content')
await page.waitForTimeout(250)

const state = () => page.evaluate(() => {
  const sel = window.getSelection()
  const hl = [...(CSS.highlights?.get('kb-cross-selection') ?? [])].map((r) => r.toString())
  return {
    hl: hl.length,
    hlChars: hl.reduce((sum, s) => sum + s.length, 0),
    marks: document.querySelectorAll('.kb-cross-mark').length,
    overlays: document.querySelectorAll('.kb-cross-overlay').length,
    toolbar: document.querySelectorAll('.kb-be-toolbar').length,
    nativeCollapsed: sel?.isCollapsed ?? null,
    nativeText: sel?.toString().slice(0, 40) ?? '',
    activeInEditor: Boolean(document.activeElement?.closest?.('.kb-be-editor')),
  }
})
/** 精确字符边界坐标：offset=0 首字符左侧，offset>0 前一字符右侧 */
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
const setup = async () => {
  const a = await point('b1', 0)
  const b = await point('b2', T2.length)
  await page.mouse.move(a.x, a.y); await page.mouse.down()
  await page.mouse.move(b.x, b.y, { steps: 20 }); await page.mouse.up()
  await page.waitForTimeout(150)
  return { a, b }
}
const clean = (s, { nativeMustCollapse = true, allowFocusOutside = false } = {}) => {
  if (s.hl || s.marks || s.overlays || s.toolbar) return false
  if (nativeMustCollapse && !s.nativeCollapsed) return false
  if (!allowFocusOutside && !s.activeInEditor && s.nativeCollapsed) return false
  return true
}

const r = {}
await setup()
r.dragProduced = (await state()).hl >= 1
r.dragCaretCollapsed = (await state()).nativeCollapsed

// ① 单次左键点击已选区内 → 清除高亮 + 折叠原生选区（macOS 不依赖浏览器默认折叠）
await setup()
let p = await point('b2', 40)
await page.mouse.click(p.x, p.y)
await page.waitForTimeout(200)
r.clickInside = await state()
r.clickInsideOk = clean(r.clickInside)

// ② 取消后 macOS 迟到的非折叠 selectionchange 回声 → 不得重新采纳旧选区
await setup()
p = await point('b3', 8)
await page.mouse.click(p.x, p.y)
await page.waitForTimeout(40)
await page.evaluate(() => {
  const root1 = document.querySelector('.kb-be-block[data-block-id="b1"] .kb-be-content')
  const root2 = document.querySelector('.kb-be-block[data-block-id="b2"] .kb-be-content')
  const n1 = document.createTreeWalker(root1, NodeFilter.SHOW_TEXT).nextNode()
  const n2 = document.createTreeWalker(root2, NodeFilter.SHOW_TEXT).nextNode()
  const rg = document.createRange()
  rg.setStart(n1, 0)
  rg.setEnd(n2, n2.textContent.length)
  const sel = window.getSelection()
  sel.removeAllRanges()
  sel.addRange(rg)
  document.dispatchEvent(new Event('selectionchange'))
})
await page.waitForTimeout(320)
r.lateEcho = await state()
r.lateEchoOk = clean(r.lateEcho)

// ③ 右键菜单冻结 + Esc → 解冻并清原生选区
await setup()
p = await point('b2', 40)
await page.mouse.click(p.x, p.y, { button: 'right' })
await page.waitForTimeout(100)
r.menuBeforeEscape = await state()
await page.keyboard.press('Escape')
await page.waitForTimeout(200)
r.menuEscape = await state()
r.menuEscapeOk = clean(r.menuEscape)

// ④ 右键菜单冻结 + 窗口失焦（macOS 切应用）→ 解冻并折叠原生选区
await setup()
await page.mouse.click(p.x, p.y, { button: 'right' })
await page.waitForTimeout(100)
await page.evaluate(() => window.dispatchEvent(new Event('blur')))
await page.waitForTimeout(200)
r.menuBlur = await state()
r.menuBlurOk = clean(r.menuBlur)

// ⑤ 右键菜单冻结 + 再次右键关闭菜单 → 自绘高亮与工具栏清空
await setup()
await page.mouse.click(p.x, p.y, { button: 'right' })
await page.waitForTimeout(100)
await page.mouse.click(p.x, p.y, { button: 'right' })
await page.waitForTimeout(200)
r.menuDismiss = await state()
r.menuDismissOk = r.menuDismiss.hl === 0 && r.menuDismiss.marks === 0 && r.menuDismiss.toolbar === 0

// ⑥ 右键菜单冻结 + 点击编辑器外 → 清除选中且不把焦点拉回编辑器
await setup()
await page.mouse.click(p.x, p.y, { button: 'right' })
await page.waitForTimeout(100)
await page.mouse.click(30, 780)
await page.waitForTimeout(200)
r.menuOutside = await state()
r.menuOutsideOk = clean(r.menuOutside, { allowFocusOutside: true }) && !r.menuOutside.activeInEditor

// ⑦ 右键菜单 Copy 仍保留跨段选区并复制两段内容（冻结不能误伤正常操作）
await setup()
await page.mouse.click(p.x, p.y, { button: 'right' })
await page.waitForTimeout(100)
await page.keyboard.press('Meta+c')
await page.waitForTimeout(150)
const clip = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''))
r.menuCopyOk = clip === `${T1}\n${T2}`

// ⑧ 双击选词不受影响（保留原生词选区与工具栏）
await setup()
p = await point('b3', 12)
await page.mouse.dblclick(p.x, p.y)
await page.waitForTimeout(200)
r.dblclick = await state()
r.dblclickOk = !r.dblclick.nativeCollapsed && r.dblclick.hl === 0 && r.dblclick.toolbar === 1

// ⑨ 跨段拖选 → 复制/粘贴/剪切仍逐字一致
await setup()
await page.keyboard.press('Meta+c')
await page.waitForTimeout(120)
r.copyOk = (await page.evaluate(() => navigator.clipboard.readText().catch(() => ''))) === `${T1}\n${T2}`
await setup()
await page.keyboard.press('Meta+x')
await page.waitForTimeout(120)
const afterCut = await page.evaluate(() => [...document.querySelectorAll('.kb-be-editor .kb-be-content')].map((el) => el.textContent))
r.cutOk = afterCut.join('\n') === `${T3}\n`
await page.keyboard.press('Meta+v')
await page.waitForTimeout(150)
const afterPaste = await page.evaluate(() => [...document.querySelectorAll('.kb-be-editor .kb-be-content')].map((el) => el.textContent))
// 多行粘贴落在 b3 段首：首行占 b3，其余行合并 tail 成新段（与 pastePlainTextIntoBlock 既有语义一致）
r.afterPaste = afterPaste.join('\n')
r.pasteOk = afterPaste.join('\n') === `${T1}\n${T2}${T3}\n`
r.pasteCaret = await page.evaluate(() => {
  const s = window.getSelection()
  const host = s?.anchorNode?.nodeType === 1 ? s.anchorNode : s?.anchorNode?.parentElement
  const root = host?.closest('.kb-be-content')
  return { blockText: root?.textContent?.slice(0, 20), offset: s?.anchorOffset, collapsed: s?.isCollapsed }
})
r.pasteCaretOk = r.pasteCaret.collapsed === true && r.pasteCaret.offset === T2.length
r.postOpsClean = clean(await state())

// ⑩ 无 CSS Custom Highlight API 的 WebView 覆盖层路径也能干净取消
const webCtx = await browser.newContext({ viewport: { width: 1280, height: 860 } })
const webPage = await webCtx.newPage()
webPage.on('pageerror', (e) => errors.push(String(e)))
await webPage.addInitScript(() => { try { delete window.Highlight; delete window.CSS.highlights } catch {} })
await webPage.addInitScript(({ id, blocks }) => {
  const now = Date.now()
  localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([{
    id, title: 'macOS 取消选区 WebView', content: '', category: '', tags: [], kind: 'page', createdAt: now, updatedAt: now, blocks,
  }]))
  localStorage.setItem('xingce-kb-selected', id)
}, { id: `${DOC}-webview`, blocks: LINES })
await webPage.goto(`${BASE}#/knowledge?doc=${DOC}-webview`)
await webPage.waitForSelector('.kb-be-editor .kb-be-content')
await webPage.waitForTimeout(250)
const a = await webPage.evaluate(() => {
  const root = document.querySelector('.kb-be-block[data-block-id="b1"] .kb-be-content')
  const n = document.createTreeWalker(root, NodeFilter.SHOW_TEXT).nextNode()
  const rg = document.createRange(); rg.setStart(n, 0); rg.setEnd(n, 1)
  const q = rg.getBoundingClientRect()
  return { x: Math.round(q.left + 1), y: Math.round(q.top + q.height / 2) }
})
const b = await webPage.evaluate(({ len }) => {
  const root = document.querySelector('.kb-be-block[data-block-id="b2"] .kb-be-content')
  const n = document.createTreeWalker(root, NodeFilter.SHOW_TEXT).nextNode()
  const rg = document.createRange(); rg.setStart(n, len - 1); rg.setEnd(n, len)
  const q = rg.getBoundingClientRect()
  return { x: Math.round(q.right - 1), y: Math.round(q.top + q.height / 2) }
}, { len: T2.length })
await webPage.mouse.move(a.x, a.y); await webPage.mouse.down()
await webPage.mouse.move(b.x, b.y, { steps: 20 }); await webPage.mouse.up()
await webPage.waitForTimeout(150)
r.webviewMarks = await webPage.evaluate(() => document.querySelectorAll('.kb-cross-mark').length)
await webPage.mouse.click(b.x, b.y)
await webPage.waitForTimeout(200)
r.webviewCancel = await webPage.evaluate(() => ({
  marks: document.querySelectorAll('.kb-cross-mark').length,
  overlays: document.querySelectorAll('.kb-cross-overlay').length,
  toolbar: document.querySelectorAll('.kb-be-toolbar').length,
  nativeCollapsed: window.getSelection()?.isCollapsed,
}))
r.webviewOk = r.webviewMarks > 0 && r.webviewCancel.marks === 0 && r.webviewCancel.overlays === 0
  && r.webviewCancel.toolbar === 0 && r.webviewCancel.nativeCollapsed
await webCtx.close()
r.errors = errors

const checks = Object.entries(r).filter(([k]) => k.endsWith('Ok') || k === 'dragProduced' || k === 'dragCaretCollapsed')
const failed = checks.filter(([, v]) => !v)
console.log(JSON.stringify(r, null, 2))
if (failed.length || errors.length) {
  console.error('E2E FAIL:', failed.map(([k]) => k).join(', '))
  process.exit(1)
}
console.log('E2E PASS: macOS 鼠标选择取消异常与相关回归全部通过')
await browser.close()

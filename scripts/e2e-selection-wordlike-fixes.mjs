// Word 式跨段选区与取消选中专项回归（智能体A）。
// 覆盖真实浏览器复现到的四类缺陷：
//  ① WebView 覆盖层：Range.getClientRects() 对嵌套行内元素（加粗/链接/代码）返回重复矩形，
//     半透明 .kb-cross-mark 叠画造成深浅分层/断裂 → 按行合并为互不重叠的连续区间。
//  ② 同块原生选区（::selection）在 Esc / 窗口 blur 后未折叠，残留高亮且随后输入误替换整段
//     → clear({ collapseNative: true }) 主动折叠原生 Range。
//  ③ DOM 元素节点偏移（anchorNode 为块容器或子节点索引）被当成字符偏移/全文长度
//     → offsetOfDomPoint 用 Range.comparePoint 精确累计字符数。
//  ④ 应用内深色主题 html[data-theme='dark'] 下 ::highlight 仍用 prefers-color-scheme 浅色
//     → 三套选中态统一按 data-theme 切换同色。
// 同时固化跨段拖选/Shift+点击/Shift+方向键/Cmd+A/取消/复制/粘贴/剪切/连续书写全流程。
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const DOC = 'e2e-selection-wordlike-fixes'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const errors = []

const B2 = '1982 年召开的中共十一届三中全会，邓小平提出：“走自己的道路，建设有中国特色的社会主义。”改革开放以来我们取得一切成绩和进步的根本原因，归结起来就是：开辟了中国特色社会主义道路，形成了中国特色社会主义理论体系，确立了中国特色社会主义制度，发展了中国特色社会主义文化。'
const B4 = '党的十八大以来，以习近平同志为核心的党中央领导全党全国各族人民开创了中国特色社会主义新时代，实现了具有里程碑意义的伟大变革。党的 作出中国特色社会主义进入新时代这个重大政治论断。 新时代坚持和发展中国特色社会主义，必须坚定道路自信、理论自信、制度自信、文化自信。'
const LINES = [
  { id: 'b1', type: 'text', html: '是改革开放以来我们党全部理论和实践的鲜明主题，也是习近平新时代中国特色社会主义思想的核心要义。', text: '是改革开放以来我们党全部理论和实践的鲜明主题，也是习近平新时代中国特色社会主义思想的核心要义。' },
  { id: 'b2', type: 'text', html: '1982 年召开的中共<b>十一届三中全会</b>，<a href="https://example.com">邓小平</a>提出：“走自己的道路，建设有中国特色的社会主义。”<code>改革开放</code>以来我们取得一切成绩和进步的根本原因，归结起来就是：开辟了中国特色社会主义道路，形成了中国特色社会主义理论体系，确立了中国特色社会主义制度，发展了中国特色社会主义文化。', text: B2 },
  { id: 'b3', type: 'text', html: '', text: '' },
  { id: 'b4', type: 'text', html: '党的<b>十八大</b>以来，以习近平同志为核心的党中央领导全党全国各族人民开创了中国特色社会主义新时代，实现了具有里程碑意义的伟大变革。<span style="font-size:20px">党的 作出中国特色社会主义进入新时代这个重大政治论断。</span> 新时代坚持和发展中国特色社会主义，必须坚定道路自信、理论自信、制度自信、文化自信。', text: B4 },
  { id: 'b5', type: 'quote', html: '1、中国特色社会主义进入新时代的内涵', text: '1、中国特色社会主义进入新时代的内涵' },
  { id: 'b6', type: 'text', html: '', text: '' },
]
const ORIGINAL = LINES.map((l) => l.text)

let ctx, page
const reset = async (opts = {}) => {
  if (ctx) await ctx.close()
  ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, permissions: ['clipboard-read', 'clipboard-write'] })
  page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.addInitScript(({ id, blocks, theme, noHighlight }) => {
    const now = Date.now()
    localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([{
      id, title: 'Word 式选区 E2E', content: '', category: '', tags: [], kind: 'page', createdAt: now, updatedAt: now, blocks,
    }]))
    localStorage.setItem('xingce-kb-selected', id)
    if (theme) localStorage.setItem('xingce-theme', theme)
    if (noHighlight) { try { delete window.CSS.highlights; delete window.Highlight } catch {} }
  }, { id: DOC, blocks: LINES, ...opts })
  await page.goto(`${BASE}#/knowledge?doc=${DOC}`)
  await page.waitForSelector('.kb-be-editor .kb-be-content')
  await page.waitForTimeout(220)
}
const body = () => page.evaluate(() => [...document.querySelectorAll('.kb-be-editor .kb-be-content')].map((el) => el.textContent))
const hl = () => page.evaluate(() => [...(CSS.highlights?.get('kb-cross-selection') ?? [])].map((r) => r.toString()))
const clip = () => page.evaluate(() => navigator.clipboard.readText().catch(() => ''))
const toolbar = () => page.locator('.kb-be-toolbar').count()
const marks = () => page.evaluate(() => [...document.querySelectorAll('.kb-cross-mark')].map((m) => ({
  l: parseFloat(m.style.left), t: parseFloat(m.style.top), w: parseFloat(m.style.width), h: parseFloat(m.style.height),
  bg: getComputedStyle(m).backgroundColor,
})))
const native = () => page.evaluate(() => {
  const s = window.getSelection()
  if (!s?.rangeCount) return null
  const holder = s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement
  const root = holder?.closest('.kb-be-content')
  const blk = root?.closest('[data-block-id]')
  const offsetOf = (node, off) => {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let n, sum = 0
    while ((n = w.nextNode())) {
      if (n === node) return sum + off
      if (n.contains(node)) return sum
      sum += n.textContent.length
    }
    return sum
  }
  return blk ? {
    collapsed: s.isCollapsed, blockId: blk.dataset.blockId,
    offset: offsetOf(s.getRangeAt(0).startContainer, s.getRangeAt(0).startOffset),
    text: s.toString().slice(0, 60),
  } : { collapsed: s.isCollapsed, inEditor: false, text: s.toString().slice(0, 60) }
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
  await page.mouse.move(b.x, b.y, { steps: 25 }); await page.mouse.up()
  await page.waitForTimeout(160)
}
const shiftClick = async (p) => {
  await page.keyboard.down('Shift'); await page.mouse.click(p.x, p.y); await page.keyboard.up('Shift')
  await page.waitForTimeout(140)
}
/** 解析当前主题下实际生效的三套选中背景色（::highlight / ::selection / .kb-cross-mark） */
const cssColors = () => page.evaluate(() => {
  const dark = document.documentElement.dataset.theme === 'dark'
  const out = {}
  const consider = (rule) => {
    const sel = rule.selectorText || ''
    const bg = rule.style?.background || rule.style?.backgroundColor
    if (!bg) return
    const isDarkRule = sel.includes('data-theme="dark"') || (rule.parentRule?.conditionText || '').includes('dark')
    if (isDarkRule !== dark) return
    if (sel.includes('kb-cross-selection')) out.highlight = bg
    else if (sel.includes('.kb-cross-mark')) out.mark = bg
    else if (sel.includes('kb-be-editor') && sel.includes('::selection')) out.selection = bg
  }
  for (const sheet of document.styleSheets) {
    let rules; try { rules = sheet.cssRules } catch { continue }
    for (const rule of rules) {
      consider(rule)
      if (rule.cssRules) for (const inner of rule.cssRules) consider(inner)
    }
  }
  return out
})
/** 逐字符检查高亮矩形覆盖比例（0.85 以上视为完整覆盖），只统计选区内的文字 */
const coverage = () => page.evaluate(() => {
  const hls = [...(CSS.highlights?.get('kb-cross-selection') ?? [])]
  const rects = hls.flatMap((r) => [...r.getClientRects()])
  const overlap = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
  let total = 0, covered = 0
  const uncovered = []
  for (const seg of hls) {
    const host = seg.commonAncestorContainer.nodeType === 3 ? seg.commonAncestorContainer.parentElement : seg.commonAncestorContainer
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT)
    let n
    while ((n = walker.nextNode())) {
      if (!seg.intersectsNode(n)) continue
      for (let i = 0; i < n.textContent.length; i++) {
        const rg = document.createRange(); rg.setStart(n, i); rg.setEnd(n, i + 1)
        if (rg.compareBoundaryPoints(Range.END_TO_START, seg) >= 0 || rg.compareBoundaryPoints(Range.START_TO_END, seg) <= 0) continue
        const cr = rg.getBoundingClientRect()
        if (cr.width < 0.5 || cr.height < 0.5) continue
        total += 1
        const ratio = rects.reduce((s, r) => s + overlap(cr, r), 0) / (cr.width * cr.height)
        if (ratio >= 0.85) covered += 1
        else uncovered.push({ ch: n.textContent[i], ratio: +ratio.toFixed(2), left: Math.round(cr.left), top: Math.round(cr.top) })
      }
    }
  }
  return { total, covered, uncovered: uncovered.slice(0, 8) }
})

const r = {}
// ① 跨段拖选：连续覆盖、三套颜色一致、逐字符无漏涂、空段不涂色
await reset()
await drag(await point('b1', 0), await point('b4', 12))
r.dragHl = await hl()
r.dragExpected = [LINES[0].text, B2, B4.slice(0, 12)]
r.dragContinuous = JSON.stringify(r.dragHl) === JSON.stringify(r.dragExpected)
r.dragCoverage = await coverage()
r.dragCaret = await native()
r.dragColors = await cssColors()
r.dragOk = r.dragContinuous && r.dragCoverage.total > 0 && r.dragCoverage.covered === r.dragCoverage.total
  && r.dragCaret?.collapsed && r.dragCaret.blockId === 'b4' && r.dragCaret.offset === 12
  && Object.values(r.dragColors).every((c) => c === 'rgba(47, 124, 246, 0.3)')

// ② WebView 兜底覆盖层：行内元素不产生重复/重叠矩形，无深浅分层
await reset({ noHighlight: true })
await drag(await point('b1', 0), await point('b4', 12))
r.overlayMarks = await marks()
const overlapArea = (a, b) => Math.max(0, Math.min(a.l + a.w, b.l + b.w) - Math.max(a.l, b.l)) * Math.max(0, Math.min(a.t + a.h, b.t + b.h) - Math.max(a.t, b.t))
let overlapPairs = 0
for (let i = 0; i < r.overlayMarks.length; i++) for (let j = i + 1; j < r.overlayMarks.length; j++) {
  if (overlapArea(r.overlayMarks[i], r.overlayMarks[j]) > 1) overlapPairs += 1
}
r.overlayOk = r.overlayMarks.length > 0 && overlapPairs === 0
  && r.overlayMarks.every((m) => m.bg === 'rgba(47, 124, 246, 0.3)')
r.overlayOverlapPairs = overlapPairs

// ③ 深色主题一致性（应用内 data-theme='dark'，系统仍为浅色）
await reset({ theme: 'dark' })
r.darkThemeAttr = await page.evaluate(() => document.documentElement.dataset.theme)
r.darkColors = await cssColors()
r.darkOk = r.darkThemeAttr === 'dark' && Object.keys(r.darkColors).length === 3
  && Object.values(r.darkColors).every((c) => c === 'rgba(106, 169, 255, 0.4)')

// ④ 跨段选区取消路径：Esc / Tab / 点外部 / 窗口 blur / 方向键 / 点块内
for (const [name, act] of [
  ['Esc', () => page.keyboard.press('Escape')],
  ['Tab', () => page.keyboard.press('Tab')],
  ['Outside', () => page.mouse.click(20, 700)],
  ['Blur', () => page.evaluate(() => window.dispatchEvent(new Event('blur')))],
  ['ArrowRight', () => page.keyboard.press('ArrowRight')],
  ['ClickInside', async () => { const p = await point('b1', 3); await page.mouse.click(p.x, p.y) }],
]) {
  await reset()
  await drag(await point('b1', 5), await point('b4', 12))
  await act()
  await page.waitForTimeout(140)
  const s = { hl: await hl(), marks: (await marks()).length, toolbar: await toolbar(), caret: await native() }
  await page.keyboard.type('Z')
  await page.waitForTimeout(140)
  const after = await body()
  r['cancel_' + name] = {
    clean: s.hl.length === 0 && s.marks === 0 && s.toolbar === 0 && s.caret?.collapsed,
    caret: s.caret,
    typeOk: name === 'ClickInside'
      ? after[0] === LINES[0].text.slice(0, 3) + 'Z' + LINES[0].text.slice(3)
      : name === 'Outside'
        ? JSON.stringify(after) === JSON.stringify(ORIGINAL)
        : name === 'Tab'
          // Tab 把焦点交给下一个可编辑块，原选区所属块 b1..b4 内容绝不能被误替换
          ? JSON.stringify(after.slice(0, 4)) === JSON.stringify(ORIGINAL.slice(0, 4))
          : name === 'ArrowRight'
          ? after[3] === B4.slice(0, 13) + 'Z' + B4.slice(13)
          : after[3] === B4.slice(0, 12) + 'Z' + B4.slice(12),
  }
}
r.cancelOk = Object.entries(r).filter(([k]) => k.startsWith('cancel_')).every(([, v]) => v.clean && v.typeOk)

// ⑤ 同块原生选区取消：Esc / 窗口 blur 折叠原生 Range，输入不误删整段
for (const [name, act] of [
  ['Esc', () => page.keyboard.press('Escape')],
  ['Blur', () => page.evaluate(() => window.dispatchEvent(new Event('blur')))],
]) {
  await reset()
  await drag(await point('b1', 3), await point('b1', 12))
  await act()
  await page.waitForTimeout(140)
  const s = await native()
  await page.keyboard.type('Z')
  await page.waitForTimeout(140)
  r['nativeCancel_' + name] = {
    collapsed: Boolean(s?.collapsed), offset: s?.offset,
    typeOk: (await body())[0] === LINES[0].text.slice(0, 12) + 'Z' + LINES[0].text.slice(12),
  }
}
r.nativeCancelOk = r.nativeCancel_Esc.collapsed && r.nativeCancel_Esc.offset === 12 && r.nativeCancel_Esc.typeOk
  && r.nativeCancel_Blur.collapsed && r.nativeCancel_Blur.offset === 12 && r.nativeCancel_Blur.typeOk

// ⑥ DOM 元素节点偏移：原生 Range 以元素边界落在 <b> 两侧，Esc 后光标应落在 <b> 末尾（18）而非子节点序号
await reset()
await page.evaluate(() => {
  const root = document.querySelector('.kb-be-block[data-block-id="b2"] .kb-be-content')
  const rg = document.createRange(); rg.setStart(root, 1); rg.setEnd(root, 2)
  const s = window.getSelection(); s.removeAllRanges(); s.addRange(rg)
})
await page.waitForTimeout(140)
await page.keyboard.press('Escape')
await page.waitForTimeout(140)
r.elementCaret = await native()
await page.keyboard.type('Q')
await page.waitForTimeout(140)
r.elementBody = (await body())[1]
r.elementOk = r.elementCaret?.collapsed && r.elementCaret.blockId === 'b2' && r.elementCaret.offset === 18
  && r.elementBody === B2.replace('十一届三中全会，', '十一届三中全会Q，')

// ⑦ Shift+点击 / Shift+方向键 / Cmd+A 及全选取消后输入
await reset()
await page.mouse.click(...Object.values(await point('b1', 3)))
await shiftClick(await point('b4', 10))
r.shiftClickHl = await hl()
r.shiftClickOk = JSON.stringify(r.shiftClickHl) === JSON.stringify([LINES[0].text.slice(3), B2, B4.slice(0, 10)])
await reset()
await page.mouse.click(...Object.values(await point('b1', 0)))
await page.keyboard.press('Meta+a')
await page.waitForTimeout(140)
r.selectAllHl = await hl()
r.selectAllToolbar = await toolbar()
await page.keyboard.press('Escape')
await page.waitForTimeout(120)
await page.keyboard.type('T')
await page.waitForTimeout(140)
r.selectAllAfterEsc = await body()
r.selectAllOk = JSON.stringify(r.selectAllHl) === JSON.stringify([LINES[0].text, B2, B4, LINES[4].text])
  && r.selectAllToolbar === 1 && (await hl()).length === 0 && r.selectAllAfterEsc[4] === LINES[4].text + 'T'

// ⑧ 跨段复制 / 粘贴 / 剪切 / 连续书写 / Backspace / Enter
await reset()
await drag(await point('b1', 2), await point('b4', 10))
await page.keyboard.press('Meta+c'); await page.waitForTimeout(140)
r.copyClip = await clip()
r.copyOk = r.copyClip === [LINES[0].text.slice(2), B2, '', B4.slice(0, 10)].join('\n') && (await hl()).length === 0

await reset()
await page.evaluate(() => navigator.clipboard.writeText('替换甲\n替换乙\n替换丙'))
await drag(await point('b1', 2), await point('b4', 10))
await page.keyboard.press('Meta+v'); await page.waitForTimeout(240)
r.pasteBody = await body()
r.pasteOk = r.pasteBody[0] === '是改替换甲' && r.pasteBody[1] === '替换乙' && r.pasteBody[2] === '替换丙'
  && r.pasteBody[3] === B4.slice(10) && r.pasteBody[4] === LINES[4].text && r.pasteBody[5] === ''

await reset()
await drag(await point('b1', 2), await point('b4', 10))
await page.keyboard.press('Meta+x'); await page.waitForTimeout(200)
r.cutBody = await body()
r.cutClip = await clip()
r.cutOk = r.cutClip === r.copyClip && r.cutBody[0] === '是改' && r.cutBody[1] === B4.slice(10) && r.cutBody.length === 4

await reset()
await drag(await point('b1', 5), await point('b4', 12))
await page.keyboard.type('汉'); await page.waitForTimeout(140)
await page.keyboard.type('字'); await page.waitForTimeout(140)
r.typingBody = await body()
r.typingOk = r.typingBody[0] === LINES[0].text.slice(0, 5) + '汉字' && r.typingBody[1] === B4.slice(12) && (await hl()).length === 0

await reset()
await drag(await point('b1', 5), await point('b4', 12))
await page.keyboard.press('Backspace'); await page.waitForTimeout(160)
r.backspaceBody = await body()
r.backspaceOk = r.backspaceBody[0] === LINES[0].text.slice(0, 5) && r.backspaceBody[1] === B4.slice(12) && (await native())?.offset === 5

await reset()
await drag(await point('b1', 5), await point('b4', 12))
await page.keyboard.press('Enter'); await page.waitForTimeout(160)
r.enterBody = await body()
r.enterCaret = await native()
r.enterOk = r.enterBody.length === 4 && r.enterBody[0] === LINES[0].text.slice(0, 5)
  && r.enterBody[1] === B4.slice(12) && r.enterCaret?.offset === 0 && r.enterCaret?.blockId !== 'b1'

// ⑨ 仅选中「段落分隔符」：可见窄竖条（CSS Highlight 与 WebView 覆盖层两条路径）、工具栏、复制、Backspace/Enter
const sepMarks = () => page.evaluate(() => [...document.querySelectorAll('.kb-cross-sep-mark')].map((m) => ({
  w: parseFloat(m.style.width), h: parseFloat(m.style.height), bg: getComputedStyle(m).backgroundColor,
})))
const selectSeparator = async () => {
  await page.mouse.click(...Object.values(await point('b1', 0)))
  await page.keyboard.press('End')
  await page.keyboard.press('Shift+ArrowRight')
  await page.waitForTimeout(160)
}
await reset()
await page.evaluate(() => {
  window.__kbClipHtml = ''
  document.addEventListener('copy', (e) => { window.__kbClipHtml = e.clipboardData.getData('text/html') }, true)
})
await selectSeparator()
r.sepHl = await hl()
r.sepMarks = await sepMarks()
r.sepToolbar = await toolbar()
r.sepNative = await native()
r.sepBody = await body()
await page.keyboard.press('Meta+c'); await page.waitForTimeout(140)
r.sepClip = await clip()
r.sepClipHtml = await page.evaluate(() => window.__kbClipHtml)
r.sepVisualOk = r.sepHl.length > 0 && r.sepHl.every((t) => t === '')
  && r.sepMarks.length > 0 && r.sepMarks.every((m) => m.w >= 2 && m.w <= 4 && m.h >= 16)
  && r.sepToolbar === 1 && r.sepNative?.text === '' && r.sepNative?.collapsed
  && JSON.stringify(r.sepBody) === JSON.stringify(ORIGINAL)
r.sepCopyOk = r.sepClip === '\n' && /data-kb-cross="1"/.test(r.sepClipHtml)
// 复制分隔符后粘回：还原为段落分隔（拆成两块）
await page.mouse.click(...Object.values(await point('b1', 2)))
await page.keyboard.press('Meta+v'); await page.waitForTimeout(220)
r.sepPasteBack = await body()
r.sepPasteBackOk = r.sepPasteBack[0] === LINES[0].text.slice(0, 2)
  && r.sepPasteBack[1] === LINES[0].text.slice(2) && r.sepPasteBack[2] === LINES[1].text

// Backspace 删除分隔符：合并两块，光标落合并点，一步撤销完整恢复
await reset()
await selectSeparator()
await page.keyboard.press('Backspace'); await page.waitForTimeout(180)
r.sepBackspaceBody = await body()
r.sepBackspaceCaret = await native()
await page.keyboard.press('Meta+z'); await page.waitForTimeout(240)
r.sepBackspaceUndo = await body()
r.sepBackspaceOk = r.sepBackspaceBody.length === ORIGINAL.length - 1
  && r.sepBackspaceBody[0] === LINES[0].text + LINES[1].text
  && r.sepBackspaceCaret?.blockId === 'b1' && r.sepBackspaceCaret?.offset === LINES[0].text.length
  && JSON.stringify(r.sepBackspaceUndo) === JSON.stringify(ORIGINAL)

// Enter 在分隔符处插入新段落分隔：不再静默无效，一步撤销完整恢复
await reset()
await selectSeparator()
await page.keyboard.press('Enter'); await page.waitForTimeout(180)
r.sepEnterBody = await body()
r.sepEnterCaret = await native()
await page.keyboard.press('Meta+z'); await page.waitForTimeout(240)
r.sepEnterUndo = await body()
r.sepEnterOk = r.sepEnterBody[0] === LINES[0].text && r.sepEnterBody[1] === LINES[1].text
  && r.sepEnterCaret?.offset === 0 && r.sepEnterCaret?.blockId !== 'b1'
  && JSON.stringify(r.sepEnterUndo) === JSON.stringify(ORIGINAL)

// WebView 覆盖层路径同样可见（纯分隔符选区）
await reset({ noHighlight: true })
await selectSeparator()
r.sepOverlayMarks = await sepMarks()
r.sepOverlayToolbar = await toolbar()
r.sepOverlayOk = r.sepOverlayMarks.length > 0 && r.sepOverlayMarks.every((m) => m.w >= 2 && m.w <= 4 && m.h >= 16) && r.sepOverlayToolbar === 1

// ⑩ 跨段选区上的 Enter / Shift+Enter：段落分隔 vs 软换行 <br>，均一步撤销
await reset()
await drag(await point('b1', 5), await point('b4', 12))
await page.keyboard.press('Enter'); await page.waitForTimeout(180)
r.enterNewBody = await body()
r.enterNewCaret = await native()
await page.keyboard.press('Meta+z'); await page.waitForTimeout(240)
r.enterNewUndo = await body()
r.enterNewOk = r.enterNewBody.length === ORIGINAL.length - 2 && r.enterNewBody[0] === LINES[0].text.slice(0, 5)
  && r.enterNewBody[1] === B4.slice(12) && r.enterNewCaret?.offset === 0 && r.enterNewCaret?.blockId !== 'b1'
  && JSON.stringify(r.enterNewUndo) === JSON.stringify(ORIGINAL)

await reset()
await drag(await point('b1', 5), await point('b4', 12))
await page.keyboard.press('Shift+Enter'); await page.waitForTimeout(180)
r.softBreakHtml = await page.evaluate(() => [...document.querySelectorAll('.kb-be-editor .kb-be-content')].map((el) => el.innerHTML))
await page.keyboard.type('X'); await page.waitForTimeout(160)
r.softBreakTyped = await page.evaluate(() => [...document.querySelectorAll('.kb-be-editor .kb-be-content')].map((el) => el.innerHTML))
await page.keyboard.press('Meta+z'); await page.waitForTimeout(180)
await page.keyboard.press('Meta+z'); await page.waitForTimeout(240)
r.softBreakUndo = await body()
r.softBreakOk = r.softBreakHtml.length === ORIGINAL.length - 3
  && r.softBreakHtml[0].startsWith('是改革开放<br>同志为核心的党中央')
  && r.softBreakHtml[0].includes('<span style="font-size:20px">党的 作出中国特色社会主义进入新时代这个重大政治论断。</span>')
  && r.softBreakTyped[0].startsWith('是改革开放<br>X同志为核心的党中央')
  && JSON.stringify(r.softBreakUndo) === JSON.stringify(ORIGINAL)

// ⑪ 跨块拖选 / Shift+点击 / Shift+方向键显示浮动工具栏，点击加粗保留选区并可一步撤销
await reset()
await drag(await point('b1', 0), await point('b4', 10))
r.dragToolbar = await toolbar()
r.dragHlBeforeBold = await hl()
await page.locator('.kb-be-toolbar button[title^="加粗"]').click()
await page.waitForTimeout(220)
r.boldHl = await hl()
r.boldToolbar = await toolbar()
r.boldHtml = await page.evaluate(() => [...document.querySelectorAll('.kb-be-editor .kb-be-content')].map((el) => el.innerHTML))
await page.keyboard.press('Meta+z'); await page.waitForTimeout(240)
r.boldUndo = await page.evaluate(() => [...document.querySelectorAll('.kb-be-editor .kb-be-content')].map((el) => el.innerHTML))
r.boldOk = r.dragToolbar === 1 && r.dragHlBeforeBold.length > 0 && r.boldHl.length > 0
  && r.boldToolbar === 1 && /^<b>/.test(r.boldHtml[0]) && /^<b>/.test(r.boldHtml[1])
  && JSON.stringify(r.boldUndo) === JSON.stringify(LINES.map((l) => l.html))

await reset()
await page.mouse.click(...Object.values(await point('b1', 3)))
await shiftClick(await point('b4', 10))
r.shiftClickToolbar = await toolbar()
await reset()
await page.mouse.click(...Object.values(await point('b1', 0)))
await page.keyboard.down('Shift')
for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowRight')
await page.keyboard.up('Shift'); await page.waitForTimeout(140)
r.shiftArrowToolbar = await toolbar()
r.toolbarOk = r.shiftClickToolbar === 1 && r.shiftArrowToolbar === 1

// ⑫ 跨段选区「颜色」面板：文字色 / 背景色 / 清除颜色一次 commit，保留高亮与工具栏，一步撤销
const colorHtml = () => page.evaluate(() => [...document.querySelectorAll('.kb-be-editor .kb-be-content')].map((el) => el.innerHTML))
const openColorPanel = async () => {
  await page.locator('.kb-be-toolbar button[title="颜色"]').click()
  await page.waitForTimeout(140)
}
const pickColor = async (title) => {
  await page.locator(`.kb-be-color-panel .kb-be-color-swatch[title="${title}"]`).click()
  await page.waitForTimeout(180)
}
const ORIGINAL_HTML = LINES.map((l) => l.html)
const COLORED_IDX = [0, 1, 3]
const allBlocks = (html, token) => COLORED_IDX.every((i) => html[i].includes(token))

await reset()
await drag(await point('b1', 0), await point('b4', 10))
await openColorPanel()
r.textColorPanel = { toolbar: await toolbar(), hl: (await hl()).length }
await pickColor('#b5a33a')
r.textColorHtml = await colorHtml()
r.textColorState = { toolbar: await toolbar(), hl: (await hl()).length }
await page.keyboard.press('Meta+z'); await page.waitForTimeout(220)
r.textColorUndo = await colorHtml()
r.textColorOk = r.textColorPanel.toolbar === 1 && r.textColorPanel.hl === 3
  && r.textColorState.toolbar === 1 && r.textColorState.hl === 3
  && allBlocks(r.textColorHtml, '#b5a33a')
  && JSON.stringify(r.textColorUndo) === JSON.stringify(ORIGINAL_HTML)

await reset()
await drag(await point('b1', 0), await point('b4', 10))
await openColorPanel()
await pickColor('#21483e')
r.bgColorHtml = await colorHtml()
r.bgColorState = { toolbar: await toolbar(), hl: (await hl()).length }
await page.keyboard.press('Meta+z'); await page.waitForTimeout(220)
r.bgColorUndo = await colorHtml()
r.bgColorOk = r.bgColorState.toolbar === 1 && r.bgColorState.hl === 3
  && allBlocks(r.bgColorHtml, 'background-color: rgb(33, 72, 62)')
  && JSON.stringify(r.bgColorUndo) === JSON.stringify(ORIGINAL_HTML)

await reset()
await drag(await point('b1', 0), await point('b4', 10))
await openColorPanel()
await pickColor('#b5a33a')
await pickColor('#21483e')
await pickColor('默认颜色')
await pickColor('无背景色')
r.clearColorHtml = await colorHtml()
r.clearColorState = { toolbar: await toolbar(), hl: (await hl()).length }
r.clearColorOk = r.clearColorState.toolbar === 1 && r.clearColorState.hl === 3
  && COLORED_IDX.every((i) => !r.clearColorHtml[i].includes('#b5a33a')
    && !r.clearColorHtml[i].includes('background-color: rgb(33, 72, 62)'))
await page.keyboard.press('Meta+z'); await page.waitForTimeout(180)
await page.keyboard.press('Meta+z'); await page.waitForTimeout(220)
r.clearColorUndo = await colorHtml()
// 两次「无颜色」各占一步历史，逐步撤销后回到上色完成状态
r.clearColorUndoOk = allBlocks(r.clearColorUndo, '#b5a33a')
  && allBlocks(r.clearColorUndo, 'background-color: rgb(33, 72, 62)')

// 单块改色与「无颜色」不回归
await reset()
await drag(await point('b1', 2), await point('b1', 10))
await openColorPanel()
await pickColor('#b5a33a')
r.singleColorHtml = await colorHtml()
await pickColor('默认颜色')
r.singleClearHtml = await colorHtml()
await page.keyboard.press('Meta+z'); await page.waitForTimeout(220)
r.singleColorUndo = await colorHtml()
await page.keyboard.press('Meta+z'); await page.waitForTimeout(220)
r.singleColorUndoAll = await colorHtml()
r.singleColorOk = r.singleColorHtml[0].includes('<font color="#b5a33a">')
  && !r.singleColorHtml[1].includes('#b5a33a')
  && !r.singleClearHtml[0].includes('#b5a33a')
  && JSON.stringify(r.singleColorUndo) === JSON.stringify(r.singleColorHtml)
  && JSON.stringify(r.singleColorUndoAll) === JSON.stringify(ORIGINAL_HTML)

r.errors = errors
console.log(JSON.stringify({ r }, null, 2))
const ok = errors.length === 0 && r.dragOk && r.overlayOk && r.darkOk && r.cancelOk && r.nativeCancelOk
  && r.elementOk && r.shiftClickOk && r.selectAllOk && r.copyOk && r.pasteOk && r.cutOk
  && r.typingOk && r.backspaceOk && r.enterOk && r.sepVisualOk && r.sepCopyOk && r.sepPasteBackOk
  && r.sepBackspaceOk && r.sepEnterOk && r.sepOverlayOk && r.enterNewOk && r.softBreakOk
  && r.boldOk && r.toolbarOk && r.textColorOk && r.bgColorOk && r.clearColorOk
  && r.clearColorUndoOk && r.singleColorOk
console.log(ok ? '\nE2E PASS: Word 式跨段选中与取消选中专项回归全部通过' : '\nE2E FAIL')
await browser.close()
process.exit(ok ? 0 : 1)

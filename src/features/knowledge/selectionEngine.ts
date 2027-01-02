/**
 * 统一选区引擎：以「整篇文档线性字符流」为唯一坐标基准，替代逐块 contenteditable 的补丁逻辑。
 *
 * 设计要点：
 *  1. 唯一状态 DocSelection = { anchor, focus }，块内与跨块共用；方向由 anchor→focus 表达，
 *     不再维护 from/to + 方向标志 + 抑制计数器等并行状态。
 *  2. 坐标命中优先用浏览器原生 caretRangeFromPoint / caretPositionFromPoint（精确到任意字符，
 *     含加粗、链接、行内代码等混合节点），仅在 WebView 缺失该 API 时退回块内行盒二分。
 *  3. 线性字符流把每个块（含空块）视为 len 个字符 + 1 个段落分隔符，Shift+方向键与全选
 *     因此能自然穿过空段落和段落边界，不再依赖「只收集有文字的节点」。
 *  4. 块内选区由浏览器原生 Range 表达（保留输入法、双击选词、富文本命令），跨块选区
 *     由 CSS Highlight / 覆盖层表达；两者都只是同一份 DocSelection 的渲染结果。
 *  5. 复制、剪切、粘贴、直接输入、删除、回车全部走同一份数据层原子编辑，一次 commit，
 *     光标按 blockId + 字符偏移精确回落。
 */
import type { DocBlock } from '../../types'
import { escapeHtml, makeBlock } from '../../lib/blocks'
import { pasteLines } from './blockEditing'
import {
  KB_BLOCKS_MIME,
  blocksFromPieces,
  mergeClipboardPieces,
  parseClipboardPayload,
  piecesToHtml,
  piecesToPlainText,
  readCachedPayload,
  readClipboardPayload,
  serializeClipboardPayload,
  stashClipboardPayload,
  type ClipboardPayload,
  type ClipboardPiece,
  type MergeResult,
} from './clipboardBlocks'

export type DocPoint = { blockId: string; offset: number }
export type DocSelection = { anchor: DocPoint; focus: DocPoint }
export type OrderedSpan = { from: DocPoint; to: DocPoint }
export type ToolbarInfo = { blockId: string; left: number; top: number }
export type SelectionSnapshot = { blockId: string; start: number; end: number; range: Range | null }
export type CaretTarget = { blockId: string; offset: number; afterBr?: boolean }

export interface SelectionEngineCallbacks {
  getContainer: () => HTMLElement | null
  getBlocks: () => DocBlock[]
  commit: (next: DocBlock[], mergeKey?: string) => void
  cleanHtml: (root: HTMLElement) => string
  onToolbar: (toolbar: ToolbarInfo | null) => void
  onSelectionSnapshot: (snapshot: SelectionSnapshot | null) => void
  onLevelHint: (blockId: string | null) => void
  /** 点击正文下方留白时补空块并落光标（由编辑器提供） */
  onBlankAreaClick: () => void
}

const CROSS_HIGHLIGHT = 'kb-cross-selection'
const DRAG_THRESHOLD = 3

/** 事件目标可能是 document/文本节点等非元素：安全取最近元素匹配 */
function closestElement(target: EventTarget | null, selector: string): HTMLElement | null {
  if (!target || !(target as Node).nodeType) return null
  const node = target as Node
  const el = node.nodeType === 1 ? node as HTMLElement : node.parentElement
  return el && typeof el.closest === 'function' ? el.closest<HTMLElement>(selector) : null
}

/** 可编辑内容根：正文块 / 图片说明 */
export function blockEditRoot(el: HTMLElement): HTMLElement | null {
  return el.querySelector<HTMLElement>('.kb-be-content, .kb-be-caption') ?? (el.isContentEditable ? el : null)
}

/** 文档顺序的块根元素（排除浮层与工具条） */
export function crossBlockEls(container: HTMLElement | null): HTMLElement[] {
  if (!container) return []
  return Array.from(container.querySelectorAll<HTMLElement>('.kb-be-block'))
    .filter((el) => Boolean(el.dataset.blockId) && !el.closest('.kb-be-slash, .kb-be-popover, .kb-be-toolbar'))
}

/** 块内可见文本节点（与 Range.toString() 字符流一致） */
export function blockTextNodes(root: Node): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  let node = walker.nextNode()
  while (node) {
    const parent = node.parentElement
    if (!parent || !parent.closest('button, select, textarea, .kb-be-popover, .kb-be-toolbar')) nodes.push(node as Text)
    node = walker.nextNode()
  }
  return nodes
}

export const blockTextLength = (root: Node): number =>
  blockTextNodes(root).reduce((sum, node) => sum + (node.textContent?.length ?? 0), 0)

/** 块内字符偏移 → DOM point */
export function blockPointAt(root: Node, offset: number): { node: Node; offset: number } {
  const nodes = blockTextNodes(root)
  if (!nodes.length) return { node: root, offset: 0 }
  let remaining = Math.max(0, offset)
  for (const textNode of nodes) {
    const length = textNode.textContent?.length ?? 0
    if (remaining <= length) return { node: textNode, offset: remaining }
    remaining -= length
  }
  const last = nodes[nodes.length - 1]
  return { node: last, offset: last.textContent?.length ?? 0 }
}

/** DOM point → 块内字符偏移（兼容 Text 节点与元素节点/子节点索引） */
export function offsetOfDomPoint(root: HTMLElement, node: Node, offset: number): number {
  const nodes = blockTextNodes(root)
  if (!nodes.length) return 0
  let range: Range
  try {
    range = document.createRange()
    range.setStart(root, 0)
    range.setEnd(node, offset)
  } catch { return 0 }
  let total = 0
  for (const textNode of nodes) {
    const len = textNode.textContent?.length ?? 0
    if (!len) continue
    try {
      // comparePoint 返回 1 表示该点位于 (root,0)→(node,offset) 区间之后
      if (range.comparePoint(textNode, 0) > 0) break
      if (range.comparePoint(textNode, len) <= 0) { total += len; continue }
    } catch { break }
    // 终点落在该文本节点内部：仅当 node 本身为文本节点时 offset 才是字符偏移
    if (node === textNode) total += Math.max(0, Math.min(offset, len))
    break
  }
  return total
}

/** 合并重叠/相邻行盒：嵌套行内元素（加粗/链接/代码）会让 Range.getClientRects() 返回重复矩形，
 *  半透明覆盖层叠画会形成深浅色块；按行合并成互不重叠的连续区间，保证视觉与 ::selection 同色。 */
function mergeOverlayRects(rects: DOMRect[]): Array<{ left: number; top: number; width: number; height: number }> {
  const groups: DOMRect[][] = []
  for (const rect of rects.slice().sort((a, b) => a.top - b.top || a.left - b.left)) {
    const ref = groups.find((g) => {
      const head = g[0]
      const overlap = Math.min(head.bottom, rect.bottom) - Math.max(head.top, rect.top)
      return overlap >= Math.min(head.bottom - head.top, rect.bottom - rect.top) * 0.5
    })
    if (ref) ref.push(rect)
    else groups.push([rect])
  }
  const out: Array<{ left: number; top: number; width: number; height: number }> = []
  for (const group of groups) {
    let cur: { left: number; right: number; top: number; bottom: number } | null = null
    for (const r of group.sort((a, b) => a.left - b.left)) {
      if (cur && r.left <= cur.right + 1) {
        cur.right = Math.max(cur.right, r.right)
        cur.top = Math.min(cur.top, r.top)
        cur.bottom = Math.max(cur.bottom, r.bottom)
      } else {
        if (cur) out.push({ left: cur.left, top: cur.top, width: cur.right - cur.left, height: cur.bottom - cur.top })
        cur = { left: r.left, right: r.right, top: r.top, bottom: r.bottom }
      }
    }
    if (cur) out.push({ left: cur.left, top: cur.top, width: cur.right - cur.left, height: cur.bottom - cur.top })
  }
  return out
}

/** 文档序比较（不存在于当前 DOM 时按 -1 处理） */
export function comparePoints(a: DocPoint, b: DocPoint, container: HTMLElement | null): number {
  if (a.blockId === b.blockId) return a.offset - b.offset
  const els = crossBlockEls(container)
  return els.findIndex((el) => el.dataset.blockId === a.blockId)
    - els.findIndex((el) => el.dataset.blockId === b.blockId)
}

export function orderedSpan(a: DocPoint, b: DocPoint, container: HTMLElement | null): OrderedSpan {
  return comparePoints(a, b, container) <= 0 ? { from: a, to: b } : { from: b, to: a }
}

export interface SegmentEntry {
  range: Range
  blockId: string
  root: HTMLElement
  startOffset: number
  endOffset: number
}

/** 按块内字符偏移裁切整块克隆：保留包裹选中文本的 <b>/<span style> 等行内祖先。
 *  Range.cloneContents() 在选区恰好覆盖单个文本节点时只克隆文本、剥掉外层样式，
 *  必须从完整的块 DOM 克隆树中裁切才能保证字体/颜色/字号/行距不丢。 */
export function sliceHtmlByOffsets(
  root: HTMLElement,
  startOffset: number,
  endOffset: number,
  cleanHtml: (el: HTMLElement) => string,
): string {
  const clone = root.cloneNode(true) as HTMLElement
  const len = blockTextLength(clone)
  const a = Math.max(0, Math.min(startOffset, len))
  const b = Math.max(a, Math.min(endOffset, len))
  const cut = (from: { node: Node; offset: number }, to: { node: Node; offset: number }) => {
    try {
      const range = document.createRange()
      range.setStart(from.node, from.offset)
      range.setEnd(to.node, to.offset)
      range.deleteContents()
    } catch { /* 忽略异常节点 */ }
  }
  if (b < len) cut(blockPointAt(clone, b), { node: clone, offset: clone.childNodes.length })
  if (a > 0) cut({ node: clone, offset: 0 }, blockPointAt(clone, a))
  clone.querySelectorAll('b,strong,i,em,u,s,strike,del,sub,sup,span,font,a,code').forEach((el) => {
    if (!el.textContent && !el.querySelector('br,img')) el.remove()
  })
  return cleanHtml(clone)
}

/** 端点区间 → 每块一段 Range 及其块 id（视觉、复制、删除共用）。段间只以块边界为分隔，不插入空格。 */
function rangeSegmentEntries(container: HTMLElement | null, from: DocPoint, to: DocPoint): SegmentEntry[] {
  const els = crossBlockEls(container)
  const fromIndex = els.findIndex((el) => el.dataset.blockId === from.blockId)
  const toIndex = els.findIndex((el) => el.dataset.blockId === to.blockId)
  if (fromIndex < 0 || toIndex < 0) return []
  const segments: SegmentEntry[] = []
  for (let i = fromIndex; i <= toIndex; i += 1) {
    const root = blockEditRoot(els[i])
    if (!root) continue
    const startOffset = Math.min(i === fromIndex ? from.offset : 0, blockTextLength(root))
    const endOffset = Math.min(i === toIndex ? to.offset : blockTextLength(root), blockTextLength(root))
    if (startOffset > endOffset) continue
    const start = blockPointAt(root, startOffset)
    const end = blockPointAt(root, endOffset)
    try {
      const range = document.createRange()
      range.setStart(start.node, start.offset)
      range.setEnd(end.node, end.offset)
      segments.push({ range, blockId: els[i].dataset.blockId ?? '', root, startOffset, endOffset })
    } catch { /* 跳过异常块 */ }
  }
  return segments
}

export function rangeSegments(container: HTMLElement | null, from: DocPoint, to: DocPoint): Range[] {
  return rangeSegmentEntries(container, from, to).map((entry) => entry.range)
}

/** 供复制使用的有效段：只裁掉端点落在「非空块边界」产生的首尾零长段，保留中间空段落。
 *  同时携带所属块数据与字符偏移，便于剪贴板还原段落样式、行距、缩进、列表/编号等属性。 */
export function copySegmentEntries(
  container: HTMLElement | null,
  from: DocPoint,
  to: DocPoint,
  blocks: DocBlock[] = [],
): Array<SegmentEntry & { block: DocBlock | undefined }> {
  const els = crossBlockEls(container)
  const byId = new Map(blocks.map((block) => [block.id, block]))
  const out = rangeSegmentEntries(container, from, to).map((entry) => ({
    ...entry,
    block: byId.get(entry.blockId),
  }))
  if (out.length <= 1) return out
  const fromEl = els.find((el) => el.dataset.blockId === from.blockId)
  const toEl = els.find((el) => el.dataset.blockId === to.blockId)
  const fromLen = fromEl ? blockTextLength(blockEditRoot(fromEl) ?? fromEl) : 0
  const toLen = toEl ? blockTextLength(blockEditRoot(toEl) ?? toEl) : 0
  if (out[0].range.toString().trim() === '' && fromLen > 0 && from.offset >= fromLen) out.shift()
  if (out.length > 1 && out[out.length - 1].range.toString().trim() === '' && toLen > 0 && to.offset <= 0) out.pop()
  return out
}

export function copySegments(container: HTMLElement | null, from: DocPoint, to: DocPoint): Range[] {
  return copySegmentEntries(container, from, to).map((entry) => entry.range)
}

/** 字符中心二分：原生 caret API 不可用时的 WebView 兜底 */
function offsetAtClientX(node: Text, x: number): number {
  const length = node.textContent?.length ?? 0
  if (!length) return 0
  let low = 0, high = length
  while (low < high) {
    const mid = (low + high) >> 1
    const probe = document.createRange()
    probe.setStart(node, mid)
    probe.setEnd(node, Math.min(length, mid + 1))
    const rect = probe.getBoundingClientRect()
    if (!rect.width) { low = mid + 1; continue }
    if (x > rect.left + rect.width / 2) low = mid + 1
    else high = mid
  }
  return low
}

/** 无原生 caret API 时，按块内最近文本行盒 + 字符二分定位 */
function fallbackOffsetInRoot(root: HTMLElement, x: number, y: number): number {
  const nodes = blockTextNodes(root)
  const total = nodes.reduce((sum, node) => sum + (node.textContent?.length ?? 0), 0)
  if (!nodes.length) return 0
  let best: { node: Text; from: number; rect: DOMRect } | null = null
  let running = 0
  for (const node of nodes) {
    const from = running
    const probe = document.createRange()
    probe.selectNodeContents(node)
    for (const rect of Array.from(probe.getClientRects())) {
      if (rect.height < 2) continue
      const cy = rect.top + rect.height / 2
      if (!best || Math.abs(cy - y) < Math.abs(best.rect.top + best.rect.height / 2 - y)
        || (Math.abs(cy - y) < 2 && x >= rect.left && x <= rect.right)) {
        best = { node, from, rect }
      }
    }
    running += node.textContent?.length ?? 0
  }
  if (!best) return x < root.getBoundingClientRect().left ? 0 : total
  const { node, from, rect } = best
  if (x < rect.left - 2) return from
  if (x > rect.right + 2) return from + (node.textContent?.length ?? 0)
  return from + offsetAtClientX(node, x)
}

/** 任意屏幕坐标 → 精确文档点。原生 caret API 优先，空块/行盒空隙由块边界兜底。 */
export function pointFromClient(container: HTMLElement | null, x: number, y: number): DocPoint | null {
  const els = crossBlockEls(container)
  if (!els.length) return null
  const nativeCaret = (cx: number, cy: number): Range | null => {
    const doc = document as Document & {
      caretRangeFromPoint?: (x: number, y: number) => Range | null
      caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
    }
    try {
      if (typeof doc.caretRangeFromPoint === 'function') return doc.caretRangeFromPoint(cx, cy)
      if (typeof doc.caretPositionFromPoint === 'function') {
        const pos = doc.caretPositionFromPoint(cx, cy)
        if (!pos) return null
        const range = document.createRange()
        range.setStart(pos.offsetNode, pos.offset)
        range.collapse(true)
        return range
      }
    } catch { /* 坐标超出文档范围时忽略 */ }
    return null
  }
  const adoptRange = (range: Range | null): DocPoint | null => {
    if (!range) return null
    const holder = range.startContainer.nodeType === 1
      ? range.startContainer as HTMLElement
      : range.startContainer.parentElement
    const blockEl = holder?.closest<HTMLElement>('.kb-be-block')
    if (!blockEl?.dataset.blockId || !container?.contains(blockEl)) return null
    const root = blockEditRoot(blockEl)
    if (!root) return null
    // 落在块内控件（编号按钮/勾选项/装饰）而非可编辑内容：映射到内容首/尾
    if (!holder) return null
    if (holder !== root && !root.contains(holder)) {
      const rect = root.getBoundingClientRect()
      return { blockId: blockEl.dataset.blockId, offset: x <= rect.left ? 0 : blockTextLength(root) }
    }
    if (holder.closest('button, select, textarea, .kb-be-popover, .kb-be-toolbar')) return null
    return { blockId: blockEl.dataset.blockId, offset: Math.min(offsetOfDomPoint(root, range.startContainer, range.startOffset), blockTextLength(root)) }
  }
  const direct = adoptRange(nativeCaret(x, y))
  if (direct) return direct

  // 落在块间空隙 / 空白内边距：按块纵向范围取最近块，再把坐标夹进内容盒重试
  let bestEl = els[0]
  let bestDist = Infinity
  for (const el of els) {
    const root = blockEditRoot(el)
    const rect = (root ?? el).getBoundingClientRect()
    const dist = y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0
    if (dist < bestDist) { bestDist = dist; bestEl = el }
  }
  const root = blockEditRoot(bestEl)
  if (!root) return { blockId: bestEl.dataset.blockId ?? '', offset: 0 }
  const rect = root.getBoundingClientRect()
  const cx = Math.min(Math.max(x, rect.left + 1), Math.max(rect.left + 1, rect.right - 1))
  const cy = Math.min(Math.max(y, rect.top + 2), Math.max(rect.top + 2, rect.bottom - 2))
  const clamped = adoptRange(nativeCaret(cx, cy))
  if (clamped && clamped.blockId === bestEl.dataset.blockId) return clamped
  return { blockId: bestEl.dataset.blockId ?? '', offset: fallbackOffsetInRoot(root, cx, cy) }
}

/** 当前折叠光标对应的文档点（无选区时作为 Shift+点击的锚点） */
export function caretPoint(container: HTMLElement | null): DocPoint | null {
  const sel = window.getSelection()
  if (!sel?.rangeCount) return null
  const range = sel.getRangeAt(0)
  const holder = range.startContainer.nodeType === 1
    ? range.startContainer as HTMLElement : range.startContainer.parentElement
  const blockEl = holder?.closest<HTMLElement>('.kb-be-block')
  if (!blockEl?.dataset.blockId || !container?.contains(blockEl)) return null
  const root = blockEditRoot(blockEl)
  if (!root) return null
  return { blockId: blockEl.dataset.blockId, offset: offsetOfDomPoint(root, range.startContainer, range.startOffset) }
}

/** 整篇文档线性字符流：每块 len 个字符 + 1 个段落分隔符（空块也占一个位置） */
type LinearLayout = { bases: number[]; lengths: number[]; ids: string[]; total: number }

function linearLayout(container: HTMLElement | null): LinearLayout {
  const els = crossBlockEls(container)
  const bases: number[] = []
  const lengths: number[] = []
  const ids: string[] = []
  let cursor = 0
  for (const el of els) {
    const root = blockEditRoot(el)
    const length = root ? blockTextLength(root) : 0
    bases.push(cursor)
    lengths.push(length)
    ids.push(el.dataset.blockId ?? '')
    cursor += length + 1
  }
  return { bases, lengths, ids, total: Math.max(0, cursor - (els.length ? 1 : 0)) }
}

function globalIndexOf(layout: LinearLayout, point: DocPoint): number {
  const i = layout.ids.indexOf(point.blockId)
  if (i < 0) return 0
  return layout.bases[i] + Math.min(point.offset, layout.lengths[i])
}

function pointFromGlobalIndex(layout: LinearLayout, index: number): DocPoint | null {
  if (!layout.ids.length) return null
  const target = Math.max(0, Math.min(index, layout.total))
  for (let i = 0; i < layout.ids.length; i += 1) {
    if (target <= layout.bases[i] + layout.lengths[i]) {
      return { blockId: layout.ids[i], offset: target - layout.bases[i] }
    }
  }
  const last = layout.ids.length - 1
  return { blockId: layout.ids[last], offset: layout.lengths[last] }
}

/** 把光标/选区精确落到 blockId + 字符偏移（React 重渲染后下一帧执行） */
export function focusAtTextOffset(container: HTMLElement | null, target: CaretTarget, suppress?: () => void) {
  suppress?.()
  requestAnimationFrame(() => {
    const blockEl = container?.querySelector<HTMLElement>(`[data-block-id="${target.blockId}"]`)
    const root = blockEl ? blockEditRoot(blockEl) : null
    if (!root || !root.isContentEditable) return
    root.focus({ preventScroll: true })
    const point = blockPointAt(root, target.offset)
    const range = document.createRange()
    if (target.afterBr) {
      const br = root.querySelector('br')
      if (br) range.setStartAfter(br)
      else range.setStart(point.node, point.offset)
    } else {
      range.setStart(point.node, point.offset)
    }
    range.collapse(true)
    const sel = window.getSelection()
    if (!sel) return
    sel.removeAllRanges()
    sel.addRange(range)
  })
}

export class SelectionEngine {
  private cb: SelectionEngineCallbacks
  private state: DocSelection | null = null
  private highlightSupported = typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined'
  private overlay: HTMLDivElement | null = null
  /** 程序折叠原生选区后的回声文档点：按块 id + 字符偏移比对，兼容浏览器对 DOM 节点的归一化 */
  private expectedDocPoint: DocPoint | null = null
  private expectedUntil = 0
  private echoUntil = 0
  /** 取消选区后短时间内拦截迟到的非折叠 selectionchange（macOS 异步补发旧选区） */
  private cancelEchoUntil = 0
  /** 清除 ::highlight 的下一帧删除句柄：防止清理中途又被新选区覆盖 */
  private clearHighlightToken = 0
  private contextMenuHold = false
  /** 右键菜单被再次右键/Esc 关闭后，等待紧随其后的 contextmenu/selectionchange 再统一清原生选区 */
  private menuDismissArmed = false
  private dragMode: 'idle' | 'pending' | 'dragging' = 'idle'
  private dragAnchor: DocPoint | null = null
  private downX = 0
  private downY = 0
  /** 最近一次指针按下落在编辑器内：焦点意外落到 body 时 Cmd/Ctrl+A 仍按整篇文档选区处理 */
  private pointerInEditor = false
  private selectLock: { prev: string; prevTouch: string } | null = null
  private cleanups: Array<() => void> = []

  constructor(cb: SelectionEngineCallbacks) {
    this.cb = cb
  }

  get selection(): DocSelection | null { return this.state }
  get isCross(): boolean {
    if (!this.state) return false
    return this.state.anchor.blockId !== this.state.focus.blockId
  }
  hasSelection(): boolean {
    if (!this.state) return false
    const { anchor, focus } = this.state
    return anchor.blockId !== focus.blockId || anchor.offset !== focus.offset
  }
  span(): OrderedSpan | null {
    if (!this.state) return null
    return orderedSpan(this.state.anchor, this.state.focus, this.cb.getContainer())
  }
  rangeSegments(from: DocPoint, to: DocPoint): Range[] {
    return rangeSegments(this.cb.getContainer(), from, to)
  }
  copySegments(): Range[] {
    const span = this.span()
    return span ? copySegments(this.cb.getContainer(), span.from, span.to) : []
  }
  suppressEcho(ttl = 120) { this.echoUntil = Math.max(this.echoUntil, performance.now() + ttl) }

  mount(): () => void {
    const editor = this.cb.getContainer()
    if (!editor) return () => {}
    const scrollHost = editor.closest<HTMLElement>('.fw-doc-scroll, .kb-immersive-scroll')
    const on = <K extends keyof DocumentEventMap>(target: EventTarget, type: K, fn: (e: DocumentEventMap[K]) => void, capture?: boolean) => {
      target.addEventListener(type, fn as EventListener, capture)
      this.cleanups.push(() => target.removeEventListener(type, fn as EventListener, capture))
    }
    const onWin = (type: string, fn: EventListener, capture?: boolean) => {
      window.addEventListener(type, fn, capture)
      this.cleanups.push(() => window.removeEventListener(type, fn, capture))
    }
    on(editor, 'mousedown', (e) => { this.pointerInEditor = true; this.onMouseDown(e) }, true)
    on(document, 'mousedown', (e) => this.onDocMouseDown(e), true)
    on(document, 'touchstart', (e) => this.onDocTouch(e), true)
    on(document, 'focusin', (e) => this.onDocFocus(e), true)
    on(document, 'mousemove', (e) => this.onMouseMove(e), true)
    on(document, 'mouseup', () => this.onMouseUp(), true)
    on(document, 'keydown', (e) => this.onKeyDown(e), true)
    on(document, 'beforeinput', (e) => this.onBeforeInput(e as InputEvent), true)
    on(document, 'copy', (e) => this.onCopy(e), true)
    on(document, 'cut', (e) => this.onCopy(e), true)
    on(document, 'paste', (e) => this.onPaste(e), true)
    on(document, 'selectionchange', () => this.onSelectionChange())
    onWin('blur', () => {
      this.endDrag()
      if (this.state || !window.getSelection()?.isCollapsed || this.contextMenuHold) this.cancelSelection()
    })
    on(editor, 'contextmenu', () => this.onContextMenu(), true)
    if (scrollHost) {
      on(scrollHost, 'scroll', () => this.onScroll(scrollHost), true)
      // 点击正文下方留白：由编辑器补空块并落光标，必须先清掉旧选区
      let clipboardActive = false
      const markClipboard = () => {
        clipboardActive = true
        window.setTimeout(() => { clipboardActive = false }, 0)
      }
      const onDown = (event: MouseEvent) => {
        if (event.button !== 0 || clipboardActive) return
        const target = event.target as HTMLElement | null
        if (!target) return
        if (target.closest('.kb-be-block')) return
        if (target.closest('button, input, select, textarea, a, [contenteditable="true"]')) return
        if (target.closest('.kb-be-toolbar, .kb-be-popover, .kb-be-slash, .kb-be-mention-menu, .kb-be-color-panel, .kb-be-attach-modal, .be-lightbox')) return
        if (this.hasSelection() || !window.getSelection()?.isCollapsed || this.contextMenuHold) { this.cancelSelection(); return }
        event.preventDefault()
        this.cb.onBlankAreaClick()
      }
      on(document, 'copy', markClipboard, true)
      on(document, 'cut', markClipboard, true)
      on(document, 'paste', markClipboard, true)
      on(scrollHost, 'mousedown', onDown, true)
    }
    return () => {
      this.cleanups.forEach((fn) => fn())
      this.cleanups = []
      this.unlockNativeSelection()
      this.clear()
    }
  }

  private crossKeepSelection(target: HTMLElement | null): boolean {
    return Boolean(closestElement(target, '.kb-be-toolbar, .kb-be-popover, .kb-be-color-panel, .kb-be-style-menu, .kb-be-slash, .kb-be-mention-menu, .kb-be-attach-modal, .be-lightbox, .kb-be-image-grip, .kb-inline-img-grip'))
  }
  private scrollHost(): HTMLElement | null {
    return this.cb.getContainer()?.closest<HTMLElement>('.fw-doc-scroll, .kb-immersive-scroll') ?? null
  }
  private lockNativeSelection() {
    if (this.selectLock) return
    const root = document.documentElement
    this.selectLock = { prev: root.style.userSelect, prevTouch: root.style.webkitUserSelect }
    root.style.userSelect = 'none'
    root.style.webkitUserSelect = 'none'
  }
  private unlockNativeSelection() {
    if (!this.selectLock) return
    const root = document.documentElement
    root.style.userSelect = this.selectLock.prev
    root.style.webkitUserSelect = this.selectLock.prevTouch
    this.selectLock = null
  }
  private collapseNative(point: DocPoint): { node: Node; offset: number } | null {
    const els = crossBlockEls(this.cb.getContainer())
    const el = els.find((node) => node.dataset.blockId === point.blockId)
    const root = el ? blockEditRoot(el) : null
    if (!root) return null
    const dom = blockPointAt(root, Math.min(point.offset, blockTextLength(root)))
    try {
      const sel = window.getSelection()
      if (!sel) return null
      const range = document.createRange()
      range.setStart(dom.node, dom.offset)
      range.collapse(true)
      sel.removeAllRanges()
      sel.addRange(range)
      this.expectedDocPoint = { blockId: point.blockId, offset: Math.min(point.offset, blockTextLength(root)) }
      this.expectedUntil = performance.now() + 200
      this.suppressEcho()
      return dom
    } catch { return null }
  }
  private setNativeRange(anchor: DocPoint, focus: DocPoint) {
    const container = this.cb.getContainer()
    const el = crossBlockEls(container).find((node) => node.dataset.blockId === anchor.blockId)
    const root = el ? blockEditRoot(el) : null
    if (!root) return
    const a = blockPointAt(root, Math.min(anchor.offset, blockTextLength(root)))
    const f = blockPointAt(root, Math.min(focus.offset, blockTextLength(root)))
    const sel = window.getSelection()
    if (!sel) return
    this.expectedDocPoint = null
    try {
      if (typeof sel.collapse === 'function' && typeof sel.extend === 'function') {
        sel.collapse(a.node, a.offset)
        sel.extend(f.node, f.offset)
      } else {
        const range = document.createRange()
        range.setStart(a.node, a.offset)
        range.setEnd(f.node, f.offset)
        sel.removeAllRanges()
        sel.addRange(range)
      }
    } catch { /* 节点失效时忽略 */ }
    this.syncSnapshotFromNative()
  }
  private syncSnapshotFromNative() {
    const sel = window.getSelection()
    if (!sel?.rangeCount || sel.isCollapsed) { this.cb.onSelectionSnapshot(null); return }
    const range = sel.getRangeAt(0)
    const holder = range.startContainer.nodeType === 1
      ? range.startContainer as HTMLElement : range.startContainer.parentElement
    const blockEl = holder?.closest<HTMLElement>('.kb-be-block')
    const root = blockEl ? blockEditRoot(blockEl) : null
    if (!blockEl?.dataset.blockId || !root) { this.cb.onSelectionSnapshot(null); return }
    this.cb.onSelectionSnapshot({
      blockId: blockEl.dataset.blockId,
      start: offsetOfDomPoint(root, range.startContainer, range.startOffset),
      end: offsetOfDomPoint(root, range.endContainer, range.endOffset),
      range: range.cloneRange(),
    })
    this.positionToolbar(range.getBoundingClientRect(), blockEl.dataset.blockId)
  }
  private positionToolbar(rect: DOMRect, blockId: string) {
    this.cb.onToolbar({
      blockId,
      left: Math.max(240, Math.min(rect.left + rect.width / 2, window.innerWidth - 240)),
      top: Math.max(48, rect.top - 6),
    })
  }
  private syncLevelHint() {
    const native = window.getSelection()
    const cross = Boolean(this.state && this.state.anchor.blockId !== this.state.focus.blockId)
    let next: string | null = null
    if (native?.rangeCount && !cross) {
      const range = native.getRangeAt(0)
      const holder = range.startContainer.nodeType === 1
        ? range.startContainer as HTMLElement : range.startContainer.parentElement
      const host = holder?.closest<HTMLElement>('[contenteditable]')
      const blockId = host?.closest<HTMLElement>('[data-block-id]')?.dataset.blockId
      const block = blockId ? this.cb.getBlocks().find((item) => item.id === blockId) : null
      if (host && block && /^h[1-6]$/.test(block.type)) {
        next = !native.isCollapsed || offsetOfDomPoint(host, range.startContainer, range.startOffset) === 0 ? block.id : null
      }
    }
    this.cb.onLevelHint(next)
  }

  /** 覆盖层绘制（WebView 无 CSS.highlights 时） */
  private paintOverlay(segments: Range[]) {
    const host = this.scrollHost()
    if (!host) return
    let overlay = this.overlay
    if (!overlay || overlay.parentElement !== host) {
      overlay = document.createElement('div')
      overlay.className = 'kb-cross-overlay'
      host.appendChild(overlay)
      this.overlay = overlay
    }
    overlay.textContent = ''
    const base = host.getBoundingClientRect()
    const rects: DOMRect[] = []
    for (const segment of segments) {
      const holder = segment.startContainer.nodeType === 1
        ? segment.startContainer as HTMLElement : segment.startContainer.parentElement
      const root = holder?.closest<HTMLElement>('.kb-be-block')
      const editRoot = root ? blockEditRoot(root) : null
      const local = document.createRange()
      if (editRoot) {
        local.selectNodeContents(editRoot)
        try {
          local.setStart(segment.startContainer, segment.startOffset)
          local.setEnd(segment.endContainer, segment.endOffset)
        } catch { continue }
      }
      const source = editRoot ? local : segment
      for (const rect of Array.from(source.getClientRects())) {
        if (rect.width < 0.5 || rect.height < 0.5) continue
        rects.push(rect)
      }
    }
    for (const rect of mergeOverlayRects(rects)) {
      const mark = document.createElement('span')
      mark.className = 'kb-cross-mark'
      mark.style.left = `${rect.left - base.left + host.scrollLeft}px`
      mark.style.top = `${rect.top - base.top + host.scrollTop}px`
      mark.style.width = `${rect.width}px`
      mark.style.height = `${rect.height}px`
      overlay.appendChild(mark)
    }
  }
  /** 零长段落分隔符选区的可见竖条：按折叠 Range 的插入矩形定位，绝不插入字符或改动排版 */
  private paintSeparatorMarks(segments: Range[]) {
    const host = this.scrollHost()
    if (!host) return
    let overlay = this.overlay
    if (!overlay || overlay.parentElement !== host) {
      overlay = document.createElement('div')
      overlay.className = 'kb-cross-overlay'
      host.appendChild(overlay)
      this.overlay = overlay
    }
    overlay.textContent = ''
    const base = host.getBoundingClientRect()
    for (const segment of segments) {
      const holder = segment.startContainer.nodeType === 1
        ? segment.startContainer as HTMLElement : segment.startContainer.parentElement
      const blockEl = holder?.closest<HTMLElement>('.kb-be-block')
      const root = blockEl ? blockEditRoot(blockEl) : null
      const rect = Array.from(segment.getClientRects()).find((r) => r.height >= 2)
        ?? (root ? (() => {
          const r = root.getBoundingClientRect()
          const height = parseFloat(getComputedStyle(root).lineHeight) || r.height || 22
          return { left: r.left, top: r.top, height } as DOMRect
        })() : null)
      if (!rect) continue
      const mark = document.createElement('span')
      mark.className = 'kb-cross-mark kb-cross-sep-mark'
      mark.style.left = `${rect.left - base.left + host.scrollLeft - 1}px`
      mark.style.top = `${rect.top - base.top + host.scrollTop}px`
      mark.style.width = '3px'
      mark.style.height = `${Math.round(rect.height)}px`
      overlay.appendChild(mark)
    }
  }
  private clearOverlay() {
    const token = ++this.clearHighlightToken
    if (this.highlightSupported) {
      // 部分内核对「删除已登记 Highlight」不重绘：先登记空 Highlight 强制刷新，
      // 再于下一帧删除——同步 set+delete 会被合并为一次样式计算，蓝色高亮不会消失。
      try {
        CSS.highlights.set(CROSS_HIGHLIGHT, new Highlight())
        const drop = () => {
          if (token !== this.clearHighlightToken) return
          try { CSS.highlights.delete(CROSS_HIGHLIGHT) } catch { /* 忽略 */ }
        }
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(drop)
        else drop()
      } catch {
        try { CSS.highlights.delete(CROSS_HIGHLIGHT) } catch { /* 忽略 */ }
      }
    }
    if (this.overlay) {
      this.overlay.textContent = ''
      this.overlay.remove()
      this.overlay = null
    }
    // 兜底：异常中断/重复挂载可能留下孤儿覆盖层节点，点空白后统一清扫，避免高亮残留
    try {
      document.querySelectorAll('.kb-cross-overlay').forEach((node) => node.remove())
    } catch { /* 忽略 */ }
  }

  /** 统一呈现一份 DocSelection；块内用原生 Range、跨块用 Highlight/覆盖层 */
  setSelection(anchor: DocPoint, focus: DocPoint, opts: { keepToolbar?: boolean; adopt?: boolean } = {}) {
    if (!opts.adopt) this.cancelEchoUntil = 0
    const container = this.cb.getContainer()
    const els = crossBlockEls(container)
    if (!els.some((el) => el.dataset.blockId === anchor.blockId) || !els.some((el) => el.dataset.blockId === focus.blockId)) {
      this.clear()
      return
    }
    const clamp = (p: DocPoint): DocPoint => {
      const el = els.find((node) => node.dataset.blockId === p.blockId)
      const root = el ? blockEditRoot(el) : null
      return { blockId: p.blockId, offset: Math.max(0, Math.min(p.offset, root ? blockTextLength(root) : 0)) }
    }
    const a = clamp(anchor), f = clamp(focus)
    this.state = { anchor: a, focus: f }
    const span = orderedSpan(a, f, container)
    const sameBlock = span.from.blockId === span.to.blockId
    const collapsed = sameBlock && span.from.offset === span.to.offset

    if (collapsed) {
      this.clearOverlay()
      this.cb.onToolbar(null)
      this.cb.onSelectionSnapshot(null)
      if (!opts.adopt) this.collapseNative(f)
      this.syncLevelHint()
      return
    }
    if (sameBlock) {
      this.clearOverlay()
      if (!opts.adopt) this.setNativeRange(a, f)
      else this.syncSnapshotFromNative()
      this.syncLevelHint()
      return
    }

    // 跨块：渲染高亮 + 原生光标收在焦点端
    const segments = rangeSegments(container, span.from, span.to)
    const painted = segments.filter((segment) => segment.toString().length > 0)
    const pureSeparators = painted.length === 0
    if (this.highlightSupported) {
      // 取消新选区前可能还有上一帧的延迟删除，作废它避免误删当前高亮
      this.clearHighlightToken += 1
      // 零长段落分隔符无法被 ::highlight 直接着色，因此除登记 Highlight 状态外，
      // 两条渲染路径都补画绝对定位的窄竖条，保证纯分隔符选区可见。
      CSS.highlights.set(CROSS_HIGHLIGHT, new Highlight(...(pureSeparators ? segments : painted)))
      if (pureSeparators) this.paintSeparatorMarks(segments)
      else if (this.overlay) { this.overlay.remove(); this.overlay = null }
    } else if (pureSeparators) {
      this.paintSeparatorMarks(segments)
    } else {
      this.paintOverlay(painted)
    }
    this.cb.onSelectionSnapshot(null)
    if (!opts.adopt) this.collapseNative(f)
    const first = painted[0] ?? segments[0]
    const rect = first?.getBoundingClientRect()
    if (rect && opts.keepToolbar !== false) this.positionToolbar(rect, span.from.blockId)
    else this.cb.onToolbar(null)
    this.syncLevelHint()
  }

  /** 兼容旧调用：按文档序设置跨块选区 */
  setSpan(from: DocPoint, to: DocPoint, keepToolbar = true) {
    this.setSelection(from, to, { keepToolbar })
  }

  /** macOS 鼠标取消统一入口：解除拖拽锁与右键菜单冻结，同时清掉自绘高亮和原生 ::selection。
   *  不传 caretAt 时不主动把焦点拉回编辑器，仅折叠原生选区到其末尾。 */
  private cancelSelection(caretAt?: DocPoint) {
    this.contextMenuHold = false
    this.menuDismissArmed = false
    this.contextMenuToken += 1
    this.endDrag()
    const native = window.getSelection()
    const editor = this.cb.getContainer()
    const nativeInEditor = Boolean(native?.rangeCount && editor?.contains(native.getRangeAt(0).commonAncestorContainer))
    const activeInEditor = Boolean(editor && document.activeElement && editor.contains(document.activeElement))
    this.clear(caretAt || nativeInEditor || activeInEditor ? { caretAt, collapseNative: true } : {})
    // 原生选区跨出编辑器（例如焦点不在编辑器时 Cmd+A 选中整页）：commonAncestor 不在编辑器内，
    // 上面的 clear 不会折叠它；这里统一清掉，保证点空白/Esc/失焦后页面级选中也一定消失。
    if (native?.rangeCount && !native.isCollapsed) {
      try { native.removeAllRanges() } catch { try { native.collapseToEnd() } catch { /* 忽略 */ } }
    }
    // 不只限带光标点的取消：macOS/WebKit 在点空白后可能异步补发取消前的非折叠选区，
    // 若没有这段拦截窗口，onSelectionChange 会把旧选区重新采纳并画回蓝色高亮，表现为「无法取消」。
    this.cancelEchoUntil = performance.now() + 260
  }

  clear(opts: { caretAt?: DocPoint; collapseNative?: boolean } = {}) {
    const focus = opts.caretAt ?? this.state?.focus
    this.state = null
    this.expectedDocPoint = null
    this.echoUntil = 0
    this.cancelEchoUntil = 0
    this.clearOverlay()
    this.cb.onToolbar(null)
    this.cb.onSelectionSnapshot(null)
    if (opts.caretAt) this.collapseNative(opts.caretAt)
    else if (opts.collapseNative) {
      // 块内选区由浏览器原生 Range 表达：Esc/失焦/点外部时必须主动折叠，
      // 否则 clear() 只收起引擎高亮而原生蓝底仍残留、随后输入会误替换整段。
      const native = window.getSelection()
      if (native?.rangeCount && !native.isCollapsed) {
        const target = focus ?? caretPoint(this.cb.getContainer())
        if (target) this.collapseNative(target)
        else {
          try { native.collapseToEnd() } catch { native.removeAllRanges() }
          this.suppressEcho()
        }
      }
    } else if (focus) this.expectedDocPoint = null // 原生光标已由浏览器/折叠逻辑落在焦点端，不强行挪动
    this.syncLevelHint()
  }

  /** 数据层原子编辑：复制/剪切/粘贴/输入/删除统一经此入口，一次 commit */
  applyEdit(insertText: string | null, opts: { collapseEmptyBlocks?: boolean; mergeKey?: string; breakMode?: 'paragraph' | 'soft' } = {}): CaretTarget | null {
    const span = this.span()
    if (!span) return null
    const container = this.cb.getContainer()
    const all = this.cb.getBlocks()
    const fromIdx = all.findIndex((b) => b.id === span.from.blockId)
    const toIdx = all.findIndex((b) => b.id === span.to.blockId)
    if (fromIdx < 0 || toIdx < 0) return null
    const lo = Math.min(fromIdx, toIdx), hi = Math.max(fromIdx, toIdx)
    const els = crossBlockEls(container)
    const loRoot = els.find((el) => el.dataset.blockId === all[lo].id) ? blockEditRoot(els.find((el) => el.dataset.blockId === all[lo].id)!) : null
    const hiRoot = els.find((el) => el.dataset.blockId === all[hi].id) ? blockEditRoot(els.find((el) => el.dataset.blockId === all[hi].id)!) : null
    if (!loRoot || !hiRoot) return null
    const slice = (root: HTMLElement, a: number, b: number) => this.sliceHtml(root, a, b)
    const loLen = blockTextLength(loRoot), hiLen = blockTextLength(hiRoot)
    const head = slice(loRoot, 0, Math.min(span.from.offset, loLen))
    const tail = lo === hi
      ? slice(loRoot, Math.min(span.to.offset, loLen), loLen)
      : slice(hiRoot, Math.min(span.to.offset, hiLen), hiLen)

    const anchor = all[lo], endBlock = all[hi]
    const same = lo === hi
    // 仅选中段落分隔符：所有跨块段均为零长（如 s1 末尾 → s2 开头）
    const noTextSelected = !same && rangeSegments(container, span.from, span.to).every((s) => s.toString().length === 0)
    if (opts.breakMode || (insertText === null && noTextSelected)) {
      const merged = opts.breakMode === 'soft' || (!opts.breakMode && insertText === null && noTextSelected)
      const next: DocBlock[] = []
      for (let i = 0; i < all.length; i += 1) {
        if (i > lo && i <= hi) continue
        if (i === lo) {
          if (merged) {
            next.push({ ...anchor, html: head.html + (opts.breakMode === 'soft' ? '<br>' : '') + tail.html, text: head.text + tail.text })
          } else {
            next.push({ ...anchor, html: head.html, text: head.text })
            next.push(makeBlock('text', tail.html, tail.text))
          }
          continue
        }
        next.push(all[i])
      }
      const anchorIndex = next.findIndex((b) => b.id === anchor.id)
      const focus: CaretTarget = opts.breakMode === 'paragraph'
        ? { blockId: next[anchorIndex + 1]?.id ?? anchor.id, offset: 0 }
        : { blockId: anchor.id, offset: head.text.length, afterBr: opts.breakMode === 'soft' }
      this.cb.commit(next, opts.mergeKey)
      this.clear()
      return focus
    }
    const hasInsert = insertText !== null
    const lines = hasInsert ? pasteLines(insertText) : []
    const firstLine = lines[0] ?? ''
    const rest = lines.slice(1)
    const isBlank = (s: string) => s.trim().length === 0
    const collapse = opts.collapseEmptyBlocks !== false
    const headFinalHtml = head.html + (hasInsert ? escapeHtml(firstLine) : '')
    const headFinalText = head.text + (hasInsert ? firstLine : '')
    // 剪切/粘贴清理空白端点块；键入/删除保留起点空段（Word 行为），中段始终整块移除
    const headKept = collapse ? (hasInsert || same || !isBlank(head.text)) : true
    const keepTail = collapse ? (same || !isBlank(tail.text)) : !same

    const next: DocBlock[] = []
    for (let i = 0; i < all.length; i += 1) {
      const b = all[i]
      if (i > lo && i < hi) continue
      if (b.id === anchor.id) {
        if (headKept) {
          next.push({ ...anchor, html: headFinalHtml, text: headFinalText })
          if (hasInsert && rest.length) {
            rest.forEach((line) => next.push(makeBlock('text', escapeHtml(line), line)))
            // 同块多行粘贴：光标后的原有尾文本独立成段，不丢失也不与最后一行粘连
            if (same && (tail.text.length > 0 || tail.html.replace(/<br\s*\/?>/gi, '').trim().length > 0)) {
              next.push(makeBlock('text', tail.html, tail.text))
            }
          }
        }
        continue
      }
      if (!same && b.id === endBlock.id) {
        if (keepTail) next.push({ ...endBlock, html: tail.html, text: tail.text })
        continue
      }
      next.push(b)
    }
    let focusId = anchor.id
    let focusOffset = headFinalText.length
    if (!headKept) {
      const anchorIndex = next.findIndex((b) => b.id === anchor.id)
      const after = next[anchorIndex >= 0 ? anchorIndex : Math.max(0, Math.min(lo, next.length - 1))]
      if (after) { focusId = after.id; focusOffset = 0 }
      else { const empty = makeBlock('text', '', ''); next.push(empty); focusId = empty.id; focusOffset = 0 }
    }
    if (!next.length) { const empty = makeBlock('text', '', ''); next.push(empty); focusId = empty.id; focusOffset = 0 }
    if (hasInsert && rest.length) {
      const anchorIndex = next.findIndex((b) => b.id === anchor.id)
      const lastAdded = next[anchorIndex + rest.length]
      if (lastAdded) { focusId = lastAdded.id; focusOffset = rest[rest.length - 1].length }
    }
    this.cb.commit(next, opts.mergeKey)
    this.clear()
    return { blockId: focusId, offset: focusOffset }
  }
  focusCaret(target: CaretTarget) { focusAtTextOffset(this.cb.getContainer(), target, () => this.suppressEcho()) }

  // ===== 指针交互 =====
  private onMouseDown(event: MouseEvent) {
    if (event.button !== 0) {
      // macOS 右键/Control+点击：首次右键保留选区供系统菜单复制；
      // 若上一次右键菜单的冻结尚未释放，视为菜单关闭后的取消手势，先解冻并等 contextmenu 落地后清原生选区。
      if (this.contextMenuHold) {
        this.contextMenuHold = false
        this.menuDismissArmed = true
        window.setTimeout(() => { if (this.menuDismissArmed) { this.menuDismissArmed = false; this.cancelSelection() } }, 0)
      }
      return
    }
    this.contextMenuHold = false
    this.menuDismissArmed = false
    const target = event.target as HTMLElement | null
    if (this.crossKeepSelection(target)) { this.endDrag(); return }
    const hit = closestElement(target, '.kb-be-block')
    const point = hit?.dataset.blockId && this.cb.getContainer()?.contains(hit)
      ? pointFromClient(this.cb.getContainer(), event.clientX, event.clientY)
        ?? { blockId: hit.dataset.blockId, offset: 0 }
      : null
    if (!point) { this.cancelSelection(); return }

    if (event.shiftKey) {
      const anchor = this.state?.anchor ?? caretPoint(this.cb.getContainer()) ?? point
      event.preventDefault()
      event.stopPropagation()
      this.setSelection(anchor, point)
      this.endDrag()
      return
    }
    // 普通按下：清掉旧高亮，光标交给浏览器原生落点（保留双击选词、链接点击等默认行为）。
    // 单次点击命中已有选区时，macOS WebKit 未必在 mousedown 折叠原生 ::selection，
    // 主动折叠到命中点并短时拦截迟到的 selectionchange，避免旧高亮被重新采纳。
    const native = window.getSelection()
    const hadSelection = this.hasSelection() || Boolean(native?.rangeCount && !native.isCollapsed
      && this.cb.getContainer()?.contains(native.getRangeAt(0).commonAncestorContainer))
    if (hadSelection && event.detail <= 1) this.cancelSelection(point)
    else this.clear()
    this.dragAnchor = point
    this.downX = event.clientX
    this.downY = event.clientY
    this.dragMode = 'pending'
  }
  private onMouseMove(event: MouseEvent) {
    if (this.dragMode === 'idle' || !this.dragAnchor) return
    if (!(event.buttons & 1)) { this.endDrag(); return }
    if (this.dragMode === 'pending') {
      if (Math.abs(event.clientX - this.downX) < DRAG_THRESHOLD && Math.abs(event.clientY - this.downY) < DRAG_THRESHOLD) return
      this.dragMode = 'dragging'
      this.lockNativeSelection()
    }
    const point = pointFromClient(this.cb.getContainer(), event.clientX, event.clientY)
    if (!point) return
    event.preventDefault()
    this.setSelection(this.dragAnchor, point)
  }
  private onMouseUp() {
    if (this.dragMode === 'dragging') this.endDrag()
    else this.dragMode = 'idle'
    if (this.state && !this.hasSelection()) this.clear()
  }
  private endDrag() {
    if (this.dragMode === 'dragging') this.unlockNativeSelection()
    this.dragMode = 'idle'
    this.dragAnchor = null
  }

  // ===== 键盘交互 =====
  private adoptNativeForKeyboard(): DocSelection | null {
    const native = window.getSelection()
    if (!native?.rangeCount) return this.state
    const pointOf = (node: Node | null, offset: number): DocPoint | null => {
      if (!node) return null
      const holder = node.nodeType === 1 ? node as HTMLElement : node.parentElement
      const blockEl = holder?.closest<HTMLElement>('.kb-be-block')
      if (!blockEl?.dataset.blockId || !this.cb.getContainer()?.contains(blockEl)) return null
      const root = blockEditRoot(blockEl)
      return root ? { blockId: blockEl.dataset.blockId, offset: offsetOfDomPoint(root, node, offset) } : null
    }
    if (native.isCollapsed) {
      if (this.state) return this.state
      const caret = caretPoint(this.cb.getContainer())
      return caret ? { anchor: caret, focus: caret } : null
    }
    const anchor = pointOf(native.anchorNode, native.anchorOffset)
    const focus = pointOf(native.focusNode, native.focusOffset)
    return anchor && focus ? { anchor, focus } : this.state
  }
  private onKeyDown(event: KeyboardEvent) {
    const editor = this.cb.getContainer()
    if (!editor) return
    const inEditor = Boolean(event.target && editor.contains(event.target as Node))
    const mod = event.metaKey || event.ctrlKey
    const key = event.key.toLowerCase()
    const canvas = editor.closest<HTMLElement>('.fw-doc-canvas, .kb-immersive-page') ?? editor
    const active = document.activeElement as HTMLElement | null
    const focusInDoc = Boolean(active && (canvas.contains(active) || editor.contains(active)))
    const native = window.getSelection()
    const nativeInEditor = Boolean(native?.rangeCount && editor.contains(native.getRangeAt(0).commonAncestorContainer))

    if (key === 'escape' || key === 'tab') {
      if (this.state || this.contextMenuHold || (inEditor && nativeInEditor && native && !native.isCollapsed)) {
        this.cancelSelection()
      }
      return
    }
    if (mod && (key === 'c' || key === 'x') && this.hasSelection()) { this.suppressEcho(); return }

    // 全选：整篇文档（起点块首 → 最后一个有文字的块尾，保留末尾固有空块语义）
    if (mod && key === 'a' && !event.shiftKey && (inEditor || focusInDoc || this.hasSelection() || nativeInEditor || this.pointerInEditor)) {
      const els = crossBlockEls(editor)
      const first = els.find((el) => { const root = blockEditRoot(el); return root && blockTextNodes(root).length > 0 })
      const last = els.slice().reverse().find((el) => { const root = blockEditRoot(el); return root && blockTextNodes(root).length > 0 })
      const from = first?.dataset.blockId ?? els[0]?.dataset.blockId
      if (!from || !last?.dataset.blockId) return
      event.preventDefault()
      const lastRoot = blockEditRoot(last)!
      this.setSelection({ blockId: from, offset: 0 }, { blockId: last.dataset.blockId, offset: blockTextLength(lastRoot) }, { keepToolbar: true })
      return
    }

    // 无 Shift 的光标移动键：撤掉高亮后放行浏览器原生移动，保证取消后输入落点准确
    const movesCaret = !event.shiftKey && !event.altKey
      && (/^Arrow(Left|Right|Up|Down)$/.test(event.key) || event.key === 'Home' || event.key === 'End'
        || event.key === 'PageUp' || event.key === 'PageDown')
    if (movesCaret) { if (this.state || this.contextMenuHold) this.cancelSelection(); return }

    if (event.shiftKey && /^Arrow(Left|Right|Up|Down)$/.test(event.key)) {
      const sel = this.adoptNativeForKeyboard()
      if (!sel) return
      event.preventDefault()
      event.stopPropagation()
      const container = this.cb.getContainer()
      const layout = linearLayout(container)
      const { anchor, focus } = sel
      let next: DocPoint | null = null
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        const step = event.key === 'ArrowRight' ? 1 : -1
        next = pointFromGlobalIndex(layout, globalIndexOf(layout, focus) + step)
      } else {
        next = this.verticalPoint(focus, event.key === 'ArrowDown' ? 1 : -1)
      }
      if (!next) return
      this.setSelection(anchor, next)
      return
    }
    if (event.shiftKey && (event.key === 'Home' || event.key === 'End')) {
      const sel = this.adoptNativeForKeyboard()
      if (!sel) return
      const el = crossBlockEls(this.cb.getContainer()).find((node) => node.dataset.blockId === sel.focus.blockId)
      const root = el ? blockEditRoot(el) : null
      if (!root || !el?.dataset.blockId) return
      event.preventDefault()
      event.stopPropagation()
      this.setSelection(sel.anchor, { blockId: el.dataset.blockId, offset: event.key === 'Home' ? 0 : blockTextLength(root) })
      return
    }

    if (!this.hasSelection()) return
    const span = this.span()!
    const spansBlocks = span.from.blockId !== span.to.blockId
    if (spansBlocks) {
      // 跨块选区上的直接输入 / 删除 / 回车：数据层原子替换，一次提交，不产生碎片化历史
      if (event.key === 'Backspace' || event.key === 'Delete' || event.key === 'Enter') {
        event.preventDefault()
        event.stopPropagation()
        const caret = event.key === 'Enter'
          ? this.applyEdit(null, { breakMode: event.shiftKey ? 'soft' : 'paragraph' })
          : this.applyEdit(null, { collapseEmptyBlocks: false })
        if (caret) this.focusCaret(caret)
        return
      }
      const isTyping = !mod && !event.altKey && !event.isComposing && event.key.length === 1 && !/[\x00-\x1f]/.test(event.key)
      if (isTyping) {
        event.preventDefault()
        event.stopPropagation()
        const caret = this.applyEdit(event.key, { collapseEmptyBlocks: false, mergeKey: `text:${span.from.blockId}` })
        if (caret) this.focusCaret(caret)
      }
    }
  }
  /** Shift+↑/↓：按当前焦点 x 坐标用原生 caret API 落到上/下一行的对应列 */
  private verticalPoint(focus: DocPoint, dir: -1 | 1): DocPoint | null {
    const container = this.cb.getContainer()
    const els = crossBlockEls(container)
    const el = els.find((node) => node.dataset.blockId === focus.blockId)
    const root = el ? blockEditRoot(el) : null
    if (!root) return null
    const dom = blockPointAt(root, focus.offset)
    const probe = document.createRange()
    probe.setStart(dom.node, dom.offset)
    probe.collapse(true)
    let rect = probe.getBoundingClientRect()
    if (!rect.height) rect = root.getBoundingClientRect()
    const lineHeight = Math.max(16, parseFloat(getComputedStyle(root).lineHeight) || rect.height || 20)
    const targetY = dir > 0 ? rect.bottom + lineHeight * 0.45 : rect.top - lineHeight * 0.45
    const candidate = pointFromClient(container, rect.left || root.getBoundingClientRect().left, targetY)
    if (candidate && (candidate.blockId !== focus.blockId || candidate.offset !== focus.offset)) return candidate
    const idx = els.findIndex((node) => node.dataset.blockId === focus.blockId)
    const neighbor = els[idx + dir]
    if (!neighbor?.dataset.blockId) return null
    const neighborRoot = blockEditRoot(neighbor)
    return { blockId: neighbor.dataset.blockId, offset: neighborRoot ? blockTextLength(neighborRoot) : 0 }
  }
  /** 输入法 / 语音 / 粘贴以外的字符插入（keydown 可能缺失） */
  private onBeforeInput(event: InputEvent) {
    if (!this.isCross || !event.inputType.startsWith('insert')) return
    if (event.inputType === 'insertFromPaste' || event.inputType === 'insertParagraph' || event.inputType === 'insertLineBreak') return
    if (!event.data) return
    event.preventDefault()
    const caret = this.applyEdit(event.data, { collapseEmptyBlocks: false, mergeKey: `text:${this.span()?.from.blockId ?? ''}` })
    if (caret) this.focusCaret(caret)
  }

  // ===== 剪贴板 =====
  private isSeparatorOnly(): boolean {
    const span = this.span()
    if (!span || span.from.blockId === span.to.blockId) return false
    return rangeSegments(this.cb.getContainer(), span.from, span.to).every((s) => s.toString().length === 0)
  }
  /** 跨段选中内容 → 带块级属性的富文本片段（与 text/plain 的裁剪规则完全一致）。
   *  逐段兜底：某一段裁切异常只影响该段，绝不因单块异常让整次复制退化为纯文本。 */
  private collectClipboardPieces(): ClipboardPiece[] {
    if (this.isSeparatorOnly()) return [{ type: 'text', html: '', text: '' }]
    const span = this.span()
    if (!span) return []
    const entries = copySegmentEntries(this.cb.getContainer(), span.from, span.to, this.cb.getBlocks())
    return entries.map(({ range, block, root, startOffset, endOffset }) => {
      let html = ''
      let text = ''
      try {
        html = sliceHtmlByOffsets(root, startOffset, endOffset, this.cb.cleanHtml)
      } catch { html = '' }
      try {
        text = range.toString()
      } catch { text = '' }
      return this.pieceOf(block, html, text)
    })
  }
  /** 降级片段：DOM 偏移切片失败时直接克隆选区片段，仍保留块类型与块级属性 */
  private collectFallbackPieces(): ClipboardPiece[] {
    try {
      const span = this.span()
      if (!span) return []
      const entries = copySegmentEntries(this.cb.getContainer(), span.from, span.to, this.cb.getBlocks())
      return entries.map(({ range, block }) => {
        let html = ''
        let text = ''
        try {
          const holder = document.createElement('div')
          holder.appendChild(range.cloneContents())
          html = this.cb.cleanHtml(holder)
          text = range.toString() || holder.textContent || ''
        } catch { /* 空片段 */ }
        return this.pieceOf(block, html, text)
      })
    } catch { return [] }
  }
  private pieceOf(block: DocBlock | undefined, html: string, text: string): ClipboardPiece {
    const piece: ClipboardPiece = { type: block?.type ?? 'text', html, text }
    if (block) {
      piece.align = block.align
      piece.indent = block.indent
      piece.numberLabel = block.numberLabel
      piece.quoteTitle = block.quoteTitle
      piece.checked = block.checked
      piece.language = block.language
      piece.rows = block.rows
      piece.src = block.src
      piece.href = block.href
      piece.docId = block.docId
      piece.imgWidth = block.imgWidth
      piece.attachments = block.attachments
    }
    return piece
  }
  private onCopy(event: ClipboardEvent) {
    // 系统右键菜单的复制/剪切可能发生在同块原生选区上，先释放右键冻结，避免后续失焦不清理
    this.contextMenuHold = false
    // 块内原生选区完全交回浏览器：保留富文本复制、双击选词、系统菜单等默认行为
    if (!this.isCross) return
    let pieces: ClipboardPiece[] = []
    let text = ''
    try {
      const sepOnly = this.isSeparatorOnly()
      pieces = this.collectClipboardPieces()
      text = sepOnly ? '\n' : piecesToPlainText(pieces)
    } catch { pieces = [] }
    if (!pieces.length) {
      // 逐段兜底：仍写出带块属性的片段，绝不静默退化为「只有纯文本」
      try {
        pieces = this.collectFallbackPieces()
        text = piecesToPlainText(pieces)
      } catch { pieces = [] }
    }
    if (!text) {
      try { text = this.copySegments().map((s) => s.toString()).join('\n') } catch { text = '' }
    }
    event.preventDefault()
    try { event.clipboardData?.setData('text/plain', text) } catch { /* 忽略 */ }
    if (pieces.length) {
      // 自定义 MIME 与 text/html 双通道：系统右键菜单经 OS 剪贴板丢自定义 MIME 时由 HTML 兜底
      try { event.clipboardData?.setData('text/html', piecesToHtml(pieces)) } catch { /* 富文本写入失败不影响纯文本复制 */ }
      try { event.clipboardData?.setData(KB_BLOCKS_MIME, serializeClipboardPayload(pieces)) } catch { /* 部分环境不支持自定义 MIME */ }
      // 第三通道：缓存载荷（session/localStorage + 内存），剪贴板双通道全失时按纯文本匹配无损还原
      try { stashClipboardPayload(text, serializeClipboardPayload(pieces)) } catch { /* 隐私模式等场景忽略 */ }
    }
    if (event.type === 'cut') {
      try {
        const caret = this.applyEdit(null)
        if (caret) this.focusCaret(caret)
      } catch { this.clear() }
      return
    }
    this.clear()
    this.suppressEcho()
    const tail = this.copySegments().slice(-1)[0]
    if (tail) {
      try {
        const sel = window.getSelection()
        const range = document.createRange()
        range.setStart(tail.endContainer, tail.endOffset)
        range.collapse(true)
        sel?.removeAllRanges()
        sel?.addRange(range)
        this.expectedDocPoint = null
        this.expectedUntil = performance.now() + 200
      } catch { /* 节点失效时忽略 */ }
    }
  }
  /** 按偏移裁切块 HTML 与纯文本，保留行内样式祖先 */
  private sliceHtml(root: HTMLElement, a: number, b: number): { html: string; text: string } {
    const html = sliceHtmlByOffsets(root, a, b, this.cb.cleanHtml)
    const holder = document.createElement('div')
    holder.innerHTML = html
    return { html, text: holder.textContent ?? '' }
  }
  /** 折叠光标处粘贴纯段落分隔符：按当前光标拆成两块，光标落在新段落开头 */
  private insertParagraphBreakAtCaret(): CaretTarget | null {
    const point = caretPoint(this.cb.getContainer())
    if (!point) return null
    const all = this.cb.getBlocks()
    const idx = all.findIndex((b) => b.id === point.blockId)
    const blockEl = crossBlockEls(this.cb.getContainer()).find((el) => el.dataset.blockId === point.blockId)
    const root = blockEl ? blockEditRoot(blockEl) : null
    if (idx < 0 || !root) return null
    const len = blockTextLength(root)
    const offset = Math.min(point.offset, len)
    const slice = (a: number, b: number) => this.sliceHtml(root, a, b)
    const head = slice(0, offset), tail = slice(offset, len)
    const next = [...all]
    next[idx] = { ...all[idx], html: head.html, text: head.text }
    const blank = makeBlock('text', tail.html, tail.text)
    next.splice(idx + 1, 0, blank)
    this.cb.commit(next)
    return { blockId: blank.id, offset: 0 }
  }
  /** 富文本片段粘贴：按选区/光标切片后一次 commit，完整保留每段块类型与块级属性 */
  private applyRichPaste(payload: ClipboardPayload): CaretTarget | null {
    const container = this.cb.getContainer()
    const all = this.cb.getBlocks()
    const els = crossBlockEls(container)
    const span = this.span()
    const slice = (root: HTMLElement, a: number, b: number) => this.sliceHtml(root, a, b)
    let lo: number, hi: number, head: { html: string; text: string }, tail: { html: string; text: string }
    if (span) {
      lo = all.findIndex((b) => b.id === span.from.blockId)
      hi = all.findIndex((b) => b.id === span.to.blockId)
      if (lo < 0 || hi < 0) return null
      const loEl = els.find((el) => el.dataset.blockId === all[lo].id)
      const hiEl = els.find((el) => el.dataset.blockId === all[hi].id)
      const loRoot = loEl ? blockEditRoot(loEl) : null
      const hiRoot = hiEl ? blockEditRoot(hiEl) : null
      if (!loRoot || !hiRoot) return null
      const loLen = blockTextLength(loRoot), hiLen = blockTextLength(hiRoot)
      head = slice(loRoot, 0, Math.min(span.from.offset, loLen))
      tail = lo === hi
        ? slice(loRoot, Math.min(span.to.offset, loLen), loLen)
        : slice(hiRoot, Math.min(span.to.offset, hiLen), hiLen)
    } else {
      const point = caretPoint(container)
      if (!point) return null
      lo = hi = all.findIndex((b) => b.id === point.blockId)
      if (lo < 0) return null
      const el = els.find((item) => item.dataset.blockId === point.blockId)
      const root = el ? blockEditRoot(el) : null
      if (!root) return null
      const len = blockTextLength(root)
      const offset = Math.min(point.offset, len)
      head = slice(root, 0, offset)
      tail = slice(root, offset, len)
    }
    const result: MergeResult | null = mergeClipboardPieces({ all, lo, hi, head, tail, pieces: payload.pieces })
    if (!result) return null
    this.cb.commit(result.next)
    this.clear()
    return result.caret
  }
  private onPaste(event: ClipboardEvent) {
    this.contextMenuHold = false
    const clipboard = event.clipboardData
    const html = clipboard?.getData('text/html') ?? ''
    let text = clipboard?.getData('text/plain') ?? ''
    if (!text && html) {
      const holder = document.createElement('div')
      holder.innerHTML = html
      text = holder.innerText ?? holder.textContent ?? ''
    }
    const separatorOnly = /^\r?\n$/.test(text)
      || /^<div[^>]*data-kb-cross="1"[^>]*>\s*(?:<br\s*\/?>)?\s*<\/div>$/i.test(html.trim())
    const target = event.target as HTMLElement | null
    const container = this.cb.getContainer()
    // 粘贴目标可能是 body（焦点不在 contenteditable 但光标仍在文档内），两种都按编辑器内粘贴处理
    const inEditor = Boolean(
      container?.contains(target ?? null)
      || (document.activeElement && container?.contains(document.activeElement) && !closestElement(target, 'input, textarea')),
    )
    // 内部富文本载荷优先无损还原：跨段选区替换与单段光标插入走同一条路径；
    // 剪贴板双通道全失（Safari/WebView 剥离自定义 MIME 并改写 HTML）时按纯文本匹配缓存兜底
    let payload = inEditor ? readClipboardPayload(clipboard) : null
    if (!payload && inEditor) {
      try {
        const cached = readCachedPayload(text)
        payload = cached ? parseClipboardPayload(cached) : null
      } catch { payload = null }
    }
    if (payload && !separatorOnly) {
      event.preventDefault()
      event.stopPropagation()
      const caret = this.applyRichPaste(payload) ?? this.insertPiecesFallback(payload.pieces) ?? this.applyEdit(text)
      if (caret) this.focusCaret(caret)
      return
    }
    if (!separatorOnly && !this.isCross) return
    if (separatorOnly && !this.isCross && !inEditor) return
    if (!text && !separatorOnly) return
    event.preventDefault()
    event.stopPropagation()
    const caret = separatorOnly
      ? (this.isCross ? this.applyEdit(null, { breakMode: 'paragraph' }) : this.insertParagraphBreakAtCaret())
      : this.applyEdit(text)
    if (caret) this.focusCaret(caret)
  }
  /** 对外：按内部载荷执行富文本粘贴（供 React 层兜底调用，避免宿主绕过引擎时退化为纯文本拆块） */
  pasteRichPayload(payload: ClipboardPayload): boolean {
    const caret = this.applyRichPaste(payload) ?? this.insertPiecesFallback(payload.pieces)
    if (!caret) return false
    this.focusCaret(caret)
    return true
  }
  /** 富文本落库兜底：DOM 上下文异常（如光标所在块尚未渲染进列表）导致选区切片失败时，
   *  直接按片段负载成块插入，保证类型/行内样式/缩进/编号等格式不丢。 */
  private insertPiecesFallback(pieces: ClipboardPiece[]): CaretTarget | null {
    try {
      if (!pieces.length) return null
      const container = this.cb.getContainer()
      const all = this.cb.getBlocks()
      if (!container || !all.length) return null
      const created = blocksFromPieces(pieces)
      if (!created.length) return null
      const point = caretPoint(container)
      let idx = point ? all.findIndex((b) => b.id === point.blockId) : -1
      if (idx < 0) idx = all.length - 1
      const next = [...all.slice(0, idx + 1), ...created, ...all.slice(idx + 1)]
      this.cb.commit(next)
      this.clear()
      const last = created[created.length - 1]
      return { blockId: last.id, offset: (last.text ?? '').length }
    } catch { return null }
  }

  // ===== 状态维护 =====
  private onSelectionChange() {
    this.syncLevelHint()
    const sel = window.getSelection()
    if (!sel) { if (this.state) this.clear(); return }
    // macOS 可能在点击取消后延迟补发取消前的非折叠选区：先于 echoUntil 拦截并折叠，
    // 否则迟到的 selectionchange 会被 echoUntil 放行，把旧选区重新自绘回来。
    if (this.dragMode === 'idle' && performance.now() < this.cancelEchoUntil && !sel.isCollapsed) {
      if (this.expectedDocPoint) this.collapseNative(this.expectedDocPoint)
      else { try { sel.collapseToEnd() } catch { sel.removeAllRanges() } }
      this.suppressEcho()
      return
    }
    if (performance.now() < this.echoUntil) return
    if (this.expectedDocPoint && sel.isCollapsed && performance.now() < this.expectedUntil) {
      const actual = caretPoint(this.cb.getContainer())
      if (actual && actual.blockId === this.expectedDocPoint.blockId && actual.offset === this.expectedDocPoint.offset) {
        this.expectedDocPoint = null
        return
      }
    }
    if (this.contextMenuHold || this.dragMode !== 'idle') return
    if (sel.isCollapsed || !sel.rangeCount) { if (this.state) this.clear(); return }
    const range = sel.getRangeAt(0)
    if (!this.cb.getContainer()?.contains(range.commonAncestorContainer)) { if (this.state) this.clear(); return }
    const pointOf = (node: Node | null, offset: number): DocPoint | null => {
      if (!node) return null
      const holder = node.nodeType === 1 ? node as HTMLElement : node.parentElement
      const blockEl = holder?.closest<HTMLElement>('.kb-be-block')
      if (!blockEl?.dataset.blockId || !this.cb.getContainer()?.contains(blockEl)) return null
      const root = blockEditRoot(blockEl)
      return root ? { blockId: blockEl.dataset.blockId, offset: offsetOfDomPoint(root, node, offset) } : null
    }
    const anchor = pointOf(sel.anchorNode, sel.anchorOffset)
    const focus = pointOf(sel.focusNode, sel.focusOffset)
    if (anchor && focus && (anchor.blockId !== focus.blockId || anchor.offset !== focus.offset)) {
      this.setSelection(anchor, focus, { adopt: true })
    } else if (this.state) {
      this.clear()
    }
  }
  private onScroll(scrollHost: HTMLElement) {
    const span = this.span()
    if (!span) return
    const segments = rangeSegments(this.cb.getContainer(), span.from, span.to)
    if (!segments.length) { this.clear(); return }
    const viewport = scrollHost.getBoundingClientRect()
    const visible = segments.some((segment) => {
      const rect = segment.getBoundingClientRect()
      return rect.bottom > viewport.top + 2 && rect.top < viewport.bottom - 2
    })
    if (!visible) { this.clear(); return }
    const painted = segments.filter((segment) => segment.toString().length > 0)
    if (!painted.length) { this.paintSeparatorMarks(segments); return }
    if (this.highlightSupported) return
    const overlay = this.overlay
    if (overlay) overlay.textContent = ''
    this.paintOverlay(painted)
  }
  private onContextMenu() {
    if (!this.state) {
      if (this.menuDismissArmed || this.contextMenuHold) {
        this.menuDismissArmed = false
        this.cancelSelection()
        // 右键落点可能让 WebKit/Chrome 顺带选中光标下的词，短时拦截这条迟到的 selectionchange
        this.cancelEchoUntil = performance.now() + 160
      }
      return
    }
    this.menuDismissArmed = false
    // 系统右键菜单打开期间冻结选区以保住 Copy/Cut；
    // 任何后续点击/Esc/失焦都会立刻解冻，超时兜底用 cancelSelection 一并折叠原生选区。
    this.contextMenuHold = true
    const token = ++this.contextMenuToken
    window.setTimeout(() => {
      if (token !== this.contextMenuToken || !this.contextMenuHold) return
      this.cancelSelection()
    }, 5000)
  }
  private contextMenuToken = 0
  private onDocMouseDown(event: MouseEvent) {
    if (event.button !== 0) {
      if (this.contextMenuHold) this.cancelSelection()
      return
    }
    const target = event.target as HTMLElement | null
    if (this.crossKeepSelection(target)) return
    if (target && this.cb.getContainer()?.contains(target)) return
    this.pointerInEditor = false
    this.cancelSelection()
    // 页面级原生选区（焦点不在编辑器时 Cmd+A 选中整页等）与输入框外的选区：点任意空白一律清掉，
    // 避免「选中高亮点了空白还消不掉」
    const sel = window.getSelection()
    if (sel?.rangeCount && !sel.isCollapsed && !closestElement(target, 'input, textarea, select, [contenteditable="true"]')) {
      try { sel.removeAllRanges() } catch { try { sel.collapseToEnd() } catch { /* 忽略 */ } }
    }
  }
  private onDocTouch(event: TouchEvent) {
    const target = event.target as HTMLElement | null
    if (this.crossKeepSelection(target)) return
    if (target && this.cb.getContainer()?.contains(target)) return
    this.cancelSelection()
  }
  private onDocFocus(event: FocusEvent) {
    const target = event.target as HTMLElement | null
    if (this.crossKeepSelection(target)) return
    if (target && this.cb.getContainer()?.contains(target)) return
    this.cancelSelection()
  }
}

import { memo, useEffect, useMemo, useRef, useState, type ClipboardEvent as ReactClipboardEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import type { DocAttachment, DocBlock, BlockType, KnowledgeDoc } from '../../types'
import { escapeHtml, makeBlock } from '../../lib/blocks'
import { pasteLines, sliceAtCaret } from './blockEditing'
import {
  SelectionEngine,
  blockEditRoot, blockTextLength, crossBlockEls, rangeSegments,
  type DocPoint, type OrderedSpan, type SelectionSnapshot,
} from './selectionEngine'
import { normalizeFormulaText } from './formulaText'
import { htmlToPieces } from './clipboardBlocks'
import { recognizeImage } from '../../lib/ocr'
import { numberLabels, normalizeNumberLabel } from '../../lib/numberLabels'
import { formatBytes } from '../../lib/docFile'
import { uid } from '../../lib/utils'
import { Icon } from '../../components/ui'
import ImageLightbox from '../../components/ImageLightbox'
import SymbolPicker from '../../components/SymbolPicker'
import FileViewer from './FileViewer'

/** 空白块 / 文字后输入斜杠：菜单基础块集合不同 */
type SlashContext = 'empty' | 'text'
/** token：当前查询词（块内纯文本偏移），用于「继续输入非匹配字符即关闭」时精确剔除残留 */
type SlashState = { blockId: string; query: string; left: number; top: number; context: SlashContext; slashOffset: number; tokenStart: number; tokenEnd: number }
type MentionState = { blockId: string; query: string; left: number; top: number }
type ToolbarState = { blockId: string; left: number; top: number }
type SlashItem = { id: string; name: string; icon: string; hint: string; type: BlockType; contexts: SlashContext[] }

/** 插入后需要在下方补一个空文本块的基础块类型（这些块自身不可直接输入文字） */
const TEXT_AFTER_TYPES: BlockType[] = ['code', 'table', 'divider', 'image', 'video', 'docref']
/** 斜杠菜单里「就地转换当前块」的类型：正文、标题、列表、待办、引用。
 *  这些都只是格式变化，文字后输入时必须就地转换并完整保留原文，
 *  不能走「清空当前块再插新块」的分支（那会清空/截断/重复已有内容）。 */
const CONVERT_SLASH_TYPES: BlockType[] = ['text', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'number', 'bullet', 'todo', 'quote']

/** 图片说明区自动写入的文件名不应展示为正文文字；用户手写的说明不受影响 */
function isGeneratedImageCaption(text: string): boolean {
  return /^[0-9a-f]{12,}\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(text.trim())
    || /^[\w\u4e00-\u9fa5\-. ]+\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(text.trim())
}

/** 附件图标：按扩展名给出短标签与配色类 */
function attachmentIcon(name: string, type: string): { label: string; cls: string } {
  const ext = (name.split('.').pop() ?? '').toLowerCase()
  if (ext === 'pdf' || type === 'application/pdf') return { label: 'PDF', cls: 'pdf' }
  if (/ppt|key/.test(ext)) return { label: 'P', cls: 'ppt' }
  if (/doc|pages/.test(ext)) return { label: 'W', cls: 'doc' }
  if (/xls|csv|numbers/.test(ext)) return { label: 'X', cls: 'xls' }
  if (/png|jpe?g|gif|webp|svg|bmp/.test(ext) || type.startsWith('image/')) return { label: '▣', cls: 'img' }
  if (/txt|md|markdown|json|log/.test(ext) || type.startsWith('text/')) return { label: 'T', cls: 'text' }
  return { label: '📎', cls: 'file' }
}

/** 视频地址白名单：外链 / 本地 DataURL / 站内相对路径 */
function safeMediaUrl(url: string): string {
  const value = url.trim()
  return /^(https?:\/\/|data:video\/|\/|\.\/)/i.test(value) ? value : ''
}

/** 常见在线视频地址 → 可内嵌播放地址；其他地址交给 <video> 直接播放 */
function videoEmbedUrl(src: string): string | null {
  const url = src.trim()
  let match = /^https?:\/\/(?:www\.)?youtube\.com\/watch\?(?:.*&)?v=([^&#]+)/i.exec(url)
  if (match) return `https://www.youtube.com/embed/${encodeURIComponent(match[1])}`
  match = /^https?:\/\/youtu\.be\/([^?#]+)/i.exec(url)
  if (match) return `https://www.youtube.com/embed/${encodeURIComponent(match[1])}`
  match = /^https?:\/\/(?:www\.)?bilibili\.com\/video\/(BV[0-9A-Za-z]+)/i.exec(url)
  if (match) return `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(match[1])}&page=1&high_quality=1`
  return null
}

/** 本地视频以 Blob URL 播放：避免浏览器反复解码整段 base64 DataURL 造成卡顿 */
function dataVideoToBlobUrl(src: string): string {
  if (!/^data:video\//i.test(src)) return src
  try {
    const comma = src.indexOf(',')
    if (comma < 0) return src
    const meta = src.slice(0, comma)
    const payload = src.slice(comma + 1)
    const mime = /data:([^;,]+)/i.exec(meta)?.[1] || 'video/mp4'
    let bytes: Uint8Array
    if (/;base64/i.test(meta)) {
      const binary = atob(payload.replace(/\s/g, ''))
      bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
    } else {
      bytes = new TextEncoder().encode(decodeURIComponent(payload))
    }
    return URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type: mime }))
  } catch {
    return src
  }
}

/** 独立记忆化组件：编辑其他块时不会重建 <video>，播放进度不受影响 */
const VideoPlayer = memo(function VideoPlayer({ src }: { src: string }) {
  const [playable, setPlayable] = useState(src)
  useEffect(() => {
    const url = dataVideoToBlobUrl(src)
    setPlayable(url)
    return () => { if (url.startsWith('blob:')) URL.revokeObjectURL(url) }
  }, [src])
  return <video src={playable} controls playsInline preload="metadata" />
})

/**
 * 斜杠基础块清单（按场景区分）：
 * - 空白块：正文 + 一至六级标题 + 待办/无序/有序列表/引用/代码/表格/分割线 + 可插入项（超链接/图片/文档）
 * - 文字后：正文/标题（就地转换当前块）与可插入到文字之后的基础块（超链接/图片/文档）
 * 视频/附件仍可通过 Markdown 快捷输入使用；附件弹窗保留以兼容历史文档。
 */
const SLASH_ITEMS: SlashItem[] = [
  { id: 'text', name: '正文', icon: '¶', hint: 'text 正文 普通文本', type: 'text', contexts: ['empty', 'text'] },
  { id: 'h1', name: '一级标题', icon: 'H¹', hint: 'h1 一级标题', type: 'h1', contexts: ['empty', 'text'] },
  { id: 'h2', name: '二级标题', icon: 'H²', hint: 'h2 二级标题', type: 'h2', contexts: ['empty', 'text'] },
  { id: 'h3', name: '三级标题', icon: 'H³', hint: 'h3 三级标题', type: 'h3', contexts: ['empty', 'text'] },
  { id: 'h4', name: '四级标题', icon: 'H⁴', hint: 'h4 四级标题', type: 'h4', contexts: ['empty', 'text'] },
  { id: 'h5', name: '五级标题', icon: 'H⁵', hint: 'h5 五级标题', type: 'h5', contexts: ['empty', 'text'] },
  { id: 'h6', name: '六级标题', icon: 'H⁶', hint: 'h6 六级标题', type: 'h6', contexts: ['empty', 'text'] },
  { id: 'todo', name: '待办', icon: '☑', hint: 'todo 待办 任务', type: 'todo', contexts: ['empty'] },
  { id: 'bullet', name: '无序列表', icon: '•', hint: 'bullet 列表 无序', type: 'bullet', contexts: ['empty', 'text'] },
  { id: 'number', name: '有序列表', icon: '1.', hint: 'number 有序 列表 编号', type: 'number', contexts: ['empty', 'text'] },
  { id: 'quote', name: '引用', icon: '❝', hint: 'quote 引用', type: 'quote', contexts: ['empty'] },
  { id: 'code', name: '代码块', icon: '</>', hint: 'code 代码', type: 'code', contexts: ['empty'] },
  { id: 'link', name: '超链接', icon: '↗', hint: 'link 链接 超链接', type: 'link', contexts: ['empty', 'text'] },
  { id: 'image', name: '插入图片', icon: '▣', hint: 'image 图片', type: 'image', contexts: ['empty', 'text'] },
  { id: 'docref', name: '插入文档', icon: '📄', hint: 'doc 文档 引用', type: 'docref', contexts: ['empty', 'text'] },
  { id: 'table', name: '插入表格', icon: '▦', hint: 'table 表格', type: 'table', contexts: ['empty'] },
  { id: 'divider', name: '分割线', icon: '―', hint: 'divider 分割线', type: 'divider', contexts: ['empty'] },
]

const CODE_LANGUAGES = ['javascript', 'typescript', 'python', 'html', 'css', 'json', 'bash', 'java', 'go', 'sql']

/** 选中文字工具条的「文字字号 / 样式」下拉：点开列出正文与 1~6 级标题，每项按对应字号预览 */
const STYLE_OPTIONS: Array<{ type: BlockType; name: string; short: string; cls: string }> = [
  { type: 'text', name: '正文', short: '正文', cls: 'body' },
  { type: 'h1', name: '一级标题', short: '标题1', cls: 'h1' },
  { type: 'h2', name: '二级标题', short: '标题2', cls: 'h2' },
  { type: 'h3', name: '三级标题', short: '标题3', cls: 'h3' },
  { type: 'h4', name: '四级标题', short: '标题4', cls: 'h4' },
  { type: 'h5', name: '五级标题', short: '标题5', cls: 'h5' },
  { type: 'h6', name: '六级标题', short: '标题6', cls: 'h6' },
]

/** 颜色面板色板：参考 Obsidian 的 Text / Background Color 选择器，null 表示恢复默认（斜杠圆圈） */
const TEXT_COLOR_SWATCHES: Array<string | null> = [
  null, '#7f7f7f', '#b2b2b2', '#b5a33a', '#e69133',
  '#c678dd', '#e5c229', '#61afef', '#8b7ce0', '#e06c75',
]
const BG_COLOR_SWATCHES: Array<string | null> = [
  null, '#4f4f4f', '#494633', '#5a3d20', '#4a2b3c',
  '#5c4d1c', '#21483e', '#21445f', '#3a2d66', '#5d2f30',
  '#6b5a1d', '#216e63', '#1f6b9c', '#5b2ca8', '#a33a3a',
  '#495a49', '#235c5c', '#254e70', '#4a346a', '#6b3636',
]

/** 选区端点统一使用引擎的 DocPoint（块 id + 块内可见字符偏移） */
type CrossPoint = DocPoint

function getBlockEl(container: HTMLElement | null, id: string): HTMLElement | null {
  const host = container?.querySelector<HTMLElement>(`[data-block-id="${id}"]`)
  // 图片块的说明区也用 .kb-be-content 标记（kb-be-caption），这样斜杠/@ 等输入逻辑对所有块一致
  return host?.querySelector<HTMLElement>('.kb-be-content, .kb-be-caption') ?? null
}

/** 给正文里内嵌的 <img> 套上缩略图容器：点击看大图 + 悬浮删除 / 拖拽缩放。
 *  仅作用于渲染层 DOM，不直接写回 block.html；保存前由 cleanDecoratedHtml 剥掉控件。 */
function decorateInlineImages(root: HTMLElement, onChange?: () => void) {
  root.querySelectorAll<HTMLImageElement>('img').forEach((img) => {
    if (img.parentElement?.classList.contains('kb-inline-img')) return
    const wrap = document.createElement('span')
    wrap.className = 'kb-inline-img'
    wrap.contentEditable = 'false'
    wrap.tabIndex = 0
    const width = Math.max(10, Math.min(300, Number(img.dataset.w || 100)))
    wrap.dataset.w = String(width)
    img.style.width = `${width}%`
    img.removeAttribute('width')
    img.removeAttribute('height')
    img.parentNode?.insertBefore(wrap, img)
    wrap.append(img)

    // 选中图片后 Backspace / Delete 直接移除；contenteditable=false 的 span 本身可聚焦
    wrap.addEventListener('keydown', (event) => {
      if (event.key !== 'Backspace' && event.key !== 'Delete') return
      event.preventDefault()
      event.stopPropagation()
      wrap.remove()
      onChange?.()
    })

    // 控件只在图片真正加载成功后出现：破图 / 空 src 不再留下一个无效可点的 ×
    const attachControls = () => {
      if (wrap.classList.contains('kb-inline-img-broken') || wrap.querySelector('.kb-inline-img-bar')) return
      const bar = document.createElement('span')
      bar.className = 'kb-inline-img-bar'
      const remove = document.createElement('button')
      remove.type = 'button'
      remove.title = '删除图片'
      remove.textContent = '×'
      remove.addEventListener('pointerdown', (event) => event.stopPropagation())
      remove.addEventListener('click', (event) => {
        event.preventDefault()
        event.stopPropagation()
        wrap.remove()
        onChange?.()
      })
      bar.append(remove)

      const grip = document.createElement('span')
      grip.className = 'kb-inline-img-grip'
      grip.title = '拖拽缩放'
      grip.addEventListener('pointerdown', (event) => {
        event.preventDefault()
        event.stopPropagation()
        const startX = event.clientX
        const startW = Number(wrap.dataset.w || 100)
        const base = root.getBoundingClientRect().width || 600
        const move = (ev: PointerEvent) => {
          const next = Math.max(10, Math.min(300, startW + (ev.clientX - startX) / base * 100))
          wrap.dataset.w = String(Math.round(next))
          img.style.width = `${next}%`
        }
        const up = () => {
          window.removeEventListener('pointermove', move)
          window.removeEventListener('pointerup', up)
          onChange?.()
        }
        window.addEventListener('pointermove', move)
        window.addEventListener('pointerup', up)
      })

      wrap.append(bar, grip)
    }
    const markBroken = () => {
      wrap.classList.add('kb-inline-img-broken')
      wrap.querySelector('.kb-inline-img-bar')?.remove()
      wrap.querySelector('.kb-inline-img-grip')?.remove()
    }
    if (img.complete) {
      if (img.naturalWidth > 0) attachControls()
      else markBroken()
    } else {
      img.addEventListener('load', attachControls, { once: true })
      img.addEventListener('error', markBroken, { once: true })
    }
  })
}

/** 清除格式时必须保留的语义节点：链接 / 图片 / @提及 / 公式 / 内嵌图片装饰包装。
 *  它们承载功能而非纯样式，拆掉会丢链接、提及、公式与图片。 */
function isFormatKeepNode(el: HTMLElement): boolean {
  return el.tagName === 'A' || el.tagName === 'IMG'
    || el.classList.contains('kb-be-mention')
    || el.classList.contains('kb-be-formula')
    || el.classList.contains('kb-inline-img')
}

/** 把选区内的格式确定性剥离，统一回落到知识库默认字体与字号（.kb-be-editor 的 15px×scale + 继承字体）。
 *  不依赖 WebView 下时灵时不灵的 execCommand('removeFormat')，直接操作 DOM：
 *  - 纯格式/布局标签（b/i/u/font/div/p/section/h1.. 等）一律拆掉，只留文本与语义节点。
 *    富文本粘贴常见的 `<div style="font-size:24px">` 若只清样式不拆标签，字号仍残留且产生 \n\n 异常换行。
 *  - 语义节点保留结构与 class/data（href、docId、公式内容不丢），但清掉行内 style 覆盖，
 *    让字号/字体/颜色统一到默认；带 class 的 span 此前只被跳过，样式残留即源于此。
 *  - @提及/公式节点自带 CSS 字号（13px / 1.14em），只清 style 仍会与正文大小不一致，
 *    额外打上 kb-be-size-inherit 标记，由 CSS 让它们继承正文统一字号，功能与内容不变。
 *  - 快照遍历：拆掉父节点后子节点被提升，仍在快照里会被继续处理。 */
function stripInlineFormat(root: HTMLElement) {
  Array.from(root.querySelectorAll<HTMLElement>('*')).forEach((el) => {
    if (!root.contains(el)) return
    if (isFormatKeepNode(el)) {
      el.removeAttribute('style')
      // 富文本常带 size/face/color/align 等表现属性，一并清掉（链接 href、数据属性不动）
      ;['size', 'face', 'color', 'align', 'valign', 'bgcolor'].forEach((name) => el.removeAttribute(name))
      if (el.classList.contains('kb-be-mention') || el.classList.contains('kb-be-formula')) {
        el.classList.add('kb-be-size-inherit')
      }
      return
    }
    const parent = el.parentNode
    if (!parent) return
    while (el.firstChild) parent.insertBefore(el.firstChild, el)
    el.remove()
  })
}

/** 清除格式后把块内容根的表现样式归零：字号/字体/行距/字距/缩进全部继承编辑器默认值，
 *  仅保留 React 按块状态设置的 textAlign（对齐由 clearFormat 统一重置）。 */
function resetBlockTypography(root: HTMLElement) {
  root.style.removeProperty('font-size')
  root.style.removeProperty('font-family')
  root.style.removeProperty('font-weight')
  root.style.removeProperty('line-height')
  root.style.removeProperty('letter-spacing')
  root.style.removeProperty('text-indent')
  root.style.removeProperty('color')
  root.style.removeProperty('background-color')
}

/** 清除格式时一并还原为正文段落的块级类型：标题 / 有序列表 / 无序列表 / 引用 */
const CLEARABLE_BLOCK_TYPES = new Set<BlockType>(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'bullet', 'number', 'quote'])

/** 清掉被替换后残留的空 <a> 壳：删除/部分替换链接文字时 deleteContents 只删文字节点，
 *  原 <a> 元素会留下 href 有效但内容为空的壳，重载后变成看不见的死链。含图片的链接保留。 */
function removeEmptyAnchors(root: HTMLElement) {
  root.querySelectorAll('a').forEach((anchor) => {
    if (!(anchor.textContent ?? '').trim() && !anchor.querySelector('img, .kb-inline-img')) anchor.remove()
  })
}

/** 剪贴板图片转 DataURL：外链/blob 地址在保存重载后会失效，本地图片落盘才能稳定显示 */
function readImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

/** 保存前剥掉渲染层装饰，只保留带 data-w / 样式的 img，避免污染 Markdown 导出与再次载入 */
function cleanDecoratedHtml(root: HTMLElement): string {
  const clone = root.cloneNode(true) as HTMLElement
  removeEmptyAnchors(clone)
  clone.querySelectorAll('.kb-inline-img').forEach((wrap) => {
    const img = wrap.querySelector('img')
    if (!img) { wrap.remove(); return }
    const width = (wrap as HTMLElement).dataset.w || '100'
    img.setAttribute('data-w', width)
    img.setAttribute('style', `width:${width}%`)
    wrap.replaceWith(img)
  })
  return clone.innerHTML
}

function setCaret(el: HTMLElement, offset: number) {
  try {
    const range = document.createRange()
    const selection = window.getSelection()
    range.setStart(el, Math.min(offset, el.childNodes.length))
    range.collapse(true)
    selection?.removeAllRanges()
    selection?.addRange(range)
  } catch {
    // 忽略光标设置失败
  }
}

function textBeforeCaret(el: HTMLElement): string {
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) return ''
  const caret = selection.getRangeAt(0)
  const { startContainer, startOffset } = caret
  let out = ''
  let done = false
  /** 遍历：遇到光标容器就截断，遇到光标容器之外的文本节点整段累加 */
  const walk = (parent: Node) => {
    for (const node of Array.from(parent.childNodes)) {
      if (done) return
      if (node === startContainer) {
        if (node.nodeType === Node.TEXT_NODE) out += (node.textContent ?? '').slice(0, startOffset)
        else for (const child of Array.from(node.childNodes).slice(0, startOffset)) out += child.textContent ?? ''
        done = true
        return
      }
      if (node.nodeType === Node.TEXT_NODE) { out += node.textContent ?? ''; continue }
      if (node.contains(startContainer)) { walk(node); continue }
      out += node.textContent ?? ''
    }
  }
  walk(el)
  return out
}

/** 在元素内按「纯文本字符偏移」定位到具体 text node，供 Range 删除 @query 使用 */
function findTextPosition(root: HTMLElement, offset: number): { node: Node; offset: number } | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let remaining = offset
  let node: Node | null = null
  while ((node = walker.nextNode())) {
    const len = (node.textContent ?? '').length
    if (remaining <= len) return { node, offset: remaining }
    remaining -= len
  }
  return null
}

/** 按「纯文本偏移」设置光标（setCaret 用的是 childNodes 索引，多节点时会错位） */
function setCaretAtTextOffset(el: HTMLElement, offset: number) {
  const point = findTextPosition(el, offset)
  if (!point) { setCaret(el, el.childNodes.length); return }
  const range = document.createRange()
  range.setStart(point.node, point.offset)
  range.collapse(true)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

/** 计算 root 内指定文本位置对应的纯文本偏移 */
function textOffsetIn(root: HTMLElement, node: Node, offset: number): number {
  const range = document.createRange()
  range.selectNodeContents(root)
  try { range.setEnd(node, offset) } catch { return 0 }
  return range.toString().length
}

/** 偏移 → DOM 位置；空块或越界时退回到 root 末尾 */
function pointAtOffset(root: HTMLElement, offset: number): { node: Node; offset: number } {
  return findTextPosition(root, offset) ?? { node: root, offset: root.childNodes.length }
}

/** 按快照偏移在最新 DOM 上重建 Range；失败时用快照里保存的原始 Range 兜底 */
function rangeFromSnapshot(root: HTMLElement, snap: SelectionSnapshot): Range | null {
  if (root.isContentEditable) {
    const start = pointAtOffset(root, snap.start)
    const end = pointAtOffset(root, snap.end)
    try {
      const range = document.createRange()
      range.setStart(start.node, start.offset)
      range.setEnd(end.node, end.offset)
      return range
    } catch { /* 继续用原始 Range */ }
  }
  return snap.range
}

function caretRect(): { left: number; bottom: number } {
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) return { left: 240, bottom: 240 }
  const range = selection.getRangeAt(0).cloneRange()
  range.collapse(false)
  const rects = range.getClientRects()
  const rect = rects.length ? rects[0] : range.getBoundingClientRect()
  return { left: rect.left || 240, bottom: rect.bottom || rect.top + 24 }
}

function highlightCode(code: string, language: string): string {
  const prism = (window as unknown as { Prism?: { languages?: Record<string, unknown>; highlight: (text: string, grammar: unknown, lang: string) => string } }).Prism
  const grammar = prism?.languages?.[language]
  if (prism && grammar) {
    try { return prism.highlight(code, grammar, language) } catch { /* 回退纯文本 */ }
  }
  return escapeHtml(code)
}

function placeholderOf(type: BlockType): string {
  switch (type) {
    case 'h1': return '一级标题'
    case 'h2': return '二级标题'
    case 'h3': return '三级标题'
    case 'h4': return '四级标题'
    case 'h5': return '五级标题'
    case 'h6': return '六级标题'
    case 'todo': return '待办事项'
    case 'bullet': return '列表项'
    case 'number': return '列表项'
    case 'quote': return '引用内容'
    default: return '输入内容，或输入 / 唤出命令'
  }
}

/** 判断块是否「无内容」——用于空块 Backspace 删除 / 空格还原为文本块 */
function isBlockEmpty(block: DocBlock, el?: HTMLElement | null): boolean {
  switch (block.type) {
    case 'code': return !block.text?.trim()
    case 'table': return !(block.rows ?? []).some((row) => row.some((cell) => cell.trim()))
    case 'divider': return true
    case 'image': case 'video': return !block.src
    case 'link': return !block.href
    case 'docref': return !block.docId
    case 'quote': return !block.quoteTitle?.trim() && !(el?.innerText ?? block.text ?? '').trim()
    case 'attachment': return !(block.attachments ?? []).length && !(el?.innerText ?? block.text ?? '').trim()
    default: return !(el?.innerText ?? block.text ?? '').trim()
  }
}

/** 行内公式的轻量渲染：支持上下标、分数、根号与常见希腊字母/运算符 */
function formulaToHtml(input: string): string {
  let out = escapeHtml(input.trim())
  const symbols: Record<string, string> = {
    '\\alpha': 'α', '\\beta': 'β', '\\gamma': 'γ', '\\delta': 'δ', '\\theta': 'θ', '\\lambda': 'λ',
    '\\mu': 'μ', '\\sigma': 'σ', '\\phi': 'φ', '\\omega': 'ω', '\\pi': 'π',
    '\\times': '×', '\\div': '÷', '\\pm': '±', '\\le': '≤', '\\ge': '≥', '\\ne': '≠', '\\approx': '≈', '\\infty': '∞',
  }
  Object.entries(symbols).forEach(([key, value]) => { out = out.split(key).join(value) })
  out = out.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '<span class="kb-be-frac"><span>$1</span><span>$2</span></span>')
  out = out.replace(/\\sqrt\{([^{}]+)\}/g, '√<span class="kb-be-sqrt">$1</span>')
  out = out.replace(/\^\{([^{}]+)\}/g, '<sup>$1</sup>').replace(/\^([A-Za-z0-9])/g, '<sup>$1</sup>')
  out = out.replace(/_\{([^{}]+)\}/g, '<sub>$1</sub>').replace(/_([A-Za-z0-9])/g, '<sub>$1</sub>')
  return out
}

interface BlockItemProps {
  block: DocBlock
  total: number
  /** 连续有序列表中的显示序号（非 number 块为空串），由父级派生，不持久化 */
  numberLabel: string
  docs: KnowledgeDoc[]
  /** 可作为附件引用的文件类文档 */
  fileDocs: KnowledgeDoc[]
  slashActive: boolean
  /** 光标在标题段首或选中文字时显示轻量级别注释（H1~H6），只读不占排版 */
  showHeadingLevel: boolean
  /** 该块被用户主动关掉工具列表时已输入的查询词；继续在这串字后面打字就不再弹回 */
  slashDismissedQuery: string | null
  onSlashDismiss: (query: string) => void
  onUpdate: (patch: Partial<DocBlock>) => void
  onDelete: () => void
  /** 无内容时按空格：还原为普通文本块 */
  onRestoreToText: () => void
  /** 光标在列表项正文起点按退格：取消列表块类型但保留正文 */
  onExitList: () => void
  /** 块首退格 / 块尾删除：与相邻块合并，焦点落在两内容的交界处 */
  onMergeWithPrevious: () => void
  onMergeWithNext: () => void
  /** 纯文本粘贴（含多行）：交给父级按段落块插入，跨块选区粘贴也走同一条路径 */
  onPastePlainText: (text: string) => void
  /** 内部富文本 HTML 粘贴兜底：交给选区引擎按片段还原块类型与格式，成功返回 true */
  onPasteInternalHtml: (html: string) => boolean
  /** Ctrl/Cmd+Alt+↑/↓ 调整块顺序，替代悬浮拖拽手柄 */
  onMove: (delta: -1 | 1) => void
  onEnter: () => void
  onSlash: (state: SlashState | null) => void
  onNavigateDoc: (id: string) => void
  /** 斜杠插入附件后自动展开上传面板 */
  autoOpenAttach: boolean
  /** 附件块未添加任何文件即取消时，交回父级转为空文本块（清除残留的 /） */
  onCancelEmptyAttach: () => void
  /** 打开附件：交给父级在应用内阅读层展示 */
  onOpenFile: (att: DocAttachment) => void
  /** 查看大图：交给父级在灯箱层展示 */
  onOpenImage: (src: string, alt: string) => void
  /** @ 提及菜单状态 */
  onMention: (state: MentionState | null) => void
  mentionActive: boolean
  updateCell: (row: number, col: number, value: string) => void
  addRow: () => void
  addCol: () => void
}

/** 连续输入时 blocks 引用每次都变，但绝大多数块未改动。
 *  只比较数据与状态 props，忽略每次渲染新建的内联回调（它们只依赖 block.id 或稳定 ref/setter），
 *  使单次输入仅重渲染被修改的块，避免 O(N) 全量组件重渲染与 DOM diff。 */
function blockItemEqual(prev: BlockItemProps, next: BlockItemProps): boolean {
  return prev.block === next.block
    && prev.numberLabel === next.numberLabel
    && prev.total === next.total
    && prev.docs === next.docs
    && prev.fileDocs === next.fileDocs
    && prev.slashActive === next.slashActive
    && prev.showHeadingLevel === next.showHeadingLevel
    && prev.slashDismissedQuery === next.slashDismissedQuery
    && prev.mentionActive === next.mentionActive
    && prev.autoOpenAttach === next.autoOpenAttach
}

const BlockItem = memo(function BlockItem({
  block, total, numberLabel, docs, fileDocs, slashActive, showHeadingLevel, slashDismissedQuery, onSlashDismiss, onUpdate, onDelete, onRestoreToText, onExitList,
  onMergeWithPrevious, onMergeWithNext, onPastePlainText, onPasteInternalHtml, onMove, onEnter,
  onSlash, onNavigateDoc,
  autoOpenAttach, onCancelEmptyAttach, onOpenFile, onOpenImage, onMention, mentionActive, updateCell, addRow, addCol,
}: BlockItemProps) {
  const ref = useRef<HTMLDivElement>(null)
  const videoFrameRef = useRef<HTMLDivElement>(null)
  const imageStageRef = useRef<HTMLDivElement>(null)
  const imageRef = useRef<HTMLImageElement>(null)
  const pendingImageWidth = useRef(block.imgWidth ?? 100)
  const lastHtml = useRef(block.html)
  const lastType = useRef(block.type)
  const mounted = useRef(false)
  const isRich = !['code', 'table', 'divider', 'image', 'video', 'link', 'docref', 'attachment'].includes(block.type)

  const [attachOpen, setAttachOpen] = useState(false)
  const [attachTab, setAttachTab] = useState<'upload' | 'online' | 'reference'>('upload')
  const [attachError, setAttachError] = useState<string | null>(null)
  const [attachUrl, setAttachUrl] = useState('')
  const [attachLabel, setAttachLabel] = useState('')
  /** @引用项目文档：输入 @ 或标题片段过滤 docs + fileDocs */
  const [attachQuery, setAttachQuery] = useState('')
  const [attachMenu, setAttachMenu] = useState<{ id: string; left: number; top: number } | null>(null)
  /** 独立图片块：只有加载成功时才显示删除/缩放控件；失败时切回重试面板 */
  const [imageFailed, setImageFailed] = useState(false)
  const [imageLoaded, setImageLoaded] = useState(false)
  // 有序列表自定义序号：点击序号进入编辑；取消时跳过 onBlur 提交
  const [numberEditing, setNumberEditing] = useState(false)
  const [numberDraft, setNumberDraft] = useState('')
  const numberCancelRef = useRef(false)
  // 无序列表双击空格进二级：记录首次空格时刻；空块首次空格延迟还原为文本，给双击留窗口
  const lastSpaceAtRef = useRef(0)
  const spaceRestoreTimerRef = useRef<number | null>(null)
  useEffect(() => () => {
    if (spaceRestoreTimerRef.current !== null) window.clearTimeout(spaceRestoreTimerRef.current)
  }, [])

  const focusContentStart = () => {
    requestAnimationFrame(() => {
      const el = ref.current
      if (!el?.isContentEditable) return
      el.focus({ preventScroll: true })
      setCaretAtTextOffset(el, 0)
    })
  }

  const commitNumberLabel = () => {
    if (numberCancelRef.current) { numberCancelRef.current = false; setNumberEditing(false); return }
    const label = normalizeNumberLabel(numberDraft)
    const previous = normalizeNumberLabel(block.numberLabel ?? '')
    if (label !== previous) onUpdate({ numberLabel: label || undefined })
    setNumberEditing(false)
    focusContentStart()
  }

  const closeAttachPanel = () => {
    setAttachOpen(false)
    setAttachUrl('')
    setAttachLabel('')
    setAttachQuery('')
    // 未添加任何文件即取消 → 交回父级转为空文本块，连同触发的「/」一起清除
    if ((block.attachments ?? []).length === 0) onCancelEmptyAttach()
  }

  const addAttachments = (items: DocAttachment[]) => {
    if (!items.length) return
    // 只更新附件列表，保留块内已输入的说明文字（html/text）
    onUpdate({ attachments: [...(block.attachments ?? []), ...items] })
    setAttachError(null)
    setAttachUrl('')
    setAttachLabel('')
    setAttachQuery('')
    setAttachOpen(false)
  }

  /** 引用在线文档：不落盘文件，只保存可访问的链接；域名作为默认显示名称 */
  const addOnlineDoc = () => {
    const raw = attachUrl.trim()
    if (!raw) { setAttachError('请输入在线文档链接'); return }
    const url = /^(https?:\/\/|\/\/)/i.test(raw)
      ? (raw.startsWith('//') ? `https:${raw}` : raw)
      : `https://${raw}`
    let host = ''
    try { host = new URL(url).hostname } catch { setAttachError('链接格式不正确，请检查后重试'); return }
    addAttachments([{
      id: uid(),
      name: attachLabel.trim() || host || '在线文档',
      fileType: 'text/uri-list',
      fileData: '',
      size: 0,
      url,
    }])
  }

  /** @引用项目文件栏文档：可点击条目，点击时应用内跳转；docs + fileDocs 去重后按输入过滤 */
  const docRefCandidates = useMemo(() => {
    const all = [...docs, ...fileDocs].filter((d, i, arr) => arr.findIndex((x) => x.id === d.id) === i)
    const q = attachQuery.trim().replace(/^@/, '').toLowerCase()
    return (q ? all.filter((d) => (d.title || d.fileName || '').toLowerCase().includes(q)) : all).slice(0, 40)
  }, [docs, fileDocs, attachQuery])

  const addDocRef = (doc: KnowledgeDoc) => {
    addAttachments([{
      id: uid(),
      name: doc.title || doc.fileName || '无标题文档',
      fileType: doc.kind === 'file' ? (doc.fileType || 'application/octet-stream') : 'text/markdown',
      fileData: '',
      size: 0,
      docId: doc.id,
    }])
  }

  const readFiles = (files: FileList | null) => {
    if (!files || !files.length) return
    const accepted: File[] = []
    for (let i = 0; i < files.length; i += 1) accepted.push(files[i])
    if (!accepted.length) return
    let remaining = accepted.length
    const results: DocAttachment[] = []
    accepted.forEach((file) => {
      const reader = new FileReader()
      reader.onerror = () => { remaining -= 1; if (remaining === 0 && results.length) addAttachments(results) }
      reader.onload = () => {
        results.push({ id: uid(), name: file.name, fileType: file.type || 'application/octet-stream', fileData: String(reader.result), size: file.size })
        remaining -= 1
        if (remaining === 0) addAttachments(results)
      }
      reader.readAsDataURL(file)
    })
    setAttachOpen(false)
  }

  const removeAttachment = (id: string) => {
    const next = (block.attachments ?? []).filter((item) => item.id !== id)
    // 保留说明文字，仅更新附件列表
    onUpdate({ attachments: next })
    setAttachMenu(null)
  }

  const onAttachContext = (event: ReactMouseEvent, id: string) => {
    event.preventDefault()
    setAttachMenu({ id, left: Math.min(event.clientX, window.innerWidth - 130), top: Math.min(event.clientY, window.innerHeight - 90) })
  }

  useEffect(() => {
    if (!attachMenu) return
    const close = () => setAttachMenu(null)
    const onKey = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') close() }
    window.addEventListener('click', close)
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('click', close); window.removeEventListener('keydown', onKey) }
  }, [attachMenu])

  useEffect(() => {
    if (!attachOpen) return
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return
      closeAttachPanel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [attachOpen])

  // 斜杠插入附件后自动展开面板（面板就出现在原「/」位置）
  useEffect(() => {
    if (autoOpenAttach && block.type === 'attachment') {
      setAttachTab('upload')
      setAttachError(null)
      setAttachOpen(true)
    }
  }, [autoOpenAttach, block.type])

  /** 图片删除/缩放后把渲染层改动写回块数据；控件由 cleanDecoratedHtml 在保存前剥掉 */
  const commitImageEdit = () => {
    const el = ref.current
    if (!el) return
    const html = cleanDecoratedHtml(el)
    lastHtml.current = html
    onUpdate({ html, text: (el.innerText ?? '').replace(/\n$/, '') })
  }

  /** 独立图片块拖拽缩放：拖动期间只改 DOM 样式，抬手再提交一次 imgWidth */
  const startImageResize = (event: ReactPointerEvent<HTMLSpanElement>) => {
    event.preventDefault()
    event.stopPropagation()
    const startX = event.clientX
    const startW = Math.max(10, Math.min(300, block.imgWidth ?? 100))
    const base = (event.currentTarget.closest('.kb-be-main') as HTMLElement | null)?.getBoundingClientRect().width || 600
    pendingImageWidth.current = startW
    const move = (ev: PointerEvent) => {
      const next = Math.max(10, Math.min(300, startW + (ev.clientX - startX) / base * 100))
      pendingImageWidth.current = next
      if (imageStageRef.current) imageStageRef.current.style.width = `${next}%`
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      const next = Math.round(pendingImageWidth.current)
      if (next !== (block.imgWidth ?? 100)) onUpdate({ imgWidth: next })
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  useEffect(() => { setImageFailed(false); setImageLoaded(false) }, [block.src])

  // 缓存图片可能在 React 挂载前就完成加载，load 事件会漏掉；挂载后补查一次 complete
  useEffect(() => {
    if (block.type !== 'image' || !block.src) return
    const img = imageRef.current
    if (!img?.complete) return
    if (img.naturalWidth > 0) setImageLoaded(true)
    else setImageFailed(true)
  }, [block.type, block.src, imageFailed])

  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (block.type === 'image') {
      // 图片说明区由 block.text 驱动；历史自动文件名说明不渲染，正在输入时不覆盖 DOM，避免光标丢失
      const captionText = isGeneratedImageCaption(block.text ?? '') ? '' : (block.text ?? '')
      if (!mounted.current || (document.activeElement !== el && el.innerText !== captionText)) {
        el.innerHTML = escapeHtml(captionText)
        mounted.current = true
      }
      lastHtml.current = block.html
      lastType.current = block.type
      return
    }
    // 类型切换（如附件取消后回到文本块、引用卡片 ↔ 正文）会重建 contentEditable 节点，
    // 必须强制同步 DOM，即使 block.html 未变，否则新节点为空导致内容丢失。
    if (!mounted.current || block.html !== lastHtml.current || block.type !== lastType.current) {
      el.innerHTML = block.html
      lastHtml.current = block.html
      lastType.current = block.type
      mounted.current = true
    }
    // 正文内嵌图片统一加缩略图/缩放/大图控件（渲染层，不写回数据）
    decorateInlineImages(el, commitImageEdit)
  }, [block.html, block.type, block.text])

  /** 所有可编辑区（正文块 + 图片说明区）共用的输入处理 */
  const processInput = (el: HTMLElement) => {
    const text = el.innerText.replace(/\n$/, '')
    const rules: Array<[RegExp, BlockType]> = [
      [/^#\s+(.*)$/, 'h1'],
      [/^##\s+(.*)$/, 'h2'],
      [/^###\s+(.*)$/, 'h3'],
      [/^####\s+(.*)$/, 'h4'],
      [/^#####\s+(.*)$/, 'h5'],
      [/^######\s+(.*)$/, 'h6'],
      [/^-\s+(.*)$/, 'bullet'],
      [/^\d+\.\s+(.*)$/, 'number'],
      [/^\[\]\s*(.*)$/, 'todo'],
      [/^```$/, 'code'],
    ]
    // 附件说明与图片说明不参与 markdown 快捷转换（否则输入「# 」会误转块类型、丢失内容）
    if (block.type !== 'attachment' && block.type !== 'image') {
      for (const [pattern, type] of rules) {
        const match = pattern.exec(text)
        if (!match) continue
        const rest = match[1] ?? ''
        el.innerHTML = escapeHtml(rest)
        lastHtml.current = el.innerHTML
        const patch: Partial<DocBlock> = { type, html: el.innerHTML, text: rest }
        if (type === 'todo') patch.checked = false
        if (type === 'code') patch.language = 'javascript'
        // 直接输入「5. 内容」时保留用户写的数字作为自定义编号
        if (type === 'number') {
          const typed = /^(\d{1,4})\./.exec(text)?.[1]
          if (typed) patch.numberLabel = typed
        }
        onUpdate(patch)
        setCaret(el, 0)
        onSlash(null)
        return
      }
    }
    const html = block.type === 'image' ? block.html : cleanDecoratedHtml(el)
    lastHtml.current = html
    if (block.type === 'image') onUpdate({ text })
    else onUpdate({ html, text })

    const before = textBeforeCaret(el)
    const slashIdx = before.lastIndexOf('/')
    const slashTail = slashIdx >= 0 ? before.slice(slashIdx + 1) : ''
    const prevChar = slashIdx > 0 ? before[slashIdx - 1] : ''
    // 任意位置输入 / 都可弹工具列表（行首 → 转换当前块；文字后 → 就地转换或在下方插块）。
    // 只跳过 URL 里的 // 与协议头 ://，以及 / 后已有空格/换行（不是在输入查询词）。
    // 弹出后继续输入非匹配字符即视为打字，自动关窗并保持光标不动。
    const slashActiveHere = slashIdx >= 0 && !/[\s/]/.test(slashTail) && prevChar !== '/' && prevChar !== ':'
    if (slashActiveHere) {
      const query = slashTail.toLowerCase()
      // 上下文判定必须看「整块去掉 /query 后是否还有文字」，不能只看斜杠前的前缀：
      // 选中文字后直接输入「/」会先替换掉选区，斜杠前为空但块内其余文字仍在，
      // 若据此判为 empty 会在选工具时走 el.innerHTML='' 清空整块（内容丢失根因）。
      const blockText = (el?.innerText ?? before).replace(/\n$/, '')
      const withoutToken = (blockText.slice(0, slashIdx) + blockText.slice(slashIdx + 1 + slashTail.length)).trim()
      const slashContext: SlashContext = withoutToken ? 'text' : (before.slice(0, slashIdx).trim() ? 'text' : 'empty')
      const candidates = SLASH_ITEMS.filter((item) => item.contexts.includes(slashContext))
      // 「是否仍在选工具」只按 id/name 判定：hint 里的 h1~h6 会让 24/7、3/4 中的数字
      // 被误当成筛选词（h4 hint 含 4），菜单就不关了。hint 仍可用于菜单内部展示。
      const matched = !query || candidates.some((item) =>
        item.id.startsWith(query) || item.name.toLowerCase().includes(query))
      // 同一处「/查询词」已被用户主动关掉（长度 ≥ 关窗时的长度）→ 他在接着打字而不是选工具，不再弹回。
      // 长度变短（删字/清空重来）即解除抑制，后续正常使用不受影响。
      // 关窗时查询词为空串 ⇒ 无有效抑制点（空串前缀匹配恒真，会永久封死菜单），不抑制。
      const stillTypingAway = Boolean(slashDismissedQuery) && query.startsWith(slashDismissedQuery as string)
      if (!matched || stillTypingAway) {
        // 用户已在打字而非选工具：只关窗，绝不挪光标（挪了会把刚输入的字符挤到「/」后面）
        // 记下当前 query 作为新抑制点：Esc 后继续输入匹配词时也必须持续抑制，
        // 否则第二个字符不再以旧抑制点为前缀，菜单又会弹回来。
        // 用户删字让 query 变短时 startsWith 自然失效，抑制点随即解除。
        onSlashDismiss(query)
        onSlash(null)
        onMention(null)
        return
      }
      const rect = caretRect()
      onSlash({
        blockId: block.id,
        query,
        left: Math.max(12, Math.min(rect.left, window.innerWidth - 320)),
        top: Math.max(12, Math.min(rect.bottom + 6, window.innerHeight - 380)),
        context: slashContext,
        slashOffset: slashIdx,
        tokenStart: slashIdx + 1,
        tokenEnd: slashIdx + 1 + slashTail.length,
      })
      onMention(null)
    } else {
      // 斜杠被删掉或整块清空 ⇒ 上一次 Esc/点空白记下的抑制点失效，
      // 用户重新输入 /query 是新的选工具意图，不该被旧查询词压住。
      if (slashIdx < 0) onSlashDismiss('')
      onSlash(null)
      const mentionMatch = /(?:^|\s)@([^\s@]*)$/.exec(before)
      if (mentionMatch) {
        const rect = caretRect()
        onMention({
          blockId: block.id,
          query: mentionMatch[1].toLowerCase(),
          left: Math.max(12, Math.min(rect.left, window.innerWidth - 320)),
          top: Math.max(12, Math.min(rect.bottom + 6, window.innerHeight - 380)),
        })
      } else {
        onMention(null)
      }
    }
  }

  const handleInput = () => {
    if (ref.current) processInput(ref.current)
  }

  /** 粘贴分流：图片转 DataURL；多行纯文本按段落块插入；富文本与单行文本交给浏览器原生 */
  const handlePaste = (event: ReactClipboardEvent<HTMLDivElement>) => {
    const files = Array.from(event.clipboardData?.items ?? [])
      .filter((item) => item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter((file): file is File => Boolean(file))
    if (!files.length) {
      const plain = event.clipboardData?.getData('text/plain') ?? ''
      const html = event.clipboardData?.getData('text/html') ?? ''
      // 带真实标签的富文本（Word / 网页 / 编辑器内部复制）保留浏览器默认行为；
      // 纯文本多行则拆成独立段落块——否则 n 行文字挤在一个 contenteditable 里，
      // 后续无法单独删除/排序某一行，看起来像「粘贴失灵」。
      // 内部跨段复制带 data-kb-cross 标记：绝不走纯文本拆块（会丢标题/加粗/列表/缩进）。
      // 引擎已处理时不会到这里；这里只做兜底：按 HTML 片段还原富文本块，解析不出则交回浏览器默认粘贴。
      const internalCross = /data-kb-cross/.test(html)
      if (internalCross) {
        if (onPasteInternalHtml(html)) event.preventDefault()
        return
      }
      const hasRichHtml = /<\s*[a-z][\s\S]*>/i.test(html)
      // 图片说明 / 附件说明是单行元数据，多行粘贴不该把正文拆出新的段落块
      const canSplit = block.type !== 'image' && block.type !== 'attachment'
      if (canSplit && !hasRichHtml && pasteLines(plain).length > 1) {
        event.preventDefault()
        onPastePlainText(plain)
      }
      return
    }
    event.preventDefault()
    const el = ref.current
    if (!el) return
    const selection = window.getSelection()
    const range = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null
    void Promise.all(files.map(readImageFile)).then((urls) => {
      const holder = document.createElement('div')
      holder.innerHTML = urls.map((url) => `<img src="${url}" alt="图片" data-w="100" style="width:100%">`).join('')
      const nodes = Array.from(holder.childNodes)
      const fragment = document.createDocumentFragment()
      nodes.forEach((node) => fragment.append(node))
      if (range) {
        range.deleteContents()
        range.insertNode(fragment)
        const last = nodes[nodes.length - 1]
        const caret = document.createRange()
        if (last) caret.setStartAfter(last)
        else caret.setStart(range.startContainer, range.startOffset)
        caret.collapse(true)
        selection?.removeAllRanges()
        selection?.addRange(caret)
      } else {
        el.append(fragment)
      }
      processInput(el)
    }).catch(() => { /* 读取失败时保留浏览器默认粘贴内容 */ })
  }

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (slashActive || mentionActive) return
    // 中文等输入法组合输入期间不劫持按键：回车选字、空格选字不应触发新建块/退出列表
    if (event.nativeEvent.isComposing) return
    // 选中文字后按「/」：浏览器默认会用 / 替换整个选区，把原文吞掉（格式切换丢内容根因之一）。
    // 拦截：先把光标折叠到选区末尾再插入 /，原文完整保留，同时照常弹出工具列表。
    if (event.key === '/' && isRich) {
      const el = ref.current
      const selection = window.getSelection()
      if (el?.isContentEditable && selection && !selection.isCollapsed && selection.rangeCount
        && selection.anchorNode && el.contains(selection.anchorNode)
        && selection.focusNode && el.contains(selection.focusNode)) {
        event.preventDefault()
        const range = selection.getRangeAt(0)
        range.collapse(false)
        selection.removeAllRanges()
        selection.addRange(range)
        document.execCommand('insertText', false, '/')
        return
      }
    }
    // 特殊块把事件挂在块容器上；若焦点在表格单元格/代码框内部，不劫持其输入
    const onWrapper = (event.currentTarget as HTMLElement).classList.contains('kb-be-block')
    const deleteKey = event.key === 'Backspace' || event.key === 'Delete'
    if (onWrapper && event.target !== event.currentTarget) {
      const target = event.target as HTMLElement
      // 代码块内容清空后再按退格可删除整块；有内容时保持在 textarea 内正常编辑
      if (block.type === 'code' && target instanceof HTMLTextAreaElement && event.key === 'Backspace' && !block.text?.trim()) {
        event.preventDefault(); event.stopPropagation(); onDelete(); return
      }
      // 文档引用的 select / 打开按钮拿到焦点时，删除键应删除整个引用块
      if (block.type === 'docref' && (target instanceof HTMLSelectElement || target instanceof HTMLButtonElement) && deleteKey) {
        event.preventDefault(); event.stopPropagation(); onDelete(); return
      }
      // 图片本身被选中（含点击后关闭大图）时，删除键移除该图片
      if (block.type === 'image' && target instanceof HTMLImageElement && deleteKey) {
        event.preventDefault(); event.stopPropagation(); onDelete(); return
      }
      return
    }
    // 块容器获得焦点时，无论特殊块是否已有内容都可以删除（此前只对空块生效）
    if (onWrapper && !isRich && deleteKey && total > 1) {
      event.preventDefault()
      event.stopPropagation()
      onDelete()
      return
    }
    // 无悬浮块控件后，用不占用打字键位的快捷键保留排序与删除能力。
    if (event.altKey && (event.metaKey || event.ctrlKey) && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault()
      event.stopPropagation()
      onMove(event.key === 'ArrowUp' ? -1 : 1)
      return
    }
    if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key === 'Backspace') {
      event.preventDefault()
      event.stopPropagation()
      onDelete()
      return
    }
    // 光标位于列表正文起点（视觉上紧跟序号）时按退格：取消列表块类型，正文原样保留。
    // 序号不在 contentEditable 内，浏览器默认行为在这里无字符可删，需要显式接管。
    if (event.key === 'Backspace' && ['number', 'bullet', 'todo'].includes(block.type)) {
      const el = ref.current
      const selection = window.getSelection()
      if (el?.isContentEditable && selection?.isCollapsed && selection.anchorNode && el.contains(selection.anchorNode)
        && textOffsetIn(el, selection.anchorNode, selection.anchorOffset) === 0) {
        event.preventDefault()
        onExitList()
        return
      }
    }
    // 块首退格 / 块尾删除：每个块是独立 editing host，浏览器原生在这里「什么也不做」。
    // 与相邻块合并是用户最直觉的预期（Notion / Word 一致）。空块由下面的分支处理，不在此接管。
    if ((event.key === 'Backspace' || event.key === 'Delete') && !event.shiftKey && !event.metaKey && !event.ctrlKey) {
      const el = ref.current
      const selection = window.getSelection()
      if (el?.isContentEditable && selection?.isCollapsed && selection.anchorNode && el.contains(selection.anchorNode)) {
        const slice = sliceAtCaret(el)
        if (slice && slice.atStart !== slice.atEnd) {
          if (event.key === 'Backspace' && slice.atStart) { event.preventDefault(); onMergeWithPrevious(); return }
          if (event.key === 'Delete' && slice.atEnd) { event.preventDefault(); onMergeWithNext(); return }
        }
      }
    }
    // 无序列表二级缩进：Tab 从二级返回一级（仅拦截二级，不影响其它块的 Tab 行为）
    if (event.key === 'Tab' && block.type === 'bullet' && (block.indent ?? 0) > 0) {
      event.preventDefault()
      event.stopPropagation()
      lastSpaceAtRef.current = 0
      onUpdate({ indent: 0 })
      return
    }
    const empty = isBlockEmpty(block, ref.current)
    // 一级无序列表双击空格进入二级：
    // 空块首次空格延迟还原为文本，给第二次空格留窗口；非空块首次空格正常输入，第二次撤销该空格
    if (block.type === 'bullet' && !(block.indent ?? 0) && event.key === ' '
      && !event.metaKey && !event.ctrlKey && !event.altKey && !event.repeat) {
      const now = Date.now()
      if (now - lastSpaceAtRef.current <= 360) {
        event.preventDefault()
        event.stopPropagation()
        lastSpaceAtRef.current = 0
        if (spaceRestoreTimerRef.current !== null) {
          window.clearTimeout(spaceRestoreTimerRef.current)
          spaceRestoreTimerRef.current = null
        } else if (!empty) {
          document.execCommand('delete')
        }
        onUpdate({ indent: 1 })
        return
      }
      lastSpaceAtRef.current = now
      if (empty && total > 1 && spaceRestoreTimerRef.current === null) {
        event.preventDefault()
        event.stopPropagation()
        spaceRestoreTimerRef.current = window.setTimeout(() => {
          spaceRestoreTimerRef.current = null
          onRestoreToText()
        }, 360)
        return
      }
    }
    // 空块：Backspace 删除；空格还原为普通文本块（已有附件的附件块保留）
    if (empty && total > 1) {
      if (event.key === 'Backspace') {
        event.preventDefault()
        onDelete()
        return
      }
      if (event.key === ' ' && block.type !== 'text' && !(block.type === 'attachment' && (block.attachments ?? []).length)) {
        event.preventDefault()
        onRestoreToText()
        return
      }
    }
    // 附件块内文字正常编辑：Enter 换行，允许通过「/」「@」唤出命令
    if (block.type === 'attachment') return
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      onEnter()
    }
  }

  const renderSpecial = () => {
    if (block.type === 'code') {
      const language = block.language ?? 'javascript'
      return (
        <div className="kb-be-code-block">
          <div className="kb-be-code-head">
            <select className="kb-be-code-lang" value={language} onChange={(e) => onUpdate({ language: e.target.value })}>
              {CODE_LANGUAGES.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
            <span className="kb-be-code-hint">语法高亮由 Prism 提供</span>
            <button type="button" className="kb-be-special-delete" title="删除代码块" onClick={onDelete}>×</button>
          </div>
          <textarea className="kb-be-code-input" value={block.text} spellCheck={false}
            onChange={(e) => onUpdate({ text: e.target.value, html: '' })}
            placeholder="输入代码…" />
          <pre className="kb-be-code-preview"><code className={`language-${language}`}
            dangerouslySetInnerHTML={{ __html: highlightCode(block.text, language) }} /></pre>
        </div>
      )
    }
    if (block.type === 'table') {
      return (
        <div className="kb-be-table-block">
          <table>
            <tbody>
              {(block.rows ?? []).map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, colIndex) => (
                    <td key={colIndex} contentEditable suppressContentEditableWarning
                      onBlur={(e) => updateCell(rowIndex, colIndex, e.currentTarget.innerText)}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="kb-be-table-ops"><button onClick={addRow}>+ 行</button><button onClick={addCol}>+ 列</button></div>
        </div>
      )
    }
    if (block.type === 'divider') return <hr className="kb-be-divider" />
    if (block.type === 'image') {
      const src = block.src ?? ''
      // 历史数据里自动写入的文件名说明不再展示；用户手写的说明保留
      const caption = isGeneratedImageCaption(block.text ?? '') ? '' : (block.text ?? '')
      const alt = caption || '图片'
      const width = Math.max(10, Math.min(300, block.imgWidth ?? 100))
      const retryPanel = (
        <div className="kb-be-media-empty">
          {imageFailed && <span className="kb-be-image-error">图片加载失败，请填写有效地址或重新选择本地图片</span>}
          <input className="kb-be-input" placeholder="粘贴图片 URL" defaultValue={imageFailed ? src : ''} onKeyDown={(e) => {
            if (e.key === 'Enter' && e.currentTarget.value.trim()) onUpdate({ src: e.currentTarget.value.trim() })
          }} />
          <label className="kb-be-file-btn">或选择本地图片
            <input type="file" accept="image/*" hidden onChange={(e) => {
              const file = e.target.files?.[0]
              if (!file) return
              const reader = new FileReader()
              reader.onload = () => onUpdate({ src: String(reader.result), text: '' })
              reader.readAsDataURL(file)
            }} />
          </label>
        </div>
      )
      return src && !imageFailed ? (
        <figure className="kb-be-media kb-be-image">
          <div className="kb-be-image-stage" ref={imageStageRef} style={{ width: `${width}%` }}>
            {/* 删除/缩放控件只在图片确实加载出来后出现，破图不再有无效的 × */}
            {imageLoaded && (
              <div className="kb-be-image-tools">
                <button type="button" title="删除图片" onClick={() => onDelete()}>×</button>
              </div>
            )}
            <img ref={imageRef} src={src} alt={alt} title="点击查看大图" tabIndex={0}
              onLoad={() => setImageLoaded(true)} onError={() => setImageFailed(true)}
              onMouseDown={(e) => e.currentTarget.focus({ preventScroll: true })}
              onClick={() => onOpenImage(src, alt)} />
            {imageLoaded && <span className="kb-be-image-grip" title="拖拽缩放" onPointerDown={startImageResize} />}
          </div>
          {/* 图片说明区纳入统一输入链路：不自动填文件名，输入 / 仍可唤出斜杠菜单 */}
          <div ref={ref} className="kb-be-content kb-be-caption" contentEditable suppressContentEditableWarning
            spellCheck={false} data-placeholder=""
            onInput={handleInput} onPaste={handlePaste} onKeyDown={handleKeyDown} />
        </figure>
      ) : retryPanel
    }
    if (block.type === 'video') {
      const src = block.src ?? ''
      const embed = videoEmbedUrl(src)
      const playable = safeMediaUrl(src)
      return src ? (
        <figure className="kb-be-media kb-be-video">
          <div className="kb-be-video-frame" ref={videoFrameRef}>
            {embed ? (
              <iframe src={embed} title={block.text || '在线视频'} allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowFullScreen />
            ) : playable ? (
              <VideoPlayer src={playable} />
            ) : (
              <div className="kb-be-video-invalid">视频地址无效，请重新粘贴或选择本地视频</div>
            )}
          </div>
          <div className="kb-be-video-tools">
            <button onClick={() => { if (videoFrameRef.current?.requestFullscreen) void videoFrameRef.current.requestFullscreen() }}>全屏播放</button>
            <span>{block.text || '视频'}</span>
            {(embed || playable) && <a href={embed || playable} target="_blank" rel="noreferrer">新窗口打开</a>}
          </div>
          <figcaption contentEditable suppressContentEditableWarning
            onBlur={(e) => onUpdate({ text: e.currentTarget.innerText })}>{block.text}</figcaption>
        </figure>
      ) : (
        <div className="kb-be-media-empty">
          <input className="kb-be-input" placeholder="粘贴视频 URL（mp4 / YouTube / B站）" onKeyDown={(e) => {
            if (e.key === 'Enter' && e.currentTarget.value.trim()) onUpdate({ src: e.currentTarget.value.trim(), text: '视频' })
          }} />
          <label className="kb-be-file-btn">或选择本地视频
            <input type="file" accept="video/*" hidden onChange={(e) => {
              const file = e.target.files?.[0]
              if (!file) return
              const reader = new FileReader()
              reader.onload = () => onUpdate({ src: String(reader.result), text: file.name })
              reader.readAsDataURL(file)
            }} />
          </label>
        </div>
      )
    }
    if (block.type === 'attachment') {
      const attachments = block.attachments ?? []
      return (
        <div className="kb-be-attach-block">
          {attachments.length > 0 && (
            <div className="kb-be-attach-list">
              {attachments.map((att) => {
                const icon = attachmentIcon(att.name, att.fileType)
                return (
                  <div key={att.id} className="kb-be-attach-item" onContextMenu={(e) => onAttachContext(e, att.id)}>
                    <span className={`kb-be-attach-icon ${att.docId ? '' : att.url ? 'link' : icon.cls}`}>{att.docId ? '📄' : att.url ? '↗' : icon.label}</span>
                    {/* 项目文档应用内跳转；在线文档新标签；本地文件应用内阅读。右键仍可删除 */}
                    <span className="kb-be-attach-name" title={att.docId ? `打开文档：${att.name}` : att.url ? `打开在线文档：${att.url}` : `在线阅读：${att.name}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        if (att.docId) onNavigateDoc(att.docId)
                        else if (att.url) window.open(att.url, '_blank', 'noopener,noreferrer')
                        else onOpenFile(att)
                      }}>{att.name}</span>
                    <span className="kb-be-attach-size">{att.docId ? '项目文档' : att.url ? '在线文档' : (formatBytes(att.fileData) || `${Math.round(att.size / 1024)} KB`)}</span>
                  </div>
                )
              })}
            </div>
          )}
          {/* 附件说明文字：与文件共存的可编辑区，支持选中文字呼出格式工具栏 */}
          <div
            ref={ref}
            className="kb-be-content kb-be-content-attachment"
            style={block.align ? { textAlign: block.align } : undefined}
            contentEditable
            suppressContentEditableWarning
            spellCheck={false}
            data-placeholder={attachments.length ? '输入说明文字，选中可设置格式…' : placeholderOf(block.type)}
            onInput={handleInput}
            onPaste={handlePaste}
            onKeyDown={handleKeyDown}
          />
          {/* 空块与已有附件都可继续添加；空块取消时由 closeAttachPanel 交回父级转文本 */}
          <button className="kb-be-attach-add" onClick={() => {
            if (attachOpen) closeAttachPanel()
            else { setAttachTab('upload'); setAttachError(null); setAttachQuery(''); setAttachOpen(true) }
          }}>
            ＋ 添加文件
          </button>

          {attachOpen && (
            <div className="kb-be-attach-modal" onMouseDown={(e) => { if (e.target === e.currentTarget) closeAttachPanel() }}>
              <div className="kb-be-attach-dialog" onClick={(e) => e.stopPropagation()}>
                <div className="kb-be-attach-tabs">
                  <button className={attachTab === 'upload' ? 'active' : ''} onClick={() => { setAttachTab('upload'); setAttachError(null) }}>本地文件</button>
                  <button className={attachTab === 'online' ? 'active' : ''} onClick={() => { setAttachTab('online'); setAttachError(null) }}>在线文件</button>
                  <button className={attachTab === 'reference' ? 'active' : ''} onClick={() => { setAttachTab('reference'); setAttachError(null) }}>@引用文档</button>
                  <button className="kb-be-attach-close" title="关闭" onClick={closeAttachPanel}><Icon name="x" size={14} /></button>
                </div>
                {attachTab === 'upload' && (
                  <div className="kb-be-attach-pane">
                    <p className="kb-be-attach-hint">本地文件直接保存在当前文档中，可一次选择多个文件</p>
                    <label className="kb-be-attach-choose">选择文件(支持多选)
                      <input type="file" multiple hidden onChange={(e) => readFiles(e.target.files)} />
                    </label>
                    {attachError && <p className="kb-be-attach-error">{attachError}</p>}
                  </div>
                )}
                {attachTab === 'online' && (
                  <div className="kb-be-attach-pane">
                    <p className="kb-be-attach-hint">粘贴在线文档链接，点击后在新标签打开</p>
                    <input className="kb-be-attach-input" placeholder="https://docs.qq.com/doc/..." value={attachUrl}
                      onChange={(e) => { setAttachUrl(e.target.value); setAttachError(null) }}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addOnlineDoc() } }} />
                    <input className="kb-be-attach-input" placeholder="显示名称（可选）" value={attachLabel}
                      onChange={(e) => setAttachLabel(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addOnlineDoc() } }} />
                    <button className="kb-be-attach-insert" onClick={addOnlineDoc}>插入在线文档</button>
                    {attachError && <p className="kb-be-attach-error">{attachError}</p>}
                  </div>
                )}
                {attachTab === 'reference' && (
                  <div className="kb-be-attach-pane">
                    <p className="kb-be-attach-hint">输入 @ 或文档名搜索项目文件栏，点击即在正文插入可打开的引用</p>
                    <input className="kb-be-attach-input" autoFocus placeholder="@ 搜索文档或文件…" value={attachQuery}
                      onChange={(e) => { setAttachQuery(e.target.value); setAttachError(null) }}
                      onKeyDown={(e) => { if (e.key === 'Enter' && docRefCandidates[0]) { e.preventDefault(); addDocRef(docRefCandidates[0]) } }} />
                    <div className="kb-be-attach-refs">
                      {docRefCandidates.length === 0
                        ? <div className="kb-be-attach-empty">没有匹配的文档</div>
                        : docRefCandidates.map((doc) => {
                          const icon = doc.kind === 'file' ? attachmentIcon(doc.fileName ?? '', doc.fileType ?? '') : { label: '📄', cls: 'file' }
                          return (
                            <button key={doc.id} title={doc.title || doc.fileName}
                              onClick={() => addDocRef(doc)}>
                              <span className={`kb-be-attach-icon ${icon.cls}`}>{icon.label}</span>
                              {doc.title || doc.fileName || '无标题'}
                              <span className="kb-be-attach-size">{doc.kind === 'file' ? '文件' : '页面'}</span>
                            </button>
                          )
                        })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {attachMenu && (
            <div className="kb-be-attach-menu" style={{ left: attachMenu.left, top: attachMenu.top }}
              onClick={(e) => e.stopPropagation()}>
              <button className="danger" onClick={() => removeAttachment(attachMenu.id)}><Icon name="trash" size={13} /> 删除文件</button>
            </div>
          )}
        </div>
      )
    }
    if (block.type === 'link') {
      // 斜杠插入的超链接块：填完地址后回车 / 失焦 / 点按钮都能落地，避免看起来「输了没反应」
      const commitLink = (box: HTMLElement | null) => {
        const label = box?.querySelector<HTMLInputElement>('[data-field="label"]')?.value.trim() ?? ''
        const href = box?.querySelector<HTMLInputElement>('[data-field="href"]')?.value.trim() ?? ''
        if (href) onUpdate({ href, text: label || href })
      }
      return block.href ? (
        <p className="kb-be-link"><a href={block.href} target="_blank" rel="noreferrer">{block.text || block.href}</a></p>
      ) : (
        <div className="kb-be-media-empty">
          <input className="kb-be-input" placeholder="链接文字" data-field="label"
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              e.preventDefault()
              const box = e.currentTarget.parentElement
              const hrefInput = box?.querySelector<HTMLInputElement>('[data-field="href"]')
              if (hrefInput?.value.trim()) commitLink(box)
              else hrefInput?.focus({ preventScroll: true })
            }}
            onBlur={(e) => commitLink(e.currentTarget.parentElement)} />
          <input className="kb-be-input" placeholder="https://example.com" data-field="href"
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              e.preventDefault()
              commitLink(e.currentTarget.parentElement)
            }}
            onBlur={(e) => commitLink(e.currentTarget.parentElement)} />
          <button className="kb-be-file-btn" onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => commitLink(e.currentTarget.parentElement)}>插入链接</button>
        </div>
      )
    }
    const targetDoc = docs.find((doc) => doc.id === block.docId)
    return (
      <div className="kb-be-docref">
        <select className="kb-be-input" value={block.docId ?? ''} onChange={(e) => onUpdate({ docId: e.target.value })}>
          <option value="">选择文档…</option>
          {docs.map((doc) => <option key={doc.id} value={doc.id}>{doc.title || '无标题'}</option>)}
        </select>
        {targetDoc && <button onClick={() => onNavigateDoc(targetDoc.id)}>打开「{targetDoc.title || '无标题'}」</button>}
        <button type="button" className="kb-be-special-delete" title="删除文档引用" onClick={onDelete}>×</button>
      </div>
    )
  }

  return (
    <div className={`kb-be-block kb-be-${block.type}${block.type === 'text' && !(block.text ?? '').trim() ? ' kb-be-empty-line' : ''}`}
      data-block-id={block.id}
      data-indent={block.type === 'bullet' ? (block.indent ?? 0) : undefined}
      tabIndex={!isRich && block.type !== 'attachment' ? 0 : undefined}
      onKeyDown={!isRich && block.type !== 'attachment' ? handleKeyDown : undefined}>
      {showHeadingLevel && /^h[1-6]$/.test(block.type)
        ? <span className="kb-be-level-hint" aria-hidden="true">{block.type.toUpperCase()}</span>
        : null}
      <div className="kb-be-main">
        {block.type === 'todo' && (
          <input type="checkbox" className="kb-be-check" checked={Boolean(block.checked)}
            onChange={(e) => onUpdate({ checked: e.target.checked })} />
        )}
        {block.type === 'bullet' && <span className="kb-be-marker">•</span>}
        {block.type === 'number' && (numberEditing ? (
          <input className="kb-be-number-input" autoFocus value={numberDraft}
            aria-label="自定义序号"
            onChange={(e) => setNumberDraft(e.target.value)}
            onBlur={commitNumberLabel}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() }
              if (e.key === 'Escape') { e.preventDefault(); numberCancelRef.current = true; e.currentTarget.blur() }
              if (e.key === 'Backspace' && !numberDraft) {
                e.preventDefault()
                numberCancelRef.current = true
                e.currentTarget.blur()
                onExitList()
              }
            }} />
        ) : (
          <button type="button"
            className={`kb-be-marker kb-be-marker-number${block.numberLabel ? ' custom' : ''}`}
            title="点击自定义编号；在正文开头按退格可退出列表"
            onClick={() => {
              setNumberDraft(block.numberLabel ? numberLabel.replace(/\.$/, '') : String(numberLabel.replace(/\.$/, '') || 1))
              setNumberEditing(true)
            }}>{numberLabel}</button>
        ))}
        {block.type === 'quote' ? (
          <div className="kb-be-quote-card">
            <div className="kb-be-quote-head">
              <span className="kb-be-quote-icon" aria-hidden="true">F</span>
              <input className="kb-be-quote-title" value={block.quoteTitle ?? ''}
                placeholder="引用标题" aria-label="引用标题"
                onChange={(e) => onUpdate({ quoteTitle: e.target.value })}
                onKeyDown={(e) => {
                  e.stopPropagation()
                  if (e.key === 'Enter') { e.preventDefault(); ref.current?.focus({ preventScroll: true }) }
                  else if (e.key === 'Escape') { e.preventDefault(); e.currentTarget.blur() }
                }} />
            </div>
            <div ref={ref} className="kb-be-content kb-be-content-quote" contentEditable
              style={block.align ? { textAlign: block.align } : undefined}
              suppressContentEditableWarning spellCheck={false} data-placeholder={placeholderOf(block.type)}
              onInput={handleInput} onPaste={handlePaste} onKeyDown={handleKeyDown} />
          </div>
        ) : isRich ? (
          <div ref={ref} className={`kb-be-content kb-be-content-${block.type}`} contentEditable
            style={block.align ? { textAlign: block.align } : undefined}
            suppressContentEditableWarning spellCheck={false} data-placeholder={placeholderOf(block.type)}
            onInput={handleInput} onPaste={handlePaste} onKeyDown={handleKeyDown}
            onBlur={() => { lastSpaceAtRef.current = 0 }} />
        ) : renderSpecial()}
      </div>
    </div>
  )
}, blockItemEqual)

interface BlockEditorProps {
  blocks: DocBlock[]
  docs?: KnowledgeDoc[]
  /** 可引用的文件类文档（有 fileData） */
  fileDocs?: KnowledgeDoc[]
  onChangeBlocks: (blocks: DocBlock[]) => void
  onNavigateDoc?: (id: string) => void
}

export default function BlockEditor({ blocks, docs = [], fileDocs = [], onChangeBlocks, onNavigateDoc }: BlockEditorProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  // 撤销/重做：历史快照栈；blocksRef 始终指向最新 blocks，避免快速连续操作时闭包读到旧值
  const blocksRef = useRef(blocks)
  blocksRef.current = blocks
  const historyRef = useRef<DocBlock[][]>([])
  const futureRef = useRef<DocBlock[][]>([])
  const lastMergeRef = useRef<string | null>(null)
  const lastCommitAtRef = useRef(0)

  /** 统一提交：记录历史后输出新 blocks。mergeKey 相同且间隔 <800ms 的连续变更合并为一条历史（如打字） */
  const commit = (next: DocBlock[], mergeKey?: string) => {
    const now = Date.now()
    const canMerge = Boolean(mergeKey) && mergeKey === lastMergeRef.current && now - lastCommitAtRef.current < 800
    if (!canMerge) {
      historyRef.current.push(blocksRef.current)
      if (historyRef.current.length > 100) historyRef.current.shift()
    }
    lastMergeRef.current = mergeKey ?? null
    lastCommitAtRef.current = now
    futureRef.current = []
    blocksRef.current = next
    onChangeBlocks(next)
  }

  const undo = () => {
    const prev = historyRef.current.pop()
    if (!prev) return
    futureRef.current.push(blocksRef.current)
    lastMergeRef.current = null
    blocksRef.current = prev
    onChangeBlocks(prev)
  }

  const redo = () => {
    const next = futureRef.current.pop()
    if (!next) return
    historyRef.current.push(blocksRef.current)
    lastMergeRef.current = null
    blocksRef.current = next
    onChangeBlocks(next)
  }

  const [slash, setSlash] = useState<SlashState | null>(null)
  const [slashIndex, setSlashIndex] = useState(0)
  const [mention, setMention] = useState<MentionState | null>(null)
  const [mentionIndex, setMentionIndex] = useState(0)
  const [autoOpenAttachId, setAutoOpenAttachId] = useState<string | null>(null)
  const [toolbar, setToolbar] = useState<ToolbarState | null>(null)
  /** 选区快照：工具栏/弹层点击后浏览器可能丢失选区，执行格式命令前按偏移重建 */
  const selectionRef = useRef<SelectionSnapshot | null>(null)
  /** 统一选区引擎：全文线性字符坐标 + 单一选区状态；块内与跨块只是同一状态的两种渲染 */
  const engineRef = useRef<SelectionEngine | null>(null)
  /** 跨块格式命令执行期间：execCommand 触发的 onInput 不再逐块提交历史，统一由 execFormatAcross 一次 commit */
  const formattingAcrossRef = useRef(false)
  const crossSelection = () => engineRef.current?.span() ?? null
  const clearCrossSelection = (resetAnchor = true) => { void resetAnchor; engineRef.current?.clear() }
  const applyCrossSelection = (from: CrossPoint, to: CrossPoint, keepToolbar = false) =>
    engineRef.current?.setSpan(from, to, keepToolbar)
  const suppressSelectionChange = () => engineRef.current?.suppressEcho()
  const rangeSegmentsOf = (from: CrossPoint, to: CrossPoint): Range[] =>
    engineRef.current?.rangeSegments(from, to) ?? rangeSegments(containerRef.current, from, to)
  /** 用户已主动关掉斜杠菜单（Esc / 点空白）→ 记录关闭位置；光标仍在原处且查询词未被删除前不再自动弹回，
   *  否则「Esc 收起了却一打字又冒出来」会让人觉得关不掉。回到行首重新输入 / 时立即解除。 */
  const slashDismissRef = useRef<{ blockId: string; query: string } | null>(null)
  /** 打开链接弹层那一刻的选区快照，输入 URL 期间不被弹层输入框的 selectionchange 覆盖 */
  const linkTargetRef = useRef<SelectionSnapshot | null>(null)
  /** 跨块选区同理：弹层输入框聚焦会让原生选区折叠，引擎随之收起选区。
   *  打开弹层时先复制端点，提交时按这份快照替换各块文字。 */
  const linkCrossRef = useRef<{ from: CrossPoint; to: CrossPoint } | null>(null)
  /** 颜色面板同理：连续设置文字色/背景色/自定义色时，始终作用于同一段选区 */
  const colorTargetRef = useRef<SelectionSnapshot | null>(null)
  /** 跨块颜色选区：面板内色块/系统拾色器会改变原生选区，打开时锁住跨块端点 */
  const colorCrossRef = useRef<OrderedSpan | null>(null)
  const [linkPopover, setLinkPopover] = useState<{ left: number; top: number; href: string; label: string } | null>(null)
  const [formulaPopover, setFormulaPopover] = useState<{ left: number; top: number; value: string } | null>(null)
  const [formulaOcrBusy, setFormulaOcrBusy] = useState(false)
  const [formulaOcrNote, setFormulaOcrNote] = useState('')
  /** 公式弹层（尤其文件选择器）会夺走焦点，打开时锁住选区快照，识别完仍插回原位置 */
  const formulaTargetRef = useRef<SelectionSnapshot | null>(null)
  const formulaFileRef = useRef<HTMLInputElement>(null)
  /** 当前需要显示级别注释的标题块；由 selectionchange 单点更新，避免每个块各自监听 */
  const [levelHintBlockId, setLevelHintBlockId] = useState<string | null>(null)
  const levelHintRef = useRef<string | null>(null)
  const [colorPanel, setColorPanel] = useState<{ left: number; top: number } | null>(null)
  /** 文字样式下拉：当前块类型来自 toolbar.blockId，点选后就地转换块类型 */
  const [styleMenu, setStyleMenu] = useState<{ left: number; top: number; blockId: string } | null>(null)
  const [lastTextColor, setLastTextColor] = useState<string | null>(null)
  const [lastBgColor, setLastBgColor] = useState<string | null>(null)
  const [viewingFile, setViewingFile] = useState<DocAttachment | null>(null)
  const [viewingImage, setViewingImage] = useState<{ src: string; alt: string } | null>(null)

  /** 从当前 DOM 选区生成快照：块 id + 块内文本偏移 + 原始 Range（跨块时兜底） */
  const readSelectionSnapshot = (): SelectionSnapshot | null => {
    const selection = window.getSelection()
    if (!selection?.rangeCount) return null
    const range = selection.getRangeAt(0)
    let node: Node | null = range.startContainer
    let blockEl: HTMLElement | null = null
    while (node) {
      if (node instanceof HTMLElement && node.dataset.blockId) { blockEl = node; break }
      node = node.parentNode
    }
    if (!blockEl?.dataset.blockId) return null
    const root = blockEl.querySelector<HTMLElement>('.kb-be-content, .kb-be-caption') ?? blockEl
    const start = textOffsetIn(root, range.startContainer, range.startOffset)
    const end = root.contains(range.endContainer)
      ? textOffsetIn(root, range.endContainer, range.endOffset)
      : start
    return { blockId: blockEl.dataset.blockId, start, end, range: range.cloneRange() }
  }

  // @ 提及候选：整个知识库的所有文档（含文件类），按标题/文件夹过滤
  const mentionDocs = useMemo(() => [...docs, ...fileDocs].filter((d, i, arr) => arr.findIndex((x) => x.id === d.id) === i), [docs, fileDocs])
  const filteredMention = useMemo(() => {
    if (!mention) return []
    const q = mention.query.trim().toLowerCase()
    if (!q) return mentionDocs.slice(0, 60)
    return mentionDocs.filter((doc) => `${doc.title} ${doc.fileName ?? ''} ${doc.category}`.toLowerCase().includes(q)).slice(0, 60)
  }, [mention?.query, mentionDocs])

  const filteredSlash = useMemo(() => {
    if (!slash) return []
    const base = SLASH_ITEMS.filter((item) => item.contexts.includes(slash.context))
    const query = slash.query.trim().toLowerCase()
    if (!query) return base
    return base.filter((item) => item.name.toLowerCase().includes(query) || item.hint.toLowerCase().includes(query))
  }, [slash?.query, slash?.context])

  useEffect(() => { setSlashIndex(0) }, [slash?.query])
  useEffect(() => { setMentionIndex(0) }, [mention?.query])

  // 撤销/重做 + 常用写作快捷键：Ctrl/Cmd+B/I/U、Shift+X、E、K、Alt+0~6、Shift+7/8
  // 通过 ref 更新回调、监听器只挂载一次，避免每次输入都解绑/重绑全局 capture keydown。
  const shortcutHandlerRef = useRef<(event: KeyboardEvent) => void>(() => {})
  useEffect(() => {
    shortcutHandlerRef.current = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey
      const key = event.key.toLowerCase()
      if (!mod || key !== 'z' && key !== 'y') {
        // 写作快捷键只作用于编辑器内的富文本块（Cmd/Ctrl+S 由 DocWorkspace 统一处理）
        if (!mod || slash || mention) return
        const target = event.target as HTMLElement | null
        if (!target?.isContentEditable || !containerRef.current?.contains(target)) return
        const snapshot = readSelectionSnapshot()
        if (snapshot) selectionRef.current = snapshot
        const digit = /^Digit([0-6])$/.exec(event.code)?.[1]
        let handled = true
        if (event.altKey && digit !== undefined) {
          convertBlockType((['text', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as BlockType[])[Number(digit)])
        } else if (event.shiftKey && /^Digit[78]$/.test(event.code)) {
          convertBlockType(event.code === 'Digit7' ? 'number' : 'bullet')
        } else if (key === 'b' && !event.shiftKey) execFormat('bold')
        else if (key === 'i' && !event.shiftKey) execFormat('italic')
        else if (key === 'u' && !event.shiftKey) execFormat('underline')
        else if (key === 'x' && event.shiftKey) execFormat('strikeThrough')
        else if (key === 'e' && !event.shiftKey) insertInlineCode()
        else if (key === 'k' && !event.shiftKey) {
          const rect = caretRect()
          openLinkPopover(rect.left, rect.bottom + 8)
        } else handled = false
        if (handled) { event.preventDefault(); event.stopPropagation() }
        return
      }
      const isRedo = key === 'y' || (event.shiftKey && key === 'z')
      event.preventDefault()
      event.stopPropagation()
      setSlash(null)
      setMention(null)
      setToolbar(null)
      setLinkPopover(null)
      setFormulaPopover(null)
      setColorPanel(null)
      linkTargetRef.current = null; linkCrossRef.current = null
      colorTargetRef.current = null
      if (isRedo) redo(); else undo()
    }
  })
  useEffect(() => {
    const handler = (event: KeyboardEvent) => shortcutHandlerRef.current(event)
    window.addEventListener('keydown', handler, true)
    return () => window.removeEventListener('keydown', handler, true)
  }, [])

  const menuKeyHandlerRef = useRef<(event: KeyboardEvent) => void>(() => {})
  useEffect(() => {
    if (!slash && !mention) { menuKeyHandlerRef.current = () => {}; return }
    menuKeyHandlerRef.current = (event: KeyboardEvent) => {
      if (mention) {
        const max = filteredMention.length
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault(); event.stopPropagation()
          if (max) setMentionIndex((i) => (i + (event.key === 'ArrowDown' ? 1 : max - 1)) % max)
        } else if (event.key === 'Enter' && max) {
          event.preventDefault(); event.stopPropagation()
          applyMention(filteredMention[Math.min(mentionIndex, max - 1)])
        } else if (event.key === 'Escape') {
          event.preventDefault(); event.stopPropagation()
          setMention(null)
        }
        return
      }
      if (!slash) return
      const max = filteredSlash.length
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault(); event.stopPropagation()
        if (max) setSlashIndex((i) => (i + (event.key === 'ArrowDown' ? 1 : max - 1)) % max)
      } else if (event.key === 'Enter' && max) {
        event.preventDefault(); event.stopPropagation()
        applySlashItem(filteredSlash[Math.min(slashIndex, max - 1)])
      } else if (event.key === 'Escape') {
        event.preventDefault(); event.stopPropagation()
        dismissSlash()
      }
    }
  })
  useEffect(() => {
    const handler = (event: KeyboardEvent) => menuKeyHandlerRef.current(event)
    window.addEventListener('keydown', handler, true)
    return () => window.removeEventListener('keydown', handler, true)
  }, [])

  useEffect(() => {
    /** 选区状态、工具栏定位与标题级别注释由统一选区引擎单点维护；
     *  这里只兜底「弹层输入框聚焦导致原生选区折叠时关闭无关浮层」。 */
    const handler = () => {
      const selection = window.getSelection()
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
        const inPopover = document.activeElement?.closest?.('.kb-be-popover')
        if (crossSelection()) return
        if (!inPopover) {
          setLinkPopover(null)
          setFormulaPopover(null)
          linkTargetRef.current = null; linkCrossRef.current = null
        }
        return
      }
      const range = selection.getRangeAt(0)
      if (!containerRef.current?.contains(range.commonAncestorContainer)) setToolbar(null)
    }
    document.addEventListener('selectionchange', handler)
    return () => document.removeEventListener('selectionchange', handler)
  }, [])

  // 颜色面板：点面板/工具栏之外或按 Esc 收起；面板内 mousedown 已阻止默认，选区不会丢失
  useEffect(() => {
    if (!colorPanel) return
    const close = () => { setColorPanel(null); colorTargetRef.current = null; colorCrossRef.current = null }
    const onDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement
      if (target.closest('.kb-be-color-panel') || target.closest('.kb-be-toolbar')) return
      close()
    }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey) }
  }, [colorPanel])

  /** 样式下拉：点外面 / Esc / 选区折叠时收起；下拉按钮 mousedown 已 preventDefault 保住选区 */
  useEffect(() => {
    if (!styleMenu) return
    const close = () => setStyleMenu(null)
    const onDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement
      if (target.closest('.kb-be-style-menu') || target.closest('.kb-be-style-btn')) return
      close()
    }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    window.addEventListener('scroll', close, true)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', close, true)
    }
  }, [styleMenu])

  const updateBlock = (id: string, patch: Partial<DocBlock>, mergeKey?: string) => {
    if (formattingAcrossRef.current) return
    // 仅改 html/text 视为文字编辑，连续输入合并为一条历史；其余（类型/附件/表格等）为结构操作，单独记录
    const keys = Object.keys(patch)
    const textOnly = keys.length > 0 && keys.every((key) => key === 'html' || key === 'text')
    const key = mergeKey ?? (textOnly ? `text:${id}` : undefined)
    commit(blocksRef.current.map((block) => block.id === id ? { ...block, ...patch } : block), key)
  }

  /** 聚焦某个块。编辑器内部的所有焦点移动都禁止浏览器自动滚动：
   *  裸 focus()/preventScroll=false 会让 WebView 把目标块滚进视口，反向拖选、
   *  复制粘贴或右键菜单派发的合成事件一旦误触焦点逻辑，页面就会被甩到文末空块。
   *  atStart 用于回车拆分：新块已有 tail 内容，光标必须落在 tail 之前。 */
  const focusBlock = (id: string, preventScroll = true, atStart = false) => {
    requestAnimationFrame(() => {
      const el = getBlockEl(containerRef.current, id)
      if (el?.isContentEditable) { el.focus({ preventScroll }); setCaret(el, atStart ? 0 : el.childNodes.length); return }
      // 代码/表格/分割线/图片等非编辑块：聚焦块容器，使其可直接按 Backspace/空格
      containerRef.current?.querySelector<HTMLElement>(`[data-block-id="${id}"]`)?.focus({ preventScroll })
    })
  }

  /** 点击正文下方空白：聚焦末尾空文本块；末尾已有内容/特殊块则补一个空文本块。
   *  只移动光标，绝不改变滚动位置——避免任何情况下页面跳到文末。 */
  const focusTrailingBlock = () => {
    const last = blocksRef.current[blocksRef.current.length - 1]
    if (!last) return
    const lastEl = getBlockEl(containerRef.current, last.id)
    if (last.type === 'text' && isBlockEmpty(last, lastEl)) { focusBlock(last.id); return }
    const blank = makeBlock('text')
    commit([...blocksRef.current, blank])
    focusBlock(blank.id)
  }

  /** 统一选区引擎挂载：光标定位、选区状态、指针/键盘/剪贴板交互全部由 SelectionEngine 接管。
   *  块内原生 Range 与跨块 Highlight 只是同一份 DocSelection 的两种渲染，不再并行维护状态。 */
  useEffect(() => {
    const engine = new SelectionEngine({
      getContainer: () => containerRef.current,
      getBlocks: () => blocksRef.current,
      commit,
      cleanHtml: cleanDecoratedHtml,
      onToolbar: setToolbar,
      onSelectionSnapshot: (snapshot) => { selectionRef.current = snapshot },
      onLevelHint: (id) => {
        if (levelHintRef.current !== id) {
          levelHintRef.current = id
          setLevelHintBlockId(id)
        }
      },
      onBlankAreaClick: focusTrailingBlock,
    })
    engineRef.current = engine
    return engine.mount()
  }, [])


  const deleteBlock = (id: string) => {
    const index = blocksRef.current.findIndex((block) => block.id === id)
    if (index < 0) return
    if (blocksRef.current.length === 1) { restoreToText(id); return }
    const next = blocksRef.current.filter((block) => block.id !== id)
    commit(next)
    focusBlock(next[Math.max(0, index - 1)].id)
  }

  /**
   * 相邻块合并的公共实现：把 from 的内容接到 to 的末尾，删除 from，光标停在原交界处。
   * 特殊块（代码 / 图片 / 表格等）没有可编辑文本流，不做内容合并，只把焦点交给对方，
   * 避免用户按一下退格就丢掉无法恢复的结构化内容。
   */
  const mergeAdjacentBlocks = (keepId: string, dropId: string) => {
    const keep = blocksRef.current.find((block) => block.id === keepId)
    if (!keep) return
    const keepEl = getBlockEl(containerRef.current, keepId)
    const dropEl = getBlockEl(containerRef.current, dropId)
    if (!keepEl?.isContentEditable || !dropEl?.isContentEditable) { focusBlock(keepId); return }
    const caretOffset = blockTextLength(keepEl)
    const html = cleanDecoratedHtml(keepEl) + cleanDecoratedHtml(dropEl)
    const text = (keepEl.innerText ?? keep.text).replace(/\n$/, '') + (dropEl.innerText ?? '').replace(/\n$/, '')
    const next = blocksRef.current
      .filter((block) => block.id !== dropId)
      .map((block) => block.id === keepId ? { ...block, html, text } : block)
    commit(next)
    requestAnimationFrame(() => {
      const el = getBlockEl(containerRef.current, keepId)
      if (!el?.isContentEditable) return
      el.focus({ preventScroll: true })
      setCaretAtTextOffset(el, caretOffset)
    })
  }

  const mergeWithPrevious = (id: string) => {
    const index = blocksRef.current.findIndex((block) => block.id === id)
    if (index <= 0) return
    mergeAdjacentBlocks(blocksRef.current[index - 1].id, id)
  }

  const mergeWithNext = (id: string) => {
    const index = blocksRef.current.findIndex((block) => block.id === id)
    const next = blocksRef.current[index + 1]
    if (index < 0 || !next) return
    mergeAdjacentBlocks(id, next.id)
  }

  /**
   * 纯文本粘贴的统一落点：按块插入多行，跨块选区粘贴复用同一条路径。
   * 当前块保留自身类型与光标前格式，后续行是独立文本块（可单独删除/排序）。
   * 光标落在最后粘贴行的末尾、tail 之前，接着打字不会接到旧内容后面。
   */
  const pastePlainTextIntoBlock = (blockId: string, text: string) => {
    const el = getBlockEl(containerRef.current, blockId)
    const original = blocksRef.current.find((block) => block.id === blockId)
    const slice = el?.isContentEditable ? sliceAtCaret(el) : null
    if (!el?.isContentEditable || !original || !slice) return
    const lines = pasteLines(text)
    if (!lines.length) return
    const rest = lines.slice(1)
    const lastIndex = rest.length - 1
    const additions = rest.map((line, i) => makeBlock(
      'text',
      escapeHtml(line) + (i === lastIndex ? slice.tailHtml : ''),
      line + (i === lastIndex ? slice.tailText : ''),
    ))
    const currentHtml = slice.headHtml + escapeHtml(lines[0]) + (rest.length ? '' : slice.tailHtml)
    const currentText = slice.headText + lines[0] + (rest.length ? '' : slice.tailText)
    const index = blocksRef.current.findIndex((block) => block.id === blockId)
    if (index < 0) return
    const next = [...blocksRef.current]
    next[index] = { ...original, html: currentHtml, text: currentText }
    next.splice(index + 1, 0, ...additions)
    commit(next)
    const focusId = rest.length ? additions[lastIndex].id : blockId
    const focusOffset = rest.length ? lines[lines.length - 1].length : slice.headText.length + lines[0].length
    requestAnimationFrame(() => {
      const target = getBlockEl(containerRef.current, focusId)
      if (!target?.isContentEditable) return
      target.focus({ preventScroll: true })
      setCaretAtTextOffset(target, focusOffset)
    })
  }

  /** 跨块选区粘贴：删除原点后把光标留在起点，再交给统一的纯文本粘贴路径 */
  const pastePlainTextAtCaret = (text: string) => {
    const selection = window.getSelection()
    const host = selection?.anchorNode?.nodeType === Node.ELEMENT_NODE
      ? selection.anchorNode as HTMLElement
      : selection?.anchorNode?.parentElement
    const blockId = host?.closest<HTMLElement>('[data-block-id]')?.dataset.blockId
    if (!blockId) return
    pastePlainTextIntoBlock(blockId, text)
  }
  const pasteAtCaretRef = useRef(pastePlainTextAtCaret)
  pasteAtCaretRef.current = pastePlainTextAtCaret

  /** 无内容的基础块按空格：还原为普通文本块（清掉旧类型的专属字段） */
  const restoreToText = (id: string) => {
    const el = getBlockEl(containerRef.current, id)
    if (el) el.innerHTML = ''
    updateBlock(id, {
      type: 'text', html: '', text: '', checked: undefined, language: undefined, rows: undefined,
      src: undefined, href: undefined, docId: undefined, attachments: undefined, imgWidth: undefined, align: undefined,
      numberLabel: undefined, indent: undefined,
    })
    focusBlock(id)
  }

  /** 光标在列表项正文起点按退格：取消列表块类型，正文与行内格式原样保留 */
  const exitList = (id: string) => {
    const el = getBlockEl(containerRef.current, id)
    const html = el?.innerHTML ?? ''
    const text = (el?.innerText ?? '').replace(/\n$/, '')
    updateBlock(id, { type: 'text', html, text, numberLabel: undefined, quoteTitle: undefined, indent: undefined })
    requestAnimationFrame(() => {
      const next = getBlockEl(containerRef.current, id)
      if (!next?.isContentEditable) return
      next.focus({ preventScroll: true })
      setCaretAtTextOffset(next, 0)
    })
  }

  /**
   * 回车的上下文感知：
   * - 空列表项（number/bullet/todo）→ 退出列表，转为普通文本
   * - 空文本块 → 在下方插入一个空文本块，保留当前空块形成留白行
   * - 光标在块中间 → 拆分内容，光标后的内容移到新块（当前块保留前半段）
   * - 其余 → 在下方新建同类块（列表）或文本块
   * 拆分与插入合并为一次 commit，保证撤销栈只记录一步。
   */
  const handleEnter = (block: DocBlock) => {
    const listTypes: BlockType[] = ['number', 'bullet', 'todo']
    const el = getBlockEl(containerRef.current, block.id)

    // 空块回车：支持留空行，但空块本身不再显示任何占位提示，只留一行光标。
    // - 带格式的空块（列表/标题/引用等）→ 还原为普通文本，退出当前格式
    // - 空文本块 → 下方插入一个空文本块并聚焦，形成真正的留白行
    if (isBlockEmpty(block, el)) {
      if (block.type !== 'text') {
        restoreToText(block.id)
        return
      }
      const index = blocksRef.current.findIndex((item) => item.id === block.id)
      if (index < 0) return
      const blank = makeBlock('text')
      const next = [...blocksRef.current]
      next.splice(index + 1, 0, blank)
      commit(next)
      focusBlock(blank.id)
      return
    }

    // 光标在可编辑块中间时拆分内容；光标在末尾或特殊块则直接新建空块。
    // 先用 cloneContents 取三段快照，再删选区：避免 extractContents 把 DOM 改到一半时状态漂移。
    const slice = el?.isContentEditable ? sliceAtCaret(el) : null
    if (slice && !slice.collapsed) {
      // 与 Word 一致：有选区时回车先替换选中文字，不留在新旧两块中
      window.getSelection()?.getRangeAt(0).deleteContents()
    }
    const tailHtml = slice?.tailHtml ?? ''
    const tailText = slice?.tailText ?? ''

    const index = blocksRef.current.findIndex((item) => item.id === block.id)
    if (index < 0) return
    const newType: BlockType = listTypes.includes(block.type) ? block.type : 'text'
    const newBlock = makeBlock(newType, tailHtml, tailText)
    // 二级无序列表回车延续二级缩进，一级仍为一级（不影响其它列表）
    if (block.type === 'bullet' && block.indent) newBlock.indent = block.indent
    const next = [...blocksRef.current]
    next[index] = {
      ...block,
      html: slice ? slice.headHtml : (el?.innerHTML ?? block.html),
      text: (slice ? slice.headText : (el?.innerText ?? block.text)).replace(/\n$/, ''),
    }
    next.splice(index + 1, 0, newBlock)
    commit(next)
    // 拆分后光标应停在新块开头（tail 之前）继续输入；放末尾会让文字接到 tail 后面，
    // 用户看到「回车后打字，字却跑到后半句末尾」。
    focusBlock(newBlock.id, true, true)
  }

  /** 块排序：无悬浮手柄后由 Ctrl/Cmd+Alt+↑/↓ 触发，保持撤销栈一致 */
  const reorderBlock = (id: string, delta: -1 | 1) => {
    const index = blocksRef.current.findIndex((block) => block.id === id)
    const target = index + delta
    if (index < 0 || target < 0 || target >= blocksRef.current.length) return
    const next = [...blocksRef.current]
    const [item] = next.splice(index, 1)
    next.splice(target, 0, item)
    commit(next)
    focusBlock(id)
  }

  /** 用户主动关窗（Esc / 点空白 / 撤销重做）：记住抑制点，避免下一帧输入又把菜单弹回来 */
  const dismissSlash = () => {
    // 只有「已输入查询词」才记抑制点；空查询词关窗说明用户刚打 / 就走，
    // 记成空串会让 query.startsWith('') 恒真，把该块后续所有斜杠输入永久封死。
    if (slash && slash.query) slashDismissRef.current = { blockId: slash.blockId, query: slash.query }
    setSlash(null)
  }

  const applySlashItem = (item: SlashItem) => {
    if (!slash) return
    const el = getBlockEl(containerRef.current, slash.blockId)

    // 超链接属于行内格式，不是独立块：移除「/query」后在当前光标处打开链接输入框，
    // 提交时把 <a> 插回当前块，保证链接留在当前行，不换行、不跳到下一块。
    if (item.type === 'link') {
      if (el) {
        if (slash.context === 'text') {
          const start = findTextPosition(el, slash.slashOffset)
          const end = findTextPosition(el, slash.tokenEnd)
          if (start && end) {
            const range = document.createRange()
            range.setStart(start.node, start.offset)
            range.setEnd(end.node, end.offset)
            range.deleteContents()
            setCaretAtTextOffset(el, slash.slashOffset)
          }
          updateBlock(slash.blockId, { html: el.innerHTML, text: (el.innerText ?? '').replace(/\n$/, '') })
        } else {
          el.innerHTML = ''
          setCaret(el, 0)
          updateBlock(slash.blockId, { html: '', text: '' })
        }
      }
      const rect = caretRect()
      openLinkPopover(rect.left, rect.bottom + 8)
      setSlash(null)
      return
    }

    // 文字后输入斜杠：保留原文字，只移除「/query」，再把所选基础块插到当前块下方
    if (slash.context === 'text') {
      if (el) {
        const start = findTextPosition(el, slash.slashOffset)
        const end = findTextPosition(el, slash.tokenEnd)
        if (start && end) {
          const range = document.createRange()
          range.setStart(start.node, start.offset)
          range.setEnd(end.node, end.offset)
          range.deleteContents()
          const caret = document.createRange()
          caret.selectNodeContents(el)
          caret.collapse(false)
          const selection = window.getSelection()
          selection?.removeAllRanges()
          selection?.addRange(caret)
        }
      }
      // 正文/标题/有序列表属于「就地转换」：保留原文字，只切换块类型，不在下方插新块
      if (CONVERT_SLASH_TYPES.includes(item.type)) {
        const current = blocksRef.current.find((block) => block.id === slash.blockId)
        const html = el ? cleanDecoratedHtml(el) : (current?.html ?? '')
        const text = el ? (el.innerText ?? '').replace(/\n$/, '') : (current?.text ?? '')
        updateBlock(slash.blockId, { type: item.type, html, text, numberLabel: undefined, quoteTitle: item.type === 'quote' ? current?.quoteTitle : undefined })
        setSlash(null)
        focusBlock(slash.blockId)
        return
      }
      // 「插入文档」统一创建附件块，弹窗三种来源；历史 docref 块渲染保留兼容
      const newBlock = makeBlock(item.type === 'docref' ? 'attachment' : item.type)
      if (item.type === 'table') newBlock.rows = [['', ''], ['', '']]
      if (item.type === 'image') newBlock.src = ''
      // 插入文档走统一的附件弹窗（本地文件 / 在线文件 / @引用项目文档）
      if (item.type === 'docref' || item.type === 'attachment') setAutoOpenAttachId(newBlock.id)
      const index = blocksRef.current.findIndex((block) => block.id === slash.blockId)
      if (index >= 0) {
        const next = blocksRef.current.map((block) => block.id === slash.blockId
          ? { ...block, html: el?.innerHTML ?? block.html, text: (el?.innerText ?? block.text).replace(/\n$/, '') }
          : block)
        next.splice(index + 1, 0, newBlock)
        commit(next)
      }
      setSlash(null)
      focusBlock(newBlock.id)
      return
    }

    // 空白块：直接转换为所选类型，只移除「/xxx」命令 token（含「/」本身），绝不连带清空块里原有的文字。
    // 删除范围必须从 slashOffset（含「/」）到 tokenEnd，与文字后场景一致；
    // 只删 tokenStart→tokenEnd 会残留「/」，表现为选工具后斜杠不消失。
    // 即使判定为 empty，也要按偏移把 token 之外的文字保留下来（选中文字后输 / 的场景）。
    let keptHtml = ''
    let keptText = ''
    if (el) {
      const start = findTextPosition(el, slash.slashOffset)
      const end = findTextPosition(el, slash.tokenEnd)
      if (start && end) {
        try {
          const range = document.createRange()
          range.setStart(start.node, start.offset)
          range.setEnd(end.node, end.offset)
          range.deleteContents()
        } catch { /* token 定位失效时保持 DOM 原样 */ }
      }
      keptHtml = cleanDecoratedHtml(el)
      keptText = (el.innerText ?? '').replace(/\n$/, '')
      // 「/」命令 token 被删除后，剩余内容若为空则按纯空块处理
      el.innerHTML = keptHtml
    }
    const current = blocksRef.current.find((block) => block.id === slash.blockId)
    if (!keptText && current && current.text && !current.text.trim().startsWith('/')) {
      keptText = current.text
      keptHtml = current.html ?? ''
    }
    const patch: Partial<DocBlock> = { type: item.type, html: keptHtml, text: keptText }
    if (item.type !== 'number') patch.numberLabel = undefined
    if (item.type !== 'quote') patch.quoteTitle = undefined
    if (item.type === 'todo') patch.checked = false
    if (item.type === 'code') patch.language = 'javascript'
    if (item.type === 'table') patch.rows = [['', ''], ['', '']]
    if (item.type === 'image' || item.type === 'video') patch.src = ''
    if (item.type === 'docref' || item.type === 'attachment') {
      patch.type = 'attachment'
      patch.docId = undefined
      patch.attachments = []
      setAutoOpenAttachId(slash.blockId)
    }
    // 转换块 + 必要时补一个空文本块，合并为一次提交（撤销时整体回退）
    const index = blocksRef.current.findIndex((block) => block.id === slash.blockId)
    const next = blocksRef.current.map((block) => block.id === slash.blockId ? { ...block, ...patch } : block)
    let focusId = slash.blockId
    // 需求2：代码块/表格/分割线/图片完成后自动在下方加文本行，光标移过去即可输入
    // 附件块自身已带说明文字区，无需再加
    if (index >= 0 && TEXT_AFTER_TYPES.includes(patch.type ?? item.type)) {
      const textBlock = makeBlock('text')
      next.splice(index + 1, 0, textBlock)
      focusId = textBlock.id
    }
    commit(next)
    setSlash(null)
    focusBlock(focusId)
  }

  /** 在块的 contentEditable 中把 @query 替换成不可编辑的文档 chip */
  const applyMention = (doc: KnowledgeDoc) => {
    if (!mention) return
    const el = getBlockEl(containerRef.current, mention.blockId)
    const label = doc.title || doc.fileName || '无标题'
    const chip = `<span class="kb-be-mention" contenteditable="false" data-doc-id="${escapeHtml(doc.id)}" title="打开「${escapeHtml(label)}」">📄 ${escapeHtml(label)}</span>`
    if (el) {
      // 用 Range 精确删除光标前的「@query」并插入 chip
      const selection = window.getSelection()
      if (selection && selection.rangeCount) {
        const caret = selection.getRangeAt(0)
        const before = textBeforeCaret(el)
        const atIdx = before.lastIndexOf('@')
        if (atIdx >= 0) {
          const start = findTextPosition(el, atIdx)
          if (start) {
            const range = document.createRange()
            range.setStart(start.node, start.offset)
            range.setEnd(caret.startContainer, caret.startOffset)
            range.deleteContents()
            const frag = range.createContextualFragment(chip + '&nbsp;')
            const last = frag.lastChild
            range.insertNode(frag)
            if (last) {
              const after = document.createRange()
              after.setStartAfter(last)
              after.collapse(true)
              selection.removeAllRanges()
              selection.addRange(after)
            }
          }
        }
      }
      updateBlock(mention.blockId, { html: el.innerHTML, text: el.innerText })
    } else {
      // 无 DOM 时回退为纯文本追加
      const block = blocks.find((b) => b.id === mention.blockId)
      const prev = block?.html ?? ''
      updateBlock(mention.blockId, { html: `${prev.replace(/@[^\s@]*$/, '')}${chip}&nbsp;`, text: '' })
    }
    setMention(null)
    focusBlock(mention.blockId)
  }

  /** 当前选区所在的块 id（不依赖工具栏状态，供快捷键使用） */
  const selectionBlockId = (): string | undefined => {
    const selection = window.getSelection()
    if (!selection?.rangeCount) return undefined
    let node: Node | null = selection.getRangeAt(0).startContainer
    while (node && !(node instanceof HTMLElement && node.dataset.blockId)) node = node.parentNode
    return node instanceof HTMLElement ? node.dataset.blockId : undefined
  }

  /** 点击工具栏/弹层后恢复选区：先 focus 编辑器，再按「块内文本偏移」重建 Range。
   *  只保存裸 Range 会在弹层输入框聚焦、React 重渲染后指向失效节点——这是「选中文字插链接失效」的根因。 */
  const restoreSelection = (focusEditor = false): string | null => {
    const snap = selectionRef.current
    if (!snap) return null
    const el = getBlockEl(containerRef.current, snap.blockId)
    if (!el) return null
    if (focusEditor && document.activeElement !== el) el.focus({ preventScroll: true })
    const selection = window.getSelection()
    if (!selection) return null
    const range = rangeFromSnapshot(el, snap)
    if (!range) return null
    try {
      selection.removeAllRanges()
      selection.addRange(range)
      return snap.blockId
    } catch { return null }
  }

  const rememberSelection = () => {
    const snapshot = readSelectionSnapshot()
    if (snapshot) selectionRef.current = snapshot
  }

  /** 打开链接弹层：锁住当前选区快照，输入 URL / 显示文字期间不再被其他 selectionchange 覆盖 */
  const openLinkPopover = (left: number, top: number) => {
    const current = crossSelection()
    // 必须在聚焦输入框之前复制：聚焦引发的 selectionchange 会收起引擎选区
    linkCrossRef.current = current ? { from: { ...current.from }, to: { ...current.to } } : null
    const snapshot = readSelectionSnapshot()
    if (snapshot) selectionRef.current = snapshot
    linkTargetRef.current = selectionRef.current
    setLinkPopover({
      left: Math.max(160, Math.min(left, window.innerWidth - 160)),
      top: Math.max(80, Math.min(top, window.innerHeight - 180)),
      href: '', label: '',
    })
  }

  const syncSelectionBlock = (blockId?: string) => {
    const id = blockId ?? selectionBlockId()
    if (!id) return
    const el = getBlockEl(containerRef.current, id)
    // 与正常输入保持同一套清洗逻辑，避免把图片缩略图装饰写回 block.html
    if (el) updateBlock(id, { html: cleanDecoratedHtml(el), text: el.innerText })
  }

  /** 对跨块自绘选区的每一段分别执行富文本命令。
   *  每个块是独立 editing host，原生 Selection 跨不过去，`document.execCommand` 只会作用于
   *  焦点所在的那一块；所以逐段「把原生选区临时挪进该块 → 执行命令 → 立即同步回 block.html」。
   *  执行完再重建高亮：加粗会让文本节点被 <b> 包裹，原 Range 失效。 */
  const execFormatAcross = (command: string, value?: string, spanOverride?: OrderedSpan | null): boolean => {
    const current = spanOverride ?? crossSelection()
    if (!current) return false
    const segments = rangeSegmentsOf(current.from, current.to)
    if (!segments.length) { clearCrossSelection(); return true }
    const selection = window.getSelection()
    if (!selection) return true
    const patches = new Map<string, Partial<DocBlock>>()
    formattingAcrossRef.current = true
    try {
      segments.forEach((segment) => {
        const blockEl = (segment.startContainer.nodeType === 1
          ? segment.startContainer as HTMLElement
          : segment.startContainer.parentElement)?.closest<HTMLElement>('.kb-be-block')
        const blockId = blockEl?.dataset.blockId
        const root = blockEl ? blockEditRoot(blockEl) : null
        if (!blockId || !root || segment.collapsed) return
        try {
          root.focus({ preventScroll: true })
          selection.removeAllRanges()
          selection.addRange(segment)
          document.execCommand(command, false, value)
          patches.set(blockId, { html: cleanDecoratedHtml(root), text: root.innerText })
        } catch { /* 单块失败不影响其他块 */ }
      })
    } finally { formattingAcrossRef.current = false }
    if (!patches.size) return true
    // 一次提交所有块的格式变更，保证一步撤销完整恢复整段跨块格式
    commit(blocksRef.current.map((b) => patches.has(b.id) ? { ...b, ...patches.get(b.id) } : b))
    // DOM 已被改写，旧端点偏移会漂移；重新按块的可见文本长度收敛后再呈现
    const clampPoint = (point: CrossPoint): CrossPoint => {
      const el = crossBlockEls(containerRef.current).find((node) => node.dataset.blockId === point.blockId)
      const root = el ? blockEditRoot(el) : null
      return root ? { blockId: point.blockId, offset: Math.min(point.offset, blockTextLength(root)) } : point
    }
    const from = clampPoint(current.from)
    const to = clampPoint(current.to)
    suppressSelectionChange()
    applyCrossSelection(from, to, true)
    return true
  }

  const execFormat = (command: string, value?: string) => {
    // 跨块自绘选区优先：此时原生选区是折叠的，restoreSelection 取不到快照，命令会空跑
    if (crossSelection()) {
      execFormatAcross(command, value)
      rememberSelection()
      return
    }
    const blockId = restoreSelection(true)
    if (!blockId) return
    document.execCommand(command, false, value)
    syncSelectionBlock(blockId)
    rememberSelection()
  }

  /** 清除格式：去掉选区的加粗/斜体/下划线/颜色/字号等行内样式，并把标题/列表/引用还原为正文段落；保留文字与链接。
   *  不再依赖 execCommand('removeFormat')——WebView 下它对 <span style>/<font> 经常不生效；
   *  直接抽出选区片段、确定性剥离格式节点后再放回，点一次就生效。 */
  /** 单块内清除选区行内格式。range 可为 null（退化为整块）。 */
  const clearFormatInBlock = (el: HTMLElement, range: Range | null, snapshot: SelectionSnapshot | null) => {
    const selection = window.getSelection()
    if (!selection) return
    const target = range ?? (() => { const whole = document.createRange(); whole.selectNodeContents(el); return whole })()
    if (!el.contains(target.commonAncestorContainer)) return
    // 块根自身可能带粘贴注入的字号/字体/行距/缩进，先归零再处理选区内容
    resetBlockTypography(el)
    try {
      const holder = document.createElement('div')
      holder.append(target.extractContents())
      // 抽取后原格式标签会变成空壳；记录它们，把清理后的文本插到空壳之前再移除空壳，
      // 否则 Range 的插入点仍落在空壳内部，清完格式又会被原标签包回去。
      // 富文本粘贴会留下 div/p/h1.. 布局壳，格式标签被 extract 后也成空壳；一并纳入清理，
      // 但保留承载语义/内容的节点（链接、图片、提及、公式、装饰包装）。
      const shells = Array.from(el.querySelectorAll<HTMLElement>(
        'b, strong, i, em, u, s, strike, del, font, code, mark, sup, sub, span:not([class]), div, p, section, article, h1, h2, h3, h4, h5, h6, ul, ol, li, blockquote'
      )).filter((node) => !node.textContent?.trim() && !node.querySelector('img, .kb-inline-img, a, .kb-be-mention, .kb-be-formula'))
      stripInlineFormat(holder)
      removeEmptyAnchors(holder)
      const nodes = Array.from(holder.childNodes)
      const fragment = document.createDocumentFragment()
      nodes.forEach((node) => fragment.append(node))
      const anchor = shells.find((node) => el.contains(node))
      if (anchor?.parentNode) anchor.parentNode.insertBefore(fragment, anchor)
      else target.insertNode(fragment)
      shells.forEach((node) => node.remove())
    } catch { return }
    // 抽插节点会折叠选区，按清理前的文本偏移恢复，工具栏不会突然消失
    if (snapshot) {
      const restored = rangeFromSnapshot(el, snapshot)
      if (restored) {
        selection.removeAllRanges()
        selection.addRange(restored)
      }
    }
  }

  const clearFormat = () => {
    // 跨块自绘选区：逐块清，清完整体重建高亮（extract/insert 会让原 Range 失效）
    const current = crossSelection()
    if (current) {
      const segments = rangeSegmentsOf(current.from, current.to)
      segments.forEach((segment) => {
        const blockEl = (segment.startContainer.nodeType === 1
          ? segment.startContainer as HTMLElement
          : segment.startContainer.parentElement)?.closest<HTMLElement>('.kb-be-block')
        const blockId = blockEl?.dataset.blockId
        const root = blockEl ? blockEditRoot(blockEl) : null
        if (!blockId || !root || segment.collapsed) return
        const block = blocksRef.current.find((item) => item.id === blockId)
        const typePatch = block && CLEARABLE_BLOCK_TYPES.has(block.type)
          ? { type: 'text' as const, numberLabel: undefined, quoteTitle: undefined }
          : {}
        // 对齐统一回正文左对齐，避免清除格式后一段居中、一段两端对齐
        clearFormatInBlock(root, segment, null)
        updateBlock(blockId, { ...typePatch, align: undefined, html: cleanDecoratedHtml(root), text: root.innerText })
      })
      const el = crossBlockEls(containerRef.current).find((node) => node.dataset.blockId === current.from.blockId)
      const root = el ? blockEditRoot(el) : null
      const from = root ? { blockId: current.from.blockId, offset: Math.min(current.from.offset, blockTextLength(root)) } : current.from
      suppressSelectionChange()
      applyCrossSelection(from, current.to, true)
      rememberSelection()
      return
    }
    const snapshot = readSelectionSnapshot() ?? selectionRef.current
    if (snapshot) selectionRef.current = snapshot
    const blockId = restoreSelection(true) ?? toolbar?.blockId ?? selectionBlockId()
    if (!blockId) return
    const el = getBlockEl(containerRef.current, blockId)
    if (!el) return
    const selection = window.getSelection()
    if (!selection?.rangeCount) return
    // 选区被格式命令折叠时（如加粗/取消加粗后光标只剩一个点），退化为清理整个块的行内格式
    const range = selection.isCollapsed ? null : selection.getRangeAt(0)
    const block = blocksRef.current.find((item) => item.id === blockId)
    const typePatch = block && CLEARABLE_BLOCK_TYPES.has(block.type)
      ? { type: 'text' as const, numberLabel: undefined }
      : {}
    clearFormatInBlock(el, range, snapshot)
    selectionRef.current = snapshot
    updateBlock(blockId, { ...typePatch, align: undefined, html: cleanDecoratedHtml(el), text: el.innerText })
    rememberSelection()
  }

  /** 打开统一的颜色面板：锁住当前选区，拾色器切换/多次上色都作用于同一段文字 */
  const openColorPanel = (left: number, top: number) => {
    const cross = crossSelection()
    if (cross) {
      // 跨块选区由引擎自绘高亮、原生选区折叠，不能再用单块快照驱动颜色命令
      colorCrossRef.current = { from: { ...cross.from }, to: { ...cross.to } }
      colorTargetRef.current = null
      selectionRef.current = null
    } else {
      colorCrossRef.current = null
      const snapshot = readSelectionSnapshot()
      if (snapshot) selectionRef.current = snapshot
      colorTargetRef.current = selectionRef.current
    }
    setColorPanel({
      left: Math.max(130, Math.min(left, window.innerWidth - 130)),
      top: Math.max(12, Math.min(top, window.innerHeight - 380)),
    })
  }

  /** 颜色面板：null 为「无颜色」，文字色回到编辑器默认色，背景色设为透明 */
  const applyColor = (command: 'foreColor' | 'hiliteColor', color: string | null) => {
    const cross = crossSelection() ?? colorCrossRef.current
    if (cross) {
      // 跨块选区：逐段执行颜色命令并一次 commit，保留高亮与工具栏，撤销一步恢复所有块
      const firstEl = getBlockEl(containerRef.current, cross.from.blockId)
      const root = firstEl ? blockEditRoot(firstEl) : null
      const fallback = command === 'foreColor'
        ? (root ? getComputedStyle(root).color : '#191919')
        : 'transparent'
      execFormatAcross(command, color ?? fallback, cross)
      if (command === 'foreColor') setLastTextColor(color)
      else setLastBgColor(color)
      return
    }
    // 面板内的色块/拾色器会抢焦点，始终以打开面板时的快照为准
    if (colorTargetRef.current) selectionRef.current = colorTargetRef.current
    const blockId = restoreSelection(true)
    if (!blockId) return
    const el = getBlockEl(containerRef.current, blockId)
    const fallback = command === 'foreColor'
      ? (el ? getComputedStyle(el).color : '#191919')
      : 'transparent'
    document.execCommand(command, false, color ?? fallback)
    syncSelectionBlock(blockId)
    if (colorTargetRef.current) selectionRef.current = colorTargetRef.current
    if (command === 'foreColor') setLastTextColor(color)
    else setLastBgColor(color)
  }

  const insertAtSelection = (html: string) => {
    const blockId = restoreSelection(true)
    if (!blockId) return
    document.execCommand('insertHTML', false, html)
    syncSelectionBlock(blockId)
  }

  const insertInlineCode = () => {
    if (!restoreSelection(true)) return
    const text = window.getSelection()?.toString() ?? ''
    if (!text) return
    document.execCommand('insertHTML', false, `<code>${escapeHtml(text)}</code>`)
    syncSelectionBlock()
  }

  const applyLink = () => {
    // WebView 里 input 的 onChange 可能滞后于真实 DOM 值（点按钮时 blur 才提交合成事件），
    // 直接读一次 DOM 兜底，避免拿到空 href 后静默 return —— 这正是「点插入没反应」的一类根因。
    const popoverEl = document.querySelector('.kb-be-popover')
    const inputs = popoverEl ? Array.from(popoverEl.querySelectorAll('input')) as HTMLInputElement[] : []
    const href = (linkPopover?.href || inputs[0]?.value || '').trim()
    if (!href) { inputs[0]?.focus(); return }
    const safe = /^(https?:\/\/|mailto:|#|\/|\.\/)/i.test(href) ? href : `https://${href}`
    const labelInput = linkPopover?.label || inputs[1]?.value || ''

    // 跨块自绘选区：原生选区是折叠的，走下面的单块快照会把链接插到末尾块，选中文字纹丝不动。
    // 按 rangeSegments 逐块把选中文字替换成真实 <a>，再重建高亮。
    const liveSpan = crossSelection()
    const current = linkCrossRef.current ?? (liveSpan
      ? { from: { ...liveSpan.from }, to: { ...liveSpan.to } }
      : null)
    if (current) {
      const segments = rangeSegmentsOf(current.from, current.to)
      const touched: string[] = []
      segments.forEach((segment) => {
        const blockEl = (segment.startContainer.nodeType === Node.ELEMENT_NODE
          ? segment.startContainer as HTMLElement
          : segment.startContainer.parentElement)?.closest<HTMLElement>('.kb-be-block')
        const blockId = blockEl?.dataset.blockId
        const root = blockEl ? blockEditRoot(blockEl) : null
        if (!blockId || !root) return
        const text = segment.toString()
        // 空段（块间空行）不插链接，避免留下看不见的空 <a>
        if (!text && !labelInput) return
        const anchor = document.createElement('a')
        anchor.setAttribute('href', safe)
        anchor.setAttribute('target', '_blank')
        anchor.setAttribute('rel', 'noreferrer')
        // 跨块时保留各段原文字（长度不变，后续段的端点才不会漂移）；只在空段用输入文字
        anchor.textContent = text || labelInput || safe
        segment.deleteContents()
        segment.insertNode(anchor)
        removeEmptyAnchors(root)
        updateBlock(blockId, { html: cleanDecoratedHtml(root), text: root.innerText })
        touched.push(blockId)
      })
      if (touched.length) {
        suppressSelectionChange()
        applyCrossSelection(current.from, current.to, true)
      }
      rememberSelection()
      linkTargetRef.current = null; linkCrossRef.current = null
      setLinkPopover(null)
      return
    }

    // 优先使用弹层打开时的快照，确保「选中的文字」在输入 URL 后仍然存在
    if (linkTargetRef.current) selectionRef.current = linkTargetRef.current
    let blockId = restoreSelection(true)
    if (!blockId && linkTargetRef.current) {
      // WebView 里焦点切换会让 restoreSelection 的 Range 恢复失败，但快照偏移量通常仍有效：
      // 直接按偏移量重建 Range，避免静默 return 让用户以为按钮点了没反应。
      const snap = linkTargetRef.current
      const fallbackEl = getBlockEl(containerRef.current, snap.blockId)
      if (fallbackEl) {
        try {
          const start = pointAtOffset(fallbackEl, snap.start)
          const end = pointAtOffset(fallbackEl, snap.end)
          const range = document.createRange()
          range.setStart(start.node, start.offset)
          range.setEnd(end.node, end.offset)
          const sel = window.getSelection()
          sel?.removeAllRanges()
          sel?.addRange(range)
          blockId = snap.blockId
        } catch { /* 下方兜底关闭弹层 */ }
      }
    }
    if (!blockId) {
      linkTargetRef.current = null; linkCrossRef.current = null
      setLinkPopover(null)
      return
    }
    const el = getBlockEl(containerRef.current, blockId)
    const selection = window.getSelection()
    if (!el || !selection?.rangeCount) { linkTargetRef.current = null; linkCrossRef.current = null; setLinkPopover(null); return }
    const range = selection.getRangeAt(0)
    // 光标落在已有链接内部时替换整个链接元素：只 selectNodeContents 会留下空 <a> 壳
    const anchorBase = range.startContainer.nodeType === Node.ELEMENT_NODE
      ? range.startContainer as Element
      : range.startContainer.parentElement
    const existing = anchorBase?.closest('a')
    if (range.collapsed && existing?.closest(`[data-block-id="${blockId}"]`)) {
      range.selectNode(existing)
      selection.removeAllRanges()
      selection.addRange(range)
    }
    // 选中文字时优先用选区文字作显示文本；「显示文字」输入可覆盖它。
    // 直接用 Range 插入真实 <a> 节点：execCommand('insertHTML') 在弹层输入框夺取焦点后的
    // 内嵌 WebView 中可能静默失败（选区恢复成功但没有写入 DOM）。
    const label = labelInput || range.toString() || safe
    const anchor = document.createElement('a')
    anchor.setAttribute('href', safe)
    anchor.setAttribute('target', '_blank')
    anchor.setAttribute('rel', 'noreferrer')
    anchor.textContent = label
    range.deleteContents()
    range.insertNode(anchor)
    // 部分替换链接文字后原 <a> 会变成空壳，统一清掉
    removeEmptyAnchors(el)
    const after = document.createRange()
    after.setStartAfter(anchor)
    after.collapse(true)
    selection.removeAllRanges()
    selection.addRange(after)
    syncSelectionBlock(blockId)
    rememberSelection()
    linkTargetRef.current = null; linkCrossRef.current = null
    setLinkPopover(null)
  }

  /** 打开公式弹层时锁住选区：输入框、文件选择器都会让原生选区折叠 */
  const openFormulaPopover = (left: number, top: number) => {
    const snapshot = readSelectionSnapshot()
    formulaTargetRef.current = snapshot
    if (snapshot) selectionRef.current = snapshot
    setFormulaOcrNote('')
    setFormulaOcrBusy(false)
    setFormulaPopover({ left: Math.max(160, Math.min(left, window.innerWidth - 160)), top: Math.max(80, Math.min(top, window.innerHeight - 260)), value: '' })
  }

  const insertFormula = (override?: string) => {
    const value = (override ?? formulaPopover?.value ?? '').trim()
    if (!value) { setFormulaPopover(null); return }
    if (formulaTargetRef.current) selectionRef.current = formulaTargetRef.current
    insertAtSelection(`<span class="kb-be-formula" data-formula="${escapeHtml(value)}">${formulaToHtml(value)}</span>`)
    formulaTargetRef.current = null
    setFormulaOcrNote('')
    setFormulaPopover(null)
  }

  /** 图片公式识别：本地 OCR → 归一化成渲染器语法 → 直接插入正文，失败时保留可手动输入的弹层 */
  const recognizeFormulaImage = async (file: File) => {
    if (!file.type.startsWith('image/')) { setFormulaOcrNote('请选择公式图片'); return }
    setFormulaOcrBusy(true)
    setFormulaOcrNote('正在识别公式图片…')
    try {
      const dataUrl = await readImageFile(file)
      const raw = await recognizeImage(dataUrl, (_progress, stage) => {
        if (stage) setFormulaOcrNote(stage)
      })
      const value = normalizeFormulaText(raw)
      if (!value) throw new Error('未识别到公式内容')
      setFormulaOcrNote('已识别并插入，可继续编辑或撤销')
      insertFormula(value)
    } catch (error) {
      setFormulaOcrNote(`识别失败：${error instanceof Error ? error.message : '请重试或手动输入'}`)
    } finally {
      setFormulaOcrBusy(false)
    }
  }

  /** 文字对齐写入块数据而非 DOM style，保证重新渲染与保存后仍生效 */
  const setAlignment = (align: 'left' | 'center' | 'right' | 'justify') => {
    const blockId = selectionBlockId() ?? toolbar?.blockId
    if (!blockId) return
    updateBlock(blockId, { align })
    setToolbar(null)
  }

  /** 切换块类型（保留文字内容）；可传 blockId 供工具栏下拉使用，避免弹层抢焦点后选区丢失。
   *  只改 type，html/text 一律以「当前 DOM 实际文字」为准；DOM 取不到时回退到 blocks 快照，
   *  绝不用空串覆盖——否则弹层抢焦点 / DOM 卸载瞬间会把整块内容清空。 */
  const convertBlockType = (type: BlockType, explicitId?: string) => {
    const blockId = explicitId ?? selectionBlockId()
    if (!blockId) return
    const el = getBlockEl(containerRef.current, blockId)
    const previous = blocksRef.current.find((block) => block.id === blockId)
    const html = el ? cleanDecoratedHtml(el) : (previous?.html ?? '')
    const domText = el ? (el.innerText ?? '').replace(/\n$/, '') : ''
    const text = el ? domText : (previous?.text ?? '')
    updateBlock(blockId, {
      type,
      html,
      text,
      numberLabel: type === 'number' ? previous?.numberLabel : undefined,
    })
    focusBlock(blockId)
  }

  // 连续 number 块派生显示序号；自定义数字序号成为后续自动编号的新起点
  const displayLabels = useMemo(() => numberLabels(blocks), [blocks])

  return (
    <>
    <div className="kb-be-editor" ref={containerRef}
      onClick={(event) => {
        // 点击正文内嵌图片 → 打开大图灯箱；不渲染缩放工具条/拖拽手柄，保持图片区域干净
        const inlineImg = (event.target as HTMLElement).closest?.('.kb-inline-img img') as HTMLImageElement | null
        if (inlineImg) {
          event.preventDefault()
          setViewingImage({ src: inlineImg.src, alt: inlineImg.alt || '图片' })
          return
        }
        if (slash) dismissSlash()
        if (mention) setMention(null)
        // @ 提及 chip 点击 → 打开目标文档（进入新页面）
        const chip = (event.target as HTMLElement).closest?.('[data-doc-id]') as HTMLElement | null
        if (chip?.dataset.docId) { event.preventDefault(); onNavigateDoc?.(chip.dataset.docId) }
      }}>
      {blocks.map((block, index) => (
        <BlockItem key={block.id} block={block} numberLabel={displayLabels[index] ?? ''} total={blocks.length} docs={docs} fileDocs={fileDocs}
          slashActive={slash?.blockId === block.id}
          showHeadingLevel={levelHintBlockId === block.id}
          slashDismissedQuery={slashDismissRef.current?.blockId === block.id ? slashDismissRef.current.query : null}
          onSlashDismiss={(query) => { slashDismissRef.current = query ? { blockId: block.id, query } : null }}
          mentionActive={mention?.blockId === block.id}
          autoOpenAttach={autoOpenAttachId === block.id}
          onCancelEmptyAttach={() => {
            const el = getBlockEl(containerRef.current, block.id)
            if (el) el.innerHTML = ''
            updateBlock(block.id, { type: 'text', html: '', text: '', attachments: undefined })
            setAutoOpenAttachId(null)
            focusBlock(block.id)
          }}
          onMention={setMention}
          onOpenFile={(att) => setViewingFile(att)}
          onOpenImage={(src, alt) => setViewingImage({ src, alt })}
          onUpdate={(patch) => updateBlock(block.id, patch)}
          onDelete={() => deleteBlock(block.id)}
          onRestoreToText={() => restoreToText(block.id)}
          onExitList={() => exitList(block.id)}
          onMergeWithPrevious={() => mergeWithPrevious(block.id)}
          onMergeWithNext={() => mergeWithNext(block.id)}
          onPastePlainText={(text) => pastePlainTextIntoBlock(block.id, text)}
          onPasteInternalHtml={(html) => {
            const payload = htmlToPieces(html)
            return Boolean(payload && engineRef.current?.pasteRichPayload(payload))
          }}
          onMove={(delta) => reorderBlock(block.id, delta)}
          onEnter={() => handleEnter(block)}
          onSlash={setSlash}
          onNavigateDoc={(docId) => onNavigateDoc?.(docId)}
          updateCell={(row, col, value) => {
            const rows = (block.rows ?? []).map((cells, r) => cells.map((cell, c) => r === row && c === col ? value : cell))
            updateBlock(block.id, { rows })
          }}
          addRow={() => updateBlock(block.id, { rows: [...(block.rows ?? []), ['', '']] })}
          addCol={() => updateBlock(block.id, { rows: (block.rows ?? []).map((row) => [...row, '']) })}
        />
      ))}

      {slash && (
        <div className="kb-be-slash" style={{ left: slash.left, top: slash.top }}
          onMouseDown={(event) => event.preventDefault()} onClick={(event) => event.stopPropagation()}>
          <div className="kb-be-slash-head">
            {slash.query ? '工具列表 · 筛选' : '工具列表'}
            {slash.query ? <span className="kb-be-slash-query">/{slash.query}</span> : null}
          </div>
          {filteredSlash.length === 0 ? <div className="kb-be-slash-empty">没有匹配的块类型</div> : filteredSlash.map((item, index) => (
            <button key={item.id} className={`kb-be-slash-item${index === slashIndex ? ' active' : ''}`}
              onMouseEnter={() => setSlashIndex(index)} onClick={() => applySlashItem(item)}>
              <span className="kb-be-slash-icon">{item.icon}</span>
              <span className="kb-be-slash-name">{item.name}</span>
              <span className="kb-be-slash-hint">{item.hint.split(' ')[0]}</span>
            </button>
          ))}
          <div className="kb-be-slash-foot">↑↓ 选择 · ↵ 插入 · Esc 关闭 · 继续输入自动收起</div>
        </div>
      )}

      {mention && (
        <div className="kb-be-mention-menu" style={{ left: mention.left, top: mention.top }}
          onMouseDown={(event) => event.preventDefault()} onClick={(event) => event.stopPropagation()}>
          <div className="kb-be-slash-head">@ 引用知识库文档</div>
          {filteredMention.length === 0
            ? <div className="kb-be-slash-empty">没有匹配的文档</div>
            : filteredMention.map((doc, index) => {
              const icon = doc.kind === 'file' ? attachmentIcon(doc.fileName ?? '', doc.fileType ?? '') : { label: '📄', cls: 'file' }
              return (
                <button key={doc.id} className={`kb-be-slash-item${index === mentionIndex ? ' active' : ''}`}
                  onMouseEnter={() => setMentionIndex(index)} onClick={() => applyMention(doc)}>
                  <span className={`kb-be-mention-icon ${icon.cls}`}>{icon.label}</span>
                  <span className="kb-be-slash-name">{doc.title || doc.fileName || '无标题'}</span>
                  <span className="kb-be-slash-hint">{doc.kind === 'file' ? '文件' : '页面'}</span>
                </button>
              )
            })}
          <div className="kb-be-slash-foot">↑↓ 选择 · ↵ 插入 · Esc 关闭</div>
        </div>
      )}

      {toolbar && (
        <div className="kb-be-toolbar" style={{ left: toolbar.left, top: toolbar.top }}
          onMouseDown={(event) => {
            // 颜色/输入控件需要正常聚焦，其余按钮保留选区
            if (!(event.target as HTMLElement).closest('input')) event.preventDefault()
          }}>
          <button className={`kb-be-style-btn${styleMenu ? ' active' : ''}`}
            title="文字字号 / 标题级别"
            onClick={() => setStyleMenu((prev) => prev ? null : {
              left: Math.max(90, Math.min(toolbar.left - 220, window.innerWidth - 90)),
              top: toolbar.top + 12, blockId: toolbar.blockId,
            })}>
            {STYLE_OPTIONS.find((item) => item.type === blocks.find((block) => block.id === toolbar.blockId)?.type)?.short ?? '正文'}
            <span className="kb-be-style-caret">▾</span>
          </button>
          <span className="kb-be-tool-sep" />
          <button title="清除格式" onClick={clearFormat}><span className="kb-be-clear-glyph">T</span></button>
          <span className="kb-be-tool-sep" />
          <button title="加粗 (⌘B)" onClick={() => execFormat('bold')}><b>B</b></button>
          <button title="倾斜 (⌘I)" onClick={() => execFormat('italic')}><i>I</i></button>
          <button title="下划线 (⌘U)" onClick={() => execFormat('underline')}><u>U</u></button>
          <button title="删除线 (⌘⇧X)" onClick={() => execFormat('strikeThrough')}><s>S</s></button>
          <span className="kb-be-tool-sep" />
          <button title="左对齐" onClick={() => setAlignment('left')}><span className="kb-be-align-glyph" data-align="left">≡</span></button>
          <button title="居中对齐" onClick={() => setAlignment('center')}><span className="kb-be-align-glyph" data-align="center">≡</span></button>
          <button title="右对齐" onClick={() => setAlignment('right')}><span className="kb-be-align-glyph" data-align="right">≡</span></button>
          <button title="两端对齐" onClick={() => setAlignment('justify')}><span className="kb-be-align-glyph" data-align="justify">≡</span></button>
          <span className="kb-be-tool-sep" />
          <button title="超链接 (⌘K)" onClick={() => openLinkPopover(toolbar.left, toolbar.top + 10)}>↗</button>
          <button title="颜色" className={colorPanel ? 'active' : ''}
            onClick={() => openColorPanel(toolbar.left, toolbar.top + 10)}><span className="kb-be-color-glyph">A</span></button>
          <span className="kb-be-tool-sep" />
          <button title="行内公式" onClick={() => openFormulaPopover(toolbar.left, toolbar.top + 10)}>∑</button>
          <SymbolPicker compact title="插入符号" onPick={(symbol) => insertAtSelection(`<span>${escapeHtml(symbol)}</span>`)} />
          <button title="行内代码 (⌘E)" onClick={insertInlineCode}>{'<>'}</button>
        </div>
      )}

      {styleMenu && (
        <div className="kb-be-style-menu" style={{ left: styleMenu.left, top: styleMenu.top }}
          onMouseDown={(event) => event.preventDefault()} onClick={(event) => event.stopPropagation()}>
          <div className="kb-be-style-head">文字字号 / 标题级别</div>
          {STYLE_OPTIONS.map((item) => (
            <button key={item.type}
              className={`kb-be-style-option style-${item.cls}${blocks.find((block) => block.id === styleMenu.blockId)?.type === item.type ? ' active' : ''}`}
              onClick={() => { convertBlockType(item.type, styleMenu.blockId); setStyleMenu(null) }}>
              <span className="kb-be-style-preview">{item.name}</span>
              <span className="kb-be-style-tag">{item.cls === 'body' ? '正文' : `H${item.cls.slice(1)}`}</span>
            </button>
          ))}
        </div>
      )}

      {linkPopover && (
        <div className="kb-be-popover" style={{ left: linkPopover.left, top: linkPopover.top }}>
          <div className="kb-be-popover-title">插入超链接</div>
          <input autoFocus className="kb-be-input" placeholder="https://example.com" value={linkPopover.href}
            onChange={(e) => setLinkPopover({ ...linkPopover, href: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); applyLink() }
              if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); linkTargetRef.current = null; linkCrossRef.current = null; setLinkPopover(null) }
            }} />
          <input className="kb-be-input" placeholder="显示文字（可选）" value={linkPopover.label}
            onChange={(e) => setLinkPopover({ ...linkPopover, label: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); applyLink() }
              if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); linkTargetRef.current = null; linkCrossRef.current = null; setLinkPopover(null) }
            }} />
          <div className="kb-be-popover-actions">
            <button className="btn btn-sm" onMouseDown={(e) => e.preventDefault()}
              onClick={() => { linkTargetRef.current = null; linkCrossRef.current = null; setLinkPopover(null) }}>取消</button>
            <button className="btn btn-primary btn-sm" onMouseDown={(e) => e.preventDefault()} onClick={applyLink}>插入</button>
          </div>
        </div>
      )}

      {formulaPopover && (
        <div className="kb-be-popover" style={{ left: formulaPopover.left, top: formulaPopover.top }}
          onPaste={(event) => {
            // 直接粘贴公式截图：与本页图片粘贴走同一条识别链路
            const file = Array.from(event.clipboardData?.items ?? [])
              .filter((item) => item.type.startsWith('image/'))
              .map((item) => item.getAsFile())
              .find((item): item is File => Boolean(item))
            if (!file) return
            event.preventDefault()
            void recognizeFormulaImage(file)
          }}>
          <div className="kb-be-popover-title">插入行内公式 · 可输入或粘贴公式截图识别</div>
          <input autoFocus className="kb-be-input" placeholder="x^2 + \\frac{a}{b} + \\alpha" value={formulaPopover.value}
            onChange={(e) => setFormulaPopover({ ...formulaPopover, value: e.target.value })}
            onKeyDown={(e) => { if (e.key === 'Enter') insertFormula(); if (e.key === 'Escape') setFormulaPopover(null) }} />
          <div className="kb-be-formula-preview" dangerouslySetInnerHTML={{ __html: `<span class="kb-be-formula">${formulaToHtml(formulaPopover.value)}</span>` }} />
          <div className="kb-be-popover-actions">
            <input ref={formulaFileRef} type="file" accept="image/*" hidden
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void recognizeFormulaImage(file)
                e.target.value = ''
              }} />
            <button className="btn btn-sm" disabled={formulaOcrBusy} title="上传公式截图自动识别"
              onClick={() => formulaFileRef.current?.click()}>
              <Icon name="image" size={12} /> {formulaOcrBusy ? '识别中…' : '图片识别'}
            </button>
            <button className="btn btn-sm" onClick={() => setFormulaPopover(null)}>取消</button>
            <button className="btn btn-primary btn-sm" onClick={() => insertFormula()}>插入</button>
          </div>
          {formulaOcrNote ? <div className="kb-be-formula-ocr-note">{formulaOcrNote}</div> : null}
        </div>
      )}

      {colorPanel && (
        <div className="kb-be-color-panel" style={{ left: colorPanel.left, top: colorPanel.top }}
          onMouseDown={(event) => {
            // 色块需要保留选区；拾色器必须放行 mousedown，否则系统取色面板打不开
            if (!(event.target as HTMLElement).closest('input[type="color"]')) event.preventDefault()
          }} onClick={(event) => event.stopPropagation()}>
          <div className="kb-be-color-section">
            <div className="kb-be-color-head">
              <span className="kb-be-color-title">Text Color</span>
              <label className="kb-be-custom-color" title="自定义文字颜色">
                自定义<input type="color" value={lastTextColor ?? '#191919'}
                  onChange={(event) => applyColor('foreColor', event.target.value)} />
              </label>
            </div>
            <div className="kb-be-color-grid">
              {TEXT_COLOR_SWATCHES.map((color, index) => (
                <button key={index} title={color ? color : '默认颜色'}
                  className={`kb-be-color-swatch${lastTextColor === color ? ' selected' : ''}`}
                  onClick={() => applyColor('foreColor', color)}>
                  {color ? <span style={{ color }}>A</span> : <span className="kb-be-color-none" />}
                </button>
              ))}
            </div>
          </div>
          <div className="kb-be-color-section">
            <div className="kb-be-color-head">
              <span className="kb-be-color-title">Background Color</span>
              <label className="kb-be-custom-color" title="自定义文字背景色">
                自定义<input type="color" value={lastBgColor ?? '#FFF3A3'}
                  onChange={(event) => applyColor('hiliteColor', event.target.value)} />
              </label>
            </div>
            <div className="kb-be-color-grid">
              {BG_COLOR_SWATCHES.map((color, index) => (
                <button key={index} title={color ? color : '无背景色'}
                  className={`kb-be-color-swatch kb-be-bg-swatch${lastBgColor === color ? ' selected' : ''}`}
                  onClick={() => applyColor('hiliteColor', color)}>
                  {color ? <span style={{ backgroundColor: color }} /> : <span className="kb-be-color-none" />}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
    {viewingFile && (
      <FileViewer
        fileData={viewingFile.fileData}
        fileName={viewingFile.name}
        fileType={viewingFile.fileType}
        onClose={() => setViewingFile(null)}
      />
    )}
    {viewingImage && (
      <ImageLightbox src={viewingImage.src} alt={viewingImage.alt} onClose={() => setViewingImage(null)} />
    )}
    </>
  )
}

/** 图片大图查看层：支持缩放、下载与 Esc 关闭 */

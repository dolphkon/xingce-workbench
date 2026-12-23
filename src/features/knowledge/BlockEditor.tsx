import { memo, useEffect, useMemo, useRef, useState, type ClipboardEvent as ReactClipboardEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import type { DocAttachment, DocBlock, BlockType, KnowledgeDoc } from '../../types'
import { escapeHtml, makeBlock } from '../../lib/blocks'
import { pasteLines, sliceAtCaret } from './blockEditing'
import { normalizeFormulaText } from './formulaText'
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

/** 选区快照：存块 id + 块内纯文本偏移，而非裸 Range。
 *  弹层输入框聚焦会让原 Range 的 DOM 节点失效；按偏移重建 Range 才能稳定恢复选区。 */
type SelectionSnapshot = { blockId: string; start: number; end: number; range: Range | null }
/** 跨块选区端点：块 id + 块内可见字符偏移，不依赖原生 caret 的跨 host 能力 */
type CrossPoint = { blockId: string; offset: number }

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

function BlockItem({
  block, total, numberLabel, docs, fileDocs, slashActive, showHeadingLevel, slashDismissedQuery, onSlashDismiss, onUpdate, onDelete, onRestoreToText, onExitList,
  onMergeWithPrevious, onMergeWithNext, onPastePlainText, onMove, onEnter,
  onSlash, onNavigateDoc,
  autoOpenAttach, onCancelEmptyAttach, onOpenFile, onOpenImage, onMention, mentionActive, updateCell, addRow, addCol,
}: BlockItemProps) {
  const ref = useRef<HTMLDivElement>(null)
  const videoFrameRef = useRef<HTMLDivElement>(null)
  const imageStageRef = useRef<HTMLDivElement>(null)
  const imageRef = useRef<HTMLImageElement>(null)
  const pendingImageWidth = useRef(block.imgWidth ?? 100)
  const lastHtml = useRef(block.html)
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
      return
    }
    // 类型切换（如附件取消后回到文本块）时强制同步 DOM，避免残留上一次的输入
    if (!mounted.current || block.html !== lastHtml.current) {
      el.innerHTML = block.html
      lastHtml.current = block.html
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
      // 内部跨段复制带 data-kb-cross 标记：内容是「每段一个 <div>」，走纯文本拆块
      // 才能还原为逐块段落；当作外部富文本交给浏览器会把整段塞进一个块，破坏段距。
      const internalCross = /data-kb-cross/.test(html)
      const hasRichHtml = !internalCross && /<\s*[a-z][\s\S]*>/i.test(html)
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
    const empty = isBlockEmpty(block, ref.current)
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
        {block.type === 'quote' && <span className="kb-be-quote-marker" />}
        {isRich ? (
          <div ref={ref} className={`kb-be-content kb-be-content-${block.type}`} contentEditable
            style={block.align ? { textAlign: block.align } : undefined}
            suppressContentEditableWarning spellCheck={false} data-placeholder={placeholderOf(block.type)}
            onInput={handleInput} onPaste={handlePaste} onKeyDown={handleKeyDown} />
        ) : renderSpecial()}
      </div>
    </div>
  )
}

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
  /** 跨块选区：每块是独立 editing host，浏览器原生选区无法跨块。
   *  Shift 点击/方向键跨块时改用 Range + CSS Highlight 呈现，并接管复制/删除；
   *  块内选区仍走浏览器原生，不影响输入、工具栏与所有既有功能。 */
  const crossRangeRef = useRef<{ from: CrossPoint; to: CrossPoint } | null>(null)
  const crossAnchorRef = useRef<CrossPoint | null>(null)
  const crossForwardRef = useRef(true)
  /** 无 CSS Custom Highlight API 的 WebView（如 WorkBuddy 内嵌）用覆盖层画跨块高亮，不依赖原生选区 */
  const crossOverlayRef = useRef<HTMLDivElement | null>(null)
  /** 自绘选区会主动折叠原生选区，浏览器随后补发的 selectionchange 必须被吞掉，
   *  否则刚画好的高亮会被自己的兜底清空逻辑误判为「用户放弃选区」而立即擦掉。
   *  旧实现是纯计数器：+1 后依赖浏览器补发一次 selectionchange 来 -1；但 WorkBuddy WebView
   *  等环境经常不补发，计数永久残留，之后用户点空白处产生的真实 selectionchange 被吞，
   *  高亮/工具栏就再也不消失（用户截图现象）。改为带时间戳、短窗口自动过期的抑制：
   *  一次抑制只在 SUPPRESS_TTL 内有效，超时自动作废，绝不跨交互残留。 */
  const suppressSelectionChangeRef = useRef(0)
  const suppressUntilRef = useRef(0)
  const SUPPRESS_TTL = 120
  const suppressSelectionChange = () => {
    suppressSelectionChangeRef.current += 1
    // 每次抑制都把有效期重置；窗口内没等到补发事件也会在下次读取时自动清零
    suppressUntilRef.current = performance.now() + SUPPRESS_TTL
  }
  /** 读取一次抑制额度：过期则整批作废，避免陈旧计数吞掉真实用户操作 */
  const takeSelectionChangeSuppression = (): boolean => {
    if (suppressSelectionChangeRef.current <= 0) return false
    if (performance.now() > suppressUntilRef.current) {
      suppressSelectionChangeRef.current = 0
      return false
    }
    suppressSelectionChangeRef.current -= 1
    return true
  }
  /** 右键弹出系统菜单期间，浏览器会重建/折叠原生选区并触发 selectionchange、window.blur，
   *  若照常清理会把跨段选区擦掉，导致菜单里的「剪切/复制/粘贴」作用在错误的光标上。
   *  这段期间暂时锁住 crossRangeRef，让 onCopy/onPaste 仍能按整段选区处理。 */
  const contextMenuHoldRef = useRef(false)
  /** 用户已主动关掉斜杠菜单（Esc / 点空白）→ 记录关闭位置；光标仍在原处且查询词未被删除前不再自动弹回，
   *  否则「Esc 收起了却一打字又冒出来」会让人觉得关不掉。回到行首重新输入 / 时立即解除。 */
  const slashDismissRef = useRef<{ blockId: string; query: string } | null>(null)
  /** 打开链接弹层那一刻的选区快照，输入 URL 期间不被弹层输入框的 selectionchange 覆盖 */
  const linkTargetRef = useRef<SelectionSnapshot | null>(null)
  /** 跨块选区同理：弹层输入框聚焦会让原生选区折叠，onSelectionChange 随即清掉 crossRangeRef。
   *  打开弹层时先复制端点，提交时按这份快照替换各块文字。 */
  const linkCrossRef = useRef<{ from: CrossPoint; to: CrossPoint } | null>(null)
  /** 颜色面板同理：连续设置文字色/背景色/自定义色时，始终作用于同一段选区 */
  const colorTargetRef = useRef<SelectionSnapshot | null>(null)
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
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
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
    window.addEventListener('keydown', handler, true)
    return () => window.removeEventListener('keydown', handler, true)
  })

  useEffect(() => {
    if (!slash && !mention) return
    const handler = (event: KeyboardEvent) => {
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
    window.addEventListener('keydown', handler, true)
    return () => window.removeEventListener('keydown', handler, true)
  })

  useEffect(() => {
    /** 标题级别注释：只在「光标位于段首」或「有选中文字」时出现。
     *  挂在父级唯一监听上，逐块组件不各自响应 selectionchange。 */
    const updateLevelHint = () => {
      let next: string | null = null
      const selection = window.getSelection()
      if (selection?.rangeCount && !crossRangeRef.current) {
        const range = selection.getRangeAt(0)
        const node = range.startContainer.nodeType === Node.ELEMENT_NODE
          ? range.startContainer as HTMLElement
          : range.startContainer.parentElement
        const host = node?.closest<HTMLElement>('[contenteditable]')
        const blockId = host?.closest<HTMLElement>('[data-block-id]')?.dataset.blockId
        const block = blockId ? blocksRef.current.find((item) => item.id === blockId) : null
        if (host && block && /^h[1-6]$/.test(block.type)) {
          const atStart = textOffsetIn(host, range.startContainer, range.startOffset) === 0
          next = !selection.isCollapsed || atStart ? block.id : null
        }
      }
      // selectionchange 在拖拽/全选期间高频触发：值不变就不 setState，避免无谓重渲染打断原生选区
      if (levelHintRef.current !== next) {
        levelHintRef.current = next
        setLevelHintBlockId(next)
      }
    }
    const handler = () => {
      updateLevelHint()
      const selection = window.getSelection()
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
        // 弹层输入框聚焦会让编辑器选区折叠，此时不能关闭弹层
        const inPopover = document.activeElement?.closest?.('.kb-be-popover')
        // 自绘跨块选区（尤其 Cmd+A 全选）期间原生选区一直是折叠的，这时的 selectionchange
        // 只是我们自己折叠造成的回声，不能把工具栏连带关掉，否则「全选 → 加粗/改样式」用不了。
        if (crossRangeRef.current) return
        setToolbar(null)
        if (!inPopover) {
          setLinkPopover(null)
          setFormulaPopover(null)
          linkTargetRef.current = null; linkCrossRef.current = null
        }
        return
      }
      const range = selection.getRangeAt(0)
      if (!containerRef.current?.contains(range.commonAncestorContainer)) { setToolbar(null); return }
      let node: Node | null = range.startContainer
      while (node && !(node instanceof HTMLElement && node.dataset.blockId)) node = node.parentNode
      const blockId = node instanceof HTMLElement ? node.dataset.blockId : undefined
      if (!blockId) return
      const snapshot = readSelectionSnapshot()
      if (snapshot) selectionRef.current = snapshot
      // 跨块原生选区：起点块 id 仍可用，选区文本取 range 本身（跨块时 readSelectionSnapshot 会折叠）
      const rect = range.getBoundingClientRect()
      setToolbar({
        blockId,
        left: Math.max(240, Math.min(rect.left + rect.width / 2, window.innerWidth - 240)),
        top: Math.max(48, rect.top - 6),
      })
    }
    document.addEventListener('selectionchange', handler)
    return () => document.removeEventListener('selectionchange', handler)
  }, [])

  // 颜色面板：点面板/工具栏之外或按 Esc 收起；面板内 mousedown 已阻止默认，选区不会丢失
  useEffect(() => {
    if (!colorPanel) return
    const close = () => { setColorPanel(null); colorTargetRef.current = null }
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

  useEffect(() => {
    // 挂到正文滚动容器而非编辑器本身：点击编辑器下方的留白区也要能落光标。
    const scroll = containerRef.current?.closest<HTMLElement>('.fw-doc-scroll, .kb-immersive-scroll')
    if (!scroll) return
    // 关键：只在 mousedown 当日处理，不再监听 click。
    // 浏览器把拖选/拖拽/复制粘贴/右键菜单产生的 click 派发到 mousedown 与 mouseup 的
    // 共同祖先（.kb-be-editor / .fw-doc-canvas），任何基于 click 的启发式判断都可能漏网。
    // 这里只认用户真实按下的那一下，合成 click 无论目标是谁都不会再触碰焦点。
    let clipboardActive = false
    const markClipboard = () => {
      clipboardActive = true
      window.setTimeout(() => { clipboardActive = false }, 0)
    }
    const onDown = (event: MouseEvent) => {
      if (event.button !== 0) return
      // 剪贴板事件处理期间 WebView 可能补发鼠标事件，直接忽略
      if (clipboardActive) return
      const target = event.target as HTMLElement | null
      if (!target) return
      // 已有非折叠选区（含标题里的选区）时，用户意图是选中文字而不是落光标
      if (!window.getSelection()?.isCollapsed) return
      // 块内部、可交互控件与各类浮层交给各自 handler，不在这里抢焦点
      if (target.closest('.kb-be-block')) return
      if (target.closest('button, input, select, textarea, a, [contenteditable="true"]')) return
      if (target.closest('.kb-be-toolbar, .kb-be-popover, .kb-be-slash, .kb-be-mention-menu, .kb-be-color-panel, .kb-be-attach-modal, .be-lightbox')) return
      // 阻止浏览器把焦点挪到滚动容器等区块，避免后续焦点/滚动抖动
      event.preventDefault()
      focusTrailingBlock()
    }
    document.addEventListener('copy', markClipboard, true)
    document.addEventListener('cut', markClipboard, true)
    document.addEventListener('paste', markClipboard, true)
    scroll.addEventListener('mousedown', onDown, true)
    return () => {
      document.removeEventListener('copy', markClipboard, true)
      document.removeEventListener('cut', markClipboard, true)
      document.removeEventListener('paste', markClipboard, true)
      scroll.removeEventListener('mousedown', onDown, true)
    }
  }, [])

  // ===== 跨块自由选区 =====
  // 每个正文块是独立的 editing host，浏览器原生选区无法跨块：指针一旦移出锚点块，浏览器就把选区
  // 折叠到块边界，于是出现「拖到第二段只选中第一段开头几个字」「Shift+点击没反应」「标题选不到正文」。
  // 这里不依赖浏览器拖拽行为，改为「元素级」自建选区：
  //   1. 端点只记 blockId + 块内字符偏移（由行盒几何算出，不依赖跨 host 的 caret API）；
  //   2. 按住超过阈值后立刻接管选区（临时 user-select:none，每次重算），指针抬起立即还原；
  //   3. 高亮优先 CSS Custom Highlight，不可用时退回绝对定位覆盖层（只负责视觉）；
  //   4. 复制/剪切/删除/Shift+方向键按块内区间精确执行。
  // 未达阈值前完全放行原生行为，块内选区、输入、工具栏、图片拖拽等既有功能不变。
  const CROSS_HIGHLIGHT = 'kb-cross-selection'
  const highlightSupported = typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined'

  /** 覆盖层画高亮：Range.getClientRects() 在跨 editing host 时仍返回全部行矩形，
   *  不写原生 selection、不依赖 CSS.highlights，Webview/老浏览器同样可见。 */
  const paintCrossOverlay = (range: Range) => {
    const host = containerRef.current?.closest<HTMLElement>('.fw-doc-scroll, .kb-immersive-scroll')
    if (!host) return
    let overlay = crossOverlayRef.current
    if (!overlay || overlay.parentElement !== host) {
      overlay = document.createElement('div')
      overlay.className = 'kb-cross-overlay'
      host.appendChild(overlay)
      crossOverlayRef.current = overlay
    }
    const base = host.getBoundingClientRect()
    for (const rect of Array.from(range.getClientRects())) {
      if (rect.width < 0.5 || rect.height < 0.5) continue
      const mark = document.createElement('span')
      mark.className = 'kb-cross-mark'
      mark.style.left = `${rect.left - base.left + host.scrollLeft}px`
      mark.style.top = `${rect.top - base.top + host.scrollTop}px`
      mark.style.width = `${rect.width}px`
      mark.style.height = `${rect.height}px`
      overlay.appendChild(mark)
    }
  }

  /** 拖拽期临时锁 user-select：阻止浏览器继续按自己的规则改写选区；抬起立即还原，块内拖选不受影响 */
  const selectLockRef = useRef<{ prev: string; prevTouch: string } | null>(null)
  const lockNativeSelection = () => {
    if (selectLockRef.current) return
    const rootEl = document.documentElement
    selectLockRef.current = { prev: rootEl.style.userSelect, prevTouch: rootEl.style.webkitUserSelect }
    rootEl.style.userSelect = 'none'
    rootEl.style.webkitUserSelect = 'none'
  }
  const unlockNativeSelection = () => {
    const lock = selectLockRef.current
    if (!lock) return
    const rootEl = document.documentElement
    rootEl.style.userSelect = lock.prev
    rootEl.style.webkitUserSelect = lock.prevTouch
    selectLockRef.current = null
  }

  /** 原生选区同步到某个 DOM point（折叠），拖拽结束后光标留在正确位置，不会跳到文末 */
  const syncNativeCaret = (node: Node | null, offset: number) => {
    if (!node) return
    try {
      const sel = window.getSelection()
      if (!sel) return
      const caret = document.createRange()
      caret.setStart(node, offset)
      caret.collapse(true)
      sel.removeAllRanges()
      sel.addRange(caret)
    } catch { /* 节点已失效时忽略 */ }
  }

  /** 高亮属于「自绘选区」，必须有人负责收回：任何重新落光标、原生选区变化、
   *  文档失焦都必须清掉，否则会出现「鼠标已松手、文字还是蓝底」的残留。
   *  resetAnchor=false 用于「内部迁移重新落锚点」的场景，保留新锚点不被清空。 */
  const clearCrossSelection = (resetAnchor = true) => {
    crossRangeRef.current = null
    if (resetAnchor) {
      crossAnchorRef.current = null
      // 用户放弃选区（点空白/Esc/失焦/剪贴板收尾）：高亮和工具栏必须一起收。
      // 过去只清高亮，工具栏靠 selectionchange 间接关，WebView 下补发事件缺失时
      // 就残留成「高亮没了、工具条还悬着」（用户截图现象）。resetAnchor=false 用于
      // 内部迁移重新落锚点，那类名下一拍会重新定位工具栏，不能在这里清。
      setToolbar(null)
    }
    if (highlightSupported) CSS.highlights.delete(CROSS_HIGHLIGHT)
    const overlay = crossOverlayRef.current
    if (overlay) { overlay.textContent = ''; overlay.remove(); crossOverlayRef.current = null }
  }

  /** 可编辑内容根（正文 / 图片说明）：聚焦与字符偏移都以它为单位 */
  const blockEditRoot = (el: HTMLElement): HTMLElement | null =>
    el.querySelector<HTMLElement>('.kb-be-content, .kb-be-caption') ?? (el.isContentEditable ? el : null)

  /** 参与跨块选区的块根元素（文档顺序，排除浮层与工具条） */
  const crossBlockEls = (): HTMLElement[] => {
    const editor = containerRef.current
    if (!editor) return []
    return Array.from(editor.querySelectorAll<HTMLElement>('.kb-be-block'))
      .filter((el) => Boolean(el.dataset.blockId) && !el.closest('.kb-be-slash, .kb-be-popover, .kb-be-toolbar'))
  }

  /** 块内可见文本节点（顺序与 Range.toString() 的字符流一致） */
  const blockTextNodes = (root: Node): Text[] => {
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

  const blockTextLength = (root: Node): number => blockTextNodes(root).reduce((sum, node) => sum + (node.textContent?.length ?? 0), 0)

  /** 块内字符偏移 → DOM point */
  const blockPointAt = (root: Node, offset: number): { node: Node; offset: number } => {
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

  /** 文本节点内按 x 二分字符偏移（字符宽度不等也能精确命中，不依赖 caretRangeFromPoint） */
  const offsetAtClientX = (node: Text, x: number): number => {
    const length = node.textContent?.length ?? 0
    if (!length) return 0
    let low = 0
    let high = length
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

  /** 元素内文本按视觉行合并后的行矩形 */
  const lineRectsOf = (root: Node): DOMRect[] => {
    const probe = document.createRange()
    probe.selectNodeContents(root)
    const lines: DOMRect[] = []
    for (const rect of Array.from(probe.getClientRects())) {
      if (rect.height < 2) continue
      const last = lines[lines.length - 1]
      if (last && Math.abs(last.top - rect.top) < Math.max(3, rect.height * 0.4)) {
        const top = Math.min(last.top, rect.top)
        const left = Math.min(last.left, rect.left)
        const right = Math.max(last.right, rect.right)
        const bottom = Math.max(last.bottom, rect.bottom)
        lines[lines.length - 1] = new DOMRect(left, top, right - left, bottom - top)
      } else {
        lines.push(rect)
      }
    }
    return lines
  }

  /** 块的纵向可点范围：空块用 padding 撑出，保证空白行也能落点 */
  const blockBand = (el: HTMLElement): { top: number; bottom: number } => {
    const root = blockEditRoot(el)
    const lines = root ? lineRectsOf(root) : []
    if (lines.length) return { top: lines[0].top, bottom: Math.max(lines[lines.length - 1].bottom, lines[0].top + 4) }
    const rect = el.getBoundingClientRect()
    return { top: rect.top, bottom: Math.max(rect.bottom, rect.top + 8) }
  }

  /** 块内「行 + 列」几何 → 字符偏移。
   *  行顺序用文本行判定（上一行末尾 / 下一行开头稳定），列定位再看该行内全部行盒
   *  （含链接、行内码、公式等原子元素），避免落在它们缝隙时误判为行首。 */
  const offsetInBlock = (el: HTMLElement, x: number, y: number): number => {
    const root = blockEditRoot(el)
    if (!root) return 0
    const lines = lineRectsOf(root)
    const nodes = blockTextNodes(root)
    const total = nodes.reduce((sum, node) => sum + (node.textContent?.length ?? 0), 0)
    if (!lines.length || !nodes.length) return 0
    const first = lines[0]
    const last = lines[lines.length - 1]

    let target = first
    if (y <= first.top + first.height * 0.5) target = first
    else if (y >= last.top + last.height * 0.5) target = last
    else target = lines.find((line) => y >= line.top && y <= line.bottom + 1)
      ?? lines.reduce((best, line) => Math.abs((line.top + line.bottom) / 2 - y) < Math.abs((best.top + best.bottom) / 2 - y) ? line : best, first)

    // 行内所有行盒（文本 + 原子行内元素），列升序；每项带上「该盒之前的字符数」
    type LineBox = { left: number; right: number; from: number; node?: Text }
    const boxes: LineBox[] = []
    let running = 0
    for (const node of nodes) {
      const from = running
      const probe = document.createRange()
      probe.selectNodeContents(node)
      for (const rect of Array.from(probe.getClientRects())) {
        if (rect.height < 2 || Math.abs(rect.top - target.top) >= Math.max(3, target.height * 0.6)) continue
        boxes.push({ left: rect.left, right: rect.right, from, node })
      }
      running += node.textContent?.length ?? 0
    }
    // 原子行内元素（无文本后代的元素）补齐缝隙位置的落点
    const atomWalker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT)
    for (let atom = atomWalker.nextNode(); atom; atom = atomWalker.nextNode()) {
      const element = atom as HTMLElement
      if (element === root || element.querySelector('*') || element.closest('button, select, textarea')) continue
      const rect = element.getBoundingClientRect()
      if (rect.width < 1 || rect.height < 2 || Math.abs(rect.top - target.top) >= Math.max(3, target.height * 0.6)) continue
      const probe = document.createRange()
      probe.selectNodeContents(root)
      probe.setEnd(element, 0)
      boxes.push({ left: rect.left, right: rect.right, from: probe.toString().length })
    }
    const lineBoxes = boxes.filter((box) => Math.abs((box.left + box.right) / 2 - x) < 4 || box.left - 4 <= x)
    if (!lineBoxes.length && x < Math.min(...boxes.map((box) => box.left), first.left)) {
      // 第 0 行左侧空白处 → 块首
      if (target === first) return 0
    }
    if (target === last && x > Math.max(...boxes.map((box) => box.right), last.right)) return total
    if (target === first && x < Math.min(...boxes.map((box) => box.left), first.left)) return 0

    boxes.sort((a, b) => a.left - b.left)
    for (let i = 0; i < boxes.length; i += 1) {
      const box = boxes[i]
      if (x < box.left) return box.from
      if (x <= box.right) {
        if (box.node) return box.from + offsetAtClientX(box.node, x)
        // 原子元素：前半 → 元素前，后半 → 元素后（该元素无文本节点，直接按块总长收尾）
        return x < (box.left + box.right) / 2 ? box.from : total
      }
    }
    return total
  }

  /** 坐标 → 选区端点 */
  const pointAtCoords = (x: number, y: number): CrossPoint | null => {
    const els = crossBlockEls()
    if (!els.length) return null
    const bands = els.map((el) => ({ el, ...blockBand(el), id: el.dataset.blockId ?? '' }))
    if (y <= bands[0].top) return { blockId: bands[0].id, offset: 0 }
    const lastBand = bands[bands.length - 1]
    if (y >= lastBand.bottom) {
      const root = blockEditRoot(lastBand.el)
      return { blockId: lastBand.id, offset: root ? blockTextLength(root) : 0 }
    }
    let band = bands.find((item) => y >= item.top && y <= item.bottom)
    if (!band) {
      // 落在块间空隙：靠近下一块 → 下一块开头，否则上一块末尾
      for (let i = 0; i < bands.length - 1; i += 1) {
        if (y > bands[i].bottom && y < bands[i + 1].top) {
          const nextRoot = blockEditRoot(bands[i + 1].el)
          const nextLines = nextRoot ? lineRectsOf(nextRoot) : []
          const nearNext = nextLines.length ? y > (bands[i].bottom + nextLines[0].top) / 2 : false
          if (nearNext) return { blockId: bands[i + 1].id, offset: 0 }
          const prevRoot = blockEditRoot(bands[i].el)
          return { blockId: bands[i].id, offset: prevRoot ? blockTextLength(prevRoot) : 0 }
        }
      }
      band = bands.reduce((best, item) => Math.abs((item.top + item.bottom) / 2 - y) < Math.abs((best.top + best.bottom) / 2 - y) ? item : best, bands[0])
    }
    const root = blockEditRoot(band.el)
    if (!root) return { blockId: band.id, offset: 0 }
    return { blockId: band.id, offset: offsetInBlock(band.el, x, y) }
  }

  /** 文档序比较 */
  const comparePoints = (a: CrossPoint, b: CrossPoint): number => {
    if (a.blockId === b.blockId) return a.offset - b.offset
    const els = crossBlockEls()
    const ia = els.findIndex((el) => el.dataset.blockId === a.blockId)
    const ib = els.findIndex((el) => el.dataset.blockId === b.blockId)
    return ia - ib
  }

  /** 端点区间 → 每块一段 Range（视觉、复制、删除共用同一份分段结果）。
   *  段间只以「块边界」为分隔：起点段取 [from.offset, 段尾]、中间段取整段、终点段取 [段首, to.offset]，
   *  绝不插入空格或其他字符来连接选区，也不改动原块的换行与排版。 */
  const rangeSegments = (from: CrossPoint, to: CrossPoint): Range[] => {
    const els = crossBlockEls()
    const fromIndex = els.findIndex((el) => el.dataset.blockId === from.blockId)
    const toIndex = els.findIndex((el) => el.dataset.blockId === to.blockId)
    if (fromIndex < 0 || toIndex < 0) return []
    const segments: Range[] = []
    for (let i = fromIndex; i <= toIndex; i += 1) {
      const el = els[i]
      const root = blockEditRoot(el)
      if (!root) continue
      const startOffset = i === fromIndex ? from.offset : 0
      const endOffset = i === toIndex ? to.offset : blockTextLength(root)
      if (startOffset > endOffset) continue
      const start = blockPointAt(root, startOffset)
      const end = blockPointAt(root, endOffset)
      try {
        const range = document.createRange()
        range.setStart(start.node, start.offset)
        range.setEnd(end.node, end.offset)
        segments.push(range)
      } catch { /* 跳过异常块 */ }
    }
    return segments
  }

  /** 覆盖层绘制：必须按「块内子 Range」画。
   *  跨 editing host 的 Range 会多返回一个覆盖整段的外框矩形（跨块包围盒），
   *  直接用它画高亮会在块间多出一条色带，所以每段先在所在块内重新收窄。 */
  const paintSegmentsOverlay = (segments: Range[]) => {
    segments.forEach((segment) => {
      const startEl = (segment.startContainer.nodeType === 1 ? segment.startContainer as HTMLElement : segment.startContainer.parentElement)
      const blockEl = startEl?.closest<HTMLElement>('.kb-be-block')
      const root = blockEl ? blockEditRoot(blockEl) : null
      if (!root) { paintCrossOverlay(segment); return }
      const local = document.createRange()
      local.selectNodeContents(root)
      try {
        local.setStart(segment.startContainer, segment.startOffset)
        local.setEnd(segment.endContainer, segment.endOffset)
      } catch {
        paintCrossOverlay(segment)
        return
      }
      paintCrossOverlay(local)
    })
  }

  /** 呈现选区：高亮（Highlight / 覆盖层）+ 原生 caret 同步到焦点端；撤销拖拽后光标不跳文末。
   *  keepToolbar=true 用于 Cmd+A 这类「仅靠键盘就能出工具栏」的路径（原生全选本来会弹工具栏），
   *  拖拽过程中则必须关掉，否则鼠标一路拖一路重算工具栏。 */
  const applyCrossSelection = (from: CrossPoint, to: CrossPoint, keepToolbar = false) => {
    const segments = rangeSegments(from, to)
    if (!segments.length) { clearCrossSelection(); return }
    // 只有真正包含字符的段才画高亮：空段落块 / 端点落在块边界产生的零长段不应被涂色，
    // 否则会出现「靠空白/空格把几段连起来」的视觉误导。复制仍用完整 segments 保留空行语义。
    const paintSegments = segments.filter((segment) => segment.toString().length > 0)
    crossRangeRef.current = { from, to }
    if (highlightSupported) {
      CSS.highlights.set(CROSS_HIGHLIGHT, new Highlight(...paintSegments))
      const overlay = crossOverlayRef.current
      if (overlay) { overlay.textContent = ''; overlay.remove(); crossOverlayRef.current = null }
    } else {
      const host = containerRef.current?.closest<HTMLElement>('.fw-doc-scroll, .kb-immersive-scroll')
      if (host) {
        let overlay = crossOverlayRef.current
        if (!overlay || overlay.parentElement !== host) {
          overlay = document.createElement('div')
          overlay.className = 'kb-cross-overlay'
          host.appendChild(overlay)
          crossOverlayRef.current = overlay
        }
        overlay.textContent = ''
        paintSegmentsOverlay(paintSegments)
      }
    }
    // 原生选区折叠到焦点端：输入、撤销、输入法都有正确基线；视觉仍由高亮呈现。
    // 这次折叠会补发 selectionchange，跳过它，否则刚画好的高亮会被当成「用户放弃选区」清掉。
    const tail = segments[segments.length - 1]
    suppressSelectionChange()
    syncNativeCaret(tail.endContainer, tail.endOffset)
    if (keepToolbar) {
      // 自绘选区不开原生选区，工具栏那条 selectionchange 监听不会触发，这里直接定位：
      // 取首个有字段的首行做定位基准，效果与原生全选一致。
      // 必须延到下一拍：紧跟着的折叠会补发 selectionchange，那个监听会把 toolbar 置空。
      const first = paintSegments[0] ?? segments[0]
      const firstRect = first.getBoundingClientRect()
      const anchorBlockId = from.blockId
      window.setTimeout(() => {
        if (!crossRangeRef.current) return
        setToolbar({
          blockId: anchorBlockId,
          left: Math.max(240, Math.min(firstRect.left + firstRect.width / 2, window.innerWidth - 240)),
          top: Math.max(48, firstRect.top - 6),
        })
      }, 0)
    } else {
      setToolbar(null)
    }
  }

  /** 跨块选区是否真的覆盖了字符（逐块字符串不都为空） */
  const crossHasContent = (from: CrossPoint, to: CrossPoint): boolean =>
    rangeSegments(from, to).some((range) => range.toString().length > 0)

  /** 块内 Shift+方向键是否即将越出当前块（越界后原生就选不动了，必须提前接管） */
  const willLeaveBlock = (snap: { from: CrossPoint; to: CrossPoint }, key: string): boolean => {
    const els = crossBlockEls()
    const index = els.findIndex((el) => el.dataset.blockId === snap.to.blockId)
    if (index < 0) return false
    const root = blockEditRoot(els[index])
    if (!root) return false
    const total = blockTextLength(root)
    // 永远看「焦点端」：正向选区焦点在 to，反向在 from（adoptNativeSelection 已归一化为正向，
    // 但用户可能用 Shift+Left 反向选中，故两端都判）
    if (key === 'ArrowRight') return Math.max(snap.from.offset, snap.to.offset) >= total
    if (key === 'ArrowLeft') return Math.max(snap.from.offset, snap.to.offset) <= 0
    return key === 'ArrowDown' ? index < els.length - 1 : index > 0
  }

  /** DOM point（某块内）→ 块内字符偏移 */
  const nativeOffsetIn = (root: HTMLElement, node: Node, offset: number): number => {
    let total = 0
    const nodes = blockTextNodes(root)
    for (const textNode of nodes) {
      if (textNode === node) return total + Math.min(offset, textNode.textContent?.length ?? 0)
      if (textNode.contains(node)) {
        // 落点在节点边界（元素节点）时，按该节点之前的文本长度计
        return total
      }
      total += textNode.textContent?.length ?? 0
    }
    return node === root ? Math.min(offset, total) : total
  }

  /** 原生选区（可能在单块内）→ 跨块选区端点；取不到时返回 null */
  const adoptNativeSelection = (): { from: CrossPoint; to: CrossPoint } | null => {
    const native = window.getSelection()
    if (!native || !native.rangeCount || native.isCollapsed) return null
    const range = native.getRangeAt(0)
    const blockOf = (node: Node): HTMLElement | null => {
      const el = node.nodeType === 1 ? (node as HTMLElement) : node.parentElement
      return el?.closest<HTMLElement>('.kb-be-block') ?? null
    }
    const startBlock = blockOf(range.startContainer)
    const endBlock = blockOf(range.endContainer)
    const startRoot = startBlock ? blockEditRoot(startBlock) : null
    const endRoot = endBlock ? blockEditRoot(endBlock) : null
    if (!startBlock?.dataset.blockId || !endBlock?.dataset.blockId || !startRoot || !endRoot) return null
    const from: CrossPoint = { blockId: startBlock.dataset.blockId, offset: nativeOffsetIn(startRoot, range.startContainer, range.startOffset) }
    const to: CrossPoint = { blockId: endBlock.dataset.blockId, offset: nativeOffsetIn(endRoot, range.endContainer, range.endOffset) }
    const ordered = comparePoints(from, to) <= 0 ? { from, to } : { from: to, to: from }
    crossRangeRef.current = ordered
    crossAnchorRef.current = ordered.from
    crossForwardRef.current = true
    return ordered
  }

  /** 跨块删除：逐块 deleteContents 后对受影响块派发 input 走既有落盘链路。
   *  返回删除后光标应停的位置（原选区起点对应的 DOM point），供调用方落光标。 */
  const deleteCrossSelection = (): { node: Node; offset: number } | null => {
    const current = crossRangeRef.current
    if (!current) return null
    const segments = rangeSegments(current.from, current.to)
    if (!segments.length) { clearCrossSelection(); return null }
    const roots = new Set<HTMLElement>()
    segments.forEach((range) => {
      const holder = range.startContainer instanceof HTMLElement ? range.startContainer : range.startContainer.parentElement
      const blockEl = holder?.closest<HTMLElement>('.kb-be-block')
      const root = blockEl ? blockEditRoot(blockEl) : null
      if (root) roots.add(root)
    })
    // 先记住起点（删除会让原节点失效），起点块在删除后是空的话要重新定位到块首位
    const startRange = segments[0]
    let caret: { node: Node; offset: number } | null = null
    try { caret = { node: startRange.startContainer, offset: startRange.startOffset } } catch { caret = null }
    // 从后往前删：前序删除不会让后续节点的偏移失效
    ;[...segments].reverse().forEach((range) => {
      try { range.deleteContents() } catch { /* 节点已失效，忽略 */ }
    })
    roots.forEach((root) => root.dispatchEvent(new Event('input', { bubbles: true })))
    // 删除后原起点节点可能已脱离文档，改用端点重新取一次
    const fromEl = crossBlockEls().find((el) => el.dataset.blockId === current.from.blockId)
    const fromRoot = fromEl ? blockEditRoot(fromEl) : null
    const safeCaret = caret && caret.node.isConnected && fromRoot?.contains(caret.node)
      ? caret
      : fromRoot ? blockPointAt(fromRoot, current.from.offset) : null
    clearCrossSelection()
    return safeCaret
  }

  /** 跨段选区「数据层原子删除/替换」：直接在 blocks 数组上一次性重建，全程只 commit 一次。
   *  与 deleteCrossSelection（逐块 DOM deleteContents + input 落盘）相比，解决三个痛点：
   *   ① 全选后粘贴/剪切残留一堆空块——真正删除被完全覆盖的中间块；
   *   ② 撤销碎片化——逐块 input 会产生多条历史，这里一次 commit = 一次撤销；
   *   ③ 光标定位——返回块 id + 文本偏移，重渲染后精确落回起点。
   *  crossRangeRef 的 from/to 已按文档序排好（applyCrossSelection 排序）。
   *  insertText 非空时把多行粘贴合并进同一次提交（首行落起点块，其余为独立新块，末行接 tail）。 */
  const crossEditAtomic = (insertText: string | null): { blockId: string; offset: number } | null => {
    const current = crossRangeRef.current
    if (!current) return null
    const all = blocksRef.current
    const fromIdx = all.findIndex((b) => b.id === current.from.blockId)
    const toIdx = all.findIndex((b) => b.id === current.to.blockId)
    if (fromIdx < 0 || toIdx < 0) return null
    const lo = Math.min(fromIdx, toIdx), hi = Math.max(fromIdx, toIdx)
    const els = crossBlockEls()
    const loEl = els.find((el) => el.dataset.blockId === all[lo].id)
    const hiEl = els.find((el) => el.dataset.blockId === all[hi].id)
    const loRoot = loEl ? blockEditRoot(loEl) : null
    const hiRoot = hiEl ? blockEditRoot(hiEl) : null
    if (!loRoot || !hiRoot) return null

    /** 块根 [a,b) 区间的 html + text（cloneContents，不动原 DOM） */
    const slice = (root: HTMLElement, a: number, b: number) => {
      const pa = blockPointAt(root, a)
      const pb = blockPointAt(root, b)
      const range = document.createRange()
      range.setStart(pa.node, pa.offset)
      range.setEnd(pb.node, pb.offset)
      const holder = document.createElement('div')
      try { holder.appendChild(range.cloneContents()) } catch { /* 空片段 */ }
      return { html: cleanDecoratedHtml(holder), text: range.toString() }
    }
    const loLen = blockTextLength(loRoot)
    const hiLen = blockTextLength(hiRoot)
    // 文档序：起点在 lo 块、终点在 hi 块（from/to 已排序，lo=from 块）
    const head = slice(loRoot, 0, Math.min(current.from.offset, loLen))
    const tail = lo === hi
      ? slice(loRoot, Math.min(current.to.offset, loLen), loLen)
      : slice(hiRoot, Math.min(current.to.offset, hiLen), hiLen)

    const anchor = all[lo]
    const endBlock = all[hi]
    const same = lo === hi
    const lines = insertText === null ? [] : pasteLines(insertText)
    const hasInsert = insertText !== null
    const rest = lines.slice(1)
    const firstLine = lines[0] ?? ''
    // 「视觉空白」判定：纯空格 / &nbsp; 段落也算空，避免截图中那种大片空白段落剪切后残留一整块空格。
    const isBlank = (s: string) => s.trim().length === 0

    // 语义（与旧逐块删除一致，但真正删掉被覆盖的中间块、不留空块）：
    //   head 留起点块、tail 留终点块，各自独立，绝不合并（保留原有段落结构）；
    //   同块选区时 head+tail 合并回该块；
    //   中间块（lo+1..hi-1）一律删除。
    // 粘贴：首行接 head 块，其余行作为新块插在起点块之后；tail 始终留在终点块。
    const headFinalHtml = head.html + (hasInsert ? escapeHtml(firstLine) : '')
    const headFinalText = head.text + (hasInsert ? firstLine : '')
    // 纯删除时，被选区覆盖到边界的块只要「剩余内容为空」就整块删除（剪干净，不留空块/空格块）：
    //   - 终点块：tail 为空（全选或从段中拖到段尾）→ 删除
    //   - 起点块：head 为空（从段首拖到段中）→ 删除，光标落到删除区间之后紧邻的保留块
    //   - 粘贴时起点块必留（首行落进去），终点块仅在 tail 非空时留
    const headKept = hasInsert || same || !isBlank(head.text)
    const keepTail = same || !isBlank(tail.text)

    const next: DocBlock[] = []
    for (let i = 0; i < all.length; i += 1) {
      const b = all[i]
      if (i > lo && i < hi) continue // 中间块删除
      if (b.id === anchor.id) {
        if (headKept) {
          next.push({ ...anchor, html: headFinalHtml, text: headFinalText })
          if (hasInsert && rest.length) {
            rest.forEach((line) => next.push(makeBlock('text', escapeHtml(line), line)))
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
    // 至少留一个块；若起点块被删，光标落到删除区间之后紧邻的保留块（否则新建空块）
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
      const lastAdded = next[next.findIndex((b) => b.id === anchor.id) + rest.length]
      if (lastAdded) { focusId = lastAdded.id; focusOffset = rest[rest.length - 1].length }
    }
    commit(next)
    clearCrossSelection()
    return { blockId: focusId, offset: focusOffset }
  }

  /** 供复制/剪切使用的「有效段」：与 rangeSegments 一致，但只裁掉端点落在「非空块边界」
   *  而产生的首尾零长段（Shift+点击块尾/块首会得到「\n段落二…\n段」那种首尾空行）。
   *  关键：选区中间的真正空段落（块本身无文字）必须保留为空串，join 后形成空行，
   *  否则「段落一 / 空段 / 段落三」复制会退化成「段落一\n段落三」，粘贴时空段落丢失。
   *  判定依据：段文本为空 且 该块本身有内容 且 端点正落在块尾/块首 → 边界零长段，裁掉；
   *  空段落块（blockTextLength===0）无论端点在哪都保留，因为是用户有意留白。 */
  const crossCopySegments = (): Range[] => {
    const current = crossRangeRef.current
    if (!current) return []
    const els = crossBlockEls()
    const segments = rangeSegments(current.from, current.to)
    if (segments.length <= 1) return segments
    const fromEl = els.find((el) => el.dataset.blockId === current.from.blockId)
    const toEl = els.find((el) => el.dataset.blockId === current.to.blockId)
    const fromRoot = fromEl ? blockEditRoot(fromEl) : null
    const toRoot = toEl ? blockEditRoot(toEl) : null
    const fromLen = fromRoot ? blockTextLength(fromRoot) : 0
    const toLen = toRoot ? blockTextLength(toRoot) : 0
    const out = [...segments]
    // 起点落在非空块尾 → 首段零长，裁掉（纯空格/全角空格也按视觉空白处理）
    if (out[0].toString().trim() === '' && fromLen > 0 && current.from.offset >= fromLen) out.shift()
    // 终点落在非空块首 → 尾段零长，裁掉
    if (out.length > 1 && out[out.length - 1].toString().trim() === '' && toLen > 0 && current.to.offset <= 0) out.pop()
    return out
  }

  /** 全文字符流：所有块的文本节点串联，供 Ctrl+A / Shift+方向键按字符推进 */
  const crossTextNodes = (): Text[] => {
    const nodes: Text[] = []
    crossBlockEls().forEach((el) => {
      const root = blockEditRoot(el)
      if (root) nodes.push(...blockTextNodes(root))
    })
    return nodes
  }

  const crossOffsetOf = (nodes: Text[], node: Node, offset: number): number => {
    let total = 0
    for (const textNode of nodes) {
      if (textNode === node) return total + Math.min(offset, textNode.textContent?.length ?? 0)
      total += textNode.textContent?.length ?? 0
    }
    return total
  }

  const crossPointAtOffset = (nodes: Text[], target: number): { node: Node; offset: number } => {
    let remaining = target
    for (const textNode of nodes) {
      const length = textNode.textContent?.length ?? 0
      if (remaining <= length) return { node: textNode, offset: Math.max(0, remaining) }
      remaining -= length
    }
    const lastNode = nodes[nodes.length - 1]
    return lastNode ? { node: lastNode, offset: lastNode.textContent?.length ?? 0 } : { node: containerRef.current!, offset: 0 }
  }

  /** 选区端点在全文中的字符偏移 */
  const globalOffsetOf = (nodes: Text[], point: CrossPoint): number => {
    const el = crossBlockEls().find((item) => item.dataset.blockId === point.blockId)
    const root = el ? blockEditRoot(el) : null
    if (!root) return 0
    const domPoint = blockPointAt(root, point.offset)
    return crossOffsetOf(nodes, domPoint.node, domPoint.offset)
  }

  /** 全文字符偏移 → 选区端点 */
  const pointFromGlobal = (nodes: Text[], target: number): CrossPoint | null => {
    const domPoint = crossPointAtOffset(nodes, target)
    const holder = domPoint.node instanceof HTMLElement ? domPoint.node : domPoint.node.parentElement
    const blockEl = holder?.closest<HTMLElement>('.kb-be-block')
    if (!blockEl?.dataset.blockId) return null
    const root = blockEditRoot(blockEl)
    if (!root) return null
    return { blockId: blockEl.dataset.blockId, offset: crossOffsetOf(blockTextNodes(root), domPoint.node, domPoint.offset) }
  }

  useEffect(() => {
    const editor = containerRef.current
    if (!editor) return

    /** 只有「格式化选区」的浮层/工具栏才允许点击后保留跨段选区。
     *  过去把 button/input/textarea/a 全部豁免：点击标题输入框、大纲按钮、侧栏控件时
     *  选区被错误保留；WorkBuddy WebView 又常常不补发 selectionchange，于是高亮永久残留
     *  （用户截图现象）。普通控件点击一律视为「放弃选区」，交给下面的清除路径。 */
    const crossKeepSelection = (target: HTMLElement | null) =>
      Boolean(target?.closest('.kb-be-toolbar, .kb-be-popover, .kb-be-color-panel, .kb-be-style-menu, .kb-be-slash, .kb-be-mention-menu, .kb-be-attach-modal, .be-lightbox, .kb-be-image-grip, .kb-inline-img-grip'))
    /** pending = 已按下未超阈值（放行原生）；dragging = 已接管跨块选区 */
    let dragState: 'idle' | 'pending' | 'dragging' = 'idle'
    let downX = 0
    let downY = 0
    /** Shift+点击在 mousedown 里已定稿选区，后续 mouseup 不再做零宽清理 */
    let shiftSettled = false
    const DRAG_THRESHOLD = 3

    /** 自绘选区存在时，原生选区被自己折叠后浏览器还会补发一次 selectionchange，
     *  必须跳过这一次，否则 Shift+点击/拖拽刚定稿的高亮会被立刻误清。 */
    let nativeCollapsed = true

    const endDrag = () => {
      if (dragState === 'dragging') unlockNativeSelection()
      dragState = 'idle'
    }

    /** 上一次普通按下时点击点是否与当前锚点一致：一致才允许浏览器按原生方式重置选区，
     *  否则（锚点来自上一次点击/Shift 点击）必须自己接管，不然 Shift+点击会退化成「块内全选」 */
    let anchorFromClick = false

    const onDown = (event: MouseEvent) => {
      if (event.button !== 0) return
      // 新的一次左键按下：右键菜单已结束，解除临时锁，恢复正常选区语义
      contextMenuHoldRef.current = false
      const target = event.target as HTMLElement | null
      if (crossKeepSelection(target)) { endDrag(); return }
      const hit = target?.closest('.kb-be-block') as HTMLElement | null
      const point = hit?.dataset.blockId && editor.contains(hit)
        ? pointAtCoords(event.clientX, event.clientY) ?? { blockId: hit.dataset.blockId, offset: 0 }
        : null

      // 点在任何块之外（段落间留白、编辑器下方空白、标题区、文档外）：浏览器会收走焦点与选区，
      // 自绘高亮必须同步收回，否则会留下「鼠标已松手、文字还蓝着」的残留。
      if (!point) {
        if (crossRangeRef.current || crossAnchorRef.current) clearCrossSelection()
        endDrag()
        return
      }

      if (event.shiftKey) {
        // Shift+点击：跨块由这里接管（原生无法跨 editing host）；块内仍放行浏览器原生扩展
        const anchor = crossAnchorRef.current
        if (!anchor || anchor.blockId === point.blockId) return
        event.preventDefault()
        event.stopPropagation()
        if (comparePoints(anchor, point) === 0) { clearCrossSelection(); return }
        applyCrossSelection(comparePoints(anchor, point) < 0 ? anchor : point, comparePoints(anchor, point) < 0 ? point : anchor)
        // 选区已由这里定稿，后续 mouseup 不要再判零宽
        shiftSettled = true
        endDrag()
        return
      }

      const sameAsAnchor = Boolean(crossAnchorRef.current && comparePoints(crossAnchorRef.current, point) === 0)
      if (anchorFromClick && sameAsAnchor && !crossRangeRef.current) {
        // 连续两次点同一位置：让浏览器自行处理（只重置锚点）
        downX = event.clientX
        downY = event.clientY
        dragState = 'pending'
        return
      }

      // 普通按下：清掉上一段跨块选区并重设锚点；块内拖选先让浏览器原生处理
      if (crossRangeRef.current) suppressSelectionChange()
      clearCrossSelection()
      crossAnchorRef.current = point
      anchorFromClick = true
      downX = event.clientX
      downY = event.clientY
      dragState = 'pending'
    }

    const onMove = (event: MouseEvent) => {
      if (dragState === 'idle') return
      if (!(event.buttons & 1)) { endDrag(); return }
      const anchor = crossAnchorRef.current
      if (!anchor) return
      const point = pointAtCoords(event.clientX, event.clientY)
      if (!point) return
      if (dragState === 'pending') {
        if (Math.abs(event.clientX - downX) < DRAG_THRESHOLD && Math.abs(event.clientY - downY) < DRAG_THRESHOLD) return
        // 纯块内拖选继续交给浏览器，只有跨块才接管
        if (point.blockId === anchor.blockId) return
        dragState = 'dragging'
        lockNativeSelection()
      }
      if (point.blockId === anchor.blockId) {
        // 退回锚点块内：交给浏览器原生扩展，同时撤掉自定义高亮与锁，避免视觉重复
        if (crossRangeRef.current) clearCrossSelection()
        unlockNativeSelection()
        dragState = 'pending'
        return
      }
      if (comparePoints(anchor, point) === 0) { clearCrossSelection(); return }
      event.preventDefault()
      applyCrossSelection(comparePoints(anchor, point) < 0 ? anchor : point, comparePoints(anchor, point) < 0 ? point : anchor)
    }

    const onUp = () => {
      // 拖拽/Shift 点击落在跨块零宽位置（相邻块缝隙）不算选区：清掉，避免空高亮残留
      const current = crossRangeRef.current
      if (!shiftSettled && current && !crossHasContent(current.from, current.to)) clearCrossSelection()
      shiftSettled = false
      endDrag()
    }

    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const inEditor = Boolean(target && editor.contains(target))
      // Ctrl/Cmd+C：保留高亮直到 onCopy 的收尾逻辑处理（部分浏览器会先派发 mousedown 类焦点变更）
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey
        && event.key.toLowerCase() === 'c' && crossRangeRef.current) {
        suppressSelectionChange()
      }
      // Ctrl/Cmd+A：编辑器内全选（跨块）。原生只能选中当前 editing host 中的一块。
      // 只看按键落点不够：点击标题后按键目标是标题 input，但仍应全选整篇正文。
      // 判定依据是「焦点是否还在文档画布内」（标题、正文、工具条同属一个画布）。
      const canvas = editor.closest<HTMLElement>('.fw-doc-canvas, .kb-immersive-page') ?? editor
      const active = document.activeElement as HTMLElement | null
      const focusInDoc = Boolean(active && (canvas.contains(active) || editor.contains(active)))
      const nativeInEditor = (() => {
        const sel = window.getSelection()
        if (!sel || !sel.rangeCount) return false
        return editor.contains(sel.getRangeAt(0).commonAncestorContainer)
      })()
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a' && !event.shiftKey
        && (inEditor || focusInDoc || Boolean(crossRangeRef.current) || nativeInEditor)) {
        // 全选必须接管原生：否则 Cmd+A 只会选中聚焦块，且原生选区与自绘高亮会互相打架
        event.preventDefault()
        const nodes = crossTextNodes()
        if (!nodes.length) return
        const allBlocks = crossBlockEls()
        const firstTextBlock = allBlocks.find((el) => {
          const root = blockEditRoot(el)
          return root ? blockTextNodes(root).length > 0 : false
        })
        // 末端必须落在最后一个「有文字」的块末尾：末尾的空行块没有文本节点，不能拿它当端点
        const lastTextBlock = allBlocks.slice().reverse().find((el) => {
          const root = blockEditRoot(el)
          return root ? blockTextNodes(root).length > 0 : false
        })
        if (!firstTextBlock?.dataset.blockId || !lastTextBlock?.dataset.blockId) return
        const fromPoint: CrossPoint = { blockId: firstTextBlock.dataset.blockId, offset: 0 }
        const toRoot = blockEditRoot(lastTextBlock)!
        const toPoint: CrossPoint = { blockId: lastTextBlock.dataset.blockId, offset: blockTextLength(toRoot) }
        applyCrossSelection(fromPoint, toPoint, true)
        return
      }

      // Shift+方向键：块内选区完全放行原生（更快、无重绘延迟）；只有选区真正跨块、
      // 或下一步就会越界时才接管，且原生选区仍在时以它为准，避免用旧值把选区拽回上一次位置。
      let current = crossRangeRef.current
      const arrowKey = /^Arrow(Left|Right|Up|Down)$/.test(event.key)
      if (inEditor && event.shiftKey && arrowKey) {
        const native = window.getSelection()
        const nativeSnap = native && native.rangeCount && !native.isCollapsed ? adoptNativeSelection() : null
        if (nativeSnap) {
          const sameBlock = nativeSnap.from.blockId === nativeSnap.to.blockId
          if (sameBlock && !willLeaveBlock(nativeSnap, event.key)) {
            // 块内：交还浏览器，同时撤掉上一次的自定义高亮
            if (crossRangeRef.current) clearCrossSelection()
            return
          }
          current = nativeSnap
        } else if (native?.rangeCount && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
          // 折叠光标时按一次 Shift+↓/↑ 就该跨到下一段（Word 行为）：
          // 过去要等原生先选中当前段、第二次按键才接管，用户感觉「跨段慢一拍」。
          const range = native.getRangeAt(0)
          const holder = range.startContainer.nodeType === 1 ? range.startContainer as HTMLElement : range.startContainer.parentElement
          const blk = holder?.closest<HTMLElement>('.kb-be-block')
          const root = blk ? blockEditRoot(blk) : null
          if (blk?.dataset.blockId && root) {
            const offset = nativeOffsetIn(root, range.startContainer, range.startOffset)
            const snap: { from: CrossPoint; to: CrossPoint } = {
              from: { blockId: blk.dataset.blockId, offset },
              to: { blockId: blk.dataset.blockId, offset },
            }
            if (willLeaveBlock(snap, event.key)) {
              // 已有跨段选区时沿用原锚点继续扩展，不能把折叠的焦点 caret 当成新锚点，
              // 否则连续 Shift+↓ 会退化成「一次只选一段」。
              if (!crossRangeRef.current) {
                crossAnchorRef.current = snap.from
                crossForwardRef.current = true
              }
              current = crossRangeRef.current ?? snap
            }
          }
        }
      }
      if (!current) return
      if (event.key === 'Escape') { clearCrossSelection(); return }
      // Tab / Shift+Tab：焦点导航键，用户明确要移开当前选区。焦点可能仍落在编辑器内
      // （下一块/工具条），focusin 兜底会因 editor.contains 放行，必须在 keydown 直接清，
      // 不依赖 WebView 常常缺失的 selectionchange 补发。
      if (event.key === 'Tab') { clearCrossSelection(); return }
      // 跨块选区存在时直接打字：自绘选区下原生选区被折叠到焦点端，
      // 若不接管，字符会插到末尾块而选区内容原样保留（「全选后打字没反应/内容没被替换」）。
      // 这里先删选区并把光标落到起点，再让浏览器在正确位置插入字符。
      // 只拦「会写入字符」的按键：排除修饰键组合（复制/粘贴/撤销/切块等）、功能键、
      // 导航键与输入法组合态（isComposing 时浏览器用 beforeinput 插入，不在此列）。
      const isTypingKey = !event.metaKey && !event.ctrlKey && !event.altKey
        && !event.isComposing && event.key.length === 1
        && !/[\x00-\x1f]/.test(event.key)
      if (isTypingKey && current.from.blockId !== current.to.blockId) {
        const caret = deleteCrossSelection()
        if (caret) {
          suppressSelectionChange()
          syncNativeCaret(caret.node, caret.offset)
          const focusEl = caret.node.nodeType === 1 ? caret.node as HTMLElement : caret.node.parentElement
          focusEl?.closest<HTMLElement>('.kb-be-content, .kb-be-caption')?.focus({ preventScroll: true })
        }
        return
      }
      // 无 Shift 的方向键 / Home / End：用户明确要「把光标挪走」，跨块高亮必须让位，
      // 否则会出现「鼠标早松手了，文字还蓝着」。放行原生移动光标，只撤画。
      // 注意 ⌘/Ctrl + 方向键（跳到段首/段尾/文首/文末）同样是移动光标，也必须撤画，
      // 否则选区被原生折叠掉、自绘高亮却留在原地 —— 这正是「取消不掉」的根源之一。
      const movesCaret = !event.shiftKey && !event.altKey
        && (/^Arrow(Left|Right|Up|Down)$/.test(event.key) || event.key === 'Home' || event.key === 'End'
          || event.key === 'PageUp' || event.key === 'PageDown')
      if (movesCaret) { clearCrossSelection(); return }
      // 跨块选区内的回车/退格/删除：整体删除，避免只在焦点块生效。
      // 块内选区不在此列——否则图片/代码/文档引用等特殊块的删除快捷键会被这里吞掉。
      const spansBlocks = current.from.blockId !== current.to.blockId
      if ((event.key === 'Enter' || event.key === 'Backspace' || event.key === 'Delete') && spansBlocks) {
        event.preventDefault()
        event.stopPropagation()
        const caret = deleteCrossSelection()
        // 与剪切保持一致：删完整段后光标留在原起点，接着打字不会跑到别处
        if (caret) { suppressSelectionChange(); syncNativeCaret(caret.node, caret.offset) }
        return
      }
      if (!event.shiftKey) return
      const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
      const vertical = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
      if (!step && !vertical) return
      const nodes = crossTextNodes()
      if (!nodes.length) return
      event.preventDefault()
      event.stopPropagation()
      const anchorPoint = crossAnchorRef.current ?? (crossForwardRef.current ? current.from : current.to)
      const focusPoint = crossForwardRef.current ? current.to : current.from

      if (vertical) {
        // 上下移动：按当前焦点行的左边界落到相邻块对应位置
        const fromEl = crossBlockEls().find((item) => item.dataset.blockId === focusPoint.blockId)
        const root = fromEl ? blockEditRoot(fromEl) : null
        const nextEl = (vertical > 0 ? fromEl?.nextElementSibling : fromEl?.previousElementSibling) as HTMLElement | null
        const nextRoot = nextEl ? blockEditRoot(nextEl) : null
        if (root && nextEl?.dataset.blockId && nextRoot) {
          const domPoint = blockPointAt(root, focusPoint.offset)
          const probe = document.createRange()
          probe.setStart(domPoint.node, domPoint.offset)
          const caret = probe.getBoundingClientRect()
          const nextLines = lineRectsOf(nextRoot)
          const targetY = nextLines.length
            ? (vertical > 0 ? nextLines[0].top + nextLines[0].height / 2 : nextLines[nextLines.length - 1].top + nextLines[nextLines.length - 1].height / 2)
            : nextRoot.getBoundingClientRect().top + 8
          const nextPoint: CrossPoint = {
            blockId: nextEl.dataset.blockId,
            offset: offsetInBlock(nextEl, caret.left || nextRoot.getBoundingClientRect().left, targetY),
          }
          crossForwardRef.current = true
          const ordered = comparePoints(anchorPoint, nextPoint) < 0 ? [anchorPoint, nextPoint] as const : [nextPoint, anchorPoint] as const
          applyCrossSelection(ordered[0], ordered[1])
          return
        }
      }

      const total = nodes.reduce((sum, node) => sum + (node.textContent?.length ?? 0), 0)
      const focusOffset = Math.max(0, Math.min(total, globalOffsetOf(nodes, focusPoint) + (step || vertical)))
      const nextPoint = pointFromGlobal(nodes, focusOffset)
      if (!nextPoint) return
      crossForwardRef.current = true
      const ordered = comparePoints(anchorPoint, nextPoint) < 0 ? [anchorPoint, nextPoint] as const : [nextPoint, anchorPoint] as const
      if (ordered[0].blockId === ordered[1].blockId && ordered[0].offset === ordered[1].offset) { clearCrossSelection(); return }
      applyCrossSelection(ordered[0], ordered[1])
    }

    /** 原子删除/粘贴后 DOM 已按新 blocks 重渲染，下一帧按块 id + 文本偏移精确落光标 */
    const focusCrossCaret = (caret: { blockId: string; offset: number }) => {
      suppressSelectionChange()
      requestAnimationFrame(() => {
        const el = getBlockEl(containerRef.current, caret.blockId)
        if (!el?.isContentEditable) return
        el.focus({ preventScroll: true })
        setCaretAtTextOffset(el, caret.offset)
      })
    }

    const onCopy = (event: ClipboardEvent) => {
      const current = crossRangeRef.current
      if (!current) return
      // 菜单动作已触发，解除右键临时锁；后续 selectionchange 恢复正常语义
      contextMenuHoldRef.current = false
      // 文本必须在 DOM 被改动前取：剪切时浏览器会先执行原生删除再派发 cut，
      // 此时 rangeSegments 可能已被改空（Chrome 实测：input 先到、cut 后到）。
      const segmentsBefore = crossCopySegments()
      const text = segmentsBefore.map((range) => range.toString()).join('\n')
      event.preventDefault()
      event.clipboardData?.setData('text/plain', text)
      // 同时写入富文本：跨段选中的加粗/斜体/颜色/链接等格式复制到编辑器外（Word/网页）
      // 不应丢失。每段用 <div> 包裹对应一个段落块；打上 data-kb-cross 标记，
      // 粘贴回本编辑器时识别为「内部跨段复制」，仍走纯文本拆块，避免整段挤进一个块。
      try {
        const holder = document.createElement('div')
        segmentsBefore.forEach((segment) => {
          const part = document.createElement('div')
          part.setAttribute('data-kb-cross', '1')
          part.appendChild(segment.cloneContents())
          holder.appendChild(part)
        })
        event.clipboardData?.setData('text/html', holder.innerHTML)
      } catch { /* 富文本写入失败不影响纯文本复制 */ }
      if (event.type === 'cut') {
        // 数据层原子删除：整段一次 commit（撤销一步到位），真正删掉被覆盖的块、不留空块，
        // 光标精确落回起点。event.preventDefault() 已在上方调用，浏览器不会重复删。
        const caret = crossEditAtomic(null)
        if (caret) focusCrossCaret(caret)
        return
      }
      // 复制完即收尾：与浏览器原生「复制后释放选区」的行为一致。
      // 自绘高亮不随剪贴板操作消失，用户会看到鼠标早已松开却还蓝着一片。
      clearCrossSelection()
      suppressSelectionChange()
      const tail = segmentsBefore[segmentsBefore.length - 1]
      if (tail) syncNativeCaret(tail.endContainer, tail.endOffset)
    }

    /** 跨块选区存在时粘贴：先整体删除选区，再把光标留在起点，走统一的纯文本粘贴路径。
     *  不接管的话浏览器会把文本插到折叠的原生光标处，旧内容和旧高亮都还在。 */
    const onPaste = (event: ClipboardEvent) => {
      if (!crossRangeRef.current) return
      contextMenuHoldRef.current = false
      // 先取到可落地内容再删选区：过去先 deleteCrossSelection() 再判 text，
      // 当剪贴板只有 text/html（无 text/plain）时选区被删、内容却没粘上，造成内容丢失。
      const clipboard = event.clipboardData
      let text = clipboard?.getData('text/plain') ?? ''
      // 富文本兜底：从 text/html 提取纯文本，保证「复制富文本→跨段粘贴」也有内容可落地
      if (!text) {
        const html = clipboard?.getData('text/html') ?? ''
        if (html) {
          const holder = document.createElement('div')
          holder.innerHTML = html
          text = holder.innerText ?? holder.textContent ?? ''
        }
      }
      // 只有图片等无可粘贴文本：不拦、不删选区，交回浏览器/块内 onPaste 处理
      if (!text) return
      event.preventDefault()
      event.stopPropagation()
      // 删除选区 + 插入多行文本在同一次 commit 完成：不留空块、撤销一步到位、光标落末行末尾
      const caret = crossEditAtomic(text)
      if (caret) focusCrossCaret(caret)
    }

    /** 跨块选区存在时直接打字：中文/输入法/语音等只派发 beforeinput（没有 keydown），
     *  原生选区被折叠到焦点端会把字符插到末尾块而选区内容原样保留。
     *  在捕获阶段先删选区、把光标落到起点，再放行浏览器在正确位置插入。
     *  只处理字符插入类；删除/换行/粘贴分别由 keydown 与 onPaste 接管，避免重复。 */
    const onBeforeInput = (event: InputEvent) => {
      const current = crossRangeRef.current
      if (!current || current.from.blockId === current.to.blockId) return
      if (!event.inputType.startsWith('insert')) return
      if (event.inputType === 'insertFromPaste' || event.inputType === 'insertParagraph'
        || event.inputType === 'insertLineBreak') return
      const caret = deleteCrossSelection()
      if (caret) {
        suppressSelectionChange()
        syncNativeCaret(caret.node, caret.offset)
        const focusEl = caret.node.nodeType === 1 ? caret.node as HTMLElement : caret.node.parentElement
        focusEl?.closest<HTMLElement>('.kb-be-content, .kb-be-caption')?.focus({ preventScroll: true })
      }
    }

    // 覆盖层随滚动容器同步：Range 的屏幕坐标会变，容器坐标需重新换算。
    // 判定规则：滚动后选区若完全移出可视区，说明用户已经在翻别的内容，高亮收回；
    // 选区仍在视口内（哪怕只露一部分）则保留并重绘——纯滚动不该取消用户的选择。
    // 不用 sel.isCollapsed 作判据：自绘跨块选区时原生选区本来就是折叠的（caret 被 syncNativeCaret 收在焦点端）。
    const scrollHost = editor.closest<HTMLElement>('.fw-doc-scroll, .kb-immersive-scroll')
    const onScroll = () => {
      const current = crossRangeRef.current
      if (!current) return
      const segments = rangeSegments(current.from, current.to)
      if (!segments.length) { clearCrossSelection(); return }
      const viewport = scrollHost?.getBoundingClientRect()
      const visible = !viewport || segments.some((segment) => {
        const rect = segment.getBoundingClientRect()
        return rect.bottom > viewport.top + 2 && rect.top < viewport.bottom - 2
      })
      if (!visible) { clearCrossSelection(); return }
      if (highlightSupported) return
      const overlay = crossOverlayRef.current
      if (overlay) overlay.textContent = ''
      paintSegmentsOverlay(segments.filter((segment) => segment.toString().length > 0))
    }

    /** 跨块选区由自绘高亮表达，原生选区始终是折叠的。所以「同一次会话里原生选区从折叠
     *  变成非折叠」只可能是用户自己在块内重新选了字 —— 此时旧高亮必须让位。
     *  拖拽/Shift 点击则会先把原生选区折叠，不会触发这条。 */
    const onSelectionChange = () => {
      if (takeSelectionChangeSuppression()) { nativeCollapsed = true; return }
      const sel = window.getSelection()
      if (!sel) return
      const collapsed = sel.isCollapsed || sel.rangeCount === 0
      if (!crossRangeRef.current) { nativeCollapsed = collapsed; return }
      // 右键系统菜单期间浏览器重建原生选区：不允许它清掉跨段选区，否则菜单复制/剪切失效
      if (contextMenuHoldRef.current) { nativeCollapsed = collapsed; return }
      if (dragState !== 'idle' || shiftSettled) { nativeCollapsed = collapsed; return }
      if (collapsed) { clearCrossSelection(); nativeCollapsed = true; return }
      const resumed = nativeCollapsed
      nativeCollapsed = false
      if (!resumed) return
      const range = sel.getRangeAt(0)
      if (!containerRef.current?.contains(range.commonAncestorContainer)) { clearCrossSelection(); return }
      clearCrossSelection(false)
    }

    /** 兜底②：窗口失焦（切 tab、点到 iframe）时收回，回来不会看到旧高亮。
     *  右键系统菜单同样会触发 blur，但此时必须保住跨段选区供菜单复制/剪切使用。 */
    const onWindowBlur = () => { if (crossRangeRef.current && !contextMenuHoldRef.current) clearCrossSelection() }

    /** 右键：若已有跨段选区，临时锁住它，让随后菜单触发的 copy/cut/paste 命中整段选区。
     *  捕获阶段先于浏览器重建原生选区，且只在选区有效时加锁；普通块内右键不受影响。 */
    let contextMenuToken = 0
    const onContextMenu = () => {
      if (!crossRangeRef.current) return
      contextMenuHoldRef.current = true
      const token = ++contextMenuToken
      // 菜单被 Esc 取消（没有 copy/cut/paste 也没左键）时，锁会一直留着。
      // 过去只把锁置 false、保留选区，于是高亮永久残留（用户截图现象）。
      // 这次右键之后若 1.5s 内没有任何解锁动作（copy/paste/左键），说明菜单被取消，
      // 主动收回选区与工具栏。token 保证多次右键时旧超时不会误清新选区。
      window.setTimeout(() => {
        if (token !== contextMenuToken) return
        if (!contextMenuHoldRef.current) return // 期间已有 copy/paste/左键，交由它们收尾
        contextMenuHoldRef.current = false
        if (crossRangeRef.current) clearCrossSelection()
      }, 1500)
    }

    /** 兜底③：点击/触摸/聚焦编辑器之外的任何区域时取消选中。
     *  onDown 只挂在编辑器内，点外面根本不触发；自绘选区建立时原生选区已被折叠，
     *  WebView 下点击外面不会再补发 selectionchange，于是高亮/选中态永久残留（用户截图现象）。
     *  过去这里把 button/input/a 也豁免，点标题输入框/大纲按钮时选区被错误保留 → 残留。
     *  现在统一规则：只有格式化浮层/工具栏内点击才保留选区；编辑器内交给 onDown；
     *  其余（含标题输入框、大纲、侧栏、普通按钮）一律取消。
     *  同时监听 pointerdown/touchstart/focusin，覆盖 iPad 触摸与键盘 Tab 聚焦路径：
     *  这些事件不依赖 selectionchange，Webview 下也能可靠收回高亮。 */
    const abandonSelection = (target: HTMLElement | null) => {
      if (crossKeepSelection(target)) return
      if (target && editor.contains(target)) return
      // 无条件清：即使 ref 已空，也要擦掉可能残留的覆盖层/CSS Highlight/工具栏
      clearCrossSelection()
    }
    const onDocDown = (event: MouseEvent) => {
      if (event.button !== 0) return
      abandonSelection(event.target as HTMLElement | null)
    }
    const onDocTouch = (event: TouchEvent) => abandonSelection(event.target as HTMLElement | null)
    const onDocFocus = (event: FocusEvent) => abandonSelection(event.target as HTMLElement | null)

    editor.addEventListener('mousedown', onDown, true)
    document.addEventListener('mousedown', onDocDown, true)
    document.addEventListener('touchstart', onDocTouch, true)
    document.addEventListener('focusin', onDocFocus, true)
    editor.addEventListener('contextmenu', onContextMenu, true)
    document.addEventListener('mousemove', onMove, true)
    document.addEventListener('mouseup', onUp, true)
    document.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('beforeinput', onBeforeInput, true)
    document.addEventListener('copy', onCopy, true)
    document.addEventListener('cut', onCopy, true)
    document.addEventListener('paste', onPaste, true)
    document.addEventListener('selectionchange', onSelectionChange)
    window.addEventListener('blur', onWindowBlur)
    scrollHost?.addEventListener('scroll', onScroll, true)
    return () => {
      editor.removeEventListener('mousedown', onDown, true)
      document.removeEventListener('mousedown', onDocDown, true)
      document.removeEventListener('touchstart', onDocTouch, true)
      document.removeEventListener('focusin', onDocFocus, true)
      document.removeEventListener('mousemove', onMove, true)
      document.removeEventListener('mouseup', onUp, true)
      document.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('beforeinput', onBeforeInput, true)
      document.removeEventListener('copy', onCopy, true)
      document.removeEventListener('cut', onCopy, true)
      document.removeEventListener('paste', onPaste, true)
      document.removeEventListener('selectionchange', onSelectionChange)
      window.removeEventListener('blur', onWindowBlur)
      scrollHost?.removeEventListener('scroll', onScroll, true)
      unlockNativeSelection()
      clearCrossSelection()
    }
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
      numberLabel: undefined,
    })
    focusBlock(id)
  }

  /** 光标在列表项正文起点按退格：取消列表块类型，正文与行内格式原样保留 */
  const exitList = (id: string) => {
    const el = getBlockEl(containerRef.current, id)
    const html = el?.innerHTML ?? ''
    const text = (el?.innerText ?? '').replace(/\n$/, '')
    updateBlock(id, { type: 'text', html, text, numberLabel: undefined })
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
        updateBlock(slash.blockId, { type: item.type, html, text, numberLabel: undefined })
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

    // 空白块：直接转换为所选类型，只移除「/xxx」命令 token，绝不连带清空块里原有的文字。
    // 即使判定为 empty，也要按偏移把 token 之外的文字保留下来（选中文字后输 / 的场景）。
    let keptHtml = ''
    let keptText = ''
    if (el) {
      const start = findTextPosition(el, slash.tokenStart)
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
    const current = crossRangeRef.current
    // 必须在聚焦输入框之前复制：聚焦引发的 selectionchange 会清空 crossRangeRef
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
  const execFormatAcross = (command: string, value?: string): boolean => {
    const current = crossRangeRef.current
    if (!current) return false
    const segments = rangeSegments(current.from, current.to)
    if (!segments.length) { clearCrossSelection(); return true }
    const selection = window.getSelection()
    if (!selection) return true
    const touched: string[] = []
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
        updateBlock(blockId, { html: cleanDecoratedHtml(root), text: root.innerText })
        touched.push(blockId)
      } catch { /* 单块失败不影响其他块 */ }
    })
    if (!touched.length) return true
    // DOM 已被改写，旧端点偏移会漂移；重新按块的可见文本长度收敛后再呈现
    const clampPoint = (point: CrossPoint): CrossPoint => {
      const el = crossBlockEls().find((node) => node.dataset.blockId === point.blockId)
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
    if (crossRangeRef.current) {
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
    const current = crossRangeRef.current
    if (current) {
      const segments = rangeSegments(current.from, current.to)
      segments.forEach((segment) => {
        const blockEl = (segment.startContainer.nodeType === 1
          ? segment.startContainer as HTMLElement
          : segment.startContainer.parentElement)?.closest<HTMLElement>('.kb-be-block')
        const blockId = blockEl?.dataset.blockId
        const root = blockEl ? blockEditRoot(blockEl) : null
        if (!blockId || !root || segment.collapsed) return
        const block = blocksRef.current.find((item) => item.id === blockId)
        const typePatch = block && CLEARABLE_BLOCK_TYPES.has(block.type)
          ? { type: 'text' as const, numberLabel: undefined }
          : {}
        // 对齐统一回正文左对齐，避免清除格式后一段居中、一段两端对齐
        clearFormatInBlock(root, segment, null)
        updateBlock(blockId, { ...typePatch, align: undefined, html: cleanDecoratedHtml(root), text: root.innerText })
      })
      const el = crossBlockEls().find((node) => node.dataset.blockId === current.from.blockId)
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
    const snapshot = readSelectionSnapshot()
    if (snapshot) selectionRef.current = snapshot
    colorTargetRef.current = selectionRef.current
    setColorPanel({
      left: Math.max(130, Math.min(left, window.innerWidth - 130)),
      top: Math.max(12, Math.min(top, window.innerHeight - 380)),
    })
  }

  /** 颜色面板：null 为「无颜色」，文字色回到编辑器默认色，背景色设为透明 */
  const applyColor = (command: 'foreColor' | 'hiliteColor', color: string | null) => {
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
    const current = linkCrossRef.current ?? (crossRangeRef.current
      ? { from: { ...crossRangeRef.current.from }, to: { ...crossRangeRef.current.to } }
      : null)
    if (current) {
      const segments = rangeSegments(current.from, current.to)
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
  const displayLabels = numberLabels(blocks)
  const numberedBlocks = blocks.map((block, index) => ({ block, numberLabel: displayLabels[index] ?? '' }))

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
      {numberedBlocks.map(({ block, numberLabel }) => (
        <BlockItem key={block.id} block={block} numberLabel={numberLabel} total={blocks.length} docs={docs} fileDocs={fileDocs}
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

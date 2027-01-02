/**
 * 跨段富文本剪贴板载荷：让复制/剪切/粘贴完整保留段落样式、字体样式、行距、缩进、
 * 列表/编号与块级属性，且快捷键与系统右键菜单走同一份数据结构。
 *
 * 双通道设计：
 *  1. application/x-xingce-blocks：同页/同应用复制的 JSON 载荷（HTML + 块属性无损）；
 *  2. text/html：每段一个 <div data-kb-cross="1" data-kb-block-type="..." ...>，
 *     系统右键菜单经 OS 剪贴板只保留标准 MIME 时，由它兜底还原全部块属性；
 *     同时让外部应用（Word/网页）也能看到标题字号、对齐、缩进与行内样式。
 */
import DOMPurify from 'dompurify'
import type { BlockType, DocBlock } from '../../types'
import { escapeHtml, makeBlock } from '../../lib/blocks'

export const KB_BLOCKS_MIME = 'application/x-xingce-blocks'

/** 一段被选中的块内容：块类型 + 富文本 HTML + 纯文本 + 全部块级排版属性 */
export type ClipboardPiece = Pick<DocBlock, 'type' | 'html' | 'text'> &
  Partial<Pick<DocBlock, 'align' | 'indent' | 'numberLabel' | 'quoteTitle' | 'checked' | 'language' | 'rows' | 'src' | 'href' | 'docId' | 'imgWidth' | 'attachments'>>

export interface ClipboardPayload {
  v: 1
  source: 'xingce-blocks'
  pieces: ClipboardPiece[]
}

const BLOCK_TYPES = new Set<BlockType>([
  'text', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'todo', 'bullet', 'number', 'quote',
  'code', 'table', 'divider', 'image', 'video', 'link', 'docref', 'attachment',
])

const MAX_PIECES = 500
const MAX_RAW = 4_000_000

/** 块级属性 ↔ data-kb-* 属性映射（HTML 通道无损还原） */
const ATTR_MAP: Array<[keyof ClipboardPiece, string]> = [
  ['align', 'data-kb-align'],
  ['indent', 'data-kb-indent'],
  ['numberLabel', 'data-kb-number-label'],
  ['quoteTitle', 'data-kb-quote-title'],
  ['checked', 'data-kb-checked'],
  ['language', 'data-kb-language'],
]

/** 块类型对应的外部可见行距/字号/字重，保证粘到外部应用也不丢段落样式 */
const TYPE_STYLE: Partial<Record<BlockType, string>> = {
  h1: 'font-size:2em;font-weight:700;line-height:1.35',
  h2: 'font-size:1.6em;font-weight:700;line-height:1.4',
  h3: 'font-size:1.35em;font-weight:600;line-height:1.45',
  h4: 'font-size:1.15em;font-weight:600;line-height:1.5',
  h5: 'font-size:1.05em;font-weight:600;line-height:1.5',
  h6: 'font-size:1em;font-weight:600;line-height:1.5',
  quote: 'padding-left:16px;border-left:3px solid #d8d8d8;line-height:1.7',
}

const sanitizeType = (value: unknown): BlockType =>
  typeof value === 'string' && BLOCK_TYPES.has(value as BlockType) ? value as BlockType : 'text'

/** 所有来自剪贴板/外部 HTML 的片段先经 DOMPurify 白名单过滤（保留字体、颜色、行距、链接、图片与行内样式） */
export function sanitizeClipboardHtml(html: string): string {
  if (!html) return ''
  // Node 单测环境无 DOM，DOMPurify 未初始化；浏览器始终走完整白名单消毒
  if (typeof DOMPurify.sanitize !== 'function') return html
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [
      'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'del', 'sub', 'sup', 'span', 'font',
      'a', 'code', 'br', 'img', 'p', 'div', 'ul', 'ol', 'li',
    ],
    ALLOWED_ATTR: ['style', 'href', 'src', 'alt', 'width', 'height', 'class', 'data-w', 'target', 'rel'],
    ALLOW_DATA_ATTR: true,
    ADD_DATA_URI_TAGS: ['img'],
    ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|cloud|data):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i,
  })
}

/** 规范化单个片段：类型白名单、文本与 HTML 长度上限、块级属性合法化 */
export function normalizePiece(raw: Partial<ClipboardPiece> | null | undefined): ClipboardPiece | null {
  if (!raw || typeof raw !== 'object') return null
  const type = sanitizeType(raw.type)
  const html = typeof raw.html === 'string' ? raw.html.slice(0, MAX_RAW) : ''
  const text = typeof raw.text === 'string' ? raw.text.slice(0, MAX_RAW) : ''
  const piece: ClipboardPiece = { type, html, text }
  if (raw.align === 'left' || raw.align === 'center' || raw.align === 'right' || raw.align === 'justify') piece.align = raw.align
  if (typeof raw.indent === 'number' && Number.isFinite(raw.indent)) piece.indent = Math.max(0, Math.min(6, Math.trunc(raw.indent)))
  if (typeof raw.numberLabel === 'string') piece.numberLabel = raw.numberLabel.slice(0, 64)
  if (typeof raw.quoteTitle === 'string') piece.quoteTitle = raw.quoteTitle.slice(0, 300)
  if (typeof raw.checked === 'boolean') piece.checked = raw.checked
  if (typeof raw.language === 'string') piece.language = raw.language.slice(0, 64)
  if (Array.isArray(raw.rows)) piece.rows = raw.rows.slice(0, 200) as string[][]
  if (typeof raw.src === 'string') piece.src = raw.src.slice(0, MAX_RAW)
  if (typeof raw.href === 'string') piece.href = raw.href.slice(0, 2000)
  if (typeof raw.docId === 'string') piece.docId = raw.docId.slice(0, 128)
  if (typeof raw.imgWidth === 'number' && Number.isFinite(raw.imgWidth)) piece.imgWidth = raw.imgWidth
  if (Array.isArray(raw.attachments)) piece.attachments = raw.attachments.slice(0, 50) as DocBlock['attachments']
  return piece
}

export function serializeClipboardPayload(pieces: ClipboardPiece[]): string {
  const clean = pieces.slice(0, MAX_PIECES).map((p) => normalizePiece(p)).filter((p): p is ClipboardPiece => Boolean(p))
  return JSON.stringify({ v: 1, source: 'xingce-blocks', pieces: clean } satisfies ClipboardPayload)
}

export function parseClipboardPayload(raw: string): ClipboardPayload | null {
  if (!raw || raw.length > MAX_RAW) return null
  try {
    const obj = JSON.parse(raw) as unknown
    if (!obj || typeof obj !== 'object') return null
    const payload = obj as Partial<ClipboardPayload>
    if (payload.v !== 1 || payload.source !== 'xingce-blocks' || !Array.isArray(payload.pieces)) return null
    const pieces = payload.pieces.slice(0, MAX_PIECES).map((p) => normalizePiece(p)).filter((p): p is ClipboardPiece => Boolean(p))
    return pieces.length ? { v: 1, source: 'xingce-blocks', pieces } : null
  } catch {
    return null
  }
}

/** 生成 text/html：每段带 data-kb-cross 与全部块级属性，行内样式已消毒 */
export function piecesToHtml(pieces: ClipboardPiece[]): string {
  return pieces.slice(0, MAX_PIECES).map((raw) => {
    const piece = normalizePiece(raw)
    if (!piece) return ''
    const attrs = ['data-kb-cross="1"', `data-kb-block-type="${escapeHtml(piece.type)}"`]
    for (const [key, attr] of ATTR_MAP) {
      const value = piece[key]
      if (value !== undefined && value !== null && value !== '') attrs.push(`${attr}="${escapeHtml(String(value))}"`)
    }
    const styles: string[] = []
    const typeStyle = TYPE_STYLE[piece.type]
    if (typeStyle) styles.push(typeStyle)
    if (piece.align) styles.push(`text-align:${piece.align}`)
    if (piece.type === 'bullet' && piece.indent) styles.push(`margin-left:${piece.indent * 24}px`)
    const style = styles.join(';')
    const html = sanitizeClipboardHtml(piece.html)
    return `<div ${attrs.join(' ')}${style ? ` style="${style}"` : ''}>${html}</div>`
  }).join('')
}

/** 从 text/html 还原内部片段：系统右键菜单经 OS 剪贴板丢失自定义 MIME 时的核心通道。
 *  OS 剪贴板回读可能改写 HTML（macOS Chrome 补 <meta> 前缀、Safari 可能套
 *  Apple-interchange-newline 等 wrapper），因此任意层级查找 data-kb-cross 段并只取最外层。 */
export function htmlToPieces(html: string): ClipboardPayload | null {
  if (!html || html.length > MAX_RAW || !/data-kb-cross/.test(html)) return null
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html')
    const all = Array.from(doc.body.querySelectorAll<HTMLElement>('[data-kb-cross="1"]'))
    const parts = all.filter((el) => !el.parentElement?.closest('[data-kb-cross="1"]'))
    if (!parts.length) return null
    const pieces = parts.slice(0, MAX_PIECES).map((el) => {
      const piece: ClipboardPiece = {
        type: sanitizeType(el.getAttribute('data-kb-block-type')),
        html: sanitizeClipboardHtml(el.innerHTML),
        text: el.textContent ?? '',
      }
      for (const [key, attr] of ATTR_MAP) {
        const value = el.getAttribute(attr)
        if (value === null) continue
        if (key === 'indent') piece.indent = Number(value) || 0
        else if (key === 'checked') piece.checked = value === 'true'
        else if (key === 'align') piece.align = value as DocBlock['align']
        else if (key === 'numberLabel') piece.numberLabel = value
        else if (key === 'quoteTitle') piece.quoteTitle = value
        else if (key === 'language') piece.language = value
      }
      return normalizePiece(piece)
    }).filter((p): p is ClipboardPiece => Boolean(p))
    return pieces.length ? { v: 1, source: 'xingce-blocks', pieces } : null
  } catch {
    return null
  }
}

export function readClipboardPayload(clipboard: DataTransfer | null): ClipboardPayload | null {
  if (!clipboard) return null
  try {
    const custom = parseClipboardPayload(clipboard.getData(KB_BLOCKS_MIME))
    if (custom) return custom
  } catch { /* 自定义 MIME 不可用时走 HTML 通道 */ }
  try {
    return htmlToPieces(clipboard.getData('text/html'))
  } catch {
    return null
  }
}

export function piecesToPlainText(pieces: ClipboardPiece[]): string {
  return pieces.map((p) => p.text).join('\n')
}

// ===== 同页复制缓存 =====
// Safari / 部分内核 / WebView 会同时剥掉自定义 MIME 并改写 text/html，导致内部富文本
// 载荷双通道全失、粘贴退化为纯文本拆块（格式全丢）。复制时暂存一份 {plain, payload}，
// 粘贴时剪贴板读不到载荷但纯文本与缓存一致即无损还原。
// 三处落地：sessionStorage（同页签）、localStorage（跨页签，5 分钟）、内存（隐私模式/存储受限）。
const CLIP_CACHE_KEY = 'xingce-clip-payload-v1'
const CLIP_CACHE_TTL = 5 * 60 * 1000

interface ClipCacheEntry { plain: string; payload: string; at?: number }

let memoryCache: ClipCacheEntry | null = null

/** 纯文本归一化：CRLF/行分隔符/NBSP 与行尾空白差异不影响匹配，宿主追加尾部换行也能命中 */
const canonicalPlain = (s: string): string =>
  s.replace(/\r\n?/g, '\n')
    .replace(/[\u2028\u2029]/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+$/gm, '')
    .trim()

function parseCacheEntry(raw: string | null): ClipCacheEntry | null {
  if (!raw) return null
  try {
    const obj = JSON.parse(raw) as Partial<ClipCacheEntry>
    if (typeof obj.plain !== 'string' || typeof obj.payload !== 'string') return null
    if (obj.at && Date.now() - obj.at > CLIP_CACHE_TTL) return null
    return { plain: obj.plain, payload: obj.payload, at: obj.at }
  } catch { return null }
}

function matchCache(entry: ClipCacheEntry | null, plain: string): string | null {
  if (!entry) return null
  const want = canonicalPlain(plain)
  if (!want || !entry.plain) return null
  return canonicalPlain(entry.plain) === want ? entry.payload : null
}

export function stashClipboardPayload(plain: string, payload: string): void {
  const entry: ClipCacheEntry = { plain, payload, at: Date.now() }
  memoryCache = entry
  const raw = JSON.stringify(entry)
  try { sessionStorage.setItem(CLIP_CACHE_KEY, raw) } catch { /* 隐私模式 / 配额受限时忽略 */ }
  try { localStorage.setItem(CLIP_CACHE_KEY, raw) } catch { /* 同上 */ }
}

export function readCachedPayload(plain: string): string | null {
  if (!plain || plain.length > MAX_RAW) return null
  // 内存 → sessionStorage → localStorage：覆盖同页、隐私模式、跨页签粘贴
  let hit = matchCache(memoryCache, plain)
  if (hit) return hit
  for (const storage of [safeStorage('sessionStorage'), safeStorage('localStorage')]) {
    if (!storage) continue
    try {
      hit = matchCache(parseCacheEntry(storage.getItem(CLIP_CACHE_KEY)), plain)
      if (hit) return hit
    } catch { /* 存储不可用或损坏，继续下一层 */ }
  }
  return null
}

function safeStorage(name: 'sessionStorage' | 'localStorage'): Storage | null {
  try { return (window as unknown as Record<string, Storage | undefined>)[name] ?? null } catch { return null }
}

export interface MergeContext {
  all: DocBlock[]
  /** 选区起点块索引；折叠光标时即光标所在块 */
  lo: number
  /** 选区终点块索引；折叠光标时同 lo */
  hi: number
  /** 起点块选区之前的内容 */
  head: { html: string; text: string }
  /** 终点块选区之后的内容 */
  tail: { html: string; text: string }
  pieces: ClipboardPiece[]
}

export interface MergeResult {
  next: DocBlock[]
  caret: { blockId: string; offset: number }
}

const PIECE_ATTR_KEYS: Array<keyof ClipboardPiece> = [
  'align', 'indent', 'numberLabel', 'quoteTitle', 'checked', 'language',
  'rows', 'src', 'href', 'docId', 'imgWidth', 'attachments',
]

function pieceToBlock(piece: ClipboardPiece, html: string, text: string, reuseId?: string): DocBlock {
  const base = makeBlock(piece.type, html, text)
  if (reuseId) base.id = reuseId
  const clean = normalizePiece(piece)
  if (clean) {
    for (const key of PIECE_ATTR_KEYS) {
      if (clean[key] !== undefined) (base as unknown as Record<string, unknown>)[key] = clean[key]
    }
  }
  return base
}

/** 载荷片段 → 独立块（富文本落库兜底：DOM 切片失败时仍按片段类型与属性成块） */
export function blocksFromPieces(pieces: ClipboardPiece[]): DocBlock[] {
  return pieces.slice(0, MAX_PIECES).map((raw) => {
    const piece = normalizePiece(raw)
    if (!piece) return makeBlock('text', '', '')
    return pieceToBlock(piece, sanitizeClipboardHtml(piece.html), piece.text)
  })
}

/**
 * 富文本片段原子合并：保留每一段的块类型与块级属性，head/tail 分别接到首/末段，
 * 光标落在粘贴内容末段末尾（tail 之前），与纯文本粘贴行为一致。
 */
export function mergeClipboardPieces(ctx: MergeContext): MergeResult | null {
  const { all, lo, hi, head, tail, pieces } = ctx
  if (lo < 0 || hi < lo || lo >= all.length || hi >= all.length || !pieces.length) return null
  const anchorId = all[lo].id
  const inserted: DocBlock[] = []
  let caretBlockId = anchorId
  let caretOffset = 0

  if (pieces.length === 1) {
    const p = pieces[0]
    const html = sanitizeClipboardHtml(head.html + p.html + tail.html)
    const text = head.text + p.text + tail.text
    inserted.push(pieceToBlock(p, html, text, anchorId))
    caretOffset = head.text.length + p.text.length
  } else {
    const first = pieces[0]
    const last = pieces[pieces.length - 1]
    inserted.push(pieceToBlock(first, sanitizeClipboardHtml(head.html + first.html), head.text + first.text, anchorId))
    for (let i = 1; i < pieces.length - 1; i += 1) {
      const p = pieces[i]
      inserted.push(pieceToBlock(p, sanitizeClipboardHtml(p.html), p.text))
    }
    const lastBlock = pieceToBlock(last, sanitizeClipboardHtml(last.html + tail.html), last.text + tail.text)
    inserted.push(lastBlock)
    caretBlockId = lastBlock.id
    caretOffset = last.text.length
  }

  const next: DocBlock[] = []
  for (let i = 0; i < all.length; i += 1) {
    if (i < lo) next.push(all[i])
    else if (i === lo) next.push(...inserted)
    else if (i > hi) next.push(all[i])
  }
  if (!next.length) {
    const empty = makeBlock('text', '', '')
    next.push(empty)
    caretBlockId = empty.id
    caretOffset = 0
  }
  return { next, caret: { blockId: caretBlockId, offset: caretOffset } }
}

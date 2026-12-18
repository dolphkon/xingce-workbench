/**
 * 轻量富文本编辑器（题库材料专用）。
 * - 文字排版：加粗 / 斜体 / 下划线 / 有序列表 / 无序列表 / 清除格式
 * - 插入图片：在光标处以内联方式插入（文字 ↔ 图片 ↔ 文字混排），图片后可直接续写
 * - 图片内联插入光标处：文字 → 图片(公式) → 文字 混排，图片后可直接续写；拖拽右下角缩放、× 删除
 * - 所有输出经 DOMPurify 白名单过滤，避免 XSS
 */
import { useEffect, useRef, useState, type ChangeEvent, type ClipboardEvent, type ReactNode } from 'react'
import { compressImage } from '../lib/image'
import { sanitizeRichHtml } from '../lib/richText'
import { Icon } from './ui'

interface Props {
  value: string
  onChange: (html: string) => void
  placeholder?: string
  /** 是否显示有序列表工具（错题库编辑保留，题库编辑隐藏） */
  showOrderedList?: boolean
  /** 解析专用：给编辑区更大的初始高度并随内容增高（替代旧 textarea 的放大策略） */
  analysisEditor?: boolean
}

interface DragState { img: HTMLImageElement; startX: number; startWidth: number }

// 内联公式图显示尺寸约束：目标高度约两行文字，宽度按宽高比推导并受可用行宽约束
const INLINE_IMG_TARGET_H = 40
const INLINE_IMG_MIN_W = 96
const INLINE_IMG_MAX_W = 320

/**
 * 按图片原始宽高比推导内联显示宽度。
 * availableW 为光标到行尾的可用宽度，保证公式图能紧挨在「=」后同一行显示，
 * 而不是被固定大宽度挤到下一行；有下限避免缩得看不清，实在放不下时交由浏览器换行。
 */
function fitInlineWidth(w: number, h: number, availableW: number): number {
  const natural = w > 0 && h > 0 ? Math.round((w * INLINE_IMG_TARGET_H) / h) : INLINE_IMG_MAX_W / 2
  const ceiling = Math.min(INLINE_IMG_MAX_W, w > 0 ? w : INLINE_IMG_MAX_W, Math.max(INLINE_IMG_MIN_W, availableW))
  return Math.round(Math.max(INLINE_IMG_MIN_W, Math.min(natural, ceiling)))
}

export default function RichTextEditor({ value, onChange, placeholder = '可输入文字、插入图片并拖拽调整大小…', showOrderedList = true, analysisEditor = false }: Props) {
  const rootRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const dragRef = useRef<DragState | null>(null)
  /** 光标快照：在图片压缩（异步）开始前保存，压缩完成后据此把图片插回原光标处 */
  const caretRef = useRef<Range | null>(null)
  const [busy, setBusy] = useState(false)
  const [active, setActive] = useState<Record<string, boolean>>({})

  const emit = () => {
    const root = rootRef.current
    if (!root) return
    onChange(sanitizeRichHtml(root.innerHTML))
  }

  // 外部值变化时同步 DOM；编辑中不覆盖，避免光标跳走
  useEffect(() => {
    const root = rootRef.current
    if (!root || root.contains(document.activeElement)) return
    if (root.innerHTML !== value) root.innerHTML = value
  }, [value])

  const refreshActive = () => {
    if (typeof document.queryCommandState !== 'function') return
    setActive({
      bold: document.queryCommandState('bold'),
      italic: document.queryCommandState('italic'),
      underline: document.queryCommandState('underline'),
      insertUnorderedList: document.queryCommandState('insertUnorderedList'),
      insertOrderedList: document.queryCommandState('insertOrderedList'),
    })
  }

  const exec = (command: string, arg?: string) => {
    rootRef.current?.focus()
    document.execCommand(command, false, arg)
    emit()
    refreshActive()
  }

  // 图片缩放 / 删除：Pointer Events 同时覆盖鼠标与触摸
  useEffect(() => {
    const root = rootRef.current
    if (!root) return

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement
      if (target.classList.contains('rt-handle')) {
        const img = target.parentElement?.querySelector('img')
        if (!img) return
        e.preventDefault()
        target.setPointerCapture(e.pointerId)
        dragRef.current = { img, startX: e.clientX, startWidth: img.getBoundingClientRect().width }
      } else if (target.classList.contains('rt-remove')) {
        e.preventDefault()
        target.parentElement?.remove()
        emit()
      }
    }
    const onPointerMove = (e: PointerEvent) => {
      const drag = dragRef.current
      if (!drag) return
      e.preventDefault()
      const width = Math.round(Math.max(48, Math.min(1200, drag.startWidth + e.clientX - drag.startX)))
      drag.img.style.width = `${width}px`
      drag.img.setAttribute('width', String(width))
      drag.img.setAttribute('data-w', String(width))
    }
    const onPointerUp = () => {
      if (!dragRef.current) return
      dragRef.current = null
      emit()
      refreshActive()
    }

    root.addEventListener('pointerdown', onPointerDown)
    root.addEventListener('pointermove', onPointerMove)
    root.addEventListener('pointerup', onPointerUp)
    root.addEventListener('pointercancel', onPointerUp)
    return () => {
      root.removeEventListener('pointerdown', onPointerDown)
      root.removeEventListener('pointermove', onPointerMove)
      root.removeEventListener('pointerup', onPointerUp)
      root.removeEventListener('pointercancel', onPointerUp)
    }
  }, [onChange])

  /** 保存当前光标快照；不在编辑区内时回退为 null（插入将落到末尾） */
  const saveCaret = () => {
    const root = rootRef.current
    const sel = window.getSelection()
    if (!root || !sel || !sel.rangeCount) { caretRef.current = null; return }
    const range = sel.getRangeAt(0)
    caretRef.current = root.contains(range.commonAncestorContainer) ? range.cloneRange() : null
  }

  /** 读取 DataURL 图片的原始宽高，用于按宽高比自适应显示尺寸 */
  const measureImage = (src: string): Promise<{ w: number; h: number }> =>
    new Promise((resolve) => {
      const image = new Image()
      image.onload = () => resolve({ w: image.naturalWidth, h: image.naturalHeight })
      image.onerror = () => resolve({ w: 0, h: 0 })
      image.src = src
    })

  /**
   * 在当前光标处以内联方式插入图片，实现「文字 → 图片(公式) → 继续文字」的混排。
   *
   * 关键点：
   * 1. 光标位置在压缩前由 saveCaret 快照保存；压缩是异步的，await 后原 Range 仍可复用。
   * 2. 图片按原始宽高比自适应显示（目标高度约两行文字、宽度按比推导并设上限），
   *    而非固定 360px —— 固定大宽度会在「=」后这种接近行尾的位置被浏览器挤到下一行。
   * 3. 每插入一张图都用一个零宽字符锚点（\u200b）占位：图片包装是 contenteditable=false，
   *    光标无法进入，锚点让光标稳定落在图片之后，用户可立即继续输入文字。
   * 4. 锚点是普通文本节点而非 <br>：图片与文字保持同一行内流，公式可嵌在句子中间。
   * 5. 全程用 DOM Range 插入，不依赖 execCommand（内嵌 WebView 下会静默失败）。
   */
  const insertImages = async (sources: string[]) => {
    const root = rootRef.current
    if (!root || !sources.length) return
    const sel = window.getSelection()
    // 以快照为基准；快照失效（节点已被 React 重建）则回退到末尾
    let range = caretRef.current
    if (range && !root.contains(range.commonAncestorContainer)) range = null
    if (!range) {
      range = document.createRange()
      range.selectNodeContents(root)
      range.collapse(false)
    }
    // 光标到编辑区右边界的可用宽度：折叠光标时 getBoundingClientRect 给出光标 x 坐标
    // 公式图据此收窄到「光标后剩余空间」，才能紧挨在「=」后同一行而不是被挤到下一行
    let availableW = Number.POSITIVE_INFINITY
    try {
      const rootRect = root.getBoundingClientRect()
      const caretRect = range.getBoundingClientRect()
      const caretX = caretRect.width === 0 && caretRect.height === 0 ? caretRect.left : caretRect.right
      // 预留 28px：rt-image 左右 margin 共 6px + 右下角缩放手柄/删除按钮溢出约 10px + 光标安全余量
      availableW = Math.max(INLINE_IMG_MIN_W, rootRect.right - caretX - 28)
    } catch {
      // getBoundingClientRect 在极端布局下可能抛错，回退为不约束（仅按宽高比）
    }
    // 异步读取每张图的自然尺寸，按宽高比推导显示宽度
    const dims = await Promise.all(sources.map(measureImage))
    // 有选区时替换选中内容；折叠光标则原地插入
    range.deleteContents()
    // 用 DocumentFragment 一次插入，保证多张图片按选择顺序排列（连续 insertNode 会逆序）
    const frag = document.createDocumentFragment()
    let lastAnchor: Text | null = null
    sources.forEach((src, i) => {
      const { w, h } = dims[i]
      const width = fitInlineWidth(w, h, availableW)
      const wrap = document.createElement('span')
      wrap.className = 'rt-image'
      wrap.setAttribute('contenteditable', 'false')
      const img = document.createElement('img')
      img.src = src
      img.alt = '公式图片'
      img.setAttribute('width', String(width))
      img.style.width = `${width}px`
      // data-w 与拖拽/推送重绘共用同一显示宽度，避免缩放后视觉不一致
      img.setAttribute('data-w', String(width))
      const handle = document.createElement('span')
      handle.className = 'rt-handle'
      handle.title = '拖拽调整大小'
      const remove = document.createElement('span')
      remove.className = 'rt-remove'
      remove.title = '删除图片'
      remove.textContent = '×'
      wrap.append(img, handle, remove)
      // 零宽字符锚点：光标可停在图片之后继续输入，且不换行
      const anchor = document.createTextNode('\u200b')
      frag.append(wrap, anchor)
      lastAnchor = anchor
    })
    range.insertNode(frag)
    if (lastAnchor) {
      const after = document.createRange()
      after.setStartAfter(lastAnchor)
      after.collapse(true)
      sel?.removeAllRanges()
      if (sel) sel.addRange(after)
    }
    caretRef.current = null
    emit()
    refreshActive()
  }

  const handleImages = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? [])
    if (!files.length) return
    // 按钮点击时已在 onClick 保存快照；此处仅兜底（如未走过按钮直接触发 file input）
    if (!caretRef.current) saveCaret()
    setBusy(true)
    try {
      const sources = await Promise.all(files.map((f) => compressImage(f)))
      insertImages(sources)
    } catch {
      // 图片处理失败时静默忽略，不阻断表单编辑
    } finally {
      setBusy(false)
      event.target.value = ''
    }
  }

  /**
   * 拦截剪贴板中的图片：浏览器默认会把裸 <img> 粘进 contentEditable，
   * 没有缩放手柄和删除按钮，导致粘贴图片无法拖拽调整大小。
   * 这里统一走 compressImage + 带控件包装的插入逻辑。
   * 纯文字/富文本粘贴不拦截，保留浏览器默认行为。
   */
  const handlePaste = async (event: ClipboardEvent<HTMLDivElement>) => {
    const items = Array.from(event.clipboardData?.items ?? [])
    const files = items
      .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter((file): file is File => Boolean(file))
    if (!files.length) return
    // 富文本内的图片粘贴只归本编辑器处理，阻止冒泡到表单的全局 OCR 粘贴监听，
    // 否则同一张图会被重复塞进题目图片区（表现为「图片跑到材料/题目里」）。
    event.preventDefault()
    event.stopPropagation()
    // 压缩是异步的，先在同步阶段保存光标，压缩完成后才能插回原位置
    saveCaret()
    setBusy(true)
    try {
      const sources = await Promise.all(files.map((f) => compressImage(f)))
      insertImages(sources)
    } catch {
      // 图片处理失败时静默忽略
    } finally {
      setBusy(false)
    }
  }

  const tool = (label: ReactNode, title: string, command: string, arg?: string, key?: string) => (
    <button
      type="button"
      className={`rte-tool ${key && active[key] ? 'active' : ''}`}
      title={title}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => exec(command, arg)}
    >{label}</button>
  )

  return (
    <div className="rte">
      <div className="rte-toolbar">
        {tool(<b>B</b>, '加粗', 'bold', undefined, 'bold')}
        {tool(<i>I</i>, '斜体', 'italic', undefined, 'italic')}
        {tool(<u>U</u>, '下划线', 'underline', undefined, 'underline')}
        <span className="rte-sep" />
        {tool(<Icon name="list" size={14} />, '无序列表', 'insertUnorderedList', undefined, 'insertUnorderedList')}
        {showOrderedList && tool(<span style={{ fontWeight: 700 }}>1.</span>, '有序列表', 'insertOrderedList', undefined, 'insertOrderedList')}
        <span className="rte-sep" />
        <button
          type="button"
          className="rte-tool"
          title="插入图片（可拖拽调整大小）"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => { saveCaret(); fileRef.current?.click() }}
          disabled={busy}
        >
          <Icon name="image" size={14} /> {busy ? '处理中…' : '插入图片'}
        </button>
        {tool('清除格式', '清除格式', 'removeFormat')}
        <span className="rte-hint">粘贴/插入图片后可拖拽右下角调整大小</span>
      </div>
      <div
        ref={rootRef}
        className={`rte-body${analysisEditor ? ' rte-analysis' : ''}`}
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        data-placeholder={placeholder}
        onInput={emit}
        onPaste={(e) => void handlePaste(e)}
        onKeyUp={refreshActive}
        onMouseUp={refreshActive}
        onFocus={refreshActive}
        onBlur={emit}
      />
      <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => void handleImages(e)} />
    </div>
  )
}

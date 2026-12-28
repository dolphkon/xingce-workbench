/** 文档右侧大纲：按 h1~h6 块生成层级树，父级加粗、子级常规，
 *  支持展开/折叠、点击跳转、滚动高亮。视觉按参考图复刻（深色面板 + 三角 + 右上角 ···）。 */
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { DocBlock } from '../../types'

interface Props {
  blocks: DocBlock[]
  /** 文档滚动容器，用于监听滚动与定位块 */
  scrollRootRef: RefObject<HTMLDivElement>
}

type OutlineItem = { id: string; level: number; text: string }
type OutlineNode = OutlineItem & { children: OutlineNode[] }

const COLLAPSED_KEY = 'xingce-kb-outline-collapsed'

/** 去掉富文本标签，取标题的纯文字（block.text 优先，避免打断用户输入） */
function plainTitle(block: DocBlock): string {
  if (block.text?.trim()) return block.text.trim()
  if (!block.html) return '未命名标题'
  const div = document.createElement('div')
  div.innerHTML = block.html
  return (div.innerText || div.textContent || '').trim() || '未命名标题'
}

/** 平铺标题 -> 层级树；跳级（h1 直接接 h3）时挂到最近的上级，不丢节点 */
function buildTree(items: OutlineItem[]): OutlineNode[] {
  const roots: OutlineNode[] = []
  const stack: OutlineNode[] = []
  for (const item of items) {
    const node: OutlineNode = { ...item, children: [] }
    while (stack.length && stack[stack.length - 1].level >= item.level) stack.pop()
    if (stack.length) stack[stack.length - 1].children.push(node)
    else roots.push(node)
    stack.push(node)
  }
  return roots
}

function readCollapsed(): Set<string> {
  try {
    const raw = localStorage.getItem(COLLAPSED_KEY)
    const ids = raw ? JSON.parse(raw) : []
    return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [])
  } catch { return new Set() }
}

export default function DocOutline({ blocks, scrollRootRef }: Props) {
  // 输入正文时 blocks 引用每次都变，但标题条目通常不变：复用未变条目保持 items/tree 引用稳定，
  // 避免每敲一个字就重建整棵大纲树并触发 DOM 重渲染。
  const itemsCacheRef = useRef<OutlineItem[]>([])
  const items = useMemo<OutlineItem[]>(() => {
    const prev = itemsCacheRef.current
    const next: OutlineItem[] = []
    for (const block of blocks) {
      if (!/^h[1-6]$/.test(block.type)) continue
      const level = Number(block.type.slice(1))
      const text = plainTitle(block)
      const old = prev[next.length]
      next.push(old && old.id === block.id && old.level === level && old.text === text
        ? old : { id: block.id, level, text })
    }
    if (next.length === prev.length && next.every((item, i) => item === prev[i])) return prev
    itemsCacheRef.current = next
    return next
  }, [blocks])

  const tree = useMemo(() => buildTree(items), [items])
  const itemsRef = useRef(items)
  itemsRef.current = items
  const [activeId, setActiveId] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<Set<string>>(readCollapsed)
  const [moreOpen, setMoreOpen] = useState(false)

  const persistCollapsed = (next: Set<string>) => {
    setCollapsed(next)
    try { localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next])) } catch { /* 隐私模式下忽略 */ }
  }

  const toggle = (id: string) => {
    const next = new Set(collapsed)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    persistCollapsed(next)
  }

  // 滚动时把「最靠近视口上方 80px 的标题」记为当前位置。
  // 监听只挂载一次并通过 itemsRef 读取最新标题列表：此前依赖 items 导致每次输入正文都重绑监听，
  // 并同步执行 O(标题数) 次 querySelector + getBoundingClientRect，是打字卡顿的主因。
  useEffect(() => {
    const root = scrollRootRef.current
    if (!root) return
    const sync = () => {
      const currentItems = itemsRef.current
      const rootTop = root.getBoundingClientRect().top
      let current: string | null = currentItems[0]?.id ?? null
      for (const item of currentItems) {
        const el = root.querySelector<HTMLElement>(`[data-block-id="${item.id}"]`)
        if (!el) continue
        if (el.getBoundingClientRect().top - rootTop <= 80) current = item.id
        else break
      }
      setActiveId((prev) => (prev === current ? prev : current))
    }
    root.addEventListener('scroll', sync, { passive: true })
    sync()
    return () => root.removeEventListener('scroll', sync)
  }, [scrollRootRef])

  useEffect(() => {
    if (!moreOpen) return
    const close = () => setMoreOpen(false)
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    window.addEventListener('click', close)
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('click', close); window.removeEventListener('keydown', onKey) }
  }, [moreOpen])

  const jumpTo = (id: string) => {
    const root = scrollRootRef.current
    const el = root?.querySelector<HTMLElement>(`[data-block-id="${id}"]`)
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    setActiveId(id)
  }

  const copyOutline = () => {
    const lines = items.map((item) => `${'  '.repeat(Math.max(0, item.level - 1))}${item.text}`).join('\n')
    void navigator.clipboard?.writeText(lines).catch(() => undefined)
    setMoreOpen(false)
  }

  const renderNode = (node: OutlineNode) => {
    const hasChildren = node.children.length > 0
    const isCollapsed = collapsed.has(node.id)
    return (
      <div className="fw-outline-node" key={node.id}>
        <div role="button" tabIndex={0} title={node.text}
          className={`fw-outline-item level-${node.level}${activeId === node.id ? ' active' : ''}`}
          onClick={() => jumpTo(node.id)}
          onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); jumpTo(node.id) } }}>
          {hasChildren ? (
            <button type="button" className={`fw-outline-caret${isCollapsed ? ' collapsed' : ''}`}
              title={isCollapsed ? '展开子标题' : '折叠子标题'}
              aria-label={isCollapsed ? '展开子标题' : '折叠子标题'}
              onClick={(event) => { event.stopPropagation(); toggle(node.id) }}>▾</button>
          ) : <span className="fw-outline-caret placeholder" aria-hidden="true" />}
          <span className="fw-outline-text">{node.text}</span>
        </div>
        {hasChildren && !isCollapsed && (
          <div className="fw-outline-children">{node.children.map(renderNode)}</div>
        )}
      </div>
    )
  }

  if (!items.length) return null

  return (
    <aside className="fw-doc-outline" aria-label="文档大纲">
      <div className="fw-outline-top">
        <div className="fw-outline-more-wrap">
          <button type="button" className="fw-outline-more" title="大纲选项" aria-label="大纲选项"
            onClick={(event) => { event.stopPropagation(); setMoreOpen((v) => !v) }}>···</button>
          {moreOpen && (
            <div className="fw-outline-more-menu" onClick={(event) => event.stopPropagation()}>
              <button type="button" onClick={() => { persistCollapsed(new Set()); setMoreOpen(false) }}>全部展开</button>
              <button type="button" onClick={() => { persistCollapsed(new Set(items.map((i) => i.id))); setMoreOpen(false) }}>全部折叠</button>
              <span className="fw-menu-sep" />
              <button type="button" onClick={copyOutline}>复制大纲</button>
            </div>
          )}
        </div>
      </div>
      <nav className="fw-outline-list">{tree.map(renderNode)}</nav>
    </aside>
  )
}

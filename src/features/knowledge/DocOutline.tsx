/** 文档右侧大纲：按 h1/h2/h3/h4 块生成层级目录，点击跳转，滚动时高亮当前标题。 */
import { useEffect, useMemo, useState, type RefObject } from 'react'
import type { DocBlock } from '../../types'

interface Props {
  blocks: DocBlock[]
  /** 文档滚动容器，用于监听滚动与定位块 */
  scrollRootRef: RefObject<HTMLDivElement>
}

type OutlineItem = { id: string; level: number; text: string }

/** 去掉富文本标签，取标题的纯文字（block.text 优先，避免打断用户输入） */
function plainTitle(block: DocBlock): string {
  if (block.text?.trim()) return block.text.trim()
  if (!block.html) return '未命名标题'
  const div = document.createElement('div')
  div.innerHTML = block.html
  return (div.innerText || div.textContent || '').trim() || '未命名标题'
}

export default function DocOutline({ blocks, scrollRootRef }: Props) {
  const items = useMemo<OutlineItem[]>(() => blocks
    .filter((block) => block.type === 'h1' || block.type === 'h2' || block.type === 'h3' || block.type === 'h4')
    .map((block) => ({
      id: block.id,
      level: block.type === 'h1' ? 1 : block.type === 'h2' ? 2 : block.type === 'h3' ? 3 : 4,
      text: plainTitle(block),
    })), [blocks])

  const [activeId, setActiveId] = useState<string | null>(null)

  // 滚动时把「最靠近视口上方 80px 的标题」记为当前位置
  useEffect(() => {
    const root = scrollRootRef.current
    if (!root) return
    const sync = () => {
      const rootTop = root.getBoundingClientRect().top
      let current: string | null = items[0]?.id ?? null
      for (const item of items) {
        const el = root.querySelector<HTMLElement>(`[data-block-id="${item.id}"]`)
        if (!el) continue
        if (el.getBoundingClientRect().top - rootTop <= 80) current = item.id
        else break
      }
      setActiveId(current)
    }
    root.addEventListener('scroll', sync, { passive: true })
    sync()
    return () => root.removeEventListener('scroll', sync)
  }, [items, scrollRootRef])

  const jumpTo = (id: string) => {
    const root = scrollRootRef.current
    const el = root?.querySelector<HTMLElement>(`[data-block-id="${id}"]`)
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    setActiveId(id)
  }

  if (!items.length) return null

  return (
    <aside className="fw-doc-outline" aria-label="文档大纲">
      <div className="fw-outline-head"><span>大纲</span><span>{items.length}</span></div>
      <nav className="fw-outline-list">
        {items.map((item) => (
          <button key={item.id} type="button" title={item.text}
            className={`fw-outline-item level-${item.level}${activeId === item.id ? ' active' : ''}`}
            onClick={() => jumpTo(item.id)}>
            {item.text}
          </button>
        ))}
      </nav>
    </aside>
  )
}

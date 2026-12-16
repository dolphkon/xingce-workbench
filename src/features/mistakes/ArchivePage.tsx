import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ConfirmDialog, EmptyState, Icon, Modal } from '../../components/ui'
import { readCategories } from '../../lib/categories'
import { put, remove } from '../../lib/db'
import { useCollection } from '../../lib/hooks'
import { detailPath, formatQuestionText, pluralDays } from '../../lib/utils'
import { ebStageChip, ebStageLabel, isArchived, type Mistake, type QuestionType } from '../../types'
import MistakeForm from './MistakeForm'

/** 归档库（原掌握库）：掌握度为「已掌握」的题目，功能与原掌握库一致。 */
export default function ArchivePage() {
  const { items, loading, error, refresh } = useCollection('mistakes')
  const { items: mothers } = useCollection('mothers')
  const [editing, setEditing] = useState<Mistake | null>(null)
  const [deleting, setDeleting] = useState<Mistake | null>(null)
  const [type, setType] = useState<QuestionType | '全部'>('全部')

  const archived = useMemo(() => items.filter((i) => isArchived(i)), [items])
  const categories = useMemo(() => readCategories(), [])

  // 顶部模块 tab：只显示有归档题的模块，顺序与错题库模块配置一致
  const moduleTabs = useMemo(() => {
    const present = new Set(archived.map((i) => i.type).filter(Boolean))
    const order: string[] = []
    categories.forEach((c) => {
      if (present.has(c.name) && !order.includes(c.name)) order.push(c.name)
    })
    present.forEach((name) => { if (!order.includes(name)) order.push(name) })
    return order
  }, [archived, categories])

  const activeType: QuestionType | '全部' = type === '全部' || moduleTabs.includes(type) ? type : '全部'
  const filtered = useMemo(() => archived
    .filter((i) => activeType === '全部' || i.type === activeType)
    .sort((a, b) => b.createdAt - a.createdAt), [archived, activeType])

  // 分页：每页 20 条，与错题库一致；切 tab 回第一页，页码始终收敛在有效范围
  const PAGE_SIZE = 20
  const [page, setPage] = useState(1)
  useEffect(() => { setPage(1) }, [activeType])
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const paged = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)

  // 移回错题库：清掌握度与艾宾浩斯归档标记，避免移回后仍被判为归档；档位重置到 D0 由 iPad 端后续复盘推进
  const moveBack = async (item: Mistake) => {
    await put('mistakes', {
      ...item,
      reviewStatus: 'learning',
      ebArchived: false,
      ebStage: 0,
      ebArchivedDate: '',
      updatedAt: Date.now(),
    })
    refresh()
  }
  const handleDelete = async () => {
    if (!deleting) return
    await remove('mistakes', deleting.id)
    setDeleting(null)
    refresh()
  }

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">归档库</h1>
          <p className="page-subtitle">沉淀已经吃透的题目；答错后可移回错题库继续复盘</p>
        </div>
        <div className="header-actions">
          <Link className="btn" to="/mistakes"><Icon name="back" size={16} /> 返回错题库</Link>
        </div>
      </div>

      {error && <div className="error-banner">{error}</div>}

      {archived.length > 0 && (
        <div className="module-tabs" role="tablist" aria-label="按考试模块筛选归档题">
          <button className={`module-tab${activeType === '全部' ? ' active' : ''}`} role="tab" aria-selected={activeType === '全部'} onClick={() => setType('全部')}>
            全部
          </button>
          {moduleTabs.map((name) => (
            <button key={name} className={`module-tab${activeType === name ? ' active' : ''}`} role="tab" aria-selected={activeType === name} onClick={() => setType(name as QuestionType)}>
              {name}
            </button>
          ))}
        </div>
      )}

      <div className="card">
        <div className="card-body tight">
          {loading ? (
            <div className="loading">加载中…</div>
          ) : archived.length === 0 ? (
            <EmptyState
              icon="check"
              title="归档库还是空的"
              description="在错题详情「对答案」模式点击「移入归档库」，或在编辑页把掌握度设为「已掌握」"
              action={<Link className="btn btn-primary" to="/mistakes">返回错题库</Link>}
            />
          ) : filtered.length === 0 ? (
            <EmptyState icon="target" title="该模块暂无归档题" description="切换到「全部」查看其他归档题目" action={<button className="btn" onClick={() => setType('全部')}>查看全部</button>} />
          ) : (
            <div className="list">
              {paged.map((item) => (
                <div className="list-item" key={item.id}>
                  <div className="list-item-main">
                    <Link to={detailPath('/mistakes', item.id)} className="item-title" style={{ display: 'block' }}>
                      {formatQuestionText(item.title).replace(/\n/g, ' ')}
                    </Link>
                    <div className="item-meta">
                      <span className={`chip ${ebStageChip(item)}`}>{ebStageLabel(item)}</span>
                      <span className="chip chip-primary">{item.type}</span>
                      {item.subType && <span className="chip">{item.subType}</span>}
                      {item.point && <span className="chip chip-warning">考点：{item.point}</span>}
                      {item.images.length > 0 && <span className="chip"><Icon name="image" size={11} /> {item.images.length}</span>}
                      <span className="small light">{pluralDays(item.createdAt)}</span>
                    </div>
                  </div>
                  <div className="item-actions">
                    <button className="btn btn-sm" title="移回错题库" onClick={() => void moveBack(item)}><Icon name="back" size={14} /> 移回</button>
                    <button className="icon-btn" title="编辑" onClick={() => setEditing(item)}><Icon name="edit" size={16} /></button>
                    <button className="icon-btn danger" title="删除" onClick={() => setDeleting(item)}><Icon name="trash" size={16} /></button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {filtered.length > 0 && pageCount > 1 && (
        <div className="bank-pagination">
          <button className="btn btn-sm" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>上一页</button>
          <span className="small muted">第 {currentPage} / {pageCount} 页 · 共 {filtered.length} 题</span>
          <button className="btn btn-sm" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)}>下一页</button>
        </div>
      )}

      {editing && (
        <Modal title="编辑归档题目" onClose={() => setEditing(null)} wide>
          <MistakeForm
            initial={editing}
            mothers={mothers}
            onSaved={() => { setEditing(null); refresh() }}
            onCancel={() => setEditing(null)}
          />
        </Modal>
      )}
      {deleting && (
        <ConfirmDialog
          message={`确定彻底删除这道题吗？「${deleting.title.slice(0, 40)}${deleting.title.length > 40 ? '…' : ''}」`}
          onCancel={() => setDeleting(null)}
          onConfirm={() => void handleDelete()}
        />
      )}
    </>
  )
}

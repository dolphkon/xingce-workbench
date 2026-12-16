import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ConfirmDialog, EmptyState, Icon, Modal } from '../../components/ui'
import { readCachedById, remove } from '../../lib/db'
import { readCategories } from '../../lib/categories'
import CategoryManager from '../categories/CategoryManager'
import { extractImagesAtDisplaySize } from '../../lib/richText'
import { useCollection } from '../../lib/hooks'
import { useAuth } from '../../lib/auth'
import { ACCURACY_RANGES, matchesAccuracy, matchesDate, type AccuracyRange, type DateRange } from '../../lib/filters'
import { dateKey, detailPath, formatFullDateTime, formatQuestionText, stripImagePlaceholder, uid } from '../../lib/utils'
import {
  EXAM_CATEGORIES, examCategoryOf, type BankQuestion, type ExamCategory,
  type Mistake, type QuestionType,
  ebStageLabel, ebStageChip, isArchived,
} from '../../types'
import MistakeForm from './MistakeForm'

export default function MistakesPage() {
  const { items, loading, error, refresh } = useCollection('mistakes')
  const { available, user, lastUser, sessionExpired, ready, syncing, lastResult, lastSyncedAt, signIn, sync, subscribeApplied } = useAuth()
  // 任何来源的云同步落地后（首屏同步/30s 轮询/切前台/手动同步），都主动刷新错题库列表，
  // 避免「同步在页面挂载前完成、事件已发出但列表停留在旧数据」。useCollection 自身也监听
  // SYNC_EVENT，这里再订阅一层是为确保 refresh 副作用（含 tick 触发 listAll 重读 IndexedDB）。
  useEffect(() => subscribeApplied(() => refresh()), [subscribeApplied, refresh])
  // 进入错题库即主动拉取一次云端（iPad 等端上云的套卷错题第一时间可见），
  // 与全局 30s 轮询互补；sync 内部有 syncingRef 防重，不会与自动同步重复请求。
  useEffect(() => {
    if (ready && user) void sync().then(() => refresh())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, user])
  const mothers = useCollection('mothers')
  const [searchParams, setSearchParams] = useSearchParams()
  // 从题库管理推送过来的题目：读取后打开预填表单，并从 URL 移除参数避免重复触发
  const [bankInitial, setBankInitial] = useState<Mistake | null>(null)
  useEffect(() => {
    const id = searchParams.get('fromBank')
    if (!id) return
    const q = readCachedById('bank', id) as BankQuestion | undefined
    if (q) {
      const now = Date.now()
      // 关键：按编辑器里缩放后的显示宽度重绘图片，避免大图 dataURL 在详情里撑满失衡
      void extractImagesAtDisplaySize(q.materialHtml || '').then((extractedImages) => {
        // 资料分析的材料是共用图表，题库里挂在 images 上：无 materialHtml 图时把 images 转存为材料图，
        // 与在线刷题 practiceSession 的约定一致，避免详情/刷题页把材料图当题干图、且不显示材料。
        const isMaterialQuestion = q.module === '资料分析'
        const materialImages = isMaterialQuestion && !extractedImages.length ? q.images.slice() : extractedImages
        setBankInitial({
          id: uid(),
          // 材料与图片单独落字段，题干只保留 stem，避免详情/刷题页材料重复显示
          title: stripImagePlaceholder(q.stem),
          type: q.module,
          // 保存时按 bankId 更新原题库记录，而非重复新建
          bankId: q.id,
          category: q.category,
          module: q.module,
          material: q.material,
          materialHtml: q.materialHtml,
          materialImages,
          options: q.options,
          answer: q.answer,
          userAnswer: '',
          analysis: q.analysis,
          tags: [],
          images: isMaterialQuestion && !extractedImages.length ? [] : q.images.slice(),
          createdAt: now,
          updatedAt: now,
          reviewCount: 0,
          correctCount: 0,
          source: q.source || '题库管理',
          reviewStatus: 'unmastered',
          examCategory,
        })
      })
    }
    const next = new URLSearchParams(searchParams)
    next.delete('fromBank')
    setSearchParams(next, { replace: true })
  }, [searchParams, setSearchParams])
  const [keyword, setKeyword] = useState('')
  // 考试类别（左侧竖排 tab）：默认行测，切换时右侧模块与列表联动
  const [examCategory, setExamCategory] = useState<ExamCategory>('行测')
  const [managingModules, setManagingModules] = useState(false)
  const [type, setType] = useState<QuestionType | '全部'>('全部')
  const [categories, setCategories] = useState(() => readCategories(examCategory))
  const [subType, setSubType] = useState('全部')
  const [days, setDays] = useState<DateRange>('all')
  const [accuracy, setAccuracy] = useState<AccuracyRange>('all')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  // 错题库分页：每页 20 条，与题库后台一致；触屏左右滑动也可翻页
  const PAGE_SIZE = 20
  const [page, setPage] = useState(1)
  const touchStart = useRef<{ x: number; y: number } | null>(null)
  const [editing, setEditing] = useState<Mistake | 'new' | null>(null)
  useEffect(() => { if (bankInitial) setEditing(bankInitial) }, [bankInitial])
  const [deleting, setDeleting] = useState<Mistake | null>(null)

  // 先按考试类别筛选（历史无类别的错题归入行测），再排除已归档（iPad 艾宾浩斯归档 / web 已掌握）
  const examItems = useMemo(() => items.filter((i) => examCategoryOf(i.examCategory) === examCategory), [items, examCategory])
  const activeItems = useMemo(() => examItems.filter((i) => !isArchived(i)), [examItems])
  const archivedCount = useMemo(() => examItems.filter((i) => isArchived(i)).length, [examItems])

  // 模块 tab：有题的模块 + 用户自定义添加的模块（预置空模块不显示，保持行测页原有观感）
  const moduleTabs = useMemo(() => {
    const present = new Set(activeItems.map((i) => i.type))
    const order: string[] = []
    categories.forEach((c) => {
      const isSeed = c.id.startsWith('seed-category-')
      if (present.has(c.name) || !isSeed) {
        if (!order.includes(c.name)) order.push(c.name)
      }
    })
    present.forEach((name) => { if (!order.includes(name)) order.push(name) })
    return order
  }, [activeItems, categories])

  // 默认选中「全部」；仅当所选模块被删空时才回退到「全部」
  const activeType: QuestionType | '全部' = type === '全部' || moduleTabs.includes(type)
    ? type
    : '全部'

  const switchModule = (name: QuestionType | '全部') => {
    setType(name)
    setSubType('全部')
  }

  // 切换考试类别：重置模块/题型筛选，并按新类别读取其独立模块配置
  const switchExamCategory = (next: ExamCategory) => {
    if (next === examCategory) return
    setExamCategory(next)
    setType('全部')
    setSubType('全部')
    setCategories(readCategories(next))
  }

  // 模块管理弹窗关闭后，重新读取当前类别的模块配置
  const closeManaging = () => {
    setManagingModules(false)
    setCategories(readCategories(examCategory))
  }

  const filtered = activeItems
    .filter((item) => {
      if (isArchived(item)) return false
      if (activeType !== '全部' && item.type !== activeType) return false
      if (subType !== '全部' && item.subType !== subType) return false
      if (!matchesDate(item.createdAt, days, startDate, endDate)) return false
      if (!matchesAccuracy(item.accuracy, accuracy)) return false
      if (keyword.trim()) {
        const text = `${item.title} ${item.analysis} ${item.answer} ${item.tags.join(' ')} ${item.source ?? ''}`.toLowerCase()
        if (!text.includes(keyword.trim().toLowerCase())) return false
      }
      return true
    })
    .sort((a, b) => b.createdAt - a.createdAt)

  const clearFilters = () => {
    setKeyword('')
    setSubType('全部')
    setDays('all')
    setAccuracy('all')
    setStartDate('')
    setEndDate('')
  }
  const hasFilters = Boolean(keyword.trim()) || subType !== '全部' || days !== 'all' || accuracy !== 'all' || Boolean(startDate) || Boolean(endDate)

  // 筛选条件变化后回到第一页，避免停在第 N 页却没结果；页码始终收敛在有效范围内
  useEffect(() => { setPage(1) }, [keyword, examCategory, type, subType, days, accuracy, startDate, endDate])
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const paged = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)

  const handleDelete = async () => {
    if (!deleting) return
    await remove('mistakes', deleting.id)
    setDeleting(null)
    refresh()
  }

  const practiceParams = new URLSearchParams({
    days,
    exam: examCategory,
    type: activeType,
    subType,
    accuracy,
    start: days === 'custom' ? startDate : '',
    end: days === 'custom' ? endDate : '',
  })
  const practiceHref = `/mistakes/practice?${practiceParams.toString()}`

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">错题库</h1>
          <p className="page-subtitle">沉淀每一道错题，按时间、题型与正确率进行专项突破 · 当前：{examCategory}</p>
        </div>
        <div className="header-actions">
          <Link className="btn" to="/archive"><Icon name="check" size={16} /> 归档库{archivedCount > 0 ? ` ${archivedCount}` : ''}</Link>
          <Link className="btn" to={practiceHref}><Icon name="play" size={16} /> 错题重刷</Link>
          <button className="btn btn-primary" onClick={() => setEditing('new')}>
            <Icon name="plus" size={16} /> 录入错题
          </button>
        </div>
      </div>

      {error && <div className="error-banner">{error}</div>}

      {available && ready && !user && (
        <div className="notice" style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ flex: 1 }}>
            {sessionExpired
              ? `云登录已过期${lastUser?.name ? `（上次登录：${lastUser.name}）` : ''}，请重新扫码登录。本地错题与解析已保留，重新登录后会自动补同步。`
              : '当前未登录云同步，iPad 上的套卷错题不会显示在这里。登录同一微信账号后即可自动同步。'}
          </span>
          <button className="btn btn-primary btn-sm" onClick={() => void signIn()} disabled={syncing}>
            {sessionExpired ? '重新登录并同步' : '登录并同步'}
          </button>
        </div>
      )}
      {available && ready && user && (
        <div className="notice" style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span className="sync-auto-dot" style={{ flex: 'none' }} />
          <span style={{ flex: 1 }}>
            {syncing ? '正在同步云端错题…' : `云同步已开启${lastSyncedAt ? ` · 上次同步 ${new Date(lastSyncedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}` : ''}，iPad 错题会自动出现在这里。`}
            {lastResult && <span className="small muted" style={{ marginLeft: 6 }}>{lastResult}</span>}
          </span>
          <button className="btn btn-sm" onClick={() => void sync(true).then(() => refresh())} disabled={syncing}>
            {syncing ? '同步中…' : '立即同步'}
          </button>
        </div>
      )}

      <div className="mistakes-layout">
        {/* 左侧竖排考试类别 tab，与右侧模块联动 */}
        <aside className="exam-cat-nav" role="tablist" aria-label="考试类别">
          <div className="exam-cat-nav-title"><Icon name="layers" size={15} /> 考试类别</div>
          {EXAM_CATEGORIES.map((cat) => (
            <button
              key={cat}
              className={`exam-cat-tab${examCategory === cat ? ' active' : ''}`}
              role="tab"
              aria-selected={examCategory === cat}
              onClick={() => switchExamCategory(cat)}
            >
              <span className="exam-cat-dot" />{cat}
            </button>
          ))}
        </aside>

        <div className="mistakes-main">
          <div className="module-tabs" role="tablist" aria-label="按考试模块筛选">
            <button className={`module-tab${activeType === '全部' ? ' active' : ''}`} role="tab" aria-selected={activeType === '全部'} onClick={() => switchModule('全部')}>
              全部
            </button>
            {moduleTabs.map((name) => (
              <button key={name} className={`module-tab${activeType === name ? ' active' : ''}`} role="tab" aria-selected={activeType === name} onClick={() => switchModule(name as QuestionType)}>
                {name}
              </button>
            ))}
            <button className="module-manage-btn" onClick={() => setManagingModules(true)} title={`管理「${examCategory}」的考试模块`}>
              <Icon name="settings" size={14} /> 管理模块
            </button>
          </div>

          <div className="filter-bar">
        <div className="search-box">
          <Icon name="search" size={15} />
          <input className="input" value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="搜索题干、解析、标签…" />
        </div>
        <select className="select" style={{ width: 'auto', minWidth: 140 }} value={subType} onChange={(e) => setSubType(e.target.value)} title="按题型筛选">
          <option value="全部">全部题型</option>
          {Array.from(new Set([
            ...(activeType === '全部' ? categories.flatMap((c) => c.types) : (categories.find((c) => c.name === activeType)?.types ?? [])),
            ...items.filter((i) => activeType === '全部' || i.type === activeType).map((i) => i.subType ?? '').filter(Boolean),
          ])).map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <select className="select" style={{ width: 'auto', minWidth: 150 }} value={accuracy} onChange={(e) => setAccuracy(e.target.value as AccuracyRange)} title="按正确率范围筛选（左闭右开，如 30%-50% 含 30% 不含 50%）">
          <option value="all">全部正确率</option>
          {ACCURACY_RANGES.map((range) => <option key={range.value} value={range.value}>{range.label}</option>)}
        </select>
        <div className="segmented">
          {([['all', '全部时间'], ['7', '近 7 天'], ['30', '近 30 天'], ['custom', '自定义']] as [DateRange, string][]).map(([value, label]) => (
            <button key={value} className={days === value ? 'active' : ''} onClick={() => setDays(value)}>{label}</button>
          ))}
        </div>
        {days === 'custom' && (
          <div className="date-range">
            <input type="date" className="input" value={startDate} max={endDate || dateKey(new Date())} onChange={(e) => setStartDate(e.target.value)} aria-label="开始日期" />
            <span className="small muted">至</span>
            <input type="date" className="input" value={endDate} min={startDate} max={dateKey(new Date())} onChange={(e) => setEndDate(e.target.value)} aria-label="结束日期" />
          </div>
        )}
        <span className="spacer" />
        {hasFilters && <button className="btn btn-sm btn-ghost" onClick={clearFilters}>清除筛选</button>}
        <span className="small muted">共 {filtered.length} 道</span>
      </div>

      <div className="card">
        <div className="card-body tight">
          {loading ? (
            <div className="loading">加载中…</div>
          ) : filtered.length === 0 ? (
            <EmptyState
              icon="target"
              title={activeItems.length === 0 ? `「${examCategory}」还没有错题` : '没有符合条件的错题'}
              description={activeItems.length === 0
                ? `在「${examCategory}」下录入错题，或先点右侧「管理模块」添加该类别的考试模块`
                : '试试调整搜索词或筛选条件，也可以直接录入一道新错题'}
              action={
                <div className="row" style={{ gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
                  {hasFilters && (
                    <button className="btn" onClick={clearFilters}>清除筛选</button>
                  )}
                  <button className="btn btn-primary" onClick={() => setEditing('new')}>
                    <Icon name="plus" size={15} /> {activeItems.length === 0 ? '录入第一道错题' : '录入错题'}
                  </button>
                </div>
              }
            />
          ) : (
            <div
              className="list"
              onTouchStart={(e) => {
                const t = e.touches[0]
                touchStart.current = { x: t.clientX, y: t.clientY }
              }}
              onTouchEnd={(e) => {
                const start = touchStart.current
                touchStart.current = null
                if (!start) return
                const t = e.changedTouches[0]
                const dx = t.clientX - start.x
                const dy = t.clientY - start.y
                // 只响应明显的横向滑动，避免与上下滚动冲突
                if (Math.abs(dx) < 80 || Math.abs(dx) < Math.abs(dy) * 1.5) return
                if (dx < 0 && currentPage < pageCount) setPage(currentPage + 1)
                if (dx > 0 && currentPage > 1) setPage(currentPage - 1)
              }}
            >
              {paged.map((item) => (
                <div className="list-item" key={item.id}>
                  <div className="list-item-main">
                    <Link to={detailPath('/mistakes', item.id)} className="item-title" style={{ display: 'block' }}>
                      {formatQuestionText(item.title).replace(/\n/g, ' ')}
                    </Link>
                    <div className="item-meta">
                      <span
                        className={`chip ${ebStageChip(item)}`}
                        title={typeof item.ebStreak === 'number' ? `艾宾浩斯进度：连续通过 ${item.ebStreak}/6 档` : '艾宾浩斯档位（iPad 端复盘推进）'}
                      >{ebStageLabel(item)}</span>
                      <span className="chip chip-primary">{item.type}</span>
                      <span className="small light">{formatFullDateTime(item.createdAt)}</span>
                    </div>
                  </div>
                  <div className="item-actions">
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
        </div>
      </div>

      {managingModules && (
        <CategoryManager examCategory={examCategory} onClose={closeManaging} />
      )}

      {editing && (
        <Modal title={editing === 'new' ? '录入错题' : '编辑错题'} onClose={() => setEditing(null)} wide>
          <MistakeForm
            initial={editing === 'new' ? undefined : editing}
            mothers={mothers.items}
            examCategory={examCategory}
            onSaved={() => { setEditing(null); refresh() }}
            onCancel={() => setEditing(null)}
          />
        </Modal>
      )}

      {deleting && (
        <ConfirmDialog
          message={`确定删除这道错题吗？「${deleting.title.slice(0, 40)}${deleting.title.length > 40 ? '…' : ''}」`}
          onCancel={() => setDeleting(null)}
          onConfirm={() => void handleDelete()}
        />
      )}
    </>
  )
}

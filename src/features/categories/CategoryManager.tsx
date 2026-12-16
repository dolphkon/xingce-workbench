import { useEffect, useState } from 'react'
import { ConfirmDialog, Icon, Modal } from '../../components/ui'
import { deleteCategory, readCategories, saveCategory } from '../../lib/categories'
import { SYNC_EVENT } from '../../lib/sync'
import { uid } from '../../lib/utils'
import { examCategoryOf, type ExamCategory, type QuestionCategory } from '../../types'

interface Props {
  onClose: () => void
  /** 管理的考试类别；缺省为行测（兼容母题库等其它调用点） */
  examCategory?: ExamCategory
}

interface Draft extends QuestionCategory {
  /** 模块下只维护题型：添加时自动作为考点 */
  newType: string
  open: boolean
}

function toDraft(c: QuestionCategory, open = false): Draft {
  return {
    ...c,
    types: [...c.types],
    points: [...c.points],
    typePoints: c.typePoints ? { ...c.typePoints } : undefined,
    newType: '',
    open,
  }
}

/** 题型即考点：题型增删时同步到每个题型的考点映射，保证新考点在所有题型下可选 */
function syncTypePoints(typePoints: Record<string, string[]> | undefined, value: string, add: boolean): Record<string, string[]> | undefined {
  if (!typePoints) return undefined
  const next: Record<string, string[]> = {}
  Object.entries(typePoints).forEach(([type, points]) => {
    const set = new Set(points)
    if (add) set.add(value)
    else set.delete(value)
    next[type] = [...set]
  })
  return next
}

/** 管理模块 / 题型的增删。改动即时保存并随同步链路跨设备生效。 */
export default function CategoryManager({ onClose, examCategory }: Props) {
  const category = examCategory ? examCategoryOf(examCategory) : undefined
  const load = () => readCategories(category).map((c) => toDraft(c))
  const [drafts, setDrafts] = useState<Draft[]>(load)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const onSync = () => setDrafts(load())
    window.addEventListener(SYNC_EVENT, onSync)
    return () => window.removeEventListener(SYNC_EVENT, onSync)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category])

  const patch = (id: string, fn: (d: Draft) => Draft) => setDrafts((prev) => prev.map((d) => (d.id === id ? fn(d) : d)))

  const persist = (d: Draft) => {
    const { newType: _t, open: _o, ...category } = d
    void saveCategory({ ...category, name: category.name.trim() || '未命名模块' })
  }

  const handleName = (id: string, name: string) => {
    patch(id, (d) => ({ ...d, name }))
    const d = drafts.find((x) => x.id === id)
    if (d) persist({ ...d, name })
  }

  /** 添加题型 = 同时添加考点；新题型不写入专属映射，默认可选模块全部考点 */
  const addType = (id: string) => {
    const d = drafts.find((x) => x.id === id)
    if (!d || !d.newType.trim()) return
    const value = d.newType.trim()
    if (d.types.includes(value)) return patch(id, (x) => ({ ...x, newType: '' }))
    const next: Draft = {
      ...d,
      types: [...d.types, value],
      points: d.points.includes(value) ? d.points : [...d.points, value],
      typePoints: syncTypePoints(d.typePoints, value, true),
      newType: '',
    }
    patch(id, () => next)
    persist(next)
  }

  /** 删除题型时同步移除同名考点与该题型的专属映射，避免残留不可用选项 */
  const removeType = (id: string, type: string) => {
    const d = drafts.find((x) => x.id === id)
    if (!d) return
    const typePoints = { ...(d.typePoints ?? {}) }
    delete typePoints[type]
    const next: Draft = {
      ...d,
      types: d.types.filter((t) => t !== type),
      points: d.points.filter((p) => p !== type),
      typePoints: syncTypePoints(Object.keys(typePoints).length ? typePoints : undefined, type, false),
    }
    patch(id, () => next)
    persist(next)
  }

  const addCategory = () => {
    const now = Date.now()
    const c: QuestionCategory = {
      id: uid(), name: '新模块', types: [], points: [], createdAt: now, updatedAt: now,
      ...(category ? { examCategory: category } : {}),
    }
    const next = toDraft(c, true)
    setDrafts((prev) => [...prev, next])
    void saveCategory(c)
  }

  const doDelete = async () => {
    if (!confirmDelete) return
    setBusy(true)
    try {
      await deleteCategory(confirmDelete)
      setDrafts((prev) => prev.filter((d) => d.id !== confirmDelete))
    } finally {
      setBusy(false)
      setConfirmDelete(null)
    }
  }

  return (
    <>
      <Modal
        title="管理考试模块 · 题型"
        onClose={onClose}
        wide
        footer={<button className="btn btn-primary" onClick={onClose}>完成</button>}
      >
        <p className="small muted" style={{ marginTop: 0 }}>
          按公考模块组织题库：模块下添加题型即可，<strong>题型自动作为考点</strong>。错题开启「关联母题」后选择考点，同考点的错题与母题会自动关联。改动实时保存并同步到其他设备。
        </p>

        <div className="category-manager">
          {drafts.length === 0 && <p className="small muted">暂无模块，点击下方按钮添加。</p>}
          {drafts.map((d) => (
            <div className="category-block" key={d.id}>
              <div className="category-head">
                <button className="icon-btn" onClick={() => patch(d.id, (x) => ({ ...x, open: !x.open }))} title={d.open ? '收起' : '展开'}>
                  <Icon name="chevron" size={16} style={{ transform: d.open ? 'rotate(90deg)' : undefined }} />
                </button>
                <input className="input" value={d.name} onChange={(e) => handleName(d.id, e.target.value)} style={{ flex: 1, fontWeight: 600 }} aria-label="模块名称" />
                <span className="small light">{d.types.length} 题型</span>
                <button className="icon-btn danger" onClick={() => setConfirmDelete(d.id)} title="删除模块"><Icon name="trash" size={15} /></button>
              </div>

              {d.open && (
                <div className="category-body category-body-single">
                  <div className="category-col">
                    <div className="form-label" style={{ marginBottom: 6 }}>题型（添加后自动作为考点）</div>
                    <div className="type-list" style={{ marginBottom: 8 }}>
                      {d.types.map((t, i) => (
                        <div className="type-list-item" key={t}>
                          <span className="type-list-index">{i + 1}</span>
                          <span className="type-list-name">{t}</span>
                          <button className="icon-btn danger" onClick={() => removeType(d.id, t)} title={`删除题型「${t}」`}><Icon name="x" size={13} /></button>
                        </div>
                      ))}
                      {d.types.length === 0 && <span className="small light">暂无题型，在下方添加</span>}
                    </div>
                    <div className="row" style={{ gap: 6 }}>
                      <input
                        className="input"
                        value={d.newType}
                        onChange={(e) => patch(d.id, (x) => ({ ...x, newType: e.target.value }))}
                        onKeyDown={(e) => { if (e.key === 'Enter') addType(d.id) }}
                        placeholder="新增题型，如：片段阅读"
                        aria-label="新增题型"
                      />
                      <button className="btn btn-sm" onClick={() => addType(d.id)} title="添加题型"><Icon name="plus" size={13} /></button>
                    </div>
                    <span className="form-hint" style={{ marginTop: 6 }}>新增题型会自动加入该模块考点，供错题关联母题时选择；历史考点保留不变。</span>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>

        <button className="btn" onClick={addCategory} style={{ marginTop: 12 }}><Icon name="plus" size={15} /> 添加模块</button>
      </Modal>

      {confirmDelete && (
        <ConfirmDialog
          message="确定删除该模块吗？已录入题目不会删除，但其模块/题型/考点标记会保留为自由文本。"
          onCancel={() => setConfirmDelete(null)}
          onConfirm={() => void doDelete()}
        />
      )}
      {busy && <div className="loading" style={{ padding: 8 }}>处理中…</div>}
    </>
  )
}

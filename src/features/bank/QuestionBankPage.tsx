import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { EmptyState, Icon, Modal } from '../../components/ui'
import QuestionImages from '../../components/QuestionImages'
import { put, readCachedAll, remove } from '../../lib/db'
import { useCollection } from '../../lib/hooks'
import { parseImagesToBank, type BankParseProgress } from '../../lib/bankParser'
import { compressImage, fileToDataUrl } from '../../lib/image'
import { richHtmlForPreview, richTextToPlain } from '../../lib/richText'
import { formatQuestionText } from '../../lib/utils'
import { BANK_CATEGORIES, BANK_MODULES, type BankQuestion, type Paper } from '../../types'
import { cleanBankSource, normalizeBankImport } from '../../lib/bankImport'
import { bankSetToPaper, groupBankIntoSets, parseBankSetMeta, rebuildPublishedPapers, type BankSet } from '../../lib/bankSets'
import { canPickVault, clearVaultHandle, downloadVaultMarkdown, loadVaultHandle, pickVault, type SyncResult } from '../../lib/obsidianSync'
import AnswerManager from './AnswerManager'
import BankForm from './BankForm'
import SmartComposePanel from './SmartComposePanel'

interface DraftImage { stored: string; ocr: string }

export default function QuestionBankPage() {
  const navigate = useNavigate()
  const { items, error, refresh } = useCollection('bank')
  const { items: mistakes } = useCollection('mistakes')
  const { items: papers, refresh: refreshPapers } = useCollection('papers')
  const [keyword, setKeyword] = useState('')
  const [moduleFilter, setModuleFilter] = useState<string>('全部')
  const [categoryFilter, setCategoryFilter] = useState<string>('全部')
  // 三栏筛选：类别 / 考区 / 年份（作用于套卷列表）
  const [bankCategory, setBankCategory] = useState<string>('全部')
  const [bankRegion, setBankRegion] = useState<string>('推荐')
  const [bankYear, setBankYear] = useState<string>('推荐')
  // 答案模式：隐藏答案与解析（只读查看）
  const [answerMode, setAnswerMode] = useState(true)
  // 当前答案管理针对的套卷 id
  const [answerSetId, setAnswerSetId] = useState<string | null>(null)
  // 编辑题目弹窗：题库后台从只读改为可编辑
  const [editingQuestion, setEditingQuestion] = useState<BankQuestion | null>(null)
  // 当前选中的套卷（按 source 聚合），默认取题数最多的一套
  const [activeSetId, setActiveSetId] = useState<string | null>(null)
  // 题目列表改为只读：校对/删除入口已移除，仅保留「查看 JSON」
  const [jsonView, setJsonView] = useState<BankQuestion | null>(null)
  const [syncResult, setSyncResult] = useState<SyncResult | null>(null)
  const [vaultConnected, setVaultConnected] = useState(false)
  const [answerManagerOpen, setAnswerManagerOpen] = useState(false)
  const [composeOpen, setComposeOpen] = useState(false)
  const [page, setPage] = useState(1)
  const pageSize = 20

  // JSON 导入弹窗
  const [jsonImportOpen, setJsonImportOpen] = useState(false)
  const [jsonText, setJsonText] = useState('')
  const [importPreview, setImportPreview] = useState<{ count: number; errors: string[]; modules: string[] } | null>(null)
  const [importing, setImporting] = useState(false)
  const [importNotice, setImportNotice] = useState('')
  const jsonFileRef = useRef<HTMLInputElement>(null)

  // 图片识别弹窗
  const [importOpen, setImportOpen] = useState(false)
  const [draftImages, setDraftImages] = useState<DraftImage[]>([])
  const [parsing, setParsing] = useState(false)
  const [parseProgress, setParseProgress] = useState<BankParseProgress>({ percent: 0, stage: '' })
  const [parsedQuestions, setParsedQuestions] = useState<BankQuestion[]>([])
  const [parseMeta, setParseMeta] = useState<{ usedLlm: boolean; method: string; message: string } | null>(null)
  const [parseError, setParseError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  // ref 镜像：粘贴是异步压缩后再入列，用 ref 读取最新批次，避免闭包拿到旧 state
  const draftImagesRef = useRef<DraftImage[]>([])
  const parsingRef = useRef(false)
  const pasteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // 套卷聚合：按 source 前缀分组；papers 中同名套卷视为已推送到前台
  const publishedNames = useMemo(() => new Set(papers.map((p) => p.title)), [papers])
  const allSets = useMemo(() => groupBankIntoSets(items, publishedNames), [items, publishedNames])
  // 套卷元数据（类别/考区/年份）从套卷名解析，用于三栏筛选与选项生成
  const setMetaMap = useMemo(() => new Map(allSets.map((s) => [s.id, parseBankSetMeta(s.name)])), [allSets])
  const sets = useMemo(() => allSets.filter((s) => {
    const meta = setMetaMap.get(s.id)
    if (!meta) return true
    if (bankCategory !== '全部' && meta.category !== bankCategory) return false
    if (bankRegion !== '推荐' && meta.region !== bankRegion) return false
    if (bankYear !== '推荐' && meta.year !== bankYear) return false
    return true
  }), [allSets, setMetaMap, bankCategory, bankRegion, bankYear])
  const activeSet = sets.find((s) => s.id === activeSetId) ?? sets[0] ?? null

  // 三栏筛选项：只列当前题库实际存在的取值，避免空选项
  const regionOptions = useMemo(() => Array.from(new Set(allSets.map((s) => setMetaMap.get(s.id)?.region ?? '推荐'))), [allSets, setMetaMap])
  const yearOptions = useMemo(() => Array.from(new Set(allSets.map((s) => setMetaMap.get(s.id)?.year ?? '推荐')))
    .filter((y) => y !== '推荐').sort((a, b) => b.localeCompare(a)), [allSets, setMetaMap])

  // 列表数据源 = 当前套卷的题目（无套卷时回退全库）
  const scopedItems = activeSet ? activeSet.questions : items
  const filtered = useMemo(() => scopedItems.filter((item) => {
    if (moduleFilter !== '全部' && item.module !== moduleFilter) return false
    if (categoryFilter !== '全部' && item.category !== categoryFilter) return false
    if (keyword.trim()) {
      const text = `${richTextToPlain(item.materialHtml || item.material)} ${item.stem} ${item.options.join(' ')} ${item.answer} ${item.analysis ?? ''} ${item.subModule ?? ''} ${item.no ?? ''} ${item.source ?? ''}`.toLowerCase()
      if (!text.includes(keyword.trim().toLowerCase())) return false
    }
    return true
  }).sort((a, b) => (a.no ?? Infinity) - (b.no ?? Infinity) || b.createdAt - a.createdAt || a.id.localeCompare(b.id)), [scopedItems, keyword, moduleFilter, categoryFilter])

  // 筛选变化后回到第一页，避免停在第 N 页却没结果
  useEffect(() => { setPage(1) }, [keyword, moduleFilter, categoryFilter])

  // 检测是否已授权 Obsidian 目录（刷新页面后浏览器仍保留句柄）
  useEffect(() => {
    void loadVaultHandle().then((handle) => setVaultConnected(Boolean(handle)))
    // 历史遗留：种子签名已一致但本地 paper 仍是旧快照（缺题/顺序错位）。
    // 每次进题库页按当前题库重建一次已发布套卷，保证刷题顺序与这里一致（幂等，无变化不写库）。
    void rebuildPublishedPapers().then((changed) => { if (changed) refreshPapers() })
  }, [refreshPapers])

  const connectVault = async () => {
    try {
      await pickVault()
      setVaultConnected(true)
      setSyncResult({ ok: true, message: 'Obsidian 题库目录已连接（题库管理页现为只读，编辑请在试题工作台进行）', fileName: '' })
    } catch (err) {
      setSyncResult({ ok: false, message: err instanceof Error ? err.message : '连接 Obsidian 失败', fileName: '' })
    }
  }

  const disconnectVault = async () => {
    await clearVaultHandle()
    setVaultConnected(false)
    setSyncResult({ ok: true, message: '已断开 Obsidian 目录', fileName: '' })
  }

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize))
  const currentPage = Math.min(page, pageCount)
  const paged = useMemo(
    () => filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    [filtered, currentPage, pageSize],
  )

  // 模块分布统计（基于当前套卷，不受筛选影响）
  const moduleStats = useMemo(() => {
    const map = new Map<string, number>()
    scopedItems.forEach((q) => map.set(q.module, (map.get(q.module) ?? 0) + 1))
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1])
  }, [scopedItems])

  /** 统一更新待识别图片：同时同步 state 与 ref */
  const applyDraft = (next: DraftImage[]) => {
    draftImagesRef.current = next
    setDraftImages(next)
  }

  // 把一批图片文件压缩后加入待识别列表，返回合并后的最新批次
  const addImageFiles = async (files: File[]): Promise<DraftImage[]> => {
    const [stored, originals] = await Promise.all([
      Promise.all(files.map((f) => compressImage(f))),
      Promise.all(files.map((f) => fileToDataUrl(f).catch(() => ''))),
    ])
    const added = stored.map((s, i) => ({ stored: s, ocr: originals[i] || s }))
    const next = [...draftImagesRef.current, ...added].slice(0, 12)
    applyDraft(next)
    setParsedQuestions([])
    setParseError('')
    return next
  }

  const handleAddImages = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? [])
    if (!files.length) return
    try {
      await addImageFiles(files)
    } catch {
      setParseError('图片读取失败')
    }
    event.target.value = ''
  }

  const runParse = useCallback(async (batch?: DraftImage[]) => {
    const images = batch ?? draftImagesRef.current
    if (!images.length || parsingRef.current) return
    parsingRef.current = true
    setParsing(true)
    setParseError('')
    setParsedQuestions([])
    setParseMeta(null)
    try {
      const result = await parseImagesToBank(images, (p) => setParseProgress(p))
      setParsedQuestions(result.questions)
      setParseMeta({ usedLlm: result.usedLlm, method: result.method, message: result.message })
    } catch (err) {
      setParseError(err instanceof Error ? err.message : '识别失败')
    } finally {
      parsingRef.current = false
      setParsing(false)
    }
  }, [])

  // 粘贴自动识别：弹窗打开时监听 document，剪贴板含图片则入列，防抖后自动开始识别。
  // 连续粘贴多张截图时只触发一次识别，避免重复调用大模型。
  useEffect(() => {
    if (!importOpen) return
    const onPaste = (event: ClipboardEvent) => {
      if (parsingRef.current) return
      const items = Array.from(event.clipboardData?.items ?? [])
      const files = items
        .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
        .map((item) => item.getAsFile())
        .filter((file): file is File => Boolean(file))
      if (!files.length) return
      event.preventDefault()
      setParseProgress({ percent: 0, stage: '正在读取粘贴图片…' })
      void addImageFiles(files).then((next) => {
        if (pasteTimerRef.current) clearTimeout(pasteTimerRef.current)
        pasteTimerRef.current = setTimeout(() => {
          pasteTimerRef.current = null
          void runParse(next)
        }, 500)
      }).catch(() => setParseError('图片读取失败'))
    }
    document.addEventListener('paste', onPaste)
    return () => {
      document.removeEventListener('paste', onPaste)
      if (pasteTimerRef.current) { clearTimeout(pasteTimerRef.current); pasteTimerRef.current = null }
    }
  }, [importOpen, runParse])

  const saveParsed = async () => {
    if (!parsedQuestions.length) return
    try {
      await Promise.all(parsedQuestions.map((q) => put('bank', q)))
      refresh()
      setImportOpen(false)
      applyDraft([])
      setParsedQuestions([])
      setParseMeta(null)
    } catch {
      setParseError('入库失败，请重试')
    }
  }

  /** 推送套卷到前台（在线刷题）：同 id 更新，重复推送不产生多份 */
  const pushToFront = async (set: BankSet) => {
    const existing = papers.find((p) => p.title === set.name) as Paper | undefined
    await put('papers', bankSetToPaper(set, existing))
    refreshPapers()
  }

  /** 从当前题库重建所有已发布套卷：校对/补题/种子合并后，保证刷题顺序与题库管理一致 */
  const syncPublishedPapers = async () => {
    const changed = await rebuildPublishedPapers()
    if (changed) refreshPapers()
  }

  /** 下架套卷：只从在线刷题移除，题库题目保留，状态还原为未推送 */
  const unpublishSet = async (set: BankSet) => {
    const paper = papers.find((p) => p.title === set.name) as Paper | undefined
    if (paper) await remove('papers', paper.id)
    refreshPapers()
  }

  /** 点击套卷进入刷题：先按当前题库顺序重建，确保已推送，带上 activePaperId 直达在线刷题 */
  const practiceSet = async (set: BankSet) => {
    await syncPublishedPapers()
    const freshSet = groupBankIntoSets(readCachedAll('bank')).find((s) => s.id === set.id) ?? set
    if (!freshSet.published) await pushToFront(freshSet)
    const paper = readCachedAll('papers').find((p) => p.title === freshSet.name)
    navigate('/online-practice', { state: { activePaperId: paper?.id, autoStart: true } })
  }

  /** 解析 JSON 文本，给出预览（不写库） */
  const previewJsonImport = (text: string) => {
    try {
      const result = normalizeBankImport(JSON.parse(text))
      if (!result.questions.length) {
        setImportPreview(null)
        setImportNotice('没有可导入的题目，请检查 JSON 格式')
        return
      }
      const modules = Array.from(new Set(result.questions.map((q) => q.module)))
      setImportPreview({ count: result.questions.length, errors: result.errors, modules })
      setImportNotice('')
    } catch (err) {
      setImportPreview(null)
      setImportNotice(`JSON 解析失败：${err instanceof Error ? err.message : '格式不正确'}`)
    }
  }

  const openJsonImport = (presetText?: string) => {
    setJsonImportOpen(true)
    setImporting(false)
    setImportNotice('')
    const text = presetText ?? ''
    setJsonText(text)
    setImportPreview(null)
    if (text) previewJsonImport(text)
  }

  const loadOfficialBank = async () => {
    try {
      const { default: officialBank } = await import('../../data/officialBank.json')
      openJsonImport(JSON.stringify(officialBank))
    } catch {
      setImportNotice('官方题库数据加载失败')
    }
  }

  const handleJsonFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    try {
      const text = await file.text()
      setJsonText(text)
      previewJsonImport(text)
    } catch {
      setImportNotice('文件读取失败')
    }
    event.target.value = ''
  }

  /** 确认导入：分批写入，避免一次序列化整库造成界面冻结 */
  const confirmJsonImport = async () => {
    if (!importPreview || importing) return
    const result = normalizeBankImport(JSON.parse(jsonText))
    if (!result.questions.length) return
    setImporting(true)
    try {
      const ids = new Set(items.map((q) => q.id))
      const fresh = result.questions.filter((q) => !ids.has(q.id))
      for (let i = 0; i < result.questions.length; i += 20) {
        await Promise.all(result.questions.slice(i, i + 20).map((q) => put('bank', q)))
      }
      await syncPublishedPapers()
      refresh()
      setJsonImportOpen(false)
      setJsonText('')
      setImportPreview(null)
      setImportNotice('')
      window.alert(`导入完成：新增 ${fresh.length} 题，更新 ${result.questions.length - fresh.length} 题。`)
    } catch {
      setImportNotice('入库失败，请重试')
    } finally {
      setImporting(false)
    }
  }

  const clearFilters = () => {
    setKeyword('')
    setModuleFilter('全部')
    setCategoryFilter('全部')
    setBankCategory('全部')
    setBankRegion('推荐')
    setBankYear('推荐')
  }

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">题库管理</h1>
        </div>
        <div className="header-actions">
          <button className="btn" title="从 Obsidian 题库拉取最新内容（同 id 覆盖，不动自定义题）" onClick={() => void loadOfficialBank()}><Icon name="refresh" size={16} /> 同步官方题库</button>
          <button className="btn" onClick={() => openJsonImport()}><Icon name="filetext" size={16} /> 导入题库 JSON</button>
          <button className="btn" onClick={() => setAnswerManagerOpen(true)}><Icon name="check" size={16} /> 答案管理</button>
          <button className="btn btn-primary" onClick={() => setComposeOpen(true)}><Icon name="layers" size={16} /> 智能组卷</button>
        </div>
      </div>

      {error && <div className="error-banner">{error}</div>}

      {/* 三栏筛选：类别 / 考区 / 年份（粉笔风格） */}
      <div className="qb-filter-card">
        <div className="qb-filter-row">
          <span className="qb-filter-label"><Icon name="layers" size={13} /> 类别</span>
          <div className="qb-filter-options">
            {['全部', '行测', '职测A类', '职测C类'].map((v) => (
              <span key={v} className={`qb-chip${bankCategory === v ? ' selected' : ''}`} onClick={() => setBankCategory(v)}>{v}</span>
            ))}
          </div>
        </div>
        <div className="qb-filter-row">
          <span className="qb-filter-label"><Icon name="target" size={13} /> 考区</span>
          <div className="qb-filter-options">
            {['推荐', ...regionOptions.filter((r) => r !== '推荐')].map((v) => (
              <span key={v} className={`qb-chip${bankRegion === v ? ' selected' : ''}`} onClick={() => setBankRegion(v)}>{v === '推荐' ? '推荐' : v}</span>
            ))}
          </div>
        </div>
        <div className="qb-filter-row">
          <span className="qb-filter-label"><Icon name="calendar" size={13} /> 年份</span>
          <div className="qb-filter-options">
            {['推荐', ...yearOptions].map((v) => (
              <span key={v} className={`qb-chip${bankYear === v ? ' selected' : ''}`} onClick={() => setBankYear(v)}>{v}</span>
            ))}
          </div>
        </div>
      </div>

      <div className="filter-bar">
        <div className="search-box">
          <Icon name="search" size={15} />
          <input className="input" value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="搜索题干、材料、答案…" />
        </div>
        <select className="select" style={{ width: 'auto', minWidth: 130 }} value={moduleFilter} onChange={(e) => setModuleFilter(e.target.value)} title="按模块筛选">
          <option value="全部">全部模块</option>
          {BANK_MODULES.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
        <select className="select" style={{ width: 'auto', minWidth: 120 }} value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} title="按类别筛选">
          <option value="全部">全部类别</option>
          {BANK_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <span className="spacer" />
        {moduleStats.length > 0 && (
          <span className="bank-module-stats" title="全库模块分布">
            {moduleStats.map(([m, n]) => <span key={m} className="bank-stat-chip">{m} {n}</span>)}
          </span>
        )}
        <span className="small muted">共 {filtered.length} 道</span>
      </div>

      {items.length === 0 ? (
        <div className="card"><div className="card-body tight">
          <EmptyState
            icon="layers"
            title="题库还是空的"
            description="一键载入官方 130 题、上传图片识别入库，或手动新增一道题"
            action={<button className="btn btn-primary" onClick={() => void loadOfficialBank()}><Icon name="download" size={15} /> 载入官方题库</button>}
          />
        </div></div>
      ) : (
        <div className="qb-workbench">
          {/* 左侧：套卷列表 */}
          <aside className="qb-sidebar">
            <div className="qb-sidebar-title"><Icon name="layers" size={14} /> 套卷列表 <span className="op-count">{sets.length}</span></div>
            <div className="qb-set-list">
              {sets.map((set) => (
                <div key={set.id} className={`qb-set-item${set.id === activeSet?.id ? ' active' : ''}`}>
                  <button className="qb-set-main" onClick={() => setActiveSetId(set.id)} title={set.name}>
                    <span className="qb-set-title">{set.name}</span>
                    <span className="qb-set-meta">{set.count} 题 · {set.answeredCount} 有答案</span>
                  </button>
                  <div className="qb-set-actions">
                    {set.published && <span className="chip chip-success qb-published">已前台</span>}
                    {set.published ? (
                      <button className="qb-unpublish-btn" onClick={() => void unpublishSet(set)} title="从在线刷题下架该套卷，题目仍保留在题库后台">
                        <Icon name="x" size={12} /> 下架题库
                      </button>
                    ) : (
                      <button className="qb-push-btn" onClick={() => void pushToFront(set)} title="推送到在线刷题">
                        <Icon name="target" size={12} /> 推送到前台
                      </button>
                    )}
                    <button className="qb-answer-btn" onClick={() => { setAnswerSetId(set.id); setAnswerManagerOpen(true) }} title="批量导入/导出该套卷答案">
                      <Icon name="check" size={12} /> 答案管理
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </aside>

          {/* 右侧：套卷详情 */}
          <div className="qb-detail">
            <div className="qb-detail-head">
              <div className="qb-detail-title-wrap">
                <h3 className="pw-detail-title">{activeSet?.name ?? '题目列表'}</h3>
                <div className="pw-detail-sub muted small">{activeSet?.count ?? 0} 道套卷题 · {filtered.length} 道匹配筛选</div>
              </div>
              <div className="pw-detail-actions">
                {canPickVault() && (
                  vaultConnected
                    ? <button className="btn btn-sm" title="断开 Obsidian 目录连接" onClick={() => void disconnectVault()}><Icon name="link" size={14} /> Obsidian 已连接</button>
                    : <button className="btn btn-sm" title="授权 Obsidian 题库目录，校对后直接写回 md 文件" onClick={() => void connectVault()}><Icon name="folder" size={14} /> 连接 Obsidian</button>
                )}
                <button className={`qb-answer-mode${answerMode ? '' : ' off'}`} onClick={() => setAnswerMode((v) => !v)} title="切换答案模式">
                  {answerMode ? '答案模式' : '隐藏答案'} <span className="qb-switch" />
                </button>
                <button className="btn btn-sm" title="查看当前套卷 JSON" disabled={!activeSet} onClick={() => {
                  if (activeSet) setJsonView({ ...activeSet.questions[0], stem: activeSet.questions.map((q) => q.stem).join('\n') } as unknown as typeof activeSet.questions[0])
                }}><Icon name="filetext" size={14} /> 套卷 JSON</button>
                <button className="btn btn-primary btn-sm" disabled={!activeSet} onClick={() => { if (activeSet) void practiceSet(activeSet) }}><Icon name="play" size={14} /> 开始刷题</button>
              </div>
            </div>

            {syncResult && (
              <div className={`qb-sync-notice${syncResult.ok ? '' : ' warn'}`}>
                <Icon name={syncResult.ok ? 'check' : 'alert'} size={14} /> {syncResult.message}
                <button className="icon-btn tiny" title="关闭提示" onClick={() => setSyncResult(null)}><Icon name="x" size={12} /></button>
              </div>
            )}

            <div className="card">
              <div className="card-body tight">
                {filtered.length === 0 ? (
                  <EmptyState
                    icon="search"
                    title="没有匹配的题目"
                    description="试试换个关键词，或清空筛选条件"
                    action={<button className="btn" onClick={clearFilters}><Icon name="x" size={15} /> 清空筛选</button>}
                  />
                ) : (
                  <>
                    <div className="bank-list">
                {paged.map((item) => (
                  <div className={`bank-item${answerMode ? '' : ' hide-answer'}`} key={item.id}>
                    <div className="bank-item-head">
                      {typeof item.no === 'number' && <span className="chip chip-no">第 {item.no} 题</span>}
                      <span className={`chip ${item.category === '多选题' ? 'chip-warning' : 'chip-primary'}`}>{item.category}</span>
                      <span className="chip">{item.module}</span>
                      {item.subModule && <span className="chip chip-sub">{item.subModule}</span>}
                      {item.answer && <span className="chip chip-success">答案 {item.answer}</span>}
                      <span className="spacer" />
                    </div>
                    {item.materialHtml ? (
                      <div className="bank-item-material-rich" dangerouslySetInnerHTML={{ __html: richHtmlForPreview(item.materialHtml) }} />
                    ) : item.material ? (
                      <div className="bank-item-material">{formatQuestionText(item.material).replace(/\n/g, ' ').slice(0, 160)}</div>
                    ) : null}
                    {/* Obsidian 同步过来的题目原图：此前只显示数量 chip，这里把缩略图真正渲染出来（点击可看大图） */}
                    {item.images.length > 0 && (
                      <QuestionImages
                        images={item.images}
                        altPrefix={`第 ${item.no ?? ''} 题`}
                        variant="thumb"
                        className="bank-item-images"
                      />
                    )}
                    <div className="bank-item-stem">{formatQuestionText(item.stem).replace(/\n/g, ' ')}</div>
                    <div className="bank-item-options">
                      {item.options.map((opt, i) => opt ? <span key={i}>{String.fromCharCode(65 + i)}. {opt}</span> : null)}
                    </div>
                    {item.analysis && <div className="bank-item-analysis" title={formatQuestionText(item.analysis)}>解析：{formatQuestionText(item.analysis).replace(/\n/g, ' ').slice(0, 120)}{formatQuestionText(item.analysis).length > 120 ? '…' : ''}</div>}
                    {item.source && <div className="bank-item-source">{cleanBankSource(item.source)}</div>}
                    <div className="bank-item-actions">
                      <button className="btn btn-sm" title="查看该题的 JSON 格式" onClick={() => setJsonView(item)}><Icon name="filetext" size={14} /> 查看 JSON</button>
                      <button className="btn btn-sm btn-edit-question" title="编辑该题的题干、选项、答案与解析" onClick={() => setEditingQuestion(item)}><Icon name="edit" size={14} /> 编辑题目</button>
                    </div>
                  </div>
                ))}
              </div>
              {pageCount > 1 && (
                <div className="bank-pagination">
                  <button className="btn btn-sm" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>上一页</button>
                  <span className="small muted">第 {currentPage} / {pageCount} 页 · 共 {filtered.length} 题</span>
                  <button className="btn btn-sm" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)}>下一页</button>
                </div>
              )}
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 图片识别入库弹窗 */}
      {importOpen && (
        <Modal
          title="图片识别入库"
          onClose={() => { if (!parsing) setImportOpen(false) }}
          wide
          footer={
            <>
              <button className="btn" onClick={() => setImportOpen(false)} disabled={parsing}>取消</button>
              <button className="btn btn-primary" onClick={() => void runParse()} disabled={parsing || draftImages.length === 0}>
                <Icon name="sparkle" size={15} /> {parsing ? '识别中…' : '开始识别'}
              </button>
              <button className="btn btn-primary" onClick={() => void saveParsed()} disabled={parsing || parsedQuestions.length === 0}>
                <Icon name="save" size={15} /> 确认入库（{parsedQuestions.length}）
              </button>
            </>
          }
        >
          <p className="small muted" style={{ marginTop: 0 }}>
            支持多张题目截图，识别后逐题拆为 JSON（唯一 ID / 类别 / 模块 / 材料 / 题干 / 选项），校对无误后确认入库。
          </p>

          <div className="form-field">
            <label className="form-label">题目图片（最多 12 张）</label>
            <label className="upload-zone">
              <Icon name="image" size={22} />
              <div style={{ marginTop: 6 }}>点击选择图片，或直接 Ctrl / ⌘ + V 粘贴截图</div>
              <div className="small light" style={{ marginTop: 4 }}>粘贴后自动开始识别，可连续粘贴多张</div>
              <input ref={fileRef} type="file" accept="image/*" multiple onChange={(e) => void handleAddImages(e)} disabled={parsing} />
            </label>
            {draftImages.length > 0 && (
              <QuestionImages
                images={draftImages.map((d) => d.stored)}
                altPrefix="待识别"
                variant="thumb"
                renderActions={(index) => (
                  <button type="button" className="icon-btn danger" style={{ background: 'rgba(255,255,255,.92)' }} onClick={() => applyDraft(draftImagesRef.current.filter((_, i) => i !== index))} disabled={parsing} aria-label="移除图片">
                    <Icon name="trash" size={13} />
                  </button>
                )}
              />
            )}
          </div>

          {parsing && (
            <div className="ocr-status" style={{ marginTop: 10 }}>
              <Icon name="sparkle" size={15} />
              <span>{parseProgress.stage || '正在识别'} {parseProgress.percent}%</span>
              <div className="progress-track"><div className="progress-fill" style={{ width: `${parseProgress.percent}%` }} /></div>
            </div>
          )}
          {parseError && <div className="error-banner">{parseError}</div>}
          {parseMeta && (
            <div className="notice" style={{ fontSize: 'calc(12px * var(--font-scale))' }}>
              <Icon name={parseMeta.usedLlm ? 'sparkle' : 'bolt'} size={13} /> {parseMeta.method}：{parseMeta.message}。共拆出 {parsedQuestions.length} 道题。
            </div>
          )}

          {parsedQuestions.length > 0 && (
            <div className="bank-preview-list">
              <div className="bank-preview-title">识别结果预览（入库后可在列表中编辑）</div>
              {parsedQuestions.map((q, i) => (
                <div className="bank-preview-item" key={q.id}>
                  <div className="row" style={{ gap: 6, marginBottom: 4 }}>
                    <span className="chip chip-primary">{i + 1}</span>
                    <span className={`chip ${q.category === '多选题' ? 'chip-warning' : ''}`}>{q.category}</span>
                    <span className="chip">{q.module}</span>
                    {q.answer && <span className="chip chip-success">答案 {q.answer}</span>}
                  </div>
                  {q.material && <div className="small muted">{q.material.slice(0, 80)}…</div>}
                  <div>{q.stem.slice(0, 120)}{q.stem.length > 120 ? '…' : ''}</div>
                  <div className="small light">{q.options.filter(Boolean).join(' / ')}</div>
                </div>
              ))}
            </div>
          )}
        </Modal>
      )}

      {/* JSON 查看 */}
      {jsonView && (
        <Modal
          title="题目 JSON"
          onClose={() => setJsonView(null)}
          footer={
            <>
              <button className="btn" onClick={() => downloadVaultMarkdown(jsonView)}><Icon name="download" size={14} /> 下载 Obsidian md</button>
              <button className="btn" onClick={() => { void navigator.clipboard.writeText(JSON.stringify(jsonView, null, 2)); setSyncResult({ ok: true, message: '题目 JSON 已复制到剪贴板', fileName: '' }) }}><Icon name="copy" size={14} /> 复制 JSON</button>
              <button className="btn" onClick={() => setJsonView(null)}>关闭</button>
            </>
          }
        >
          <pre className="bank-json-view">{JSON.stringify(jsonView, null, 2)}</pre>
        </Modal>
      )}

      {/* JSON 批量导入 */}
      {jsonImportOpen && (
        <Modal
          title="批量导入题目 JSON"
          onClose={() => { if (!importing) setJsonImportOpen(false) }}
          wide
          footer={
            <>
              {importNotice && <span className="am-notice">{importNotice}</span>}
              <span className="am-spacer" />
              <button className="btn" onClick={() => setJsonImportOpen(false)} disabled={importing}>取消</button>
              <button className="btn btn-primary" onClick={() => void confirmJsonImport()} disabled={!importPreview || importing}>
                <Icon name="save" size={15} /> {importing ? '正在入库…' : `确认入库（${importPreview?.count ?? 0}）`}
              </button>
            </>
          }
        >
          <p className="small muted" style={{ marginTop: 0 }}>
            支持本站导出的题目数组、备份里的 <code>bank</code> 数组，或 Obsidian 拆题生成的 JSON。
            同 id 的题目会被更新，不会删掉已有题目。
          </p>
          <div className="form-field">
            <div className="row" style={{ gap: 8, alignItems: 'center' }}>
              <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                <Icon name="filetext" size={14} /> 选择 JSON 文件
                <input ref={jsonFileRef} type="file" accept="application/json,.json" onChange={(e) => void handleJsonFile(e)} style={{ display: 'none' }} />
              </label>
              <span className="small light">或直接粘贴 JSON 文本 ↓</span>
            </div>
            <textarea
              className="am-textarea"
              style={{ marginTop: 8, minHeight: 160 }}
              value={jsonText}
              onChange={(e) => { setJsonText(e.target.value); setImportPreview(null); setImportNotice('') }}
              onBlur={() => { if (jsonText.trim() && !importPreview) previewJsonImport(jsonText) }}
              placeholder={'粘贴题目 JSON 数组，例如：\n[{"id":"q1","module":"言语理解","stem":"...","options":["A项","B项","C项","D项"],"answer":"A"}]'}
            />
          </div>
          {importPreview && (
            <div className="notice" style={{ fontSize: 'calc(12px * var(--font-scale))' }}>
              <Icon name="check" size={13} /> 可导入 <b>{importPreview.count}</b> 题；模块：{importPreview.modules.join('、') || '未标注'}。
              {importPreview.errors.length > 0 && <span className="warn"> 跳过 {importPreview.errors.length} 条异常。</span>}
            </div>
          )}
          {importPreview && importPreview.errors.length > 0 && (
            <div className="am-invalid">{importPreview.errors.slice(0, 5).join('；')}{importPreview.errors.length > 5 ? ' …' : ''}</div>
          )}
        </Modal>
      )}

      {composeOpen && (
        <SmartComposePanel
          bank={items}
          mistakes={mistakes}
          onClose={() => setComposeOpen(false)}
          onComposed={(paper) => navigate('/online-practice', { state: { activePaperId: paper.id } })}
        />
      )}

      {answerManagerOpen && (() => {
        const targetSet = answerSetId ? allSets.find((s) => s.id === answerSetId) : null
        const targets = (targetSet?.questions ?? items)
        return (
          <AnswerManager
            title={targetSet ? `答案管理 · ${targetSet.name.slice(0, 18)}…` : '题库答案管理'}
            targets={targets.map((item) => ({ id: item.id, no: item.no, title: item.stem, answer: item.answer }))}
            onClose={() => { setAnswerManagerOpen(false); setAnswerSetId(null) }}
            onApply={async (answers) => {
              const now = Date.now()
              await Promise.all(targets.map((item) => answers[item.id] === undefined
                ? Promise.resolve()
                : put('bank', { ...item, answer: answers[item.id], updatedAt: now })))
              await syncPublishedPapers()
              refresh()
            }}
          />
        )
      })()}

      {editingQuestion && (
        <Modal title={`编辑题目 · 第 ${editingQuestion.no ?? '—'} 题`} onClose={() => setEditingQuestion(null)} wide>
          <BankForm
            initial={editingQuestion}
            onCancel={() => setEditingQuestion(null)}
            onSaved={async (q) => {
              await put('bank', q)
              await syncPublishedPapers()
              refresh()
              setEditingQuestion(null)
            }}
          />
        </Modal>
      )}

    </>
  )
}

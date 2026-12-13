import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { EmptyState, Icon, Modal } from '../../components/ui'
import QuestionImages from '../../components/QuestionImages'
import ImageLightbox from '../../components/ImageLightbox'
import ModuleGuideBanner from '../../components/ModuleGuideBanner'
import { put, remove } from '../../lib/db'
import { useCollection } from '../../lib/hooks'
import { parseImagesToBank, type BankParseProgress } from '../../lib/bankParser'
import { compressImage, fileToDataUrl } from '../../lib/image'
import { richHtmlForPreview, richTextToPlain } from '../../lib/richText'
import { formatMaterialText, formatQuestionText } from '../../lib/utils'
import { sanitizeOptionText } from '../../lib/optionSanitize'
import { BANK_MODULES, type AnswerReview, type BankQuestion, type Paper } from '../../types'
import { normalizeAnswer, resolveAnswerReview } from '../../lib/answerReconcile'
import { normalizeBankImport } from '../../lib/bankImport'
import { BANK_REGIONS, BANK_YEARS, bankSetToPaper, compareByQuestionNo, groupBankIntoSets, parseBankSetMeta, rebuildPublishedPapers, type BankSet } from '../../lib/bankSets'
import { buildStrategyFromEdit, saveStrategy } from '../../lib/refineStrategy'
import { downloadVaultMarkdown, type SyncResult } from '../../lib/obsidianSync'
import AnswerManager from './AnswerManager'
import BankForm from './BankForm'

// 考区与年份筛选项统一维护在 lib/bankSets.ts，前台题库「历年真题」页复用同一顺序。
// 模块 tab：「全部」+ 当前套卷实际包含的模块（见下方 visibleModules）
const ALL_MODULE_TAB = '全部'

interface FilterMeta { category: string; region: string; year: string }

/** 套卷元数据与筛选条件的匹配：推荐/全部 表示「不限」，不参与精确匹配 */
function matchesMeta(meta: FilterMeta | undefined, category: string, region: string, year: string): boolean {
  if (!meta) return true
  if (category !== '全部' && meta.category !== category) return false
  if (region !== '推荐' && meta.region !== region) return false
  if (year !== '推荐' && meta.year !== year) return false
  return true
}

/** 套卷列表排序模式：默认按编辑时间新→旧（最近拆题/校对的套卷置顶），其余按年份/题数/名称 */
type SetSortMode = 'recent' | 'default' | 'year-desc' | 'year-asc' | 'count-asc' | 'name'
const SET_SORT_OPTIONS: { key: SetSortMode; label: string }[] = [
  { key: 'recent', label: '最近编辑' },
  { key: 'default', label: '题数多→少' },
  { key: 'year-desc', label: '年份新→旧' },
  { key: 'year-asc', label: '年份旧→新' },
  { key: 'count-asc', label: '题数少→多' },
  { key: 'name', label: '名称排序' },
]

/** 套卷编辑时间：取卷内题目的最新 updatedAt（校对/补图会刷新），无则用 createdAt 兜底 */
function setEditedAt(set: BankSet): number {
  return set.questions.reduce((max, q) => Math.max(max, q.updatedAt || q.createdAt || 0), 0)
}

interface DraftImage { stored: string; ocr: string }

export default function QuestionBankPage() {
  const { items, error, refresh } = useCollection('bank')
  const { items: papers, refresh: refreshPapers } = useCollection('papers')
  const [keyword, setKeyword] = useState('')
  const [moduleFilter, setModuleFilter] = useState<string>('全部')
  // 三栏筛选：类别 / 考区 / 年份（作用于套卷列表）
  const [bankCategory, setBankCategory] = useState<string>('全部')
  const [bankRegion, setBankRegion] = useState<string>('推荐')
  const [bankYear, setBankYear] = useState<string>('推荐')
  // 套卷列表排序模式（点击标题栏排序按钮循环切换），默认最近编辑的排最上
  const [setSort, setSetSort] = useState<SetSortMode>('recent')
  // 当前答案管理针对的套卷 id
  const [answerSetId, setAnswerSetId] = useState<string | null>(null)
  // 编辑题目弹窗：题库后台从只读改为可编辑
  const [editingQuestion, setEditingQuestion] = useState<BankQuestion | null>(null)
  // 材料内嵌图片点击后查看原图（列表按容器宽度等比显示，不影响编辑弹层）
  const [materialImageSrc, setMaterialImageSrc] = useState<string | null>(null)
  // 校对保存的拆题策略确认弹窗打开时，屏蔽编辑弹层的 Esc/遮罩关闭
  const [confirmOpen, setConfirmOpen] = useState(false)
  // 当前选中的套卷（按 source 聚合），默认取题数最多的一套
  const [activeSetId, setActiveSetId] = useState<string | null>(null)
  // 题目列表改为只读：校对/删除入口已移除，仅保留「查看 JSON」
  const [jsonView, setJsonView] = useState<BankQuestion | null>(null)
  const [syncResult, setSyncResult] = useState<SyncResult | null>(null)
  const [answerManagerOpen, setAnswerManagerOpen] = useState(false)
  // 仅看待校验答案（图片识别 + AI 推导冲突）
  const [reviewOnly, setReviewOnly] = useState(false)
  // 图片识别 + AI 推导冲突题的人工校验弹窗
  const [verifying, setVerifying] = useState<BankQuestion | null>(null)
  const [verifyValue, setVerifyValue] = useState('')
  // 导出 PDF：把套卷题目渲染到独立打印区，调用浏览器打印（另存为 PDF）
  const [printSet, setPrintSet] = useState<BankSet | null>(null)
  const [page, setPage] = useState(1)
  // 资料分析分栏：每组当前选中的题 id（题号 tab 切换），默认取组内首题
  const [activeGroupStem, setActiveGroupStem] = useState<Record<string, string>>({})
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
  // 每套卷待校验答案数，用于套卷列表快捷入口
  const conflictCountBySet = useMemo(() => new Map(allSets.map((set) => [
    set.id, set.questions.filter((q) => q.answerReview?.status === 'conflict').length,
  ])), [allSets])
  // 套卷元数据（类别/考区/年份）从套卷名解析，用于三栏筛选与选项生成
  const setMetaMap = useMemo(() => new Map(allSets.map((s) => [s.id, parseBankSetMeta(s.name)])), [allSets])
  // 级联可用项：考区随类别收缩，年份随类别+考区收缩；筛选值与套卷一一对应
  const availableCategories = useMemo(
    () => new Set(allSets.map((s) => setMetaMap.get(s.id)?.category).filter((v): v is string => Boolean(v))),
    [allSets, setMetaMap],
  )
  const availableRegions = useMemo(
    () => new Set(allSets
      .filter((s) => matchesMeta(setMetaMap.get(s.id), bankCategory, '推荐', '推荐'))
      .map((s) => setMetaMap.get(s.id)?.region)
      .filter((v): v is string => Boolean(v))),
    [allSets, setMetaMap, bankCategory],
  )
  const availableYears = useMemo(
    () => new Set(allSets
      .filter((s) => matchesMeta(setMetaMap.get(s.id), bankCategory, bankRegion, '推荐'))
      .map((s) => setMetaMap.get(s.id)?.year)
      .filter((v): v is string => Boolean(v))),
    [allSets, setMetaMap, bankCategory, bankRegion],
  )
  const sets = useMemo(() => {
    const filtered = allSets.filter((s) => matchesMeta(setMetaMap.get(s.id), bankCategory, bankRegion, bankYear))
    const yearOf = (s: BankSet) => setMetaMap.get(s.id)?.year || ''
    const sorted = filtered.slice()
    switch (setSort) {
      // 最近编辑优先：编辑时间新→旧，同一时间按年份新→旧、题数多→少兜底
      case 'recent': sorted.sort((a, b) => setEditedAt(b) - setEditedAt(a) || yearOf(b).localeCompare(yearOf(a)) || b.count - a.count); break
      case 'year-desc': sorted.sort((a, b) => yearOf(b).localeCompare(yearOf(a)) || b.count - a.count); break
      case 'year-asc': sorted.sort((a, b) => yearOf(a).localeCompare(yearOf(b)) || b.count - a.count); break
      case 'count-asc': sorted.sort((a, b) => a.count - b.count || a.name.localeCompare(b.name, 'zh')); break
      case 'name': sorted.sort((a, b) => a.name.localeCompare(b.name, 'zh')); break
      case 'default': break // 沿用 groupBankIntoSets 的题数降序
    }
    return sorted
  }, [allSets, setMetaMap, bankCategory, bankRegion, bankYear, setSort])
  const activeSet = sets.find((s) => s.id === activeSetId) ?? sets[0] ?? null

  // 列表数据源 = 当前套卷的题目（无套卷时回退全库）
  const scopedItems = activeSet ? activeSet.questions : items
  const filtered = useMemo(() => scopedItems.filter((item) => {
    if (reviewOnly && item.answerReview?.status !== 'conflict') return false
    if (moduleFilter !== '全部' && item.module !== moduleFilter) return false
    if (keyword.trim()) {
      const text = `${richTextToPlain(item.materialHtml || item.material)} ${item.stem} ${item.options.join(' ')} ${item.answer} ${item.analysis ?? ''} ${item.subModule ?? ''} ${item.no ?? ''} ${item.source ?? ''}`.toLowerCase()
      if (!text.includes(keyword.trim().toLowerCase())) return false
    }
    return true
  }).sort(compareByQuestionNo), [scopedItems, keyword, moduleFilter, reviewOnly])

  // 筛选变化后回到第一页，避免停在第 N 页却没结果
  useEffect(() => { setPage(1) }, [keyword, moduleFilter, reviewOnly])

  // 历史遗留：种子签名已一致但本地 paper 仍是旧快照（缺题/顺序错位）。
  // 每次进题库页按当前题库重建一次已发布套卷，保证刷题顺序与这里一致（幂等，无变化不写库）。
  useEffect(() => {
    void rebuildPublishedPapers().then((changed) => { if (changed) refreshPapers() })
  }, [refreshPapers])

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize))
  const currentPage = Math.min(page, pageCount)
  const paged = useMemo(
    () => filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    [filtered, currentPage, pageSize],
  )
  // 资料分析等共用材料题：把列表中连续的同组题聚合为「材料区 + 多题干区」卡片，
  // 材料只显示一次；数据仍逐题保留各自 material，其它页面零改动。
  type BankRow =
    | { kind: 'single'; item: BankQuestion }
    | { kind: 'group'; groupId: string; material: string; materialHtml?: string; items: BankQuestion[] }
    | { kind: 'guide'; module: string; count: number }
  // 每个模块在当前套卷的题目总数（不受搜索/模块 tab 影响），用于横幅题数
  const moduleCountMap = useMemo(() => {
    const map = new Map<string, number>()
    scopedItems.forEach((q) => map.set(q.module, (map.get(q.module) ?? 0) + 1))
    return map
  }, [scopedItems])
  const rows = useMemo<BankRow[]>(() => {
    const out: BankRow[] = []
    let lastModule = ''
    for (const item of paged) {
      // 遇到新模块先插入作答说明横幅（沿用六大模块顺序，只在本模块首次出现时插入）
      if (item.module !== lastModule) {
        out.push({ kind: 'guide', module: item.module, count: moduleCountMap.get(item.module) ?? 0 })
        lastModule = item.module
      }
      // 资料分析共用材料分组：优先显式 materialGroupId；种子题无该字段时，
      // 按「连续资料分析 + 每 5 题一组」聚合（云南卷资料分析均为 5 题共用一则材料），
      // 与前台套卷的分组口径一致，让题库详情也能左侧材料 / 右侧题干分栏。
      const isData = item.module === '资料分析'
      const gid = item.materialGroupId
      const last = out[out.length - 1]
      if (gid) {
        if (last && last.kind === 'group' && last.groupId === gid) {
          last.items.push(item)
          continue
        }
        out.push({ kind: 'group', groupId: gid, material: item.material, materialHtml: item.materialHtml, items: [item] })
      } else if (isData) {
        const prev = last && last.kind === 'group' ? last : null
        if (prev && prev.items.length < 5) {
          prev.items.push(item)
          continue
        }
        out.push({ kind: 'group', groupId: `auto-${item.id}`, material: item.material, materialHtml: item.materialHtml, items: [item] })
      } else {
        out.push({ kind: 'single', item })
      }
    }
    return out
  }, [paged, moduleCountMap])

  // 材料区渲染（富文本内嵌图可点开灯箱）；共用材料组只在组头部渲染一次
  const renderMaterial = (item: BankQuestion) => {
    if (item.materialHtml) {
      return (
        <div
          className="bank-item-material-rich"
          dangerouslySetInnerHTML={{ __html: richHtmlForPreview(item.materialHtml) }}
          onClick={(event) => {
            const target = event.target as HTMLElement
            if (target.tagName === 'IMG') setMaterialImageSrc((target as HTMLImageElement).src)
          }}
        />
      )
    }
    // 资料分析材料的换行是真实自然段，逐段渲染为 <p>（首行缩进 2 字），
    // 不能用 formatQuestionText 合并软换行，否则多段材料会挤成一段。
    if (!item.material) return null
    const paragraphs = formatMaterialText(item.material).split('\n').filter(Boolean)
    return <div className="bank-item-material">{paragraphs.map((p, i) => <p key={i}>{p}</p>)}</div>
  }

  // 单题主体：题头 +（材料）+ 原图 + 题干 + 选项 + 解析 + 操作。
  // hideMaterial 用于共用材料组的题干子卡。
  // imagesOverride 用于分栏题干卡：左栏已展示共用材料图，这里只画本题**独有**的图
  // （如折线/饼图选项图），不能把全部 images 都隐藏——否则第 100/104/110 题的题干图全丢。
  const renderQuestionBody = (item: BankQuestion, hideMaterial = false, imagesOverride?: string[]) => {
    const shownImages = imagesOverride ?? item.images
    return (
    <>
      <div className="bank-item-head">
        {typeof item.no === 'number' && <span className="chip chip-no">第 {item.no} 题</span>}
        <span className={`chip ${item.category === '多选题' ? 'chip-warning' : 'chip-primary'}`}>{item.category}</span>
        {item.subModule && <span className="chip chip-sub">{item.subModule}</span>}
        {item.answer && <span className="chip chip-success">答案 {item.answer}</span>}
        {item.answerReview?.status === 'conflict' && (
          <span className="chip chip-warning" title={`图片识别 ${item.answerReview.ocrAnswer} / 拆题 AI 推导 ${item.answerReview.aiAnswer || '不确定'}`}>
            答案待校验
          </span>
        )}
        <span className="spacer" />
      </div>
      {!hideMaterial && renderMaterial(item)}
      {shownImages.length > 0 && (
        <QuestionImages images={shownImages} altPrefix={`第 ${item.no ?? ''} 题`} variant={imagesOverride ? 'detail' : 'thumb'} className={imagesOverride ? 'bank-stem-images' : 'bank-item-images'} />
      )}
      <div className="bank-item-stem">{formatQuestionText(item.stem)}</div>
      <div className="bank-item-options">
        {item.options.map((opt, i) => {
          if (!opt) return null
          const letter = String.fromCharCode(65 + i)
          const correct = item.answer.toUpperCase().includes(letter)
          return (
            <div key={i} className="bank-option-row">
              <span className={`bank-option-key${correct ? ' correct' : ''}`}>{letter}</span>
              <span className="bank-option-text">{sanitizeOptionText(opt)}</span>
            </div>
          )
        })}
      </div>
      {item.analysis && <div className="bank-item-analysis">解析：{formatQuestionText(item.analysis)}</div>}
      <div className="bank-item-actions">
        {item.answerReview?.status === 'conflict' && (
          <button
            className="btn btn-sm btn-verify-answer"
            title="图片识别与 AI 推导不一致，请人工确认答案"
            onClick={() => { setVerifying(item); setVerifyValue(item.answer) }}
          >
            <Icon name="check" size={14} /> 校验答案
          </button>
        )}
        <button className="btn btn-sm" title="查看该题的 JSON 格式" onClick={() => setJsonView(item)}><Icon name="filetext" size={14} /> 查看 JSON</button>
        <button className="btn btn-sm btn-edit-question" title="校对题干、选项、答案与解析，保存时可选择沉淀为拆题规则" onClick={() => { setEditingQuestion(item); setConfirmOpen(false) }}><Icon name="edit" size={14} /> 校对</button>
      </div>
    </>
    )
  }

  // 模块分布统计（基于当前套卷，不受筛选影响）
  const moduleStats = useMemo(() => {
    const map = new Map<string, number>()
    scopedItems.forEach((q) => map.set(q.module, (map.get(q.module) ?? 0) + 1))
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1])
  }, [scopedItems])
  // tab 只展示当前套卷里真实存在的模块（顺序沿用六大模块，不随题数变化跳动）
  const visibleModules = useMemo(
    () => BANK_MODULES.filter((m) => moduleStats.some(([name]) => name === m)),
    [moduleStats],
  )
  // 切换套卷后若原筛选模块在新套卷中不存在，自动回到「全部」，避免空列表
  useEffect(() => {
    if (moduleFilter !== ALL_MODULE_TAB && !visibleModules.some((m) => m === moduleFilter)) setModuleFilter(ALL_MODULE_TAB)
  }, [moduleFilter, visibleModules])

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

  /** 导出套卷为 PDF：借浏览器打印对话框「另存为 PDF」，无新增依赖、中文与图片保真 */
  const exportSetPdf = (set: BankSet) => {
    setPrintSet(set)
    // 等打印区渲染进 DOM 后再唤起打印，打印结束清理状态
    window.setTimeout(() => {
      window.print()
      // 打印对话框关闭后再清理；留足时间避免对话框尚未渲染完打印区就消失
      window.setTimeout(() => setPrintSet(null), 1000)
    }, 120)
  }

  /** 从当前题库重建所有已发布套卷：校对/补题/种子合并后，保证刷题顺序与题库管理一致 */
  const syncPublishedPapers = async () => {
    // put 已同步写内存镜像，先刷新题库界面，不让后台 DB 读取拖慢反馈
    refresh()
    const changed = await rebuildPublishedPapers()
    if (changed) refreshPapers()
  }

  /** 下架套卷：只从在线刷题移除，题库题目保留，状态还原为未推送 */
  const unpublishSet = async (set: BankSet) => {
    const paper = papers.find((p) => p.title === set.name) as Paper | undefined
    if (paper) await remove('papers', paper.id)
    refreshPapers()
  }

  /** 删除套卷：连同该套卷下所有题目一起删除（走墓碑机制），前台已推送的卷子也一并移除 */
  const deleteSet = async (set: BankSet) => {
    if (!window.confirm(`确定删除套卷「${set.name}」吗？该套卷下的 ${set.count} 道题目将一并删除，且不可恢复。`)) return
    try {
      // 逐题删除，走 db.remove 的删除墓碑，保证云同步侧同步删除
      for (const q of set.questions) await remove('bank', q.id)
      const paper = papers.find((p) => p.title === set.name) as Paper | undefined
      if (paper) await remove('papers', paper.id)
      // 若删除的是当前选中套卷，清空选中态避免残留
      if (activeSetId === set.id) setActiveSetId(null)
      refresh()
      refreshPapers()
      setSyncResult({ ok: true, message: `已删除套卷「${set.name}」及其 ${set.count} 道题目`, fileName: '' })
    } catch {
      setSyncResult({ ok: false, message: '删除套卷失败，请重试', fileName: '' })
    }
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

  /** 循环切换套卷排序模式 */
  const cycleSetSort = () => {
    setSetSort((prev) => {
      const idx = SET_SORT_OPTIONS.findIndex((o) => o.key === prev)
      return SET_SORT_OPTIONS[(idx + 1) % SET_SORT_OPTIONS.length].key
    })
  }

  const clearFilters = () => {
    setKeyword('')
    setModuleFilter('全部')
    setBankCategory('全部')
    setBankRegion('推荐')
    setBankYear('推荐')
    setActiveSetId(null)
  }

  // 选择父级后重置下级，保证类别 → 考区 → 年份 → 套卷逐层收敛
  const selectCategory = (value: string) => {
    setBankCategory(value)
    setBankRegion('推荐')
    setBankYear('推荐')
    setActiveSetId(null)
  }
  const selectRegion = (value: string) => {
    setBankRegion(value)
    setBankYear('推荐')
    setActiveSetId(null)
  }
  const selectYear = (value: string) => {
    setBankYear(value)
    setActiveSetId(null)
  }

  return (
    <>
      <div className="page-header">
        <h1 className="page-title">题库管理</h1>
      </div>

      {error && <div className="error-banner">{error}</div>}

      {/* 三栏筛选：类别 / 考区 / 年份（粉笔风格） */}
      <div className="qb-filter-card">
        <div className="qb-filter-row">
          <span className="qb-filter-label"><Icon name="layers" size={13} /> 类别</span>
          <div className="qb-filter-options">
            {['全部', '行测', '职测A类', '职测C类'].map((v) => {
              const available = v === '全部' || availableCategories.has(v)
              return (
                <span
                  key={v}
                  className={`qb-chip${bankCategory === v ? ' selected' : ''}${available ? '' : ' unavailable'}`}
                  onClick={() => selectCategory(v)}
                  title={available ? undefined : '当前题库暂无该类别套卷'}
                >{v}</span>
              )
            })}
          </div>
        </div>
        <div className="qb-filter-row">
          <span className="qb-filter-label"><Icon name="target" size={13} /> 考区</span>
          <div className="qb-filter-options qb-region-options">
            {BANK_REGIONS.map((v) => {
              const available = v === '推荐' || availableRegions.has(v)
              return (
                <span
                  key={v}
                  className={`qb-chip${bankRegion === v ? ' selected' : ''}${available ? '' : ' unavailable'}`}
                  onClick={() => selectRegion(v)}
                  title={available ? undefined : '当前类别下暂无该考区套卷'}
                >{v}</span>
              )
            })}
          </div>
        </div>
        <div className="qb-filter-row">
          <span className="qb-filter-label"><Icon name="calendar" size={13} /> 年份</span>
          <div className="qb-filter-options">
            {BANK_YEARS.map((v) => {
              const available = v === '推荐' || availableYears.has(v)
              return (
                <span
                  key={v}
                  className={`qb-chip${bankYear === v ? ' selected' : ''}${available ? '' : ' unavailable'}`}
                  onClick={() => selectYear(v)}
                  title={available ? undefined : '当前类别/考区下暂无该年份套卷'}
                >{v}</span>
              )
            })}
          </div>
        </div>
      </div>

      {/* 模块 tab：搜索框 → 「全部」→ 当前套卷实际包含的模块 */}
      <div className="qb-module-tabs" role="tablist" aria-label="按模块筛选">
        <div className="search-box qb-inline-search">
          <Icon name="search" size={15} />
          <input className="input" value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="搜索题干、材料、答案…" />
        </div>
        <button
          type="button"
          role="tab"
          aria-selected={moduleFilter === ALL_MODULE_TAB}
          className={`qb-module-tab${moduleFilter === ALL_MODULE_TAB ? ' active' : ''}`}
          onClick={() => setModuleFilter(ALL_MODULE_TAB)}
          title="查看当前套卷全部题目"
        >
          {ALL_MODULE_TAB} <span className="qb-module-tab-count">{scopedItems.length}</span>
        </button>
        {visibleModules.map((m) => {
          const count = moduleStats.find(([name]) => name === m)?.[1] ?? 0
          return (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={moduleFilter === m}
              className={`qb-module-tab${moduleFilter === m ? ' active' : ''}`}
              onClick={() => setModuleFilter(m)}
              title={`筛选${m}模块`}
            >
              {m} <span className="qb-module-tab-count">{count}</span>
            </button>
          )
        })}
        {reviewOnly && (
          <button
            type="button"
            className="qb-module-tab active"
            onClick={() => setReviewOnly(false)}
            title="退出待校验筛选，显示全部题目"
          >
            仅看待校验 <span className="qb-module-tab-count">{filtered.length}</span>
          </button>
        )}
        <span className="qb-tab-count" title="当前选中套卷的题目数">共 {activeSet?.count ?? 0} 道</span>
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
            <div className="qb-sidebar-title">
              <span className="qb-sidebar-heading"><Icon name="layers" size={14} /> 套卷列表 <span className="op-count">{sets.length}</span></span>
              <button
                type="button"
                className="qb-set-sort-btn"
                onClick={cycleSetSort}
                title={`当前排序：${SET_SORT_OPTIONS.find((o) => o.key === setSort)?.label}（点击切换）`}
                aria-label="切换套卷排序"
              >
                <Icon name="sort" size={13} />
                <span>{SET_SORT_OPTIONS.find((o) => o.key === setSort)?.label}</span>
              </button>
            </div>
            <div className="qb-set-list">
              {sets.length === 0 ? (
                <div className="qb-set-empty">
                  <Icon name="layers" size={24} />
                  <strong>套卷尚未上架</strong>
                  <span>当前类别 / 考区 / 年份暂无匹配套卷</span>
                </div>
              ) : sets.map((set, index) => (
                <div key={set.id} className={`qb-set-item${set.id === activeSet?.id ? ' active' : ''}`}>
                  <button className="qb-set-main" onClick={() => setActiveSetId(set.id)} title={set.name}>
                    <span className="qb-set-index">{index + 1}</span>
                    <span className="qb-set-title">
                      {set.name}
                      <span className={`qb-set-status${set.published ? ' pub' : ''}`}>{set.published ? '已前台' : '未推送'}</span>
                    </span>
                    <span className="qb-set-meta">
                      {setMetaMap.get(set.id) && (
                        <span className="qb-set-meta-path">
                          {setMetaMap.get(set.id)?.category} · {setMetaMap.get(set.id)?.region} · {setMetaMap.get(set.id)?.year}
                        </span>
                      )}
                      <span>共 <b>{set.count}</b> 题</span>
                    </span>
                  </button>
                  <div className="qb-set-actions">
                    {set.published ? (
                      <button className="qb-unpublish-btn" onClick={() => void unpublishSet(set)} title="从在线刷题下架该套卷，题目仍保留在题库后台">
                        <Icon name="x" size={12} /> 下架题库
                      </button>
                    ) : (
                      <button className="qb-push-btn" onClick={() => void pushToFront(set)} title="推送到在线刷题">
                        <Icon name="target" size={12} /> 推送到前台
                      </button>
                    )}
                    {(conflictCountBySet.get(set.id) ?? 0) > 0 && (
                      <button
                        className="qb-review-btn"
                        onClick={() => { setActiveSetId(set.id); setReviewOnly(true) }}
                        title="只看该套卷中图片识别与 AI 推导不一致的答案"
                      >
                        <Icon name="alert" size={12} /> 待校验 {conflictCountBySet.get(set.id)}
                      </button>
                    )}
                    <button className="qb-answer-btn" onClick={() => { setAnswerSetId(set.id); setAnswerManagerOpen(true) }} title="批量导入/导出该套卷答案">
                      <Icon name="check" size={12} /> 答案管理
                    </button>
                    <button className="qb-pdf-btn" onClick={() => exportSetPdf(set)} title="导出该套卷为 PDF 文件">
                      <Icon name="download" size={12} /> 导出PDF
                    </button>
                    <button className="qb-delete-btn" onClick={() => void deleteSet(set)} title="删除该套卷及其下所有题目（不可恢复）">
                      <Icon name="trash" size={12} /> 删除套卷
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </aside>

          {/* 右侧：套卷详情（标题与统计区已按需求移除） */}
          <div className="qb-detail">
            {syncResult && (
              <div className={`qb-sync-notice${syncResult.ok ? '' : ' warn'}`}>
                <Icon name={syncResult.ok ? 'check' : 'alert'} size={14} /> {syncResult.message}
                <button className="icon-btn tiny" title="关闭提示" onClick={() => setSyncResult(null)}><Icon name="x" size={12} /></button>
              </div>
            )}

            <div className="card">
              <div className="card-body tight">
                {sets.length === 0 ? (
                  <EmptyState
                    icon="layers"
                    title="套卷尚未上架"
                    description="当前类别 / 考区 / 年份暂无匹配套卷，请调整筛选条件"
                    action={<button className="btn" onClick={clearFilters}><Icon name="x" size={15} /> 清空筛选</button>}
                  />
                ) : filtered.length === 0 ? (
                  <EmptyState
                    icon="search"
                    title="没有匹配的题目"
                    description="试试换个关键词，或清空筛选条件"
                    action={<button className="btn" onClick={clearFilters}><Icon name="x" size={15} /> 清空筛选</button>}
                  />
                ) : (
                  <>
                    <div className="bank-list">
                {rows.map((row) => row.kind === 'guide' ? (
                  <ModuleGuideBanner key={`guide-${row.module}-${row.count}`} module={row.module} count={row.count} />
                ) : row.kind === 'single' ? (
                  <div className="bank-item" key={row.item.id}>{renderQuestionBody(row.item)}</div>
                ) : (
                  <div className="bank-shared-group" key={row.groupId}>
                    {/* 左栏：共用材料（文字按自然段分段 + 图表），与前台套卷一致固定高度、自身滚动 */}
                    <aside className="bank-shared-material">
                      <div className="bank-shared-material-label"><Icon name="layers" size={13} /> 共同材料（{row.items.length} 道题干共用）</div>
                      {renderMaterial(row.items[0])}
                      {row.items[0].images.filter(Boolean).length > 0 && (
                        <QuestionImages images={row.items[0].images.filter(Boolean)} altPrefix="共用材料" variant="detail" className="bank-shared-material-images" />
                      )}
                    </aside>
                    {(() => {
                      // 共用材料图 = 组首题的图；题干卡只显示本题**独有**的图
                      // （折线/饼图/柱状图选项图、题干附属图），避免题干引用图表却看不到图。
                      const shared = new Set(row.items[0].images.filter(Boolean))
                      return (
                    /* 右栏：题号 tab + 题干列表（自身滚动），显示答案与解析、选项只读 */
                    <div className="bank-shared-stems">
                      <div className="bank-shared-tabs">
                        <div className="bank-shared-tab-list">
                          {row.items.map((q) => (
                            <button
                              key={q.id}
                              className={`bank-shared-tab${(activeGroupStem[row.groupId] ?? row.items[0].id) === q.id ? ' active' : ''}`}
                              onClick={() => {
                                setActiveGroupStem((prev) => ({ ...prev, [row.groupId]: q.id }))
                                const el = document.getElementById(`bank-stem-${q.id}`)
                                el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
                              }}
                              title={`第 ${q.no ?? ''} 题`}
                            >{q.no ?? ''}题</button>
                          ))}
                        </div>
                      </div>
                      <div className="bank-shared-questions">
                        {row.items.map((q) => {
                          const ownImages = q.images.filter((src) => Boolean(src) && !shared.has(src))
                          return (
                            <div className="bank-shared-stem" id={`bank-stem-${q.id}`} key={q.id}>
                              {renderQuestionBody(q, true, ownImages)}
                            </div>
                          )
                        })}
                      </div>
                    </div>
                      )
                    })()}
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

      {verifying && verifying.answerReview && (
        <Modal
          title={`人工校验答案 · 第 ${verifying.no ?? ''} 题`}
          onClose={() => setVerifying(null)}
          footer={
            <>
              <button className="btn" onClick={() => setVerifying(null)}>取消</button>
              <button
                className="btn btn-primary"
                onClick={() => {
                  const value = normalizeAnswer(verifyValue)
                  if (!value) return
                  const now = Date.now()
                  const next: BankQuestion = {
                    ...verifying,
                    answer: value,
                    answerReview: resolveAnswerReview(verifying.answerReview!, value, now),
                    updatedAt: now,
                  }
                  void put('bank', next)
                    .then(() => syncPublishedPapers())
                    .then(() => { refresh(); setVerifying(null) })
                }}
              >
                <Icon name="check" size={15} /> 确认答案
              </button>
            </>
          }
        >
          <div className="am-verify-info">
            <p>图片识别答案：<b>{verifying.answerReview.ocrAnswer || '—'}</b></p>
            <p>拆题时 AI 推导答案：<b>{verifying.answerReview.aiAnswer || '未推导出（AI 不确定）'}</b></p>
            <p>
              {verifying.answerReview.kind === 'ai-uncertain'
                ? '拆题时 AI 未给出确定答案，当前暂用图片识别答案。'
                : '图片识别答案与拆题时 AI 推导答案不一致，当前暂用图片识别答案。'}
              请核对原题后填写最终答案，确认后清除「答案待校验」标记。
            </p>
          </div>
          <div className="field">
            <label className="form-label">最终答案（A-D；多选题可填 AB）</label>
            <input
              className="input"
              value={verifyValue}
              onChange={(event) => setVerifyValue(event.target.value)}
              placeholder="例如 B"
              autoFocus
            />
          </div>
        </Modal>
      )}

      {answerManagerOpen && (() => {
        const targetSet = answerSetId ? allSets.find((s) => s.id === answerSetId) : null
        const targets = (targetSet?.questions ?? items)
        return (
          <AnswerManager
            title={targetSet ? `答案管理 · ${targetSet.name.slice(0, 18)}…` : '题库答案管理'}
            targets={targets.map((item) => ({
              id: item.id,
              no: item.no,
              title: item.stem,
              answer: item.answer,
              material: item.material,
              options: item.options,
              imageNote: item.imageNote,
              hasImage: item.hasImage,
              aiDerivation: item.aiDerivation,
            }))}
            onClose={() => { setAnswerManagerOpen(false); setAnswerSetId(null) }}
            onApply={async (answers, reviews) => {
              const now = Date.now()
              await Promise.all(targets.map((item) => {
                const answer = answers[item.id]
                const review: AnswerReview | null | undefined = reviews?.[item.id]
                if (answer === undefined && review === undefined) return Promise.resolve()
                const next: BankQuestion = { ...item, updatedAt: now }
                if (answer !== undefined) next.answer = answer
                if (review !== undefined) {
                  if (review === null) delete next.answerReview
                  else next.answerReview = review
                }
                return put('bank', next)
              }))
              await syncPublishedPapers()
              refresh()
            }}
          />
        )
      })()}

      {materialImageSrc && (
        <ImageLightbox src={materialImageSrc} alt="材料图片" onClose={() => setMaterialImageSrc(null)} />
      )}

      {/* 导出 PDF：独立打印区，@media print 时只显示这里 */}
      {printSet && (
        <div className="qb-print-sheet">
          <h1 className="qb-print-title">{printSet.name}</h1>
          <div className="qb-print-meta">共 {printSet.count} 题 · 导出时间 {new Date().toLocaleString('zh-CN')}</div>
          {(() => {
            // 打印同样按共用材料分组：一段材料只印一次，下面列各题干
            const sorted = [...printSet.questions].sort(compareByQuestionNo)
            const blocks: { groupId?: string; material: string; items: BankQuestion[] }[] = []
            for (const q of sorted) {
              const last = blocks[blocks.length - 1]
              if (q.materialGroupId && last && last.groupId === q.materialGroupId) { last.items.push(q); continue }
              blocks.push({ groupId: q.materialGroupId, material: q.material, items: [q] })
            }
            return blocks.map((block) => (
              <div className="qb-print-q" key={block.groupId ?? block.items[0].id}>
                {block.groupId && <div className="qb-print-material-head">共同材料（{block.items.length} 题共用）</div>}
                {block.material && <div className="qb-print-material">{formatQuestionText(block.material)}</div>}
                {block.items.map((q) => (
                  <div className="qb-print-stem-block" key={q.id}>
                    <div className="qb-print-q-head">第 {q.no ?? '—'} 题（{q.category}）</div>
                    {q.images.length > 0 && (
                      <div className="qb-print-images">
                        {q.images.map((src, idx) => <img key={idx} src={src} alt={`第 ${q.no ?? ''} 题图 ${idx + 1}`} />)}
                      </div>
                    )}
                    <div className="qb-print-stem">{formatQuestionText(q.stem)}</div>
                    <div className="qb-print-options">
                      {q.options.map((opt, oi) => opt ? <div key={oi}>{String.fromCharCode(65 + oi)}. {sanitizeOptionText(opt)}</div> : null)}
                    </div>
                  </div>
                ))}
              </div>
            ))
          })()}
        </div>
      )}

      {editingQuestion && (
        <Modal
          title={`校对题目 · 第 ${editingQuestion.no ?? '—'} 题`}
          onClose={() => { if (!confirmOpen) setEditingQuestion(null) }}
          wide
        >
          <BankForm
            initial={editingQuestion}
            onCancel={() => { setConfirmOpen(false); setEditingQuestion(null) }}
            onConfirmOpenChange={setConfirmOpen}
            onSaved={async (q, addToStrategy) => {
              if (addToStrategy) {
                const strategy = buildStrategyFromEdit(editingQuestion, q)
                if (strategy) saveStrategy(strategy)
              }
              // 人工校对改了答案即视为完成校验，清除待校验标记
              const reviewed = editingQuestion?.answerReview?.status === 'conflict' && q.answer !== editingQuestion.answer
                ? { ...q, answerReview: resolveAnswerReview(editingQuestion.answerReview!, q.answer) }
                : q
              await put('bank', reviewed)
              await syncPublishedPapers()
              refresh()
              setConfirmOpen(false)
              setEditingQuestion(null)
            }}
          />
        </Modal>
      )}

    </>
  )
}

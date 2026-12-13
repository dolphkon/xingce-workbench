import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { ConfirmDialog, Icon } from '../../components/ui'
import QuestionStem from '../../components/QuestionStem'
import QuestionImages from '../../components/QuestionImages'
import ModuleGuideBanner from '../../components/ModuleGuideBanner'
import { getModuleGuide } from '../../lib/moduleGuide'
import QuestionSketch from '../mistakes/QuestionSketch'
import { FONT_SIZES, readFontIndex, setFontIndex } from '../../lib/fontSize'
import { THEME_CHANGE_EVENT, readTheme, setTheme, type ThemeKey } from '../../lib/theme'
import { computePaperReportStats, composePaperReview } from '../../lib/paperReportStats'
import { useCollection } from '../../lib/hooks'
import { extractImagesFromHtml, richHtmlForPreview } from '../../lib/richText'
import { formatClock, formatMaterialText, formatQuestionText, questionCategory, splitQuizTitle } from '../../lib/utils'
import { sanitizeOptionText } from '../../lib/optionSanitize'
import type { QuizQuestion } from '../../types'

interface ExamResult {
  id: string
  title: string
  chosen: string
  answer: string
  correct: boolean
  marked: boolean
}

/** 本轮作答草稿：同一标签页刷新后自动恢复，交卷后清除 */
const SESSION_KEY = 'xingce-paper-session-v1'
interface PaperSession {
  paperKey: string
  ids: string[]
  answers: Record<string, string>
  textAnswers: Record<string, string>
  marks: Record<string, boolean>
  bookmarks: Record<string, boolean>
  activeIndex: number
  elapsed: number
  savedAt: number
}

const normalize = (value: string) => value.trim().toUpperCase().replace(/\s+/g, '')

/** 题面展示题号优先用原文题号，缺失时回退到套卷内序号 */
const questionNo = (item: QuizQuestion, index: number) => item.no ?? index + 1

/**
 * 原卷缺失的占位题：题干写「题目正在……征集」（如 2022yn-034 / 2025yn-044 / 2026yn-094）。
 * 按网友回忆版原样展示：保留原卷题号、题干征集说明与四个「缺失」选项，默认答案 A，
 * 用户可直接选 A 作答；不再从刷题池过滤，避免 93→95 这种跳号空白。
 * 题库管理仍保留记录供校对/补全，找到同源真题后转正即可。
 */
const isPlaceholderQuestion = (item: QuizQuestion) =>
  /题目正在.{0,12}征集/.test(item.title || '')

/** 拆出题面里的共用材料与纯题干：兼容老 paper 把材料编码进 title 的写法 */
const questionParts = (item: QuizQuestion) => {
  const parsed = splitQuizTitle(item.title || '')
  const material = item.material || parsed.material
  const stem = material && parsed.stem ? parsed.stem : item.title
  return { material, stem }
}

/**
 * 题目图片：题库历史数据里材料图可能是裸 <img> 存在 materialHtml 中而未进 images 数组。
 * 题库管理会渲染这类图片，刷题页也必须显示；已在 images 里的图不重复渲染。
 */
const questionImages = (item: QuizQuestion, exclude: string[] = []): string[] => {
  const all = item.images ?? []
  // 已在左侧材料卡展示的共用图不再在题干卡重复；本题独有图（折线/饼图/柱状图选项图）保留。
  const images = all.filter((src) => !exclude.includes(src))
  const shown = [...all, ...exclude]
  const embedded = extractImagesFromHtml(item.materialHtml ?? '')
  return [...images, ...embedded.filter((src) => !shown.includes(src))]
}

/** 题干+选项文本：用于判断题目是否仍属于当前材料组 */
const questionEvidence = (item: QuizQuestion) => {
  const { stem } = questionParts(item)
  const options = (item.options ?? []).join(' ')
  return `${stem || item.title || ''} ${options}`
}

/** 明确依赖上一则材料的题：即使带图，题干仍属于当前组，图片多半是下一组的材料 */
const PREVIOUS_MATERIAL_RE = /上述资料|以上资料|该资料|上述材料|以上材料|根据材料|根据所给材料/
/** 题干里「一、根据所给材料，回答111~115题」这类题号段提示：下一题开启新组 */
const MATERIAL_GROUP_HINT_RE = /回答\s*(\d+)\s*[~～-]\s*(\d+)\s*题/
/** 材料指纹：只取文字/富文本材料，图片数据过脏（二维码、选项图、错挂图表）不能当边界 */
const materialSignatureOf = (item: QuizQuestion) => {
  const { material } = questionParts(item)
  const text = material.replace(/\s+/g, '')
  const html = (item.materialHtml ?? '').replace(/\s+/g, '')
  return text || html ? `${text}|${html}` : ''
}
/** 一组资料分析题的常规数量：无显式材料信号时按 5 题兜底切组 */
const MATERIAL_GROUP_SIZE = 5

/** 资料分析分栏宽度拖拽的默认与边界比例（左栏占整组宽度的百分比） */
const DEFAULT_MATERIAL_WIDTH = 51.2
const MIN_MATERIAL_WIDTH = 22
const MAX_MATERIAL_WIDTH = 78

interface MaterialBlock {
  key: string
  material: string
  materialHtml: string
  /** 组首题的图片材料（如图表）：在左侧材料卡展示，题干卡不再重复渲染 */
  images: string[]
  indexes: number[]
  /** 题库把下一组材料图错挂到本组末题时，隐藏这些题卡图，改到下一组材料卡展示 */
  hiddenImageIndexes: number[]
}

/**
 * 在线试卷考试运行器：复用「专项智能练习」的全屏 UI 与答题卡/计时/草稿。
 * 题目来自文档解析出的 QuizQuestion[]，交卷结果回传给上层写入错题库与练习记录。
 * 题目顺序严格沿用传入数组（题库按原题号排序），不再随机打乱。
 */
export default function PaperExamRunner({
  title,
  questions,
  sessionKey,
  onFinish,
  onExit,
}: {
  title: string
  questions: QuizQuestion[]
  /** 试卷 ID；传入后同标签页刷新可恢复作答进度 */
  sessionKey?: string
  onFinish: (results: ExamResult[], elapsed: number) => void | Promise<void>
  onExit: () => void
}) {
  // 原卷缺失的占位题按网友回忆版排版原样展示（征集说明 + 缺失选项 + 默认 A），
  // 不再从刷题池过滤：题号与原卷一致、总数完整，避免跳号空白。题库管理仍保留记录供校对。
  const effectiveQuestions = useMemo(
    () => questions,
    [questions],
  )
  void isPlaceholderQuestion // 保留判定函数供题库管理/后续扩展，刷题池不再过滤
  const [initialSession] = useState<PaperSession | null>(() => {
    if (!sessionKey) return null
    try {
      const raw = window.sessionStorage.getItem(SESSION_KEY)
      if (!raw) return null
      const parsed = JSON.parse(raw) as PaperSession
      return parsed.paperKey === sessionKey ? parsed : null
    } catch {
      return null
    }
  })
  // 顺序固定为题库/试卷传入顺序；草稿仅恢复作答数据（answers/marks 以题目 ID 为键），
  // 只有当缓存的题号序列与当前题目完全一致时才恢复进度，避免编辑后答案错位。
  const sessionIdsValid = Boolean(initialSession?.ids?.length)
    && initialSession!.ids.length === effectiveQuestions.length
    && initialSession!.ids.every((id, index) => id === effectiveQuestions[index].id)
  const [pool] = useState<QuizQuestion[]>(() => effectiveQuestions)
  // 各模块题数（整份套卷，供作答说明横幅显示）
  const moduleCountMap = useMemo(() => {
    const map = new Map<string, number>()
    pool.forEach((q) => { if (q.type) map.set(q.type, (map.get(q.type) ?? 0) + 1) })
    return map
  }, [pool])
  // 答题卡按模块分段：连续同模块的题号归到一组，保持页面出现顺序
  const sheetGroups = useMemo(() => {
    const groups: Array<{ module: string; indexes: number[] }> = []
    pool.forEach((item, index) => {
      const module = item.type || '综合'
      const last = groups[groups.length - 1]
      if (last && last.module === module) last.indexes.push(index)
      else groups.push({ module, indexes: [index] })
    })
    return groups
  }, [pool])
  // 资料分析分组规则（粉笔口径）：材料是分组边界，一则材料后紧跟的若干题干都属于它；
  // 直到下一则材料出现才结束上一组、开启新组。只分组，不改变题目顺序。
  // 真实题库里材料字段的形态很杂：同一组多题重复携带同一段材料、下一组材料图错挂到
  // 上一组末题、题目自带选项图/二维码图。因此按以下优先级判定新组：
  // ①题号段提示（「回答111~115题」）；②显式 materialGroupId 变化；③满 5 题兜底；
  // ④上一组末题错挂的材料图落地；⑤文字/富文本材料指纹变化（相同材料重复出现不拆组）。
  // 题干写「上述资料」的题始终留在当前组；其携带图片若与本组材料图相同则视为本组共用图，
  // 只有不属于本组且出现在组末的图才暂存为下一组材料，避免材料与图表串题。
  const materialBlocks = useMemo(() => {
    const byStart = new Map<number, MaterialBlock>()
    let current: MaterialBlock | null = null
    let currentSignature = ''
    let pendingImages: string[] = []
    pool.forEach((item, index) => {
      if (item.type !== '资料分析') {
        current = null
        currentSignature = ''
        pendingImages = []
        return
      }
      const { material } = questionParts(item)
      const images = item.images ?? []
      const evidence = questionEvidence(item)
      const signature = materialSignatureOf(item)
      const dependsOnPrevious = PREVIOUS_MATERIAL_RE.test(evidence)
      // 「回答111~115题」写在上一题题干里，表示本题开启新组
      const hint = index > 0 ? MATERIAL_GROUP_HINT_RE.exec(questionEvidence(pool[index - 1])) : null
      const hintStartsGroup = Boolean(hint && Number(hint[1]) === (item.no ?? index + 1))

      let isNewGroup = current === null
      if (!isNewGroup && hintStartsGroup) isNewGroup = true
      if (!isNewGroup && item.materialGroupId && item.materialGroupId !== current!.key) isNewGroup = true
      if (!isNewGroup && current!.indexes.length >= MATERIAL_GROUP_SIZE) isNewGroup = true
      if (!isNewGroup && pendingImages.length > 0 && !dependsOnPrevious) isNewGroup = true
      // 题干写「上述资料」的题即便被补了材料字段，也仍属于上一组，不被指纹变化拆走
      if (!isNewGroup && signature && currentSignature && signature !== currentSignature && !dependsOnPrevious) isNewGroup = true

      if (isNewGroup) {
        const block: MaterialBlock = {
          key: item.materialGroupId || (signature ? `material:${signature}` : `group:${index}`),
          material, materialHtml: item.materialHtml || '',
          // 去重兜底：错挂图与本组图同源时只在材料卡展示一次
          images: Array.from(new Set([...pendingImages, ...images])),
          indexes: [index], hiddenImageIndexes: [],
        }
        current = block
        currentSignature = signature
        byStart.set(index, block)
        pendingImages = []
      } else {
        current!.indexes.push(index)
        // 题干写「上述资料」的题常自带本组共用材料图（如 90 题的种业图表、95 题的垃圾表），
        // 这类图与材料卡图片完全一致，不能当成「下一组材料错挂」转发，否则下一组会出现
        // 上一组材料图被前置、材料与图表串题。只有不属于当前组的图才暂存到下一组。
        const groupImages = [...current!.images, ...extractImagesFromHtml(current!.materialHtml)]
        const strayImages = images.filter((src) => !groupImages.includes(src))
        const atGroupEnd = current!.indexes.length >= MATERIAL_GROUP_SIZE
        if (dependsOnPrevious && atGroupEnd && strayImages.length > 0 && strayImages.length <= 2) {
          current!.hiddenImageIndexes.push(index)
          pendingImages = strayImages
        }
      }
    })
    return byStart
  }, [pool])
  const [answers, setAnswers] = useState<Record<string, string>>(() => sessionIdsValid ? initialSession!.answers : {})
  const [textAnswers, setTextAnswers] = useState<Record<string, string>>(() => sessionIdsValid ? initialSession!.textAnswers : {})
  const [marks, setMarks] = useState<Record<string, boolean>>(() => sessionIdsValid ? initialSession!.marks : {})
  const [bookmarks, setBookmarks] = useState<Record<string, boolean>>(() => sessionIdsValid ? initialSession!.bookmarks : {})
  const [activeIndex, setActiveIndex] = useState(() => sessionIdsValid ? Math.min(initialSession!.activeIndex, Math.max(0, effectiveQuestions.length - 1)) : 0)
  const [elapsed, setElapsed] = useState(() => sessionIdsValid ? initialSession!.elapsed : 0)
  const [paused, setPaused] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [groupMenu, setGroupMenu] = useState<string | null>(null)
  /** 资料分析材料面板折叠状态：按材料组 key 独立记忆 */
  const [collapsedMaterials, setCollapsedMaterials] = useState<Set<string>>(() => new Set())
  /** 资料分析左右分栏宽度：按材料组 key 独立记忆，值为左栏百分比 */
  const [materialWidths, setMaterialWidths] = useState<Record<string, number>>({})
  const resizeRef = useRef<{ key: string; startX: number; moved: boolean } | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [confirmSubmit, setConfirmSubmit] = useState(false)
  const [confirmExit, setConfirmExit] = useState(false)
  const [reportOpen, setReportOpen] = useState(false)
  const [results, setResults] = useState<ExamResult[]>([])
  const [saving, setSaving] = useState(false)
  const [sketchId, setSketchId] = useState<string | null>(null)
  const [sketchEditing, setSketchEditing] = useState(false)
  const [fontIndex, setFontIndexState] = useState(readFontIndex)
  const [dark, setDark] = useState(() => readTheme() === 'dark')
  const scrollRef = useRef<HTMLDivElement>(null)
  // 同套卷的历史刷题记录，用于交卷详情的得分对比统计
  const { items: allRecords } = useCollection('practiceRecords')

  useEffect(() => {
    if (reportOpen || paused) return
    const timer = window.setInterval(() => setElapsed((value) => value + 1), 1000)
    return () => window.clearInterval(timer)
  }, [reportOpen, paused])

  // 作答进度写入 sessionStorage：刷新页面后可从同一题继续，不受云同步影响
  useEffect(() => {
    if (!sessionKey || reportOpen) return
    const session: PaperSession = {
      paperKey: sessionKey,
      ids: pool.map((item) => item.id),
      answers,
      textAnswers,
      marks,
      bookmarks,
      activeIndex,
      elapsed,
      savedAt: Date.now(),
    }
    try {
      window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(session))
    } catch {
      // 隐私模式或配额不足时静默降级为不保存
    }
  }, [sessionKey, reportOpen, pool, answers, textAnswers, marks, bookmarks, activeIndex, elapsed])

  const clearSession = () => {
    try { window.sessionStorage.removeItem(SESSION_KEY) } catch { /* 忽略 */ }
  }

  useEffect(() => {
    setFontIndex(readFontIndex())
    const onTheme = () => setDark(readTheme() === 'dark')
    window.addEventListener(THEME_CHANGE_EVENT, onTheme)
    return () => window.removeEventListener(THEME_CHANGE_EVENT, onTheme)
  }, [])

  const answerFor = (item: QuizQuestion) => {
    const letters = answers[item.id]
    if (letters) return letters
    const text = (textAnswers[item.id] ?? '').trim()
    return text
  }
  const answeredCount = pool.filter((item) => Boolean(answerFor(item))).length
  const markedCount = pool.filter((item) => marks[item.id]).length

  const visibleOptions = useMemo(() => (item: QuizQuestion) => (item.options ?? [])
    .map((text, i) => ({ text: sanitizeOptionText(text), letter: String.fromCharCode(65 + i) }))
    .filter((option) => option.text.trim()), [])

  const choose = (item: QuizQuestion, letter: string) => {
    setAnswers((prev) => ({ ...prev, [item.id]: prev[item.id] === letter ? '' : letter }))
  }
  const toggleMark = (item: QuizQuestion) => setMarks((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
  const toggleBookmark = (item: QuizQuestion) => setBookmarks((prev) => ({ ...prev, [item.id]: !prev[item.id] }))

  /** 资料分析分栏拖拽：手柄水平移动时左右两栏按剩余宽度联动缩放 */
  const beginMaterialResize = (event: ReactPointerEvent<HTMLButtonElement>, key: string) => {
    if (collapsedMaterials.has(key)) return
    resizeRef.current = { key, startX: event.clientX, moved: false }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const moveMaterialResize = (event: ReactPointerEvent<HTMLButtonElement>, key: string) => {
    const drag = resizeRef.current
    if (!drag || drag.key !== key) return
    if (Math.abs(event.clientX - drag.startX) > 3) drag.moved = true
    if (!drag.moved) return
    const group = event.currentTarget.closest('.pe-material-group') as HTMLElement | null
    if (!group) return
    const rect = group.getBoundingClientRect()
    if (!rect.width) return
    const percent = ((event.clientX - rect.left) / rect.width) * 100
    setMaterialWidths((prev) => ({
      ...prev,
      [key]: Math.min(MAX_MATERIAL_WIDTH, Math.max(MIN_MATERIAL_WIDTH, percent)),
    }))
  }
  const endMaterialResize = (event: ReactPointerEvent<HTMLButtonElement>, key: string) => {
    const drag = resizeRef.current
    if (!drag || drag.key !== key) return
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    // 保留 moved 标记至 click，避免拖拽结束时误触发折叠
  }
  const cancelMaterialResize = () => { resizeRef.current = null }
  const handleMaterialCollapseClick = (key: string) => {
    if (resizeRef.current?.moved) { resizeRef.current = null; return }
    resizeRef.current = null
    setCollapsedMaterials((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const jumpTo = (index: number) => {
    setActiveIndex(index)
    setSheetOpen(false)
    setGroupMenu(null)
    window.requestAnimationFrame(() => {
      document.getElementById(`paper-practice-q-${index}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }

  /**
   * 题内材料片段（片段阅读/定义判断等）：material 字段存在但非资料分析时，
   * 材料必须显示在题干上方。题库后台有独立 renderMaterial，刷题页此前只渲染 stem，
   * 导致这类题的材料在前台丢失（如 2027 国考 51/52 片段阅读）。
   * 资料分析题的材料走左侧分栏（renderMaterialGroup），不在此重复渲染。
   */
  const renderInlineMaterial = (item: QuizQuestion) => {
    const { material } = questionParts(item)
    if (!material && !item.materialHtml) return null
    if (item.type === '资料分析') return null
    if (item.materialHtml) {
      return (
        <div
          className="pe-q-material bank-item-material-rich"
          dangerouslySetInnerHTML={{ __html: richHtmlForPreview(item.materialHtml) }}
        />
      )
    }
    return (
      <div className="pe-q-material bank-item-material">
        {formatMaterialText(material).split('\n').filter(Boolean).map((paragraph, i) => (
          <p key={i}>{paragraph}</p>
        ))}
      </div>
    )
  }

  /** 单题卡片：普通题和资料分析题组共用，保证作答/标记/草稿行为一致 */
  const renderQuestionCard = (item: QuizQuestion, index: number, grouped = false, hideImages = false, groupImages: string[] = []) => {
    const options = visibleOptions(item)
    const chosen = answerFor(item)
    const { stem } = questionParts(item)
    const images = questionImages(item, groupImages)
    return (
      <article id={`paper-practice-q-${index}`} className={`pe-question${activeIndex === index ? ' active' : ''}${grouped ? ' pe-group-question' : ''}`}>
        <div className="pe-q-head">
          <span className="pe-q-no">{questionNo(item, index)}.</span>
          <span className="chip chip-primary">{questionCategory(item.answer)}</span>
          <span className="pe-q-tools">
            <button className={marks[item.id] ? 'on' : ''} onClick={() => toggleMark(item)} title="标记本题"><Icon name="flag" size={16} /></button>
            <button className={sketchId === item.id ? 'on' : ''} onClick={() => { setSketchId(item.id); setSketchEditing(true) }} title="在题目上写草稿"><Icon name="edit" size={16} /></button>
            <button className={bookmarks[item.id] ? 'on' : ''} onClick={() => toggleBookmark(item)} title="收藏本题"><Icon name="star" size={16} /></button>
          </span>
        </div>
        {!grouped && renderInlineMaterial(item)}
        <QuestionStem text={stem} answer={item.answer} images={hideImages ? [] : images} altPrefix="题目图片" className="pe-q-text" />
        {options.length > 0 ? (
          <div className="pe-options">
            {options.map((option) => (
              <button key={option.letter} className={`pe-option${chosen === option.letter ? ' selected' : ''}`} onClick={() => choose(item, option.letter)}>
                <span className="pe-option-key">{option.letter}</span><span>{option.text}</span>
              </button>
            ))}
          </div>
        ) : (
          <div className="form-field" style={{ marginTop: 16 }}>
            <label className="form-label">输入你的答案</label>
            <input className="input" value={textAnswers[item.id] ?? ''} onChange={(e) => setTextAnswers((prev) => ({ ...prev, [item.id]: e.target.value }))} placeholder="输入答案，交卷后统一判分" />
          </div>
        )}
        {marks[item.id] && <div className="pe-q-foot"><span className="pe-foot-mark"><Icon name="flag" size={13} /> 已标记</span></div>}
        {sketchId === item.id && (
          <QuestionSketch questionId={item.id} active={sketchEditing} onExit={() => setSketchEditing(false)} cardPrefix="paper-practice-q-" />
        )}
      </article>
    )
  }

  /** 资料分析题组：左材料 | 可拖拽竖向手柄 | 右题号 tab + 多题干；两栏等高，各自内部滚动 */
  const renderMaterialGroup = (block: MaterialBlock) => {
    const collapsed = collapsedMaterials.has(block.key)
    const width = materialWidths[block.key] ?? DEFAULT_MATERIAL_WIDTH
    return (
      <section
        className={`pe-material-group${collapsed ? ' material-collapsed' : ''}`}
        data-material-group={block.key}
        style={{ '--pe-material-width': `${width}%` } as CSSProperties}
      >
        <aside className="pe-material-pane">
          <span className="pe-material-label">材料</span>
          {block.materialHtml ? (
            <div className="pe-material-rich bank-item-material-rich" dangerouslySetInnerHTML={{ __html: richHtmlForPreview(block.materialHtml) }} />
          ) : (
            <div className="pe-material-text">
              {formatMaterialText(block.material).split('\n').filter(Boolean).map((paragraph, i) => (
                <p key={i}>{paragraph}</p>
              ))}
            </div>
          )}
          {block.images.length > 0 && (
            <QuestionImages images={block.images} altPrefix="材料图片" className="pe-material-images" />
          )}
        </aside>
        <div className="pe-material-splitter">
          <button
            className="pe-material-collapse-btn"
            onPointerDown={(event) => beginMaterialResize(event, block.key)}
            onPointerMove={(event) => moveMaterialResize(event, block.key)}
            onPointerUp={(event) => endMaterialResize(event, block.key)}
            onPointerCancel={cancelMaterialResize}
            onClick={() => handleMaterialCollapseClick(block.key)}
            aria-label={collapsed ? '展开材料' : '拖动调节宽度，点击收起材料'}
            title={collapsed ? '展开材料' : '拖动调节宽度，点击收起材料'}
          >
            <span className="pe-collapse-grip" aria-hidden="true" />
          </button>
        </div>
        <div className="pe-questions-pane">
          <div className="pe-group-tabs">
            <div className="pe-group-tab-list">
              {block.indexes.map((index) => (
                <button
                  key={pool[index].id}
                  className={`pe-group-tab${activeIndex === index ? ' active' : ''}${answerFor(pool[index]) ? ' answered' : ''}`}
                  onClick={() => jumpTo(index)}
                  title={`第 ${questionNo(pool[index], index)} 题`}
                >
                  {questionNo(pool[index], index)}题
                </button>
              ))}
            </div>
            <button
              className={`pe-group-tab-more${groupMenu === block.key ? ' open' : ''}`}
              onClick={() => setGroupMenu((value) => value === block.key ? null : block.key)}
              aria-label="展开题号"
              aria-expanded={groupMenu === block.key}
            >
              <Icon name="chevron" size={14} />
            </button>
            {groupMenu === block.key && (
              <div className="pe-group-tab-dropdown">
                {block.indexes.map((index) => (
                  <button key={pool[index].id} onClick={() => jumpTo(index)}>{questionNo(pool[index], index)}题</button>
                ))}
              </div>
            )}
          </div>
          <div className="pe-group-questions">
            {block.indexes.map((index) => {
              const own = pool[index].images ?? []
              // 组首题图片已在左侧材料卡展示；与材料图完全相同的图属于共用材料；
              // 题库把下一组材料错挂到本题时（hiddenImageIndexes），图片改到下一组材料卡。
              // 其余题自带图（如折线选项图）照常在题干卡显示。
              const sharedImages = own.length === 0
                || block.indexes[0] === index
                || block.hiddenImageIndexes.includes(index)
                || (block.images.length > 0 && own.length === block.images.length
                  && own.every((src, i) => src === block.images[i]))
              return renderQuestionCard(pool[index], index, true, sharedImages, [
                ...block.images,
                ...extractImagesFromHtml(block.materialHtml),
              ])
            })}
          </div>
        </div>
      </section>
    )
  }

  const submitExam = async () => {
    setConfirmSubmit(false)
    if (saving) return
    setSaving(true)
    try {
      const built = pool.map((item) => {
        const chosen = (answerFor(item) || '').toUpperCase()
        const correct = Boolean(chosen) && normalize(chosen) === normalize(item.answer)
        return { id: item.id, title: item.title, chosen, answer: item.answer, correct, marked: Boolean(marks[item.id]) }
      })
      await onFinish(built, elapsed)
      clearSession()
      setResults(built)
      setReportOpen(true)
      setPaused(true)
      setSheetOpen(false)
    } finally {
      setSaving(false)
    }
  }

  const download = () => {
    const source = reportOpen ? results : pool.map((item) => ({
      id: item.id, title: item.title, chosen: answerFor(item), answer: item.answer,
      correct: false, marked: Boolean(marks[item.id]),
    }))
    const lines = [`# ${title} · 练习报告`, '', `- 题量：${source.length}`, `- 用时：${formatClock(elapsed)}`, '- 导出时间：' + new Date().toLocaleString('zh-CN'), '']
    source.forEach((result, index) => {
      const item = pool[index]
      lines.push(`### ${index + 1}. ${formatQuestionText(result.title)}`)
      lines.push('', ...(item?.options ?? []).map((text, i) => `${String.fromCharCode(65 + i)}. ${sanitizeOptionText(text)}`))
      lines.push('', `你的答案：${result.chosen || '未作答'}`, `正确答案：${result.answer || '—'}`, result.correct ? '结果：正确' : '结果：错误或未答', '')
    })
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${title}-${Date.now()}.md`
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const examClass = `practice-exam${dark ? ' practice-dark' : ''}`

  // 顶栏显示纯卷名（粉笔风），导出/记录仍用完整 title（含「在线练习（…）」外壳）
  const displayTitle = title.startsWith('在线练习（') && title.endsWith('）')
    ? title.slice('在线练习（'.length, -1)
    : title

  // 粉笔风顶栏：内容与题卡同宽（1180px 居中），左侧倒计时、中间卷名、右侧工具组
  const topbar = (
    <header className="pe-topbar" data-paper-title={title}>
      <div className="pe-topbar-inner">
        <button className="pe-icon" onClick={() => setConfirmExit(true)} title="退出练习" aria-label="退出练习"><Icon name="back" size={18} /></button>
        <div className="pe-timer">
          <Icon name="clock" size={14} />
          <span>{formatClock(elapsed)}</span>
          {!reportOpen && (
            <button onClick={() => setPaused((value) => !value)} title={paused ? '继续计时' : '暂停计时'} aria-label={paused ? '继续计时' : '暂停计时'}>
              <Icon name={paused ? 'play' : 'pause'} size={14} />
            </button>
          )}
        </div>
        <div className="pe-title" title={displayTitle}>{displayTitle}</div>
        <div className="pe-actions">
          <button className="pe-icon pe-icon-label" onClick={() => setSettingsOpen((value) => !value)} title="设置" aria-label="设置"><Icon name="settings" size={17} /><span>设置</span></button>
          <button className="pe-icon pe-icon-label" onClick={download} title="下载练习题" aria-label="下载练习题"><Icon name="download" size={17} /><span>下载</span></button>
          {!reportOpen && (
            <button className="pe-submit" onClick={() => setConfirmSubmit(true)} disabled={saving}>
              <Icon name="check" size={14} /> {saving ? '交卷中…' : '交卷'}
            </button>
          )}
        </div>
      </div>
      {settingsOpen && (
        <div className="pe-settings">
          <div className="pe-settings-title">练习设置</div>
          <div className="pe-settings-row">
            <span>字号</span>
            <div className="segmented">
              {FONT_SIZES.map((font, index) => (
                <button key={font.key} className={fontIndex === index ? 'active' : ''} onClick={() => { setFontIndex(index); setFontIndexState(index) }}>{font.label}</button>
              ))}
            </div>
          </div>
          <div className="pe-settings-row">
            <span>夜间模式</span>
            <button className={`btn btn-sm${dark ? ' btn-primary' : ''}`} onClick={() => {
              const next: ThemeKey = dark ? 'light' : 'dark'
              setTheme(next); setDark(next === 'dark')
            }}>{dark ? '已开启' : '已关闭'}</button>
          </div>
          <div className="pe-settings-hint">字号与主题设置会同步到工作台设置</div>
        </div>
      )}
    </header>
  )

  const dialogs = (
    <>
      {confirmSubmit && (
        <ConfirmDialog
          message={`确认交卷吗？已作答 ${answeredCount} 题，未作答 ${pool.length - answeredCount} 题。答错的题将自动加入错题库。`}
          onConfirm={() => void submitExam()} onCancel={() => setConfirmSubmit(false)} danger={false}
        />
      )}
      {confirmExit && (
        <ConfirmDialog
          message="本轮作答已自动保存，重新打开同一套卷可继续作答。确认退出练习吗？"
          onConfirm={onExit}
          onCancel={() => setConfirmExit(false)}
        />
      )}
    </>
  )

  if (reportOpen) {
    const correctCount = results.filter((result) => result.correct).length
    const wrongCount = results.filter((result) => result.chosen && !result.correct).length
    const skippedCount = results.length - correctCount - wrongCount
    const accuracy = results.length ? Math.round((correctCount / results.length) * 100) : 0
    const modules = Array.from(new Set(pool.map((item) => item.type || '综合')))
    const moduleStats = modules.map((name) => {
      const indexes = pool.map((item, index) => (item.type || '综合') === name ? index : -1).filter((index) => index >= 0)
      const correct = indexes.filter((index) => results[index]?.correct).length
      const wrong = indexes.filter((index) => results[index]?.chosen && !results[index]?.correct).length
      // 模块用时按答题数分摊总用时（逐题用时不单独记录）
      const seconds = results.length ? Math.round(elapsed * indexes.length / results.length) : 0
      return { name, total: indexes.length, correct, wrong, skipped: indexes.length - correct - wrong, seconds }
    })
    // 得分统计：过滤同套卷历史（本次已由 onFinish 写入，按 finishedAt 排除最新一条避免重复计入）
    const history = allRecords
      .filter((record) => (sessionKey ? record.paperId === sessionKey : record.paperTitle === title))
      .sort((a, b) => b.finishedAt - a.finishedAt)
      .slice(1)
    const reportStats = computePaperReportStats(
      history, correctCount, results.length, accuracy,
      moduleStats.map((module) => ({ name: module.name, total: module.total, correct: module.correct })),
      { title },
    )
    const reviewText = composePaperReview({
      accuracy, elapsed, total: results.length,
      modules: moduleStats.map((module) => ({ name: module.name, total: module.total, correct: module.correct })),
    })
    return (
      <div className={examClass}>
        {topbar}
        <div className="pe-scroll pe-report-scroll">
          <div className="pe-report">
            <div className="pr-top-cards">
              <section className="pr-section pr-score-section pr-top-card">
                <div className="pr-section-head">
                  <h2><span className="pr-section-icon">▦</span>得分数据</h2>
                  <span className="pr-difficulty">难度 {reportStats.difficulty.toFixed(1)}</span>
                </div>
                <div className="pr-score-main">
                  <div className="pr-score-cell">
                    <div className="pr-score-value blue">{reportStats.myScore}<span>/100</span></div>
                    <div className="pr-score-label">我的得分</div>
                  </div>
                  <div className="pr-score-cell">
                    <div className="pr-score-value">{formatClock(elapsed)}</div>
                    <div className="pr-score-label">总用时</div>
                  </div>
                </div>
                <div className="pr-score-sub">
                  <div className="pr-score-mini"><b>{reportStats.highScore}</b><span>最高分</span></div>
                  <div className="pr-score-mini"><b>{reportStats.averageScore}</b><span>平均分</span></div>
                  <div className="pr-score-mini"><b>{reportStats.beatPercent}%</b><span>已击败考生</span></div>
                </div>
                <div className="pr-score-profile">赋分口径：{reportStats.scoringProfile} · 机构估分非官方分值</div>
              </section>
              <section className="pr-section pr-review-section pr-top-card">
                <div className="pr-section-head"><h2><span className="pr-section-icon">▤</span>卷面点评</h2></div>
                <p className="pr-review-text">{reviewText}</p>
              </section>
            </div>
            <section className="pr-section">
              <div className="pr-section-head"><h2><span className="pr-section-icon">▤</span>考试情况</h2></div>
              <div className="pr-module-row">
                <span className="pr-module-icon pr-module-main">卷</span>
                <b className="pr-module-name">行测</b>
                <div className="pr-module-stats">
                  <span>共计 <b>{results.length}</b>题</span>
                  <span>答对 <b className="blue">{correctCount}</b>题</span>
                  <span>答错 <b className="red">{wrongCount}</b>题</span>
                  <span>未答 <b>{skippedCount}</b>题</span>
                  <span>用时 <b>{formatClock(elapsed)}</b></span>
                </div>
              </div>
              {moduleStats.map((module) => (
                <div className="pr-module-row" key={module.name}>
                  <span className="pr-module-icon pr-module-sub">✓</span>
                  <b className="pr-module-name">{getModuleGuide(module.name)?.label ?? module.name}</b>
                  <div className="pr-module-stats">
                    <span>总题数 <b>{module.total}</b>题</span>
                    <span>答对 <b className="blue">{module.correct}</b>道</span>
                    <span>正确率 <b>{module.total ? Math.round((module.correct / module.total) * 100) : 0}%</b></span>
                    <span>用时 <b>{formatClock(module.seconds)}</b></span>
                  </div>
                </div>
              ))}
            </section>
            <div className="pr-list">
              {results.map((result, index) => {
                const item = pool[index]
                const options = (item?.options ?? []).map((text, i) => ({ text: sanitizeOptionText(text), letter: String.fromCharCode(65 + i) })).filter((o) => o.text.trim())
                const answer = (result.answer || '').toUpperCase()
                const chosen = result.chosen.toUpperCase()
                const showGuide = index === 0 || (item?.type || '') !== (pool[index - 1]?.type || '')
                return (
                  <Fragment key={result.id}>
                  {showGuide && <ModuleGuideBanner module={item?.type || ''} count={moduleCountMap.get(item?.type || '') ?? 0} />}
                  <article id={`paper-pr-q-${index}`} className={`pr-question ${result.correct ? 'ok' : 'bad'}`}>
                    <div className="pr-q-head">
                      <span className="pr-q-index">{item ? questionNo(item, index) : index + 1}.</span>
                      <span className="pr-q-type">{questionCategory(result.answer)}</span>
                      <span className="pe-q-tools">
                        <button className={marks[result.id] ? 'on' : ''} onClick={() => item && toggleMark(item)} title="标记本题"><Icon name="flag" size={16} /></button>
                        <button className={sketchId === result.id ? 'on' : ''} onClick={() => { setSketchId(result.id); setSketchEditing(true) }} title="在题目上写草稿"><Icon name="edit" size={16} /></button>
                        <button className={bookmarks[result.id] ? 'on' : ''} onClick={() => item && toggleBookmark(item)} title="收藏本题"><Icon name="star" size={16} /></button>
                      </span>
                    </div>
                    <QuestionStem text={result.title} answer={result.answer} images={item ? questionImages(item) : []} altPrefix="题目图片" className="pr-q-text" />
                    {options.length > 0 && (
                      <div className="pe-options">
                        {options.map((option) => (
                          <div key={option.letter} className={`pe-option pr-option${answer === option.letter ? ` correct${result.correct ? ' hit' : ''}` : ''}${chosen === option.letter && !result.correct ? ' wrong' : ''}`}>
                            <span className="pe-option-key">{option.letter}</span><span>{option.text}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="pr-q-foot">
                      <span className="pr-answer-line">
                        我的答案：<b className={result.correct ? 'ans-ok' : 'ans-bad'}>{chosen || '未作答'}</b>
                        <span className="pr-answer-sep">·</span>
                        正确答案：<b className="ans-ok">{answer || '—'}</b>
                      </span>
                      {result.marked && <span className="pe-foot-mark">已标记</span>}
                    </div>
                    {item?.analysis && <div className="pr-analysis">解析：{formatQuestionText(item.analysis)}</div>}
                    {sketchId === result.id && (
                      <QuestionSketch questionId={result.id} active={sketchEditing} onExit={() => setSketchEditing(false)} cardPrefix="paper-pr-q-" />
                    )}
                  </article>
                  </Fragment>
                )
              })}
            </div>
            <div className="pr-bottom-actions">
              <button className="btn" onClick={onExit}><Icon name="back" size={15} /> 返回套卷列表</button>
            </div>
          </div>
        </div>
        {dialogs}
      </div>
    )
  }

  return (
    <div className={examClass}>
      {topbar}
      {paused && (
        <div className="pe-pause-overlay" role="dialog" aria-label="作答已暂停">
          <div className="pe-pause-card">
            <div className="pe-pause-badge" aria-hidden="true">
              <Icon name="sparkle" size={15} className="pe-pause-spark left" />
              <span className="pe-pause-icon"><Icon name="pause" size={30} /></span>
              <Icon name="sparkle" size={13} className="pe-pause-spark right" />
            </div>
            <div className="pe-pause-text">作答已暂停</div>
            <button type="button" className="pe-pause-resume" onClick={() => setPaused(false)}>继续作答</button>
          </div>
        </div>
      )}
      <div className="pe-scroll" ref={scrollRef}>
        {(() => {
          // 按题号顺序遍历，只在资料分析同材料题组处切成分栏，不改变任何题目的先后顺序
          const nodes: ReactNode[] = []
          let index = 0
          while (index < pool.length) {
            const item = pool[index]
            const block = materialBlocks.get(index)
            // 模块切换处插入作答说明横幅（与题库管理套卷显示一致）
            const showGuide = index === 0 || (item.type || '') !== (pool[index - 1]?.type || '')
            if (showGuide) {
              nodes.push(
                <ModuleGuideBanner
                  key={`guide-${item.type}-${index}`}
                  module={item.type || ''}
                  count={moduleCountMap.get(item.type || '') ?? 0}
                />,
              )
            }
            if (block) {
              // 单题材料组同样走分栏渲染，避免被校对拆散的末题退化成脱离材料的普通卡片
              nodes.push(<Fragment key={`material-${block.key}-${index}`}>{renderMaterialGroup(block)}</Fragment>)
              index = block.indexes[block.indexes.length - 1] + 1
              continue
            }
            nodes.push(<Fragment key={item.id}>{renderQuestionCard(item, index)}</Fragment>)
            index += 1
          }
          return nodes
        })()}
        <div className="pe-bottom-space" />
      </div>
      <div className={`pe-sheet${sheetOpen ? ' open' : ''}`}>
        <button className="pe-sheet-tab" onClick={() => setSheetOpen((value) => !value)} aria-expanded={sheetOpen}>
          <span className="pe-sheet-tab-label">答题卡</span><b>{pool[activeIndex] ? questionNo(pool[activeIndex], activeIndex) : 0}/{pool.length}</b>
          <span className="pe-sheet-tab-handle"><Icon name="chevron" size={14} /></span>
        </button>
        {sheetOpen && (
          <div className="pe-sheet-body">
            {sheetGroups.map((group) => (
              <div className="pe-sheet-group" key={`${group.module}-${group.indexes[0]}`}>
                <div className="pe-sheet-group-title">
                  {getModuleGuide(group.module)?.label ?? group.module}
                  <span>{group.indexes.length} 题</span>
                </div>
                <div className="pe-sheet-grid">
                  {group.indexes.map((index) => {
                    const item = pool[index]
                    return (
                      <button key={item.id} className={`pe-sheet-num${index === activeIndex ? ' current' : ''}${answerFor(item) ? ' answered' : ''}${marks[item.id] ? ' marked' : ''}`} onClick={() => jumpTo(index)} title={`第 ${questionNo(item, index)} 题`}>{questionNo(item, index)}</button>
                    )
                  })}
                </div>
              </div>
            ))}
            <div className="pe-sheet-legend">
              <span><i className="legend-answered" /> 已作答 {answeredCount}</span>
              <span><i className="legend-empty" /> 未作答 {pool.length - answeredCount}</span>
              <span><i className="legend-marked" /> 标记 {markedCount}</span>
            </div>
          </div>
        )}
      </div>
      {dialogs}
    </div>
  )
}

export type { ExamResult }

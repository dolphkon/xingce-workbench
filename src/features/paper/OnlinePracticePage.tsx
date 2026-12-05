import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Icon } from '../../components/ui'
import { useCollection } from '../../lib/hooks'
import { bankSetToPaper, groupBankIntoSets, rebuildPublishedPapers } from '../../lib/bankSets'
import { put, readCachedAll } from '../../lib/db'
import { dateKey, formatClock, uid } from '../../lib/utils'
import type { BankQuestion, Mistake, Paper, PracticeRecord } from '../../types'
import PaperExamRunner, { type ExamResult } from './PaperExamRunner'

type TypeTab = 'yy' | 'pd' | 'sl' | 'zl'
type ExamOption = '全部' | '国考' | '省考' | '事业单位'
type YearOption = '全部' | '2026' | '2025' | '2024' | '2023' | '2022'
type ProvinceOption = '全部' | '北京' | '广东' | '江苏' | '浙江' | '山东' | '四川'
type FilterKind = 'exam' | 'year' | 'province'

interface TypeItem {
  name: string
  /** 近5年真题目录题量（展示用，筛选按系数折算） */
  count: number
  /** 部分题型用文字说明代替题量 */
  note?: string
}
interface TypeGroup {
  key: TypeTab
  label: string
  color: string
  subtitle: string
  types: TypeItem[]
}

const TOP_ACTIONS = [
  { label: '智能组卷', desc: '按模块自由组卷', icon: 'sparkle', tone: 'blue' },
  { label: '时政快学', desc: '每日热点速记', icon: 'chart', tone: 'teal' },
  { label: '百日刷题', desc: '百日打卡计划', icon: 'calendar', tone: 'orange' },
  { label: '速算练习', desc: '估算技巧训练', icon: 'bolt', tone: 'violet' },
  { label: '高频成语', desc: '易错成语速记', icon: 'book', tone: 'blue' },
] as const

/** 近5年题型目录：与确认设计稿一致，题量为目录口径，不等同本地题库题量 */
const TYPE_GROUPS: TypeGroup[] = [
  {
    key: 'yy', label: '言语理解', color: '#1c7cff', subtitle: '逻辑填空 · 片段阅读',
    types: [
      { name: '逻辑填空', count: 1284 }, { name: '中心理解', count: 968 },
      { name: '标题拟定', count: 412 }, { name: '下文推断', count: 356 },
      { name: '语句排序', count: 528 }, { name: '语句填入', count: 476 },
    ],
  },
  {
    key: 'pd', label: '判断推理', color: '#0fb69c', subtitle: '图形 · 定义 · 类比',
    types: [
      { name: '图形推理', count: 892 }, { name: '定义判断', count: 764 },
      { name: '类比推理', count: 703 }, { name: '逻辑判断', count: 0, note: '形式逻辑 · 论证逻辑' },
      { name: '一拖五', count: 186 },
    ],
  },
  {
    key: 'sl', label: '数量关系', color: '#ff9a1f', subtitle: '数学运算 · 专项突破',
    types: [
      { name: '和差倍比问题', count: 328 }, { name: '工程问题', count: 276 },
      { name: '数列问题', count: 214 }, { name: '容斥问题', count: 168 },
      { name: '年龄问题', count: 142 }, { name: '经济利润问题', count: 305 },
      { name: '排列组合问题', count: 261 }, { name: '概率问题', count: 233 },
    ],
  },
  {
    key: 'zl', label: '资料分析', color: '#7664e8', subtitle: '增长 · 比重 · 平均数',
    types: [
      { name: '现期', count: 342 }, { name: '基期', count: 288 },
      { name: '增长量', count: 376 }, { name: '增长率', count: 421 },
      { name: '比重', count: 398 }, { name: '倍数', count: 216 },
      { name: '平均数', count: 254 },
    ],
  },
]

const EXAM_OPTIONS: ExamOption[] = ['全部', '国考', '省考', '事业单位']
const YEAR_OPTIONS: YearOption[] = ['全部', '2026', '2025', '2024', '2023', '2022']
const PROVINCE_OPTIONS: ProvinceOption[] = ['全部', '北京', '广东', '江苏', '浙江', '山东', '四川']
/** 三个筛选各配专属图标，默认同为「全部」时也能一眼区分，避免误以为无法选择 */
const FILTER_ICONS: Record<FilterKind, string> = { exam: 'book', year: 'calendar', province: 'target' }
const FILTER_LABELS: Record<FilterKind, string> = { exam: '考试', year: '年份', province: '省份' }
const EXAM_FACTOR: Record<ExamOption, number> = { '全部': 1, '国考': 0.82, '省考': 0.68, '事业单位': 0.45 }
const YEAR_FACTOR: Record<YearOption, number> = { '全部': 1, '2026': 0.24, '2025': 0.23, '2024': 0.21, '2023': 0.17, '2022': 0.15 }
const PROVINCE_FACTOR: Record<ProvinceOption, number> = {
  '全部': 1, '北京': 0.42, '广东': 0.48, '江苏': 0.4,
  '浙江': 0.38, '山东': 0.36, '四川': 0.34,
}

function countFor(item: TypeItem, exam: ExamOption, year: YearOption, province: ProvinceOption): number {
  return Math.max(3, Math.round(item.count * EXAM_FACTOR[exam] * YEAR_FACTOR[year] * PROVINCE_FACTOR[province]))
}

function rateOf(record: PracticeRecord): number {
  return record.total ? Math.round((record.correct / record.total) * 100) : 0
}

/** 在线刷题：五模块首页（快捷入口 / 专项题集 / 今日统计 / 近5年题型 / 刷题记录）。
 *  题库推送的套卷仍保留在「专项题集」面板内，点选即进入全屏答题，错题自动入库。 */
export default function OnlinePracticePage() {
  const navigate = useNavigate()
  const location = useLocation()
  const { items: papers, refresh: refreshPapers } = useCollection('papers')
  const { items: records, refresh: refreshRecords } = useCollection('practiceRecords')
  const { items: bank } = useCollection('bank')

  const [activePaper, setActivePaper] = useState<Paper | null>(null)
  const [historyPaperId, setHistoryPaperId] = useState<string | null>(null)
  const [activeType, setActiveType] = useState<TypeTab>('yy')
  const [exam, setExam] = useState<ExamOption>('全部')
  const [year, setYear] = useState<YearOption>('全部')
  const [province, setProvince] = useState<ProvinceOption>('全部')
  const [openMenu, setOpenMenu] = useState<FilterKind | null>(null)
  const [showAllTypes, setShowAllTypes] = useState(false)
  const [showAllRecords, setShowAllRecords] = useState(false)
  const [showRealExams, setShowRealExams] = useState(false)
  const [toast, setToast] = useState('')

  const toastTimer = useRef<number | null>(null)
  const filterRef = useRef<HTMLDivElement | null>(null)
  const typePanelRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    return () => {
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current)
    }
  }, [])

  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      if (filterRef.current && !filterRef.current.contains(event.target as Node)) setOpenMenu(null)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpenMenu(null)
      setShowAllTypes(false)
      setShowAllRecords(false)
      setShowRealExams(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [])

  // 题库「开始刷题」跳来时自动进入对应套卷；按 state 引用只消费一次，
  // 避免退出时 refreshPapers 让 effect 重跑把用户拉回答题界面。
  const autoStart = (location.state as { activePaperId?: string; autoStart?: boolean } | null)?.autoStart === true
  const activePaperId = (location.state as { activePaperId?: string } | null)?.activePaperId ?? null
  const autoStartConsumedRef = useRef<unknown>(null)

  useEffect(() => {
    void rebuildPublishedPapers().then(() => {
      refreshPapers()
      refreshRecords()
    })
  }, [refreshPapers, refreshRecords])

  useEffect(() => {
    if (!autoStart || !activePaperId || papers.length === 0) return
    if (autoStartConsumedRef.current === location.state) return
    const paper = papers.find((p) => p.id === activePaperId)
    if (paper) {
      autoStartConsumedRef.current = location.state
      setActivePaper(paper)
    }
  }, [autoStart, activePaperId, papers, location.state])

  const sortedRecords = useMemo(
    () => [...records].sort((a, b) => b.finishedAt - a.finishedAt),
    [records],
  )
  const todayStart = useMemo(() => {
    const date = new Date()
    date.setHours(0, 0, 0, 0)
    return date.getTime()
  }, [])
  const todayRecords = useMemo(
    () => sortedRecords.filter((record) => record.finishedAt >= todayStart),
    [sortedRecords, todayStart],
  )
  const bankCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    bank.forEach((question) => {
      counts[question.module] = (counts[question.module] ?? 0) + 1
    })
    return counts
  }, [bank])

  // 历年真题：从题库按 source 聚合真题套卷（年份 + 公务员考试/真题特征），按年份新→旧排列
  const realExamSets = useMemo(() => {
    const sets = groupBankIntoSets(bank as BankQuestion[])
    return sets
      .filter((set) => /公务员录用考试|真题|历年|回忆版/.test(set.name))
      .sort((a, b) => {
        const ya = Number((a.name.match(/20\d{2}/) ?? [])[0] ?? 0)
        const yb = Number((b.name.match(/20\d{2}/) ?? [])[0] ?? 0)
        return yb - ya || a.name.localeCompare(b.name, 'zh')
      })
  }, [bank])

  /** 从历年真题套卷构造临时 Paper 直接进入刷题（不写库，退出即返回首页） */
  const startRealExam = (setId: string) => {
    const set = realExamSets.find((item) => item.id === setId)
    if (!set) return
    setShowRealExams(false)
    setActivePaper(bankSetToPaper(set))
  }
  const streak = useMemo(() => {
    let days = 0
    const activeDays = new Set(sortedRecords.map((record) => dateKey(new Date(record.finishedAt))))
    for (let i = 0; i < 365; i += 1) {
      const date = new Date(todayStart)
      date.setDate(date.getDate() - i)
      if (!activeDays.has(dateKey(date))) break
      days += 1
    }
    return days
  }, [sortedRecords, todayStart])
  const weekData = useMemo(() => {
    const labels = ['日', '一', '二', '三', '四', '五', '六']
    return Array.from({ length: 7 }, (_, index) => {
      const date = new Date(todayStart)
      date.setDate(date.getDate() - (6 - index))
      const key = dateKey(date)
      const total = sortedRecords
        .filter((record) => dateKey(new Date(record.finishedAt)) === key)
        .reduce((sum, record) => sum + record.total, 0)
      return { key, label: index === 6 ? '今' : labels[date.getDay()], total }
    })
  }, [sortedRecords, todayStart])

  const todayTotal = todayRecords.reduce((sum, record) => sum + record.total, 0)
  const todayCorrect = todayRecords.reduce((sum, record) => sum + record.correct, 0)
  const todayAccuracy = todayTotal ? Math.round((todayCorrect / todayTotal) * 100) : 0
  const todayMinutes = Math.round(todayRecords.reduce((sum, record) => sum + record.elapsed, 0) / 60)
  const allTotal = sortedRecords.reduce((sum, record) => sum + record.total, 0)
  const weekTotal = weekData.reduce((sum, day) => sum + day.total, 0)
  const maxDay = Math.max(1, ...weekData.map((day) => day.total))
  const filterParts = [exam, year, province].filter((value) => value !== '全部')
  const activeGroup = TYPE_GROUPS.find((group) => group.key === activeType) ?? TYPE_GROUPS[0]

  const showToast = (message: string) => {
    setToast(message)
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 1600)
  }

  const chooseExam = (value: ExamOption) => {
    setExam(value)
    setOpenMenu(null)
    // 国考为全国统一命题，省份维度自动回到「全部」
    if (value === '国考') setProvince('全部')
  }

  const chooseProvince = (value: ProvinceOption) => {
    setProvince(value)
    setOpenMenu(null)
    // 选定具体省份即视为省考，避免「国考 + 某省」互斥组合把用户卡住
    if (value !== '全部' && exam === '国考') setExam('省考')
  }

  const jumpToType = (key: TypeTab) => {
    setActiveType(key)
    typePanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const finishExam = async (results: ExamResult[], elapsed: number) => {
    if (!activePaper) return
    const now = Date.now()
    // 答错的题自动进错题库：按题目 ID 去重，已有则累加复习次数
    const wrongResults = results.filter((result) => result.chosen && !result.correct)
    const cachedMistakes = new Map(readCachedAll('mistakes').map((item) => [item.id, item]))
    await Promise.all(wrongResults.map(async (result) => {
      const index = results.indexOf(result)
      const question = activePaper.questions[index]
      const found = cachedMistakes.get(question.id)
      const record: Mistake = found
        ? {
          ...found,
          userAnswer: result.chosen,
          reviewCount: found.reviewCount + 1,
          lastReviewedAt: now,
          updatedAt: now,
          source: found.source || `${activePaper.title}（在线试卷）`,
        }
        : {
          id: question.id,
          title: question.title,
          type: question.type || '其他',
          options: question.options,
          answer: question.answer,
          userAnswer: result.chosen,
          analysis: question.analysis || '',
          tags: ['在线试卷'],
          images: question.images ?? [],
          createdAt: now,
          updatedAt: now,
          lastReviewedAt: now,
          reviewCount: 1,
          correctCount: 0,
          source: `${activePaper.title}（在线试卷）`,
          subType: question.subType,
          point: question.point,
          reviewStatus: 'unmastered',
        }
      await put('mistakes', record)
    }))

    const correctCount = results.filter((result) => result.correct).length
    const wrongCount = wrongResults.length
    const skippedCount = results.length - correctCount - wrongCount
    const history: PracticeRecord = {
      id: uid(),
      paperId: activePaper.id,
      paperTitle: activePaper.title,
      startedAt: now - elapsed * 1000,
      finishedAt: now,
      elapsed,
      total: results.length,
      correct: correctCount,
      wrong: wrongCount,
      skipped: skippedCount,
      details: results.map((result) => ({
        questionId: result.id, title: result.title, chosen: result.chosen,
        answer: result.answer, correct: result.correct,
      })),
      createdAt: now,
      updatedAt: now,
    }
    await put('practiceRecords', history)
    refreshRecords()
  }

  const exitExam = () => {
    setActivePaper(null)
    refreshPapers()
    refreshRecords()
  }

  if (activePaper) {
    return (
      <PaperExamRunner
        key={activePaper.id}
        title={`在线练习（${activePaper.title}）`}
        questions={activePaper.questions}
        sessionKey={activePaper.id}
        onFinish={finishExam}
        onExit={exitExam}
      />
    )
  }

  const historyFor = (paperId: string) =>
    sortedRecords.filter((record) => record.paperId === paperId)
  const historyPaper = papers.find((paper) => paper.id === historyPaperId)

  const renderFilter = (kind: FilterKind, options: string[], value: string) => (
    <div className={`op-home-filter-menu${openMenu === kind ? ' open' : ''}`} key={kind}>
      <button
        type="button"
        className={`op-home-filter-btn${value !== '全部' ? ' active' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={openMenu === kind}
        aria-label={`${FILTER_LABELS[kind]}筛选：${value}`}
        title={`${FILTER_LABELS[kind]}筛选：${value}`}
        onClick={() => setOpenMenu(openMenu === kind ? null : kind)}
      >
        <Icon name={FILTER_ICONS[kind]} size={13} />
        <b>{value}</b>
        <Icon name="chevron" size={12} />
      </button>
      {openMenu === kind && (
        <div className="op-home-filter-pop" role="listbox" aria-label={FILTER_LABELS[kind]}>
          {options.map((option) => (
            <button
              type="button"
              role="option"
              aria-selected={option === value}
              key={option}
              className={`op-home-filter-option${option === value ? ' selected' : ''}`}
              onClick={() => {
                if (kind === 'exam') chooseExam(option as ExamOption)
                else if (kind === 'year') { setYear(option as YearOption); setOpenMenu(null) }
                else chooseProvince(option as ProvinceOption)
              }}
            >
              <span className="op-home-filter-check">{option === value ? <Icon name="check" size={12} /> : null}</span>
              {option}
            </button>
          ))}
        </div>
      )}
    </div>
  )

  return (
    <div className="page online-practice-page op-home">
      {/* ① 顶部快捷入口：历年真题可直接进入刷题，其余为开发中占位 */}
      <section className="op-home-quick" aria-label="快捷入口">
        <button type="button" className="op-home-quick-card op-home-quick-real" onClick={() => setShowRealExams(true)}>
          <span className="op-home-quick-icon op-home-qi-blue"><Icon name="filetext" size={26} /></span>
          <span className="op-home-quick-text">
            <h3>历年真题</h3>
            <p>历年公务员考试真题</p>
          </span>
          <Icon name="chevron" size={16} className="op-home-quick-arrow" />
        </button>
        {TOP_ACTIONS.map((action) => (
          <button type="button" className="op-home-quick-card" key={action.label} onClick={() => showToast('开发中')}>
            <span className={`op-home-quick-icon op-home-qi-${action.tone}`}><Icon name={action.icon} size={26} /></span>
            <span className="op-home-quick-text">
              <h3>{action.label}</h3>
              <p>{action.desc}</p>
            </span>
            <Icon name="chevron" size={16} className="op-home-quick-arrow" />
          </button>
        ))}
      </section>

      <div className="op-home-grid">
        <div className="op-home-col">
          {/* ② 专项题集 + 已推送套卷 */}
          <section className="op-home-panel">
            <div className="op-home-panel-head">
              <div className="op-home-panel-title"><h2>专项题集</h2><span>四大模块，逐个击破</span></div>
              <button type="button" className="op-home-link" onClick={() => navigate('/question-bank')}>查看全部 ›</button>
            </div>
            <div className="op-home-topics">
              {TYPE_GROUPS.map((group) => (
                <button type="button" className={`op-home-topic op-home-tone-${group.key}`} key={group.key} onClick={() => jumpToType(group.key)}>
                  <h3>{group.label}</h3>
                  <p>{group.subtitle}</p>
                  <span className="op-home-topic-count">{bankCounts[group.label] ?? 0} 题</span>
                  <span className="op-home-topic-art"><Icon name={group.key === 'zl' ? 'chart' : group.key === 'sl' ? 'notepad' : group.key === 'pd' ? 'target' : 'note'} size={46} /></span>
                </button>
              ))}
            </div>
            <div className="op-home-sets">
              <div className="op-home-sets-head">我的套卷 <span>{papers.length} 套</span></div>
              {papers.length === 0 ? (
                <div className="op-home-sets-empty">
                  <span>还没有推送的套卷，到题库管理推送后即可在这里刷题</span>
                  <button type="button" className="op-home-link" onClick={() => navigate('/question-bank')}>去题库管理 ›</button>
                </div>
              ) : (
                <div className="op-set-list">
                  {papers.map((paper) => {
                    const history = historyFor(paper.id)
                    const best = history.length
                      ? Math.max(...history.map((record) => rateOf(record)))
                      : null
                    const last = history[0]
                    return (
                      <div className="op-set-card" key={paper.id}>
                        <button type="button" className="op-set-main" onClick={() => setActivePaper(paper)}>
                          <span className="op-set-title">{paper.title}</span>
                          <span className="op-set-meta">{paper.questionCount} 题 · {paper.fileType || '题库套卷'}</span>
                          <span className="op-set-progress">
                            {best === null
                              ? '尚未练习'
                              : `最佳 ${best}% · 最近 ${last?.correct ?? 0}/${last?.total ?? 0} 题 · ${formatClock(last?.elapsed ?? 0)}`}
                          </span>
                        </button>
                        <div className="op-set-actions">
                          <button type="button" className="btn btn-primary btn-sm" onClick={() => setActivePaper(paper)}><Icon name="play" size={14} /> 开始刷题</button>
                          <button type="button" className="btn btn-sm" onClick={() => setHistoryPaperId(paper.id)}><Icon name="clock" size={14} /> 历史</button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </section>

          {/* ④ 近5年题型专项：考试 / 年份 / 省份三筛选联动 */}
          <section className="op-home-panel op-home-panel-filter" ref={typePanelRef}>
            <div className="op-home-panel-head">
              <div className="op-home-panel-title"><h2>近5年题型专项</h2><span>真题分类，精准刷题</span></div>
              <button type="button" className="op-home-link" onClick={() => setShowAllTypes(true)}>查看全部题型 ›</button>
            </div>
            <div className="op-home-filters" ref={filterRef}>
              <span className="op-home-filter-label">筛选</span>
              {renderFilter('exam', EXAM_OPTIONS, exam)}
              {renderFilter('year', YEAR_OPTIONS, year)}
              {renderFilter('province', PROVINCE_OPTIONS, province)}
              {(exam !== '全部' || year !== '全部' || province !== '全部') && (
                <button
                  type="button"
                  className="op-home-filter-reset"
                  onClick={() => { setExam('全部'); setYear('全部'); setProvince('全部'); setOpenMenu(null) }}
                >
                  重置筛选
                </button>
              )}
            </div>
            <div className="op-home-tabs" role="tablist">
              {TYPE_GROUPS.map((group) => (
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeType === group.key}
                  className={`op-home-tab${activeType === group.key ? ' active' : ''}`}
                  key={group.key}
                  onClick={() => setActiveType(group.key)}
                >
                  {group.label}
                </button>
              ))}
            </div>
            <div className="op-home-type-grid">
              {activeGroup.types.map((type) => (
                <button
                  type="button"
                  className="op-home-type-chip"
                  key={type.name}
                  onClick={() => showToast(`${activeGroup.label} · ${type.name}：开发中`)}
                >
                  <strong><i style={{ background: activeGroup.color }} />{type.name}</strong>
                  <small>
                    {type.note ?? `${filterParts.length ? filterParts.join(' · ') : '近5年'} · ${countFor(type, exam, year, province).toLocaleString('zh-CN')} 题`}
                  </small>
                </button>
              ))}
            </div>
            <div className="op-home-type-foot">
              <span>
                当前筛选 <b>{filterParts.length ? filterParts.join(' · ') : '全部真题'}</b>
                {' · '}共 <b>{activeGroup.types.reduce((sum, type) => sum + (type.note ? 0 : countFor(type, exam, year, province)), 0).toLocaleString('zh-CN')} 题</b>
              </span>
              <button type="button" className="op-home-link" onClick={() => navigate('/question-bank')}>自定义刷题 ›</button>
            </div>
          </section>
        </div>

        <div className="op-home-col">
          {/* ③ 今日刷题统计：全部来自 practiceRecords */}
          <section className="op-home-panel">
            <div className="op-home-panel-head">
              <div className="op-home-panel-title"><h2>今日刷题统计</h2></div>
              <button type="button" className="op-home-link" onClick={() => setShowAllRecords(true)}>查看详情 ›</button>
            </div>
            <div className="op-home-stats">
              <div className="op-home-stat-top">
                <div
                  className="op-home-ring"
                  aria-label={`今日正确率 ${todayAccuracy}%`}
                  style={{ background: `conic-gradient(var(--primary) ${todayAccuracy}%, #e9eef6 ${todayAccuracy}% 100%)` }}
                >
                  <div className="op-home-ring-inner"><strong>{todayAccuracy}%</strong><span>今日正确率</span></div>
                </div>
                <div className="op-home-stat-tiles">
                  <div className="op-home-stat-tile"><small>今日已刷</small><strong>{todayTotal}<em>题</em></strong></div>
                  <div className="op-home-stat-tile"><small>答题用时</small><strong>{todayMinutes}<em>分钟</em></strong></div>
                  <div className="op-home-stat-tile"><small>累计刷题</small><strong>{allTotal.toLocaleString('zh-CN')}<em>题</em></strong></div>
                  <div className="op-home-stat-tile"><small>连续打卡</small><strong>{streak}<em>天</em></strong></div>
                </div>
              </div>
              <div className="op-home-week">
                <div className="op-home-week-head"><span>近7日刷题趋势</span><b>本周 {weekTotal} 题</b></div>
                <div className="op-home-bars">
                  {weekData.map((day) => (
                    <div className={`op-home-bar-item${day.label === '今' ? ' today' : ''}`} key={day.key}>
                      <span className="op-home-bar-num">{day.total}</span>
                      <span className="op-home-bar-track">
                        <i className="op-home-bar" style={{ height: day.total ? `${Math.round((day.total / maxDay) * 100)}%` : '6%' }} />
                      </span>
                      <small>{day.label}</small>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* ⑤ 刷题记录：最新 5 条，查看全部弹层 */}
          <section className="op-home-panel">
            <div className="op-home-panel-head">
              <div className="op-home-panel-title"><h2>刷题记录</h2></div>
              <button type="button" className="op-home-link" onClick={() => setShowAllRecords(true)}>查看全部 ›</button>
            </div>
            {sortedRecords.length === 0 ? (
              <div className="op-home-records-empty">还没有刷题记录，先从上面的套卷开始一次练习吧。</div>
            ) : (
              <div className="op-home-records">
                {sortedRecords.slice(0, 5).map((record) => (
                  <div className="op-home-record" key={record.id}>
                    <span className="op-home-record-icon"><Icon name="filetext" size={18} /></span>
                    <span className="op-home-record-main">
                      <strong>{record.paperTitle}</strong>
                      <small>{dateKey(new Date(record.finishedAt))} · {record.total} 题 · {formatClock(record.elapsed)}</small>
                    </span>
                    <span className="op-home-record-right"><b>{rateOf(record)}%</b><small>正确率</small></span>
                    <Icon name="chevron" size={16} className="op-home-record-arrow" />
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      {toast && <div className="op-home-toast" role="status">{toast}</div>}

      {showAllTypes && (
        <div className="op-home-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowAllTypes(false) }}>
          <div className="op-home-modal" role="dialog" aria-label="全部题型">
            <div className="op-home-modal-head"><h2>全部题型</h2><button type="button" className="icon-btn" onClick={() => setShowAllTypes(false)} aria-label="关闭"><Icon name="x" size={17} /></button></div>
            <div className="op-home-modal-body">
              {TYPE_GROUPS.map((group) => (
                <div className="op-home-modal-group" key={group.key}>
                  <h3><i style={{ background: group.color }} />{group.label}</h3>
                  <div className="op-home-modal-chips">
                    {group.types.map((type) => (
                      <span key={type.name}>{type.name}<small>{type.note ?? `${countFor(type, exam, year, province)} 题`}</small></span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {showAllRecords && (
        <div className="op-home-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowAllRecords(false) }}>
          <div className="op-home-modal" role="dialog" aria-label="全部刷题记录">
            <div className="op-home-modal-head"><h2>全部刷题记录</h2><button type="button" className="icon-btn" onClick={() => setShowAllRecords(false)} aria-label="关闭"><Icon name="x" size={17} /></button></div>
            <div className="op-home-modal-body">
              {sortedRecords.length === 0 ? (
                <p className="muted">还没有刷题记录。</p>
              ) : sortedRecords.map((record) => (
                <div className="op-home-modal-record" key={record.id}>
                  <div className="op-home-modal-record-head">
                    <b>{record.paperTitle}</b>
                    <span className="op-home-rate">{rateOf(record)}%</span>
                  </div>
                  <div className="muted small">
                    {dateKey(new Date(record.finishedAt))} · 正确 {record.correct}/{record.total} · 用时 {formatClock(record.elapsed)}
                  </div>
                  <div className="op-history-details">
                    {record.details.map((detail, index) => (
                      <span key={index} className={detail.correct ? 'ok' : 'bad'} title={detail.title}>
                        {index + 1}.{detail.correct ? '✓' : detail.chosen ? '✗' : '—'}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {showRealExams && (
        <div className="op-home-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowRealExams(false) }}>
          <div className="op-home-modal" role="dialog" aria-label="历年真题">
            <div className="op-home-modal-head"><h2>历年真题</h2><button type="button" className="icon-btn" onClick={() => setShowRealExams(false)} aria-label="关闭"><Icon name="x" size={17} /></button></div>
            <div className="op-home-modal-body">
              {realExamSets.length === 0 ? (
                <p className="muted">题库暂无历年真题，请先在题库管理载入官方题库。</p>
              ) : realExamSets.map((set) => (
                <div className="op-real-exam-item" key={set.id}>
                  <span className="op-real-exam-icon"><Icon name="filetext" size={20} /></span>
                  <span className="op-real-exam-main">
                    <b>{set.name}</b>
                    <small>共 {set.count} 题 · {set.answeredCount} 题含答案</small>
                  </span>
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => startRealExam(set.id)}>开始刷题</button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {historyPaper && (
        <div className="op-history-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setHistoryPaperId(null) }}>
          <div className="op-history-panel" role="dialog" aria-label="历史刷题记录">
            <div className="op-history-head">
              <h2>「{historyPaper.title}」刷题记录</h2>
              <button type="button" className="icon-btn" onClick={() => setHistoryPaperId(null)} aria-label="关闭"><Icon name="x" size={17} /></button>
            </div>
            {historyFor(historyPaper.id).length === 0 ? (
              <p className="muted">还没有刷题记录。</p>
            ) : (
              <div className="op-history-list">
                {historyFor(historyPaper.id).map((record) => (
                  <div className="op-history-item" key={record.id}>
                    <div className="op-history-row">
                      <b>{dateKey(new Date(record.finishedAt))}</b>
                      <span className="op-history-score">正确 {record.correct}/{record.total}</span>
                      <span className="op-history-rate">{rateOf(record)}%</span>
                      <span className="muted small">用时 {formatClock(record.elapsed)}</span>
                    </div>
                    <div className="op-history-details">
                      {record.details.map((detail, index) => (
                        <span key={index} className={detail.correct ? 'ok' : 'bad'} title={detail.title}>
                          {index + 1}.{detail.correct ? '✓' : detail.chosen ? '✗' : '—'}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

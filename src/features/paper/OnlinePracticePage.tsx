import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Icon } from '../../components/ui'
import { useCollection } from '../../lib/hooks'
import {
  BANK_PAPER_FILE_TYPE,
  BANK_MODULE_ROUTES,
  BANK_SET_MODULES,
  classifyBankSetModule,
  parseBankSetMeta,
  rebuildPublishedPapers,
  type BankSetModule,
} from '../../lib/bankSets'
import { dateKey, formatClock } from '../../lib/utils'
import type { Paper, PracticeRecord } from '../../types'
import PaperExamRunner, { type ExamResult } from './PaperExamRunner'
import { savePracticeSession } from './practiceSession'

type TypeTab = 'yy' | 'pd' | 'sl' | 'zl'
type ExamOption = '全部' | '国考' | '省考' | '事业单位'
type YearOption = '全部' | '2026' | '2025' | '2024' | '2023' | '2022'
type ProvinceOption = '全部' | '北京' | '广东' | '江苏' | '浙江' | '山东' | '四川'
type FilterKind = 'exam' | 'year' | 'province'
type CategoryTab = '行测' | '职测A类' | '职测C类'
const CATEGORY_TABS: CategoryTab[] = ['行测', '职测A类', '职测C类']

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

/** 题库首页：考试类别 tab + 三个推送数据模块（历年真题 / 机构专项刷题集 / 机构套卷模拟）。
 *  模块数据只来自题库管理已推送的套卷，点模块进入粉笔风独立列表页；其余面板为原刷题辅助区。 */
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
  const [category, setCategory] = useState<CategoryTab>('行测')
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

  // 重建已发布套卷后，正在作答的 activePaper 仍是进页时的旧对象；
  // 题库补图/校对后直接从前台进入刷题时必须换成最新快照，否则图片仍丢失。
  useEffect(() => {
    if (!activePaper) return
    const fresh = papers.find((p) => p.id === activePaper.id)
    if (fresh && fresh.updatedAt > activePaper.updatedAt) setActivePaper(fresh)
  }, [papers, activePaper])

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

  // 前台题库的唯一数据来源：题库管理中已推送的套卷（papers），按考试类别与三模块归类
  const publishedPapers = useMemo(
    () => papers
      .filter((paper) => paper.fileType === BANK_PAPER_FILE_TYPE)
      .filter((paper) => parseBankSetMeta(paper.title).category === category),
    [papers, category],
  )

  const moduleCounts = useMemo(() => {
    const counts: Record<BankSetModule, number> = { real: 0, special: 0, mock: 0 }
    publishedPapers.forEach((paper) => { counts[classifyBankSetModule(paper.title)] += 1 })
    return counts
  }, [publishedPapers])

  /** 进入独立套卷列表页（粉笔风），保留当前考试类别 */
  const openModule = (key: BankSetModule) => {
    navigate(`/online-practice/${BANK_MODULE_ROUTES[key]}?category=${encodeURIComponent(category)}`)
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
    await savePracticeSession(activePaper, results, elapsed, refreshRecords)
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
      {/* 考试类别切换：当前只开发行测，其余 tab 保留为后期扩展入口 */}
      <div className="qb-category-tabs" role="tablist" aria-label="考试类别">
        {CATEGORY_TABS.map((tab) => (
          <button
            type="button"
            role="tab"
            key={tab}
            aria-selected={category === tab}
            className={`qb-category-tab${category === tab ? ' active' : ''}`}
            onClick={() => setCategory(tab)}
          >
            {tab}
          </button>
        ))}
      </div>

      {/* ① 三个数据模块均来自题库管理推送；其后为原快捷入口占位 */}
      <section className="op-home-quick" aria-label="题库模块">
        {BANK_SET_MODULES.map((module, index) => (
          <button
            type="button"
            data-module={module.key}
            className={`op-home-quick-card op-home-quick-module${index === 0 ? ' op-home-quick-real' : ''}`}
            key={module.key}
            onClick={() => openModule(module.key)}
          >
            <span className={`op-home-quick-icon op-home-qi-${module.tone}`}><Icon name={module.icon} size={26} /></span>
            <span className="op-home-quick-text">
              <h3>{module.label}</h3>
              <p>{module.desc}</p>
            </span>
            <span className="op-home-module-count">{moduleCounts[module.key]} 套</span>
            <Icon name="chevron" size={16} className="op-home-quick-arrow" />
          </button>
        ))}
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

      {category === '行测' ? (<div className="op-home-grid">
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
              <div className="op-home-sets-head">已推送套卷 <span>{publishedPapers.length} 套</span></div>
              {publishedPapers.length === 0 ? (
                <div className="op-home-sets-empty">
                  <span>还没有推送的套卷，到题库管理推送后即可在这里刷题</span>
                  <button type="button" className="op-home-link" onClick={() => navigate('/question-bank')}>去题库管理 ›</button>
                </div>
              ) : (
                <div className="op-set-list">
                  {publishedPapers.map((paper) => {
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
      </div>) : (
        <div className="qb-category-placeholder">
          <span className="qb-category-placeholder-icon"><Icon name="layers" size={36} /></span>
          <h2>{category}题库开发中</h2>
          <p>当前版本仅开放行测题库，职测A类 / 职测C类将在后续版本上线。</p>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setCategory('行测')}>返回行测</button>
        </div>
      )}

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

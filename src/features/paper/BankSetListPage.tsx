import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Icon } from '../../components/ui'
import { WorkbenchBrand, WorkbenchNavLinks } from '../../components/WorkbenchNav'
import { useCollection } from '../../lib/hooks'
import {
  BANK_PAPER_FILE_TYPE,
  BANK_REGIONS,
  BANK_SET_MODULES,
  BANK_YEARS,
  bankModuleFromRoute,
  classifyBankSetModule,
  parseBankSetMeta,
  rebuildPublishedPapers,
} from '../../lib/bankSets'
import type { Paper, PracticeRecord } from '../../types'
import PaperExamRunner, { type ExamResult } from './PaperExamRunner'
import { savePracticeSession } from './practiceSession'

const DEFAULT_DIFFICULTY = '4.4'

/** 独立套卷列表页：粉笔风筛选 + 难度/完成状态，数据仅来自题库管理已推送的套卷 */
export default function BankSetListPage() {
  const navigate = useNavigate()
  const { module: moduleRoute } = useParams()
  const [searchParams] = useSearchParams()
  const moduleKey = bankModuleFromRoute(moduleRoute)
  const moduleLabel = BANK_SET_MODULES.find((item) => item.key === moduleKey)?.label ?? '历年真题'
  const category = searchParams.get('category') || '行测'

  const { items: papers, refresh: refreshPapers } = useCollection('papers')
  const { items: records, refresh: refreshRecords } = useCollection('practiceRecords')
  // 默认展示云南省考套卷：历年真题按考区划分，云南省卷最常用；专项/模拟模块无考区概念仍用「推荐」
  const [region, setRegion] = useState<string>(moduleKey === 'real' ? '云南省' : '推荐')
  const [year, setYear] = useState<string>('推荐')
  const [activePaper, setActivePaper] = useState<Paper | null>(null)

  useEffect(() => {
    void rebuildPublishedPapers().then(() => refreshPapers())
  }, [refreshPapers])

  // 正在作答时若题库补图触发套卷重建，换用最新快照，避免刷题页继续显示旧的无图题目
  useEffect(() => {
    if (!activePaper) return
    const fresh = papers.find((p) => p.id === activePaper.id)
    if (fresh && fresh.updatedAt > activePaper.updatedAt) setActivePaper(fresh)
  }, [papers, activePaper])

  const sortedRecords = useMemo(
    () => [...records].sort((a, b) => b.finishedAt - a.finishedAt),
    [records],
  )

  const recordsFor = (paperId: string): PracticeRecord[] =>
    sortedRecords.filter((record) => record.paperId === paperId)

  const difficultyOf = (paperId: string): string => {
    const history = recordsFor(paperId)
    if (!history.length) return DEFAULT_DIFFICULTY
    const accuracy = history.reduce((sum, record) => (
      sum + (record.total ? (record.correct / record.total) * 100 : 0)
    ), 0) / history.length
    return Math.min(5, Math.max(1, 5 - accuracy / 20)).toFixed(1)
  }

  // 类别 + 模块 + 考区先收敛，年份只在该范围内提供可选项（与题库管理级联一致）
  const regionScopedPapers = useMemo(() => papers
    .filter((paper) => paper.fileType === BANK_PAPER_FILE_TYPE)
    .filter((paper) => parseBankSetMeta(paper.title).category === category)
    .filter((paper) => classifyBankSetModule(paper.title) === moduleKey)
    .filter((paper) => region === '推荐' || parseBankSetMeta(paper.title).region === region),
  [papers, category, moduleKey, region])

  const availableYears = useMemo(
    () => new Set(regionScopedPapers.map((paper) => parseBankSetMeta(paper.title).year)),
    [regionScopedPapers],
  )

  const visiblePapers = useMemo(() => {
    return regionScopedPapers
      .filter((paper) => year === '推荐' || parseBankSetMeta(paper.title).year === year)
      .sort((a, b) => {
        const ya = Number(parseBankSetMeta(a.title).year) || 0
        const yb = Number(parseBankSetMeta(b.title).year) || 0
        return yb - ya || a.title.localeCompare(b.title, 'zh')
      })
  }, [regionScopedPapers, year])

  // 切换考区后若原年份在该考区不可用，回退到「推荐」，避免空列表无法恢复
  const selectRegion = (value: string) => {
    setRegion(value)
    if (year !== '推荐') {
      const available = papers
        .filter((paper) => paper.fileType === BANK_PAPER_FILE_TYPE)
        .filter((paper) => parseBankSetMeta(paper.title).category === category)
        .filter((paper) => classifyBankSetModule(paper.title) === moduleKey)
        .filter((paper) => value === '推荐' || parseBankSetMeta(paper.title).region === value)
        .some((paper) => parseBankSetMeta(paper.title).year === year)
      if (!available) setYear('推荐')
    }
  }

  const startExam = (paper: Paper) => setActivePaper(paper)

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

  return (
    <div className="qb-list-page">
      {/* 工作台导航条从刷题详情移到这里，与主页同款且「题库」高亮 */}
      <header className="topbar qb-list-workbench-topbar">
        <div className="topbar-inner">
          <WorkbenchBrand />
          <WorkbenchNavLinks />
        </div>
      </header>

      <header className="qb-list-topbar">
        <div className="qb-list-topbar-inner">
          <button
            type="button"
            className="qb-list-back"
            aria-label="返回题库"
            onClick={() => navigate('/online-practice')}
          >
            <Icon name="chevron" size={20} />
          </button>
          <span className="qb-list-topbar-title">公考笔试 · {category}</span>
        </div>
      </header>

      <div className="qb-list-body">
        <div className="qb-filter-stack">
          <section className="qb-filter-card qb-region-card" aria-label="考区筛选">
            <div className="qb-filter-row">
              <span className="qb-filter-label"><Icon name="location" size={13} /> 地区</span>
              <div className="qb-filter-options">
                {BANK_REGIONS.map((item) => (
                  <button
                    type="button"
                    key={item}
                    className={`qb-chip qb-region-chip${region === item ? ' selected active' : ''}`}
                    aria-pressed={region === item}
                    onClick={() => selectRegion(item)}
                  >
                    {item}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* 年份行样式与题库管理三栏筛选完全一致：标签 + qb-chip，默认「推荐」即全部 */}
          <section className="qb-filter-card qb-year-card" aria-label="年份筛选">
            <div className="qb-filter-row">
              <span className="qb-filter-label"><Icon name="calendar" size={13} /> 年份</span>
              <div className="qb-filter-options">
                {BANK_YEARS.map((item) => {
                  const available = item === '推荐' || availableYears.has(item)
                  return (
                    <button
                      type="button"
                      key={item}
                      className={`qb-chip qb-year-chip${year === item ? ' selected active' : ''}${available ? '' : ' unavailable'}`}
                      aria-pressed={year === item}
                      title={available ? undefined : '当前考区下暂无该年份套卷'}
                      onClick={() => setYear(item)}
                    >
                      {item}
                    </button>
                  )
                })}
              </div>
            </div>
          </section>
        </div>

        <div className="qb-list-count">共{visiblePapers.length}套</div>

        <section className="qb-list-card">
          {visiblePapers.length === 0 ? (
            <div className="qb-list-empty">
              <span>暂无已推送的{moduleLabel}，请先在题库管理中推送对应套卷。</span>
              <button type="button" className="btn btn-sm btn-primary" onClick={() => navigate('/question-bank')}>去题库管理</button>
            </div>
          ) : visiblePapers.map((paper) => {
            const history = recordsFor(paper.id)
            return (
              <button type="button" className="qb-list-item" key={paper.id} onClick={() => startExam(paper)}>
                <span className="qb-list-play"><Icon name="play" size={16} /></span>
                <span className="qb-list-main">
                  <b>{paper.title}</b>
                  <small>难度{difficultyOf(paper.id)}</small>
                </span>
                <span className={`qb-list-status${history.length ? ' done' : ' todo'}`}>
                  {history.length ? `完成${history.length}次` : '未完成'}
                </span>
              </button>
            )
          })}
        </section>
      </div>
    </div>
  )
}

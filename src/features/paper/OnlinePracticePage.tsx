import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { EmptyState, Icon } from '../../components/ui'
import { useCollection } from '../../lib/hooks'
import { rebuildPublishedPapers } from '../../lib/bankSets'
import { put, readCachedAll } from '../../lib/db'
import { dateKey, formatClock, uid } from '../../lib/utils'
import type { Mistake, Paper, PracticeRecord } from '../../types'
import PaperExamRunner, { type ExamResult } from './PaperExamRunner'

/** 在线刷题：只展示题库管理推送到前台的套卷，点选即进入答题（与专项刷题同款全屏界面）。
 *  套卷的题目管理统一在题库管理页完成，本页不承担维护职能。 */
export default function OnlinePracticePage() {
  const navigate = useNavigate()
  const location = useLocation()
  const { items: papers, refresh: refreshPapers } = useCollection('papers')
  const { items: records, refresh: refreshRecords } = useCollection('practiceRecords')

  const [activePaper, setActivePaper] = useState<Paper | null>(null)
  const [historyPaperId, setHistoryPaperId] = useState<string | null>(null)

  // 题库「开始刷题」跳来时自动进入对应套卷；按 state 引用只消费一次，
  // 避免退出时 refreshPapers 让 effect 重跑把用户拉回答题界面。
  const autoStart = (location.state as { activePaperId?: string; autoStart?: boolean } | null)?.autoStart === true
  const activePaperId = (location.state as { activePaperId?: string } | null)?.activePaperId ?? null
  const autoStartConsumedRef = useRef<unknown>(null)

  useEffect(() => {
    // 前台进入也按当前题库重建已发布套卷：避免直接打开刷题页时读到缺题/错序的旧快照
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
  }, [autoStart, activePaperId, papers, location.state, refreshPapers])

  /** 点套卷直接进答题界面 */
  const startExam = (paper: Paper) => setActivePaper(paper)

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
    records.filter((r) => r.paperId === paperId).sort((a, b) => b.finishedAt - a.finishedAt)
  const historyPaper = papers.find((p) => p.id === historyPaperId)

  return (
    <div className="page online-practice-page">
      <div className="page-head">
        <div>
          <h1>在线刷题</h1>
          <p className="muted">选择题库管理推送的套卷，开始练习。答错的题自动进入错题库。</p>
        </div>
      </div>

      {papers.length === 0 ? (
        <div className="card"><div className="card-body">
          <EmptyState
            icon="layers"
            title="还没有推送的套卷"
            description="到题库管理页把套卷推送到前台，就能在这里刷题"
            action={<button className="btn btn-primary" onClick={() => navigate('/question-bank')}><Icon name="layers" size={15} /> 去题库管理</button>}
          />
        </div></div>
      ) : (
        <div className="op-set-list">
          {papers.map((paper) => {
            const history = historyFor(paper.id)
            const best = history.length
              ? Math.max(...history.map((r) => (r.total ? Math.round((r.correct / r.total) * 100) : 0)))
              : null
            const last = history[0]
            return (
              <div className="op-set-card" key={paper.id}>
                <button className="op-set-main" onClick={() => startExam(paper)}>
                  <span className="op-set-title">{paper.title}</span>
                  <span className="op-set-meta">{paper.questionCount} 题 · {paper.fileType || '题库套卷'}</span>
                  <span className="op-set-progress">
                    {best === null
                      ? '尚未练习'
                      : `最佳 ${best}% · 最近 ${last?.correct ?? 0}/${last?.total ?? 0} 题 · ${formatClock(last?.elapsed ?? 0)}`}
                  </span>
                </button>
                <div className="op-set-actions">
                  <button className="btn btn-primary btn-sm" onClick={() => startExam(paper)}><Icon name="play" size={14} /> 开始刷题</button>
                  <button className="btn btn-sm" onClick={() => setHistoryPaperId(paper.id)}><Icon name="clock" size={14} /> 历史</button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {historyPaper && (
        <div className="op-history-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setHistoryPaperId(null) }}>
          <div className="op-history-panel" role="dialog" aria-label="历史刷题记录">
            <div className="op-history-head">
              <h2>「{historyPaper.title}」刷题记录</h2>
              <button className="icon-btn" onClick={() => setHistoryPaperId(null)} aria-label="关闭"><Icon name="x" size={17} /></button>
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
                      <span className="op-history-rate">{record.total ? Math.round((record.correct / record.total) * 100) : 0}%</span>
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

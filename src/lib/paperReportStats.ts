import type { PracticeRecord } from '../types'
import { computeWeightedScore, type ExamPaperType, type PaperMetaLike, type ScoringModule } from './examScoring'

/** 一次交卷的得分统计（百分制 + 排名 + 难度） */
export interface PaperReportStats {
  /** 本次得分（百分制，按答对题数折算） */
  myScore: number
  /** 历史最高分（含本次） */
  highScore: number
  /** 历史平均分（含本次，保留 1 位） */
  averageScore: number
  /** 击败考生百分比：历史得分低于本次的占比，无历史按本次得分估算 */
  beatPercent: number
  /** 难度系数 1.0~5.0，越高越难（基于历史平均正确率，无历史用本次） */
  difficulty: number
  /** 参与人数（历史记录数，含本次） */
  playerCount: number
  /** 本次得分使用的赋分口径（如「国考·地市/行政执法（华图口径）」） */
  scoringProfile: string
  /** 本次套卷性质 */
  paperType: ExamPaperType
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/**
 * 计算交卷详情的得分统计。
 * history 为同套卷的历史刷题记录（不含本次）；myCorrect/myTotal 为本次成绩。
 * 全部为纯前端本地统计，无历史时用合理默认（最高分=本次或100、平均分=本次、击败按得分估算）。
 */
export function computePaperReportStats(
  history: PracticeRecord[],
  myCorrect: number,
  myTotal: number,
  myAccuracy: number,
  myModules?: ScoringModule[],
  paperMeta?: PaperMetaLike,
): PaperReportStats {
  // 本次得分：按试卷性质选表做模块加权估分，无模块明细时回退到正确率等权折算
  const weighted = myModules && myModules.length ? computeWeightedScore(myModules, paperMeta) : null
  const myScore = weighted
    ? weighted.score
    : myTotal ? Math.round((myCorrect / myTotal) * 100) : 0
  const scoringProfile = weighted ? weighted.profileLabel : '正确率等权折算'
  const paperType = weighted ? weighted.paperType : 'mock'
  // 历史得分序列（百分制）
  const historyScores = history
    .filter((record) => record.total > 0)
    .map((record) => Math.round((record.correct / record.total) * 100))
  const allScores = [...historyScores, ...(myTotal ? [myScore] : [])]

  const highScore = allScores.length ? Math.max(...allScores) : 100
  const averageScore = allScores.length
    ? Math.round((allScores.reduce((sum, score) => sum + score, 0) / allScores.length) * 10) / 10
    : myScore
  // 击败率：历史中得分严格低于本次的比例；无历史时得分越高击败率越高（保守估计）
  const beatPercent = historyScores.length
    ? Math.round((historyScores.filter((score) => score < myScore).length / historyScores.length) * 100)
    : myScore
  // 难度：基于历史平均正确率，无历史用本次正确率。正确率 0→5.0，100→1.0
  const avgAccuracy = historyScores.length
    ? Math.round(historyScores.reduce((sum, score) => sum + score, 0) / historyScores.length)
    : myAccuracy
  const difficulty = Math.round(clamp(5 - avgAccuracy / 20, 1, 5) * 10) / 10

  return {
    myScore,
    highScore,
    averageScore,
    beatPercent: clamp(beatPercent, 0, 100),
    difficulty,
    playerCount: allScores.length,
    scoringProfile,
    paperType,
  }
}

/**
 * 根据本次考试生成文字版「卷面点评」。
 * 结合得分档位、用时与强弱模块，给出可执行的复习建议。
 */
export function composePaperReview(params: {
  accuracy: number
  elapsed: number
  total: number
  modules: Array<{ name: string; total: number; correct: number }>
}): string {
  const { accuracy, elapsed, total, modules } = params
  const scoreText = accuracy >= 90 ? '发挥出色' : accuracy >= 75 ? '表现良好'
    : accuracy >= 60 ? '基本达标' : accuracy >= 40 ? '仍有提升空间' : '需要加强'
  const parts: string[] = []
  parts.push(`本次共作答 ${total} 题，正确率 ${accuracy}%，整体${scoreText}。`)

  const ranked = modules
    .filter((module) => module.total > 0)
    .map((module) => ({ ...module, rate: Math.round((module.correct / module.total) * 100) }))
    .sort((a, b) => b.rate - a.rate)
  if (ranked.length >= 2) {
    const best = ranked[0]
    const worst = ranked[ranked.length - 1]
    if (best.rate > worst.rate) {
      parts.push(`${best.name}正确率 ${best.rate}%，是本次的强项；${worst.name}正确率 ${worst.rate}%，建议作为下一步的重点。`)
    } else {
      parts.push('各模块表现较为均衡，建议继续保持并适当提升做题速度。')
    }
  }
  if (total > 0) {
    const avgSec = Math.round(elapsed / total)
    if (avgSec <= 5) {
      parts.push('本次用时较短，建议认真读题、充分思考后再作答，以真实反映掌握程度。')
    } else {
      parts.push(avgSec > 90
        ? `平均每题用时 ${avgSec} 秒，节奏偏慢，建议加强限时训练以提升速度。`
        : `平均每题用时 ${avgSec} 秒，节奏较好，可在保证准确率的前提下适当提速。`)
    }
  }
  const advice = accuracy >= 80
    ? '建议针对错题逐题复盘，保持现有节奏，适当增加高难度题训练。'
    : '建议先回到错题库巩固高频错题，再按薄弱模块进行专项练习，稳步提升正确率。'
  parts.push(advice)
  return parts.join('')
}

/**
 * 图片识别答案与 AI 推导答案的合并规则。
 *
 * 规则（用户约定）：
 * 1. AI 推导答案是一轮初步答案；
 * 2. AI 答案与图片识别答案一致 → 该答案作为最终答案；
 * 3. 两者不一致 → 标记「待人工校验」，暂用图片识别答案占位；
 * 4. AI 推导不确定（未给出答案 / 置信度低 / 能力不可用）→ 图片识别答案直接作为最终答案。
 *
 * 纯函数，不依赖浏览器或数据库，便于单测覆盖全部分支。
 */
import type { AnswerReview } from '../types'

export type AiConfidence = 'high' | 'low' | 'unknown'

export interface AiAnswer {
  answer: string
  confidence: AiConfidence
}

export interface ReconcileInput {
  id: string
  /** 图片识别得到的答案 */
  ocrAnswer: string
  /** AI 推导结果；缺失表示 AI 不可用或该题未推导 */
  ai?: AiAnswer | null
}

export interface ReconcileStats {
  ocrMatched: number
  agreed: number
  conflicts: number
  aiUncertain: number
  skipped: number
}

export interface ReconcileResult {
  /** id → 写入题库的答案 */
  answers: Record<string, string>
  /** id → 校验标记；null 表示清除该题旧的冲突标记 */
  reviews: Record<string, AnswerReview | null>
  stats: ReconcileStats
}

/** 只保留 A-D 字母，去空格、去小写、去重，且最多 4 个（多选题） */
export function normalizeAnswer(raw: unknown): string {
  const letters = String(raw ?? '').toUpperCase().replace(/[^A-D]/g, '').split('')
  return Array.from(new Set(letters)).slice(0, 4).join('')
}

/** 判断 AI 推导结果是否可作为「可靠的一步答案」 */
export function isAiReliable(ai?: AiAnswer | null): boolean {
  return Boolean(ai && ai.confidence === 'high' && normalizeAnswer(ai.answer))
}

/**
 * 合并两类答案，产出可直接写库的答案表与校验标记。
 * 冲突时暂用图片识别答案，必须人工确认后才清除 conflict 标记。
 */
export function reconcileAnswers(inputs: ReconcileInput[], now = Date.now()): ReconcileResult {
  const answers: Record<string, string> = {}
  const reviews: Record<string, AnswerReview | null> = {}
  const stats: ReconcileStats = { ocrMatched: 0, agreed: 0, conflicts: 0, aiUncertain: 0, skipped: 0 }

  for (const input of inputs) {
    const ocr = normalizeAnswer(input.ocrAnswer)
    if (!ocr) {
      // 图片没识别出该题答案：不写库、不改动原校验标记
      stats.skipped += 1
      continue
    }
    stats.ocrMatched += 1
    answers[input.id] = ocr
    const ai = input.ai ?? null
    const aiAnswer = normalizeAnswer(ai?.answer)
    const confidence: AiConfidence = ai?.confidence ?? 'unknown'

    if (!isAiReliable(ai)) {
      stats.aiUncertain += 1
      reviews[input.id] = null
      continue
    }
    if (aiAnswer === ocr) {
      stats.agreed += 1
      reviews[input.id] = null
      continue
    }

    stats.conflicts += 1
    reviews[input.id] = {
      status: 'conflict',
      ocrAnswer: ocr,
      aiAnswer,
      aiConfidence: confidence,
      finalAnswer: ocr,
      reason: '图片识别答案与 AI 推导答案不一致，暂用图片识别答案，请人工校验',
      createdAt: now,
    }
  }

  return { answers, reviews, stats }
}

/** 人工校验通过：保留核对痕迹但清除待校验状态 */
export function resolveAnswerReview(review: AnswerReview, answer: string, now = Date.now()): AnswerReview {
  return {
    ...review,
    status: 'resolved',
    finalAnswer: normalizeAnswer(answer) || review.finalAnswer,
    resolvedAt: now,
    reason: '人工校验通过',
  }
}

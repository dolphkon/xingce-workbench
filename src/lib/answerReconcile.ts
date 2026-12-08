/**
 * 图片识别答案与 AI 推导答案的合并规则。
 *
 * 规则（用户约定）：
 * 1. AI 推导答案在拆题阶段产生并随题目持久化，是初步答案；
 * 2. AI 答案与图片识别答案一致 → 该答案作为最终答案；
 * 3. 两者不一致 → 暂用图片识别答案，标记「待人工校验」；
 * 4. AI 推导不确定（未给出答案 / 置信度低 / 本题未推导）→ 同样暂用图片识别答案，
 *    并标记「待人工校验」，由人工确认后才清除标记。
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

    // 一致优先：即便 AI 自评低置信度，两个独立来源给出同一答案即为最终答案。
    // 现有 Obsidian 笔记的 AI 推导答案统一标为 low，若先判不确定会把一致题也误标。
    if (aiAnswer && aiAnswer === ocr) {
      stats.agreed += 1
      reviews[input.id] = null
      continue
    }
    if (!isAiReliable(ai)) {
      // AI 不确定（且未与图片答案一致）也必须标记：暂用图片识别答案，人工审核后才算最终。
      stats.aiUncertain += 1
      reviews[input.id] = {
        status: 'conflict',
        kind: 'ai-uncertain',
        ocrAnswer: ocr,
        aiAnswer,
        aiConfidence: confidence,
        finalAnswer: ocr,
        reason: '拆题时 AI 未推导出确定答案，暂用图片识别答案，请人工校验',
        createdAt: now,
      }
      continue
    }

    stats.conflicts += 1
    reviews[input.id] = {
      status: 'conflict',
      kind: 'conflict',
      ocrAnswer: ocr,
      aiAnswer,
      aiConfidence: confidence,
      finalAnswer: ocr,
      reason: '图片识别答案与拆题时 AI 推导答案不一致，暂用图片识别答案，请人工校验',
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

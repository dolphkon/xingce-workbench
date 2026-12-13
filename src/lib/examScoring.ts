/**
 * 公务员考试（行测）估分口径：模块加权固定赋分模型，对齐粉笔。
 *
 * 官方从未公布单题分值，粉笔等机构按「各模块固定单题分值 × 答对题数」累加后
 * 按满分 100 归一。单题权重按难度/题量经验值设定（正确率越低权重越高）：
 *   资料分析 1.0 > 数量关系 0.9 > 政治理论/言语理解 0.8 > 判断推理 0.7 > 常识 0.6
 * 因为最终归一，权重取相对值即可；归一化保证全对恒为 100 分、全错恒为 0 分。
 *
 * 该工具同时被 Web 交卷报告与 iPad 单文件（内联同口径）使用，改这里须同步 ipad-app.html。
 */
export const EXAM_MODULE_WEIGHTS: Record<string, number> = {
  资料分析: 1.0,
  数量关系: 0.9,
  政治理论: 0.8,
  言语理解: 0.8,
  判断推理: 0.7,
  常识: 0.6,
}

const DEFAULT_WEIGHT = 0.7

export interface ScoringModule {
  name: string
  total: number
  correct: number
}

export interface WeightedScore {
  /** 加权得分（百分制，四舍五入到整数） */
  score: number
  /** 该卷加权满分（用于展示，归一后固定为 100） */
  fullScore: number
}

/**
 * 按模块加权计算估分，归一到 100 分。
 * score = Σ(答对数 × 模块权重) / Σ(总题数 × 模块权重) × 100
 * 若整卷无有效题目返回 0。
 */
export function computeWeightedScore(modules: ScoringModule[]): WeightedScore {
  let earned = 0
  let full = 0
  for (const m of modules ?? []) {
    const weight = EXAM_MODULE_WEIGHTS[m.name] ?? DEFAULT_WEIGHT
    earned += Math.max(0, m.correct) * weight
    full += Math.max(0, m.total) * weight
  }
  const score = full > 0 ? Math.round((earned / full) * 100) : 0
  return { score, fullScore: full > 0 ? 100 : 0 }
}

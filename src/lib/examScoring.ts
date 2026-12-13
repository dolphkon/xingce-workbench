/**
 * 公务员考试估分：按「试卷性质」选择赋分表。
 *
 * 事实前提：国考/省考/事业单位官方均不公布行测单题分值，只公布满分与题量。
 * 本模块采用培训机构公开口径（华图分值表为主，粉笔、花生十三区间校验）：
 *   - 国考      政治理论单列，常识最低、数量/资料最高（130 题地市/执法 vs 135 题副省）
 *   - 省考      联考「两高两中一低」阶梯；广东判断推理权重极高、江苏判断高资料低，单独设表
 *   - 事业单位  职测题量少、单题分值高，数量/资料按 2 分档（粉笔 A/C 类参考）
 * 各表为相对权重，最终归一到 100 分，保证全对恒 100、全错恒 0。
 *
 * 该工具同时被 Web 交卷报告与 iPad 单文件（内联同口径）使用，改这里须同步 ipad-app.html。
 */

export type ExamPaperType = 'national' | 'provincial' | 'institution' | 'mock'

/** 套卷元数据：优先用结构化字段，标题用于兜底与细分（副省/职测类别） */
export interface PaperMetaLike {
  title?: string
  category?: string
  region?: string
}

export interface ScoringProfile {
  /** 赋分口径展示名（含机构来源，便于用户理解差异） */
  label: string
  weights: Record<string, number>
}

export interface ScoringModule {
  name: string
  total: number
  correct: number
}

export interface WeightedScore {
  /** 加权得分（百分制，四舍五入到整数） */
  score: number
  /** 该卷加权满分（归一后固定为 100） */
  fullScore: number
  /** 识别出的试卷性质 */
  paperType: ExamPaperType
  /** 实际使用的赋分口径名称 */
  profileLabel: string
}

const DEFAULT_WEIGHT = 0.75

/** 国考·地市/行政执法卷（华图 130 题口径：政治10/常识7.5/言语24/数量10/判断28.5/资料20） */
const NATIONAL_130: Record<string, number> = {
  政治理论: 0.5,
  常识: 0.5,
  言语理解: 0.8,
  数量关系: 1.0,
  判断推理: 0.81,
  资料分析: 1.0,
}

/** 国考·副省级卷（华图 135 题口径：政治10/常识10.5/数量12/判断23.5/言语24/资料20） */
const NATIONAL_135: Record<string, number> = {
  政治理论: 0.5,
  常识: 0.7,
  言语理解: 0.8,
  数量关系: 0.8,
  判断推理: 0.67,
  资料分析: 1.0,
}

/** 省考·联考通用卷（华图「两高两中一低」口径） */
const PROVINCIAL_DEFAULT: Record<string, number> = {
  政治理论: 0.6,
  常识: 0.55,
  言语理解: 0.85,
  数量关系: 0.95,
  判断推理: 0.75,
  资料分析: 1.0,
}

/** 广东省考 100 题（华图：言语13/数量18/判断42/常识9/资料18） */
const PROVINCIAL_GUANGDONG: Record<string, number> = {
  政治理论: 0.6,
  常识: 0.6,
  言语理解: 0.87,
  数量关系: 1.2,
  判断推理: 1.05,
  资料分析: 1.2,
}

/** 江苏省考 A/B 类 135 题（华图：常识9/言语25/数量12/判断40/资料14） */
const PROVINCIAL_JIANGSU: Record<string, number> = {
  政治理论: 0.6,
  常识: 0.6,
  言语理解: 0.71,
  数量关系: 0.8,
  判断推理: 0.8,
  资料分析: 0.7,
}

/** 事业单位职测 A 类（粉笔参考：常识1/言语1.2/数量2/判断1/资料2） */
const INSTITUTION_A: Record<string, number> = {
  常识: 1.0,
  政治理论: 1.0,
  言语理解: 1.2,
  数量关系: 2.0,
  判断推理: 1.0,
  资料分析: 2.0,
}

/** 事业单位职测 C 类（常识1/言语1.4/数量2/判断1.4/资料2） */
const INSTITUTION_C: Record<string, number> = {
  常识: 1.0,
  政治理论: 1.0,
  言语理解: 1.4,
  数量关系: 2.0,
  判断推理: 1.4,
  资料分析: 2.0,
}

const PROVINCE_KEYWORDS = [
  '北京', '上海', '广东', '江苏', '浙江', '四川', '山东', '河南', '河北',
  '湖南', '湖北', '福建', '安徽', '江西', '辽宁', '吉林', '黑龙江', '陕西',
  '山西', '重庆', '天津', '贵州', '广西', '甘肃', '青海', '宁夏', '新疆',
  '海南', '西藏', '内蒙古', '云南',
]

/** 兼容旧引用：国考（地市/执法）默认权重表 */
export const EXAM_MODULE_WEIGHTS: Record<string, number> = NATIONAL_130

/** 从套卷元数据识别试卷性质；结构化字段优先，标题兜底 */
export function detectExamPaperType(meta?: PaperMetaLike): ExamPaperType {
  if (!meta) return 'mock'
  const category = meta.category ?? ''
  const title = meta.title ?? ''
  const region = meta.region ?? ''
  const text = `${category} ${title}`
  if (/职测|事业单位|职业能力倾向/.test(text)) return 'institution'
  if (region === '国家' || /国考|国家公务员|国家.*录用考试|四海|模考/.test(text)) return 'national'
  if ((region && region !== '推荐') || /公务员录用考试|省考|行测/.test(text)) return 'provincial'
  return 'mock'
}

/** 提取省份（用于省考特例表） */
function examProvinceOf(meta?: PaperMetaLike): string | undefined {
  if (!meta) return undefined
  const text = `${meta.region ?? ''} ${meta.title ?? ''}`
  return PROVINCE_KEYWORDS.find((province) => text.includes(province))
}

/** 按试卷性质与元数据选出赋分表及展示口径 */
export function resolveScoringProfile(meta?: PaperMetaLike): ScoringProfile {
  const type = detectExamPaperType(meta)
  const title = meta?.title ?? ''
  if (type === 'national') {
    if (/副省|省级以上/.test(title)) return { label: '国考·副省级（华图口径）', weights: NATIONAL_135 }
    return { label: '国考·地市/行政执法（华图口径）', weights: NATIONAL_130 }
  }
  if (type === 'provincial') {
    const province = examProvinceOf(meta)
    if (province === '广东') return { label: '广东省考（华图口径）', weights: PROVINCIAL_GUANGDONG }
    if (province === '江苏') return { label: '江苏省考（华图口径）', weights: PROVINCIAL_JIANGSU }
    return { label: province ? `${province}省考（联考口径）` : '省考（联考口径）', weights: PROVINCIAL_DEFAULT }
  }
  if (type === 'institution') {
    if (/职测\s*C|事业单位\s*C|C类/.test(`${meta?.category ?? ''} ${title}`)) {
      return { label: '事业单位职测 C 类（粉笔口径）', weights: INSTITUTION_C }
    }
    return { label: '事业单位职测 A 类（粉笔口径）', weights: INSTITUTION_A }
  }
  return { label: '模拟题（国考口径）', weights: NATIONAL_130 }
}

/**
 * 按模块加权计算估分，归一到 100 分。
 * score = Σ(答对数 × 模块权重) / Σ(总题数 × 模块权重) × 100
 * 未传元数据时按国考口径（兼容旧调用）。
 */
export function computeWeightedScore(modules: ScoringModule[], meta?: PaperMetaLike): WeightedScore {
  const profile = resolveScoringProfile(meta)
  let earned = 0
  let full = 0
  for (const m of modules ?? []) {
    const weight = profile.weights[m.name] ?? DEFAULT_WEIGHT
    earned += Math.max(0, m.correct) * weight
    full += Math.max(0, m.total) * weight
  }
  const score = full > 0 ? Math.round((earned / full) * 100) : 0
  return {
    score,
    fullScore: full > 0 ? 100 : 0,
    paperType: meta ? detectExamPaperType(meta) : 'national',
    profileLabel: profile.label,
  }
}

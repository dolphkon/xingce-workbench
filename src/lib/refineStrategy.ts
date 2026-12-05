/**
 * 拆题策略自优化：把题库管理里的人工校对结果沉淀为可复用的拆题规则。
 *
 * 用户在编辑弹层修改题目并确认「添加到拆题策略优化流程」后：
 *   1. 对每个文本字段计算 before → after 的最小替换片段，生成全局文本规则；
 *   2. 对答案/模块/类别的变化记录为「同题覆盖」，只对同一题（题号 + 来源）生效，避免误伤其他题。
 * 后续拆题后处理（refineBankQuestion）会按规则顺序应用，同类错误不再重复出现。
 *
 * 规则存 localStorage（体量小、跨会话生效），单测环境无 window 时自动降级为空规则。
 */
import type { BankQuestion } from '../types'

const STORAGE_KEY = 'xingce-refine-strategies-v1'
const MAX_STRATEGIES = 100

export type StrategyTextField = 'stem' | 'material' | 'analysis' | `options.${number}`

export interface StrategyTextRule {
  field: StrategyTextField
  find: string
  replace: string
}

export interface RefineStrategy {
  id: string
  createdAt: number
  questionId: string
  /** 来源题指纹：题号 + 来源；仅用于同题字段覆盖 */
  fingerprint: string
  summary: string
  textRules: StrategyTextRule[]
  answerOverride?: string
  moduleOverride?: string
  categoryOverride?: string
}

/** 应用规则所需的最小结构，与 questionRefine.RefinableBankQuestion 兼容 */
export interface StrategyQuestion {
  no?: number
  source?: string
  stem: string
  material: string
  analysis: string
  options: string[]
  answer: string
  module: string
  category: string
}

/** 题号 + 来源构成同题指纹；缺任一字段时不生成指纹，避免误覆盖 */
export function fingerprintOf(q: Pick<StrategyQuestion, 'no' | 'source'>): string {
  if (typeof q.no !== 'number') return ''
  const source = String(q.source ?? '').trim()
  if (!source) return ''
  return `${q.no}|${source}`
}

/** 提取 before → after 的最小替换片段；纯插入或不明显变化不生成规则 */
export function extractReplacement(before: string, after: string): { find: string; replace: string } | null {
  const a = String(before ?? '')
  const b = String(after ?? '')
  if (!a || a === b) return null
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA -= 1; endB -= 1 }
  const find = a.slice(start, endA)
  const replace = b.slice(start, endB)
  if (!find || find.length > 500 || find === replace) return null
  return { find, replace }
}

const normalizeAnswer = (v: string) => String(v ?? '').toUpperCase().replace(/[^A-D]/g, '')

/** 从一次人工校对生成策略；没有可沉淀的改动时返回 null */
export function buildStrategyFromEdit(before: BankQuestion, after: BankQuestion): RefineStrategy | null {
  const textRules: StrategyTextRule[] = []
  const labels: string[] = []
  const addText = (field: StrategyTextField, b: string, a: string, label: string) => {
    const diff = extractReplacement(b, a)
    if (!diff) return
    textRules.push({ field, ...diff })
    if (!labels.includes(label)) labels.push(label)
  }
  addText('stem', before.stem ?? '', after.stem ?? '', '题干')
  addText('material', before.material ?? '', after.material ?? '', '材料')
  addText('analysis', before.analysis ?? '', after.analysis ?? '', '解析')
  for (let i = 0; i < 4; i += 1) addText(`options.${i}`, before.options?.[i] ?? '', after.options?.[i] ?? '', '选项')

  const answerOverride = normalizeAnswer(before.answer) !== normalizeAnswer(after.answer) ? normalizeAnswer(after.answer) : undefined
  const moduleOverride = String(before.module ?? '') !== String(after.module ?? '') ? String(after.module ?? '') : undefined
  const categoryOverride = String(before.category ?? '') !== String(after.category ?? '') ? String(after.category ?? '') : undefined
  if (answerOverride !== undefined) labels.push('答案')
  if (moduleOverride !== undefined) labels.push('模块')
  if (categoryOverride !== undefined) labels.push('类别')
  if (!textRules.length && !labels.length) return null

  return {
    id: `rs-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: Date.now(),
    questionId: after.id,
    fingerprint: fingerprintOf(before),
    summary: `${labels.join('、')}校对规则`,
    textRules,
    ...(answerOverride !== undefined ? { answerOverride } : {}),
    ...(moduleOverride !== undefined ? { moduleOverride } : {}),
    ...(categoryOverride !== undefined ? { categoryOverride } : {}),
  }
}

/** 读取已沉淀的拆题策略（按最新在前） */
export function loadStrategies(): RefineStrategy[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is RefineStrategy =>
      !!item && typeof item === 'object' && Array.isArray((item as RefineStrategy).textRules),
    ).slice(0, MAX_STRATEGIES)
  } catch {
    return []
  }
}

/** 保存一条策略；超出上限时丢弃最旧规则 */
export function saveStrategy(strategy: RefineStrategy): void {
  if (typeof window === 'undefined') return
  try {
    const all = loadStrategies().filter((s) => s.id !== strategy.id)
    all.unshift(strategy)
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(all.slice(0, MAX_STRATEGIES)))
  } catch {
    // localStorage 配额不足时静默：规则只是优化项，不影响主流程
  }
}

/** 把已沉淀规则应用到拆题结果；文本规则全局生效，字段覆盖仅对同一题生效 */
export function applyStrategies<T extends StrategyQuestion>(input: T, strategies: RefineStrategy[]): T {
  if (!strategies.length) return input
  const fingerprint = fingerprintOf(input)
  const result: T = { ...input, options: [...input.options] }
  for (const strategy of strategies) {
    for (const rule of strategy.textRules) {
      if (rule.field.startsWith('options.')) {
        const index = Number(rule.field.slice('options.'.length))
        if (!Number.isInteger(index) || index < 0 || index > 3) continue
        const options = [...result.options]
        const current = String(options[index] ?? '')
        if (current.includes(rule.find)) options[index] = current.split(rule.find).join(rule.replace)
        result.options = options as T['options']
      } else {
        const field = rule.field as 'stem' | 'material' | 'analysis'
        const current = String(result[field] ?? '')
        if (current.includes(rule.find)) {
          (result as unknown as Record<string, unknown>)[field] = current.split(rule.find).join(rule.replace)
        }
      }
    }
    if (fingerprint && strategy.fingerprint === fingerprint) {
      if (strategy.answerOverride !== undefined) result.answer = strategy.answerOverride
      if (strategy.moduleOverride !== undefined) result.module = strategy.moduleOverride
      if (strategy.categoryOverride !== undefined) result.category = strategy.categoryOverride as T['category']
    }
  }
  return result
}

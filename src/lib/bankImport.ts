import { BANK_CATEGORIES, BANK_MODULES, type AiDerivation, type BankCategory, type BankQuestion } from '../types'
import { formatQuestionText } from './utils'

/**
 * 把外部题库 JSON（可能来自 Obsidian 拆题流水线，或本站导出的题目数组）
 * 归一化成主站 BankQuestion[]。纯函数，不写库，方便单测。
 *
 * 兼容三种输入：
 *   1. BankQuestion[]（本站导出）
 *   2. { bank: BankQuestion[] }（备份格式）
 *   3. 外部拆题格式：options 为 { A|B|C|D: string }，日期字段为 created
 */
export interface BankImportResult {
  questions: BankQuestion[]
  errors: string[]
  /** 输入里被忽略的条数（字段缺失、无法解析） */
  skipped: number
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** 模块归一：外部「常识判断」→ 主站「常识」；未知值兜底「常识」 */
export function normalizeBankModule(raw: unknown): string {
  const text = String(raw ?? '').trim()
  if ((BANK_MODULES as readonly string[]).includes(text)) return text
  const alias: Record<string, string> = { 常识判断: '常识', 政治: '政治理论', 政治理论: '政治理论' }
  return alias[text] ?? '常识'
}

/** 选项归一：兼容 A/B/C/D 对象与定长数组，输出定长 4 项 */
function normalizeOptions(raw: unknown): string[] {
  const clean = (v: unknown) => formatQuestionText(String(v ?? '')).trim()
  if (Array.isArray(raw)) {
    const base = raw.slice(0, 4).map(clean)
    return [...base, ...Array(4 - base.length).fill('')]
  }
  if (isRecord(raw)) {
    return ['A', 'B', 'C', 'D'].map((c) => clean(raw[c]))
  }
  return ['', '', '', '']
}

/** 答案归一：大写、仅保留 A-D；去重后按字母序 */
export function normalizeBankAnswer(raw: unknown): string {
  const letters = Array.from(new Set(String(raw ?? '').toUpperCase().replace(/[^A-D]/g, ''))).sort()
  return letters.join('')
}

/**
 * 题目来源清洗：剥掉「· 官方答案 / AI答案待核对」等状态后缀，只保留套卷名与题号。
 * 来源字段用于展示与套卷分组，不应携带答案校对状态。
 */
export function cleanBankSource(raw?: string): string {
  if (!raw) return ''
  return String(raw)
    .split(/\s*[·•]\s*/)
    .map((part) => part.trim())
    .filter((part) => part && !/^(官方答案|AI答案待核对|查看答案|待核对)$/i.test(part))
    .join(' · ')
}

/** 时间戳归一：支持数字毫秒/秒、ISO 日期字符串，非法值用 now */
function normalizeTimestamp(raw: unknown, now: number): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw < 1e12 ? raw * 1000 : raw
  if (typeof raw === 'string' && raw.trim()) {
    const t = Date.parse(raw)
    if (Number.isFinite(t)) return t
  }
  return now
}

/** 拆题阶段 AI 初步答案：兼容主站 aiDerivation 对象与 Obsidian 的 aiAnswer/aiConfidence 字段 */
function normalizeAiDerivation(entry: Record<string, unknown>, now: number): AiDerivation | undefined {
  const raw = entry.aiDerivation
  let answer: string
  let confidence: 'high' | 'low'
  let derivedAt: number
  if (isRecord(raw)) {
    answer = normalizeBankAnswer(raw.answer)
    confidence = String(raw.confidence ?? '').toLowerCase() === 'high' ? 'high' : 'low'
    // derivedAt 是本应用内部字段，统一为毫秒时间戳；不像外部 created 字段那样按秒推断
    const parsedAt = typeof raw.derivedAt === 'string' ? Date.parse(raw.derivedAt) : Number(raw.derivedAt)
    derivedAt = Number.isFinite(parsedAt) && parsedAt >= 0 ? parsedAt : now
  } else {
    answer = normalizeBankAnswer(entry.aiAnswer)
    confidence = String(entry.aiConfidence ?? '').toLowerCase() === 'high' ? 'high' : 'low'
    derivedAt = now
  }
  if (!answer) return undefined
  return { answer, confidence, derivedAt }
}

export function normalizeBankImport(input: unknown, now = Date.now()): BankImportResult {
  const errors: string[] = []
  let raw: unknown = input
  if (isRecord(input) && Array.isArray(input.bank)) raw = input.bank
  if (!Array.isArray(raw)) {
    return { questions: [], errors: ['JSON 顶层必须是题目数组，或含 bank 数组的备份对象'], skipped: 0 }
  }

  const questions: BankQuestion[] = []
  let skipped = 0
  const seen = new Set<string>()

  raw.forEach((entry, index) => {
    if (!isRecord(entry)) {
      errors.push(`第 ${index + 1} 条不是对象，已跳过`)
      skipped++
      return
    }
    const stem = formatQuestionText(String(entry.stem ?? '')).trim()
    if (!stem) {
      errors.push(`第 ${index + 1} 条缺少题干，已跳过`)
      skipped++
      return
    }
    const answer = normalizeBankAnswer(entry.answer)
    const options = normalizeOptions(entry.options)
    if (options.filter(Boolean).length < 2) {
      errors.push(`第 ${index + 1} 条选项不足 2 个，已跳过`)
      skipped++
      return
    }

    // id：优先原 id（加前缀避免碰撞由调用方决定），否则生成稳定 id
    const rawId = String(entry.id ?? '').trim()
    const id = rawId || `imp-${now}-${index + 1}`
    if (seen.has(id)) {
      errors.push(`第 ${index + 1} 条 id 重复（${id}），已跳过`)
      skipped++
      return
    }
    seen.add(id)

    const categoryRaw = String(entry.category ?? '').trim()
    const category: BankCategory = (BANK_CATEGORIES as readonly string[]).includes(categoryRaw)
      ? categoryRaw as BankCategory
      : (answer.length > 1 ? '多选题' : '单选题')

    const createdAt = normalizeTimestamp(entry.createdAt ?? entry.created, now)
    const material = formatQuestionText(String(entry.material ?? '')).trim()
    const analysis = formatQuestionText(String(entry.analysis ?? '')).trim()
    const sourceParts = [String(entry.source ?? '').trim()]
    // 外部 tags 在题库里无对应字段，拼进 source 保留信息
    if (Array.isArray(entry.tags) && entry.tags.length) {
      sourceParts.push(`标签：${entry.tags.map(String).filter((t) => t && t !== '[]').join('、')}`)
    }
    const source = cleanBankSource(sourceParts.filter(Boolean).join(' · '))
    const no = typeof entry.no === 'number' && Number.isFinite(entry.no) ? entry.no : undefined
    // 无题号时按导入文件中的先后顺序落库，避免随机 UUID 把拆题顺序打乱
    const order = typeof entry.order === 'number' && Number.isFinite(entry.order) ? entry.order : index
    const aiDerivation = normalizeAiDerivation(entry, now)

    questions.push({
      id,
      category,
      module: normalizeBankModule(entry.module),
      material,
      stem,
      options,
      answer,
      analysis,
      images: Array.isArray(entry.images) ? entry.images.map(String) : [],
      source: source || undefined,
      no,
      order,
      materialHtml: typeof entry.materialHtml === 'string' && entry.materialHtml.trim() ? entry.materialHtml : undefined,
      materialGroupId: typeof entry.materialGroupId === 'string' && entry.materialGroupId.trim() ? entry.materialGroupId : undefined,
      subModule: String(entry.subModule ?? '').trim() || undefined,
      ...(aiDerivation ? { aiDerivation } : {}),
      createdAt,
      updatedAt: now,
    })
  })

  return { questions, errors, skipped }
}

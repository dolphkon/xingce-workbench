/**
 * 题库后台（bank）↔ 错题库（mistakes）共有题目内容与解析统一。
 *
 * 从题库推送到错题库时 Mistake.bankId 指向 BankQuestion.id；历史数据也可能仅题干相同。
 * 两侧各自维护专属字段（错题掌握度/笔记/复盘统计、题库题号/页码/套卷归属），但共有题目
 * 内容与解析必须同源：任一侧编辑保存后立即同步另一侧，并在打开编辑前按版本对齐，
 * 避免重复维护导致一侧看到旧解析。
 */
import { put, readCachedAll } from './db'
import { stemFingerprint } from './materialBackfill'
import { richTextToPlain, sanitizeRichHtml } from './richText'
import { formatAnalysisText, formatQuestionText } from './utils'
import type { BankQuestion, Mistake } from '../types'

/** 题干匹配键：去除材料/题目标记与空白标点，兼容两端格式差异 */
export function questionKey(text?: string): string {
  const raw = String(text ?? '')
    .replace(/【共用材料】[\s\S]*?【题目】/g, '')
    .replace(/【题目】/g, '')
  return stemFingerprint(raw)
}

function usableKey(key: string): boolean {
  return key.length >= 8
}

/** 按 bankId 优先、题干指纹兜底定位同一道题在错题库的记录 */
export function findLinkedMistake(q: BankQuestion, mistakes = readCachedAll('mistakes')): Mistake | undefined {
  const byId = q.id ? mistakes.find((m) => m.bankId && m.bankId === q.id) : undefined
  if (byId) return byId
  const key = questionKey(q.stem)
  if (!usableKey(key)) return undefined
  return mistakes.find((m) => questionKey(m.title) === key)
}

/** 按 bankId 优先、题干指纹兜底定位同一道题在题库的记录 */
export function findLinkedBank(m: Mistake, banks = readCachedAll('bank')): BankQuestion | undefined {
  const byId = m.bankId ? banks.find((b) => b.id === m.bankId) : undefined
  if (byId) return byId
  const key = questionKey(m.title)
  if (!usableKey(key)) return undefined
  return banks.find((b) => questionKey(b.stem) === key)
}

interface SharedFields {
  stem: string
  material: string
  materialHtml?: string
  options: string[]
  answer: string
  analysis: string
  analysisHtml?: string
  source?: string
}

function sharedFromBank(q: BankQuestion): SharedFields {
  return {
    stem: formatQuestionText(q.stem ?? ''),
    material: formatQuestionText(q.material ?? ''),
    materialHtml: q.materialHtml || undefined,
    options: (q.options ?? []).map((o) => formatQuestionText(o)),
    answer: (q.answer ?? '').trim().toUpperCase().replace(/[^A-D]/g, ''),
    analysis: formatAnalysisText(q.analysis ?? ''),
    analysisHtml: sanitizeRichHtml(q.analysisHtml || '') || undefined,
    source: q.source,
  }
}

function sharedFromMistake(m: Mistake): SharedFields {
  const safeHtml = sanitizeRichHtml(m.materialHtml || '') || undefined
  return {
    stem: formatQuestionText(m.title ?? ''),
    material: formatQuestionText(m.material || richTextToPlain(safeHtml || '')),
    materialHtml: safeHtml,
    options: (m.options ?? []).map((o) => formatQuestionText(o)),
    answer: (m.answer ?? '').trim().toUpperCase().replace(/[^A-D]/g, ''),
    analysis: formatAnalysisText(m.analysis ?? ''),
    analysisHtml: sanitizeRichHtml(m.analysisHtml || '') || undefined,
    source: m.source,
  }
}

function sharedEqual(a: SharedFields, b: SharedFields): boolean {
  return a.stem === b.stem
    && a.material === b.material
    && (a.materialHtml ?? '') === (b.materialHtml ?? '')
    && a.options.join('\u0000') === b.options.join('\u0000')
    && a.answer === b.answer
    && a.analysis === b.analysis
    && (a.analysisHtml ?? '') === (b.analysisHtml ?? '')
    && (a.source ?? '') === (b.source ?? '')
}

function applySharedToMistake(m: Mistake, s: SharedFields, bankId?: string): Mistake {
  return {
    ...m,
    title: s.stem,
    material: s.material,
    materialHtml: s.materialHtml,
    options: s.options,
    answer: s.answer,
    analysis: s.analysis,
    analysisHtml: s.analysisHtml,
    source: s.source,
    bankId: bankId ?? m.bankId,
  }
}

function applySharedToBank(q: BankQuestion, s: SharedFields): BankQuestion {
  return {
    ...q,
    stem: s.stem,
    material: s.material,
    materialHtml: s.materialHtml,
    options: s.options,
    answer: s.answer,
    analysis: s.analysis,
    analysisHtml: s.analysisHtml,
    source: s.source,
  }
}

/** 题库校对保存后：把共有内容与解析同步到关联错题，保留错题专属字段 */
export async function syncBankToMistake(q: BankQuestion): Promise<Mistake | null> {
  const m = findLinkedMistake(q)
  if (!m) return null
  const shared = sharedFromBank(q)
  if (sharedEqual(shared, sharedFromMistake(m)) && m.bankId === q.id) return null
  const now = Math.max(Date.now(), Number(m.updatedAt ?? 0) + 1, Number(q.updatedAt ?? 0))
  const next: Mistake = { ...applySharedToMistake(m, shared, q.id), updatedAt: now }
  await put('mistakes', next)
  return next
}

/** 错题编辑保存后：把共有内容与解析同步到关联题库题，保留题库元数据 */
export async function syncMistakeToBank(m: Mistake): Promise<BankQuestion | null> {
  const q = findLinkedBank(m)
  if (!q) return null
  const shared = sharedFromMistake(m)
  if (sharedEqual(shared, sharedFromBank(q)) && m.bankId === q.id) return null
  const now = Math.max(Date.now(), Number(q.updatedAt ?? 0) + 1, Number(m.updatedAt ?? 0))
  const next: BankQuestion = { ...applySharedToBank(q, shared), updatedAt: now }
  await put('bank', next)
  return next
}

/**
 * 打开错题编辑前对齐：按 updatedAt 取新的一侧，把最新解析与共有内容收敛到两侧，
 * 返回用于表单初值的最新错题对象（跨设备同步来的新版题库解析也能立刻展示）。
 */
export function reconcileMistakeWithBank(m?: Mistake): Mistake | undefined {
  if (!m) return m
  const q = findLinkedBank(m)
  if (!q) return m
  const mShared = sharedFromMistake(m)
  const qShared = sharedFromBank(q)
  if (sharedEqual(mShared, qShared) && m.bankId === q.id) return m
  const now = Math.max(Date.now(), Number(m.updatedAt ?? 0) + 1, Number(q.updatedAt ?? 0) + 1)
  if (Number(q.updatedAt ?? 0) > Number(m.updatedAt ?? 0)) {
    const next: Mistake = { ...applySharedToMistake(m, qShared, q.id), updatedAt: now }
    void put('mistakes', next)
    return next
  }
  void put('bank', { ...applySharedToBank(q, mShared), updatedAt: now })
  return { ...m, bankId: q.id }
}

/** 打开题库校对前对齐：按 updatedAt 取新的一侧，返回用于校对表单初值的最新题库题 */
export function reconcileBankWithMistake(q?: BankQuestion): BankQuestion | undefined {
  if (!q) return q
  const m = findLinkedMistake(q)
  if (!m) return q
  const mShared = sharedFromMistake(m)
  const qShared = sharedFromBank(q)
  if (sharedEqual(mShared, qShared) && m.bankId === q.id) return q
  const now = Math.max(Date.now(), Number(q.updatedAt ?? 0) + 1, Number(m.updatedAt ?? 0) + 1)
  if (Number(m.updatedAt ?? 0) > Number(q.updatedAt ?? 0)) {
    const next: BankQuestion = { ...applySharedToBank(q, mShared), updatedAt: now }
    void put('bank', next)
    return next
  }
  void put('mistakes', { ...applySharedToMistake(m, qShared, q.id), updatedAt: now })
  return q
}

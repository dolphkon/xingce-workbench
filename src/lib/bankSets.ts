/**
 * 题库套卷分组：把散落在 bank 集合里的题目按来源聚合成「套卷」，
 * 供题库管理页左侧列表展示、一键推送到前台（在线刷题）使用。
 */
import { put, readCachedAll } from './db'
import type { BankQuestion, Paper, QuizQuestion } from '../types'
import { bankQuestionToQuiz } from './bankSync'

/** 没有来源信息的题目归入此组 */
export const UNGROUPED_SET = '未分组题目'

/** 稳定字符串哈希，保证套卷 ID 跨刷新一致（推送幂等、选中态不丢） */
function hashName(name: string): string {
  let h = 5381
  for (let i = 0; i < name.length; i++) h = ((h << 5) + h + name.charCodeAt(i)) | 0
  return (h >>> 0).toString(36)
}

/**
 * 从 source 中提取套卷名：剥掉「 · 第N题 · 官方答案」这类逐题后缀。
 * 例：四海公考2026下半年一期行测套题1 · 第21题 · 官方答案 → 四海公考2026下半年一期行测套题1
 */
export function extractSetName(source?: string): string {
  if (!source || !source.trim()) return UNGROUPED_SET
  const cleaned = source
    .split(/\s*[·•]\s*第\s*\d+\s*题/)[0]
    .replace(/\s*[·•]\s*(官方答案|AI答案待核对|查看答案|待核对).*$/i, '')
    .trim()
  return cleaned || UNGROUPED_SET
}

export interface BankSet {
  /** 稳定 ID：set-<hash> */
  id: string
  /** 套卷名（展示用） */
  name: string
  questions: BankQuestion[]
  /** 总题数 */
  count: number
  /** 已有答案的题数 */
  answeredCount: number
  /** 是否已推送到前台 */
  published: boolean
}

/** 按套卷名聚合题库；按题号排序，套卷按题数降序 */
export function groupBankIntoSets(items: BankQuestion[], publishedNames: Set<string> = new Set()): BankSet[] {
  const map = new Map<string, BankQuestion[]>()
  items.forEach((q) => {
    const name = extractSetName(q.source)
    const arr = map.get(name) ?? []
    arr.push(q)
    map.set(name, arr)
  })
  return Array.from(map.entries()).map(([name, questions]) => ({
    id: `set-${hashName(name)}`,
    name,
    questions: questions.slice().sort((a, b) => (a.no ?? 0) - (b.no ?? 0) || a.createdAt - b.createdAt),
    count: questions.length,
    answeredCount: questions.filter((q) => q.answer.trim()).length,
    published: publishedNames.has(name),
  })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh'))
}

/** 把一套题库题转成可推送到在线刷题的 Paper；existing 用于幂等更新 */
export function bankSetToPaper(set: BankSet, existing?: Paper): Paper {
  const now = Date.now()
  const questions: QuizQuestion[] = set.questions.map((q) => bankQuestionToQuiz(q))
  return {
    id: existing?.id ?? `paper-${set.id}`,
    title: set.name,
    fileName: set.name,
    fileType: '题库套卷',
    questions,
    parseMethod: '题库套卷推送',
    questionCount: questions.length,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  }
}

/** 题库套卷的判定标记：与 bankSetToPaper 写入的 fileType/parseMethod 对齐 */
export const BANK_PAPER_FILE_TYPE = '题库套卷'

/**
 * 按当前题库重建已发布的「题库套卷」Paper，修复刷题顺序与题库管理不一致。
 *
 * 根因：Paper 是推送那一刻的 questions 快照。题库侧补题/种子合并/校对后，
 * 题库管理按 no 排序展示的是新数据，但在线刷题仍读旧快照——表现就是同一题号
 * 在两页对应的题目对不上（如管理页第 76 题是判断推理、刷题页第 76 题是数量关系）。
 *
 * 只处理 fileType === '题库套卷' 的卷子，文档拆题生成的卷子保持原样。
 * 已有 Paper 按 title 匹配套卷，沿用其 id/createdAt，保证答题记录、会话 ID 不变。
 *
 * @returns 实际发生变化的 Paper 数量
 */
export async function rebuildPublishedPapers(bank?: BankQuestion[]): Promise<number> {
  const allBank = bank ?? readCachedAll('bank')
  const papers = readCachedAll('papers')
  const targets = papers.filter((p) => p.fileType === BANK_PAPER_FILE_TYPE)
  if (!targets.length) return 0

  const sets = groupBankIntoSets(allBank)
  let changed = 0
  for (const paper of targets) {
    const set = sets.find((s) => s.name === paper.title)
    // 题库里该套卷已不存在（被清空）时不重建，避免把空卷推给前台
    if (!set || !set.questions.length) continue
    const rebuilt = bankSetToPaper(set, paper)
    // 题号顺序、题目内容、题数任一变化都写回；用 id 序列 + 更新时间快速判定
    const same = rebuilt.questionCount === paper.questionCount
      && rebuilt.questions.every((q, i) => q.id === paper.questions[i]?.id
        && q.title === paper.questions[i]?.title
        && (q.images?.length ?? 0) === (paper.questions[i]?.images?.length ?? 0))
    if (same) continue
    await put('papers', rebuilt)
    changed += 1
  }
  return changed
}

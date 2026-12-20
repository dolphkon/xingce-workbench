/**
 * mistakeDedupe.ts — 错题库内容级去重（纯函数、零浏览器依赖，便于单测）。
 *
 * 背景（2026-12-20）：同一道题跨考试类别/套卷重复录入，产生不同 id 但内容相同的错题；
 * 云同步把各端副本都拉下来后，错题库列表与刷题/详情翻页出现连续重复题。
 * iPad 端早有 ebQuestionKey/ebDedupQuestions 内容级去重，Web 端一直缺失。
 *
 * 指纹口径与 iPad 对齐：module + 归一化 title + 归一化 options。
 * 保守策略：题干与选项都为空时无法判定身份 → 返回空指纹，工具类保留该条不去重，避免误删。
 *
 * 去重时严格保留用户数据：以「信息最全 + 复习进度最强」的一条为基准，
 * 把其它重复条的笔记/解析/图片/复习计数/艾宾浩斯档位等合并进来（取更优值），
 * 不丢用户校对与学习进度；其余重复项走墓碑删除。
 */
import type { Mistake } from '../types'

function norm(s: unknown): string {
  return String(s ?? '')
    .replace(/^[【\[]共用材料[】\]][\s\S]*?[【\[]题目[】\]]/, '')
    .replace(/\s+/g, '')
    .replace(/[，。、（）()：:；;？?！!“”"《》·\-—,.;]/g, '')
    .toLowerCase()
}

/** 内容指纹：模块 + 题干 + 选项；无法判定时返回空串（保留、不去重） */
export function mistakeFingerprint(m: Pick<Mistake, 'title' | 'options' | 'type'>): string {
  const title = norm(m.title)
  const options = (Array.isArray(m.options) ? m.options : []).map(norm).filter(Boolean).join('|')
  if (!title && !options) return ''
  return `${String(m.type ?? '').toLowerCase()}|${title}|${options}`
}

/** 信息完整度 + 复习进度评分：越大越适合作为保留基准 */
function score(m: Mistake): number {
  const imgs = (Array.isArray(m.images) ? m.images : []).filter(Boolean).length
  const mats = (Array.isArray(m.materialImages) ? m.materialImages : []).filter(Boolean).length
  return imgs * 8
    + mats * 4
    + (m.notes && m.notes.length ? 6 : 0)
    + (m.analysisHtml && m.analysisHtml.length ? 4 : 0)
    + (m.analysis && m.analysis.length ? 1 : 0)
    + (m.reviewCount ?? 0) * 2
    + (m.correctCount ?? 0)
    + (m.ebStage ?? 0)
    + (m.lastReviewedAt ?? 0) / 1e12
}

/** 合并若干条同题错题的用户字段，返回信息最全的版本（基准 base 的 id 保留） */
export function mergeMistakes(base: Mistake, ...extras: Mistake[]): Mistake {
  const pickImages = (...arrays: (string[] | undefined)[]): string[] => {
    // 并集去重，保留各方图片（不同端可能各存了部分图）
    return Array.from(new Set(arrays.flatMap((a) => (a ?? []).filter(Boolean))))
  }
  const longer = (...values: (string | undefined)[]): string | undefined => {
    return values.reduce<string | undefined>((best, cur) => ((cur ?? '').length > (best ?? '').length ? cur : best), undefined)
  }
  const out: Mistake = { ...base }
  out.images = pickImages(base.images, ...extras.map((e) => e.images))
  if (out.images.length) out.materialImages = pickImages(base.materialImages, ...extras.map((e) => e.materialImages))
  const notes = longer(base.notes, ...extras.map((e) => e.notes))
  if (notes) out.notes = notes
  const analysisHtml = longer(base.analysisHtml, ...extras.map((e) => e.analysisHtml))
  if (analysisHtml) out.analysisHtml = analysisHtml
  const analysis = longer(base.analysis, ...extras.map((e) => e.analysis))
  if (analysis) out.analysis = analysis
  out.reviewCount = Math.max(base.reviewCount ?? 0, ...extras.map((e) => e.reviewCount ?? 0))
  out.correctCount = Math.max(base.correctCount ?? 0, ...extras.map((e) => e.correctCount ?? 0))
  out.ebStage = Math.max(base.ebStage ?? 0, ...extras.map((e) => e.ebStage ?? 0))
  out.accuracy = Math.max(base.accuracy ?? 0, ...extras.map((e) => e.accuracy ?? 0))
  out.lastReviewedAt = Math.max(base.lastReviewedAt ?? 0, ...extras.map((e) => e.lastReviewedAt ?? 0))
  out.createdAt = Math.min(base.createdAt ?? 0, ...extras.map((e) => e.createdAt ?? 0)) || base.createdAt
  // 标签并集
  out.tags = Array.from(new Set([...(base.tags ?? []), ...extras.flatMap((e) => e.tags ?? [])]))
  return out
}

/** 读取层去重：同指纹只返回一条（信息最全者），不修改 store。用于立即消除界面重复。 */
export function dedupeMistakes<T extends Mistake>(items: T[]): T[] {
  const groups = new Map<string, T[]>()
  const noKey: T[] = []
  for (const item of items) {
    const fp = mistakeFingerprint(item)
    if (!fp) { noKey.push(item); continue }
    const arr = groups.get(fp) ?? []
    arr.push(item)
    groups.set(fp, arr)
  }
  const out: T[] = [...noKey]
  groups.forEach((group) => {
    if (group.length === 1) { out.push(group[0]); return }
    const sorted = [...group].sort((a, b) => score(b as Mistake) - score(a as Mistake) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    // 读取层不改数据；仅合并到临时对象用于展示（图片/笔记取并集）
    out.push(mergeMistakes(sorted[0] as Mistake, ...(sorted.slice(1) as Mistake[])) as T)
  })
  return out
}

export interface MistakeDedupePlan {
  /** 合并后的保留项（写回 store，覆盖云端污染版） */
  toPut: Mistake[]
  /** 被合并掉的重复项 id（走墓碑） */
  toDelete: string[]
  /** 合并组数 */
  merged: number
}

/**
 * 生成 store 层去重计划：同指纹合并为一条（写回），其余走墓碑删除。
 * @param items 本地错题（IndexedDB 真源）
 * @param deleted 删除墓碑集合
 * @param now 写回时间戳（大于污染版，确保云同步覆盖）
 */
export function planMistakeDedupe(items: Mistake[], deleted: Iterable<string> = [], now: number = Date.now()): MistakeDedupePlan {
  const tombstoned = new Set(deleted)
  const groups = new Map<string, Mistake[]>()
  const result: MistakeDedupePlan = { toPut: [], toDelete: [], merged: 0 }
  for (const item of items) {
    if (!item || tombstoned.has(item.id)) continue
    const fp = mistakeFingerprint(item)
    if (!fp) continue
    const arr = groups.get(fp) ?? []
    arr.push(item)
    groups.set(fp, arr)
  }
  groups.forEach((group) => {
    if (group.length < 2) return
    const sorted = [...group].sort((a, b) => score(b) - score(a) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    const keep = mergeMistakes(sorted[0], ...sorted.slice(1))
    keep.updatedAt = now
    result.toPut.push(keep)
    for (const dup of sorted.slice(1)) result.toDelete.push(dup.id)
    result.merged += 1
  })
  return result
}

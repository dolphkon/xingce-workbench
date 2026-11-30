import type { BankQuestion } from '../types'

/**
 * 官方题库种子自动合并规划（纯函数，无副作用，便于单测）。
 *
 * 背景：题库数据是「本地优先」的——真实数据存在浏览器 IndexedDB 的 bank 表，
 * `src/data/officialBank.json` 只是种子文件，不会自动覆盖已有副本。所以种子更新后
 * （例如 Obsidian 补图、修题），老用户的库里仍是旧内容，表现为「线上缺题 / 没图」。
 *
 * 本模块负责算出「种子相对本地副本需要写入哪些记录」，规则：
 *   - 本地已删除（墓碑）的题不复活，避免覆盖用户的删除意图；
 *   - 本地没有的题 → 新增；
 *   - 内容字段有差异 → 更新（保留本地 createdAt，更新时间戳以便同步层取新值）；
 *   - 内容完全一致 → 跳过，避免无谓写库。
 */
const CONTENT_KEYS = ['stem', 'material', 'analysis', 'answer', 'module', 'no', 'subModule'] as const

export interface BankSeedMergePlan {
  /** 需要写入的记录（新增 + 内容有变化） */
  toWrite: BankQuestion[]
  /** 新增条数 */
  added: number
  /** 更新条数 */
  updated: number
  /** 因本地墓碑而跳过的题 id */
  skipped: string[]
}

function sameContent(a: BankQuestion, b: BankQuestion): boolean {
  for (const key of CONTENT_KEYS) {
    const left = (a as unknown as Record<string, unknown>)[key] ?? ''
    const right = (b as unknown as Record<string, unknown>)[key] ?? ''
    if (String(left) !== String(right)) return false
  }
  if (JSON.stringify(a.options ?? []) !== JSON.stringify(b.options ?? [])) return false
  if (JSON.stringify(a.images ?? []) !== JSON.stringify(b.images ?? [])) return false
  // hasImage 是派生字段，跟着 images 走；但历史数据可能存在不一致，这里一并对齐
  if (Boolean(a.hasImage) !== Boolean(b.hasImage)) return false
  return true
}

export function planBankSeedMerge(
  seed: BankQuestion[],
  existing: BankQuestion[],
  deleted: Iterable<string> = [],
  now: number = Date.now(),
): BankSeedMergePlan {
  const tombstoned = new Set(deleted)
  const byId = new Map(existing.map((item) => [item.id, item]))
  const toWrite: BankQuestion[] = []
  const skipped: string[] = []
  let added = 0
  let updated = 0

  for (const item of seed) {
    if (!item || !item.id) continue
    if (tombstoned.has(item.id)) {
      skipped.push(item.id)
      continue
    }
    const current = byId.get(item.id)
    if (!current) {
      toWrite.push(item)
      added += 1
      continue
    }
    if (sameContent(current, item)) continue
    toWrite.push({
      ...item,
      // 保留本地创建时间，避免列表按 createdAt 排序时位置跳动
      createdAt: current.createdAt ?? item.createdAt ?? now,
      updatedAt: now,
    })
    updated += 1
  }

  return { toWrite, added, updated, skipped }
}

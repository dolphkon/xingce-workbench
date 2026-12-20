/**
 * bankReconcile.ts — 题库数据对账自愈（纯函数 + 轻量摘要，零浏览器依赖，便于单测）。
 *
 * 背景（2026-12-20 跨端紊乱）：
 *   题库本地优先，旧逻辑用一次性 localStorage 标记（种子版本/选项修复/图片回填）
 *   判断"是否已处理"。一旦某台设备同步到残缺/污染数据（题数少、碎片卷、图片被清空），
 *   但标记已是完成态，autoSyncOfficialBank 直接 return，坏数据永久固化；云同步再按
 *   updatedAt 把坏版扩散到其它端，表现为"本台正常、他机重复/漏题/资料分析无图"。
 *
 * 方案：以官方 seed 为权威基准做**幂等对账**，触发条件用"数据摘要"而非固定版本号——
 *   数据一旦被污染/同步，摘要变化即触发自愈，自愈后摘要稳定即跳过，杜绝标记写死。
 *
 * 匹配键设计（关键）：
 *   - 对齐 seed 一律用 **id**（`ob-*` 稳定主键），绝不使用 stem 单键——
 *     seed 里不同年份/卷子存在大量同题干真题，用 stem 会把它们误判为重复而误删。
 *   - 仅在识别"本地多出来的副本"时用完整指纹（stem+module+source+no），
 *     且只针对 id 不在 seed 的用户侧副本，避免误伤任何 seed 题。
 *
 * 自愈规则（严格保留用户校对产物）：
 *   1. 墓碑优先：用户删除的题（deleted）不复活、不参与对账；
 *   2. 补齐缺失：seed 有、本地无（按 id）→ 补入；
 *   3. 字段修复：本地有该 id → source 归一（消碎片卷）、补 no/module、回填图；
 *   4. 去重：id 不在 seed 且完整指纹命中 seed → 墓碑删除多余副本；
 *   answer / analysis / answerReview / aiDerivation 等用户字段一律保留本地值。
 */
import type { BankQuestion } from '../types'

/** 题干归一化：去空白与标点 */
function normalizedStem(stem: unknown): string {
  return String(stem ?? '').replace(/\s+/g, '').replace(/[，。、（）()：:；;？?！!“”"《》·\-—]/g, '')
}

/**
 * 完整指纹：题干 + 模块 + 来源 + 原文题号。仅用于识别"本地多出来的重复副本"，
 * 不用于对齐 seed（对齐一律用 id，避免同题干真题被误删）。
 */
export function bankFingerprint(q: Pick<BankQuestion, 'stem' | 'module' | 'source' | 'no'>): string {
  return `${normalizedStem(q.stem)}|${String(q.module ?? '')}|${String(q.source ?? '')}|${q.no ?? ''}`
}

function hasImage(q: BankQuestion): boolean {
  return Array.isArray(q.images) && q.images.some((s) => typeof s === 'string' && s.length > 0)
}

export interface BankReconcilePlan {
  /** 需要写入的记录（补入 / 补全 / 归一 source / 回填图） */
  toPut: BankQuestion[]
  /** 需要删除的重复题 id（走墓碑） */
  toDelete: string[]
  /** 新补入条数 */
  added: number
  /** 去重删除条数 */
  deduped: number
  /** 回填图片条数 */
  imagesFixed: number
  /** 归一 source 条数 */
  sourceFixed: number
  /** 修正题号/模块条数 */
  fieldsFixed: number
}

/**
 * 以 seed 为权威，生成本地题库的幂等对账计划。
 * @param seed 官方题库（权威基准）
 * @param local 本地题库（IndexedDB 真源）
 * @param deleted 删除墓碑 id 集合
 * @param now 写入时间戳（用当前时间确保 updatedAt 大于污染版，云同步可覆盖）
 */
export function planBankReconcile(
  seed: BankQuestion[],
  local: BankQuestion[],
  deleted: Iterable<string> = [],
  now: number = Date.now(),
): BankReconcilePlan {
  const tombstoned = new Set(deleted)
  const result: BankReconcilePlan = {
    toPut: [], toDelete: [], added: 0, deduped: 0, imagesFixed: 0, sourceFixed: 0, fieldsFixed: 0,
  }

  // seed 权威索引：按 id
  const seedById = new Map<string, BankQuestion>()
  const seedFingerprints = new Set<string>()
  for (const s of seed) {
    if (!s || !s.id) continue
    seedById.set(s.id, s)
    seedFingerprints.add(bankFingerprint(s))
  }

  // 本地索引：按 id（跳过墓碑题）
  const localById = new Map<string, BankQuestion>()
  for (const q of local) {
    if (!q || tombstoned.has(q.id)) continue
    localById.set(q.id, q)
  }

  // 1) 按 id 修复本地已有题：归一 source、补 no/module、回填图片（保留用户校对字段）
  localById.forEach((q, id) => {
    const authoritative = seedById.get(id)
    if (!authoritative) return // 用户自建题，不按 seed 改
    const next: BankQuestion = { ...q }
    let changed = false
    if (String(q.source ?? '') !== String(authoritative.source ?? '')) {
      next.source = authoritative.source
      changed = true
      result.sourceFixed += 1
    }
    if (q.no == null && authoritative.no != null) { next.no = authoritative.no; changed = true; result.fieldsFixed += 1 }
    if (!q.module && authoritative.module) { next.module = authoritative.module; changed = true; result.fieldsFixed += 1 }
    if (!hasImage(q) && hasImage(authoritative)) {
      next.images = (authoritative.images ?? []).slice()
      next.hasImage = true
      changed = true
      result.imagesFixed += 1
    }
    if (changed) {
      next.updatedAt = now
      result.toPut.push(next)
    }
  })

  // 2) 补齐缺失题：seed 有、本地无（按 id）、非墓碑
  seed.forEach((s) => {
    if (!s || !s.id || tombstoned.has(s.id)) return
    if (localById.has(s.id)) return
    result.toPut.push({ ...s, updatedAt: now })
    result.added += 1
  })

  // 3) 去重：本地 id 不在 seed 中、且完整指纹命中 seed → 多余副本，墓碑删除
  localById.forEach((q, id) => {
    if (seedById.has(id)) return
    if (seedFingerprints.has(bankFingerprint(q))) {
      result.toDelete.push(id)
      result.deduped += 1
    }
  })

  return result
}

/** 轻量数据摘要：用于判断本地题库是否变化（变化才触发完整对账，避免每次启动加载 seed） */
export function bankDigest(items: BankQuestion[]): string {
  const parts = [...items]
    .filter((q) => q && q.id)
    .sort((a, b) => String(a.id).localeCompare(String(b.id)))
    .map((q) => {
      const imgCount = Array.isArray(q.images) ? q.images.filter((s) => typeof s === 'string' && s.length > 0).length : 0
      return `${q.id}:${q.updatedAt ?? 0}:${imgCount}:${String(q.source ?? '').slice(0, 80)}`
    })
  const str = parts.join('|')
  // djb2 hash，稳定且足够区分
  let h = 5381
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0
  return `${parts.length}.${(h >>> 0).toString(36)}`
}

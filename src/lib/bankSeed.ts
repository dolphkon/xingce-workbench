import { listAll, put, readCachedAll } from './db'
import { emitSyncApplied, readDeleted } from './snapshot'
import { planBankSeedMerge } from './bankSeedPlan'
import { rebuildPublishedPapers } from './bankSets'
import type { BankQuestion } from '../types'

/** 已合并到的种子版本（存 localStorage，跨会话有效） */
export const BANK_SEED_VERSION_KEY = 'xingce-bank-seed-version'

export interface BankSeedSyncResult {
  /** 种子题总数 */
  total: number
  /** 本次新增条数 */
  added: number
  /** 本次更新条数 */
  updated: number
  /** 种子签名 */
  sig: string
}

/**
 * 官方题库种子自动增量合并。
 *
 * 为什么需要它：题库是本地优先的，真实数据在 IndexedDB 的 bank 表里，`officialBank.json`
 * 只是首次导入用的种子。所以 Obsidian 侧补图/修题后重新发布，已有用户的库里仍是旧内容
 * （线上表现为「缺题」「图形题没图」），必须手点「同步官方题库」才会更新。
 *
 * 这里在应用启动时比对种子签名，变化时自动按 id 增量合并：补齐缺失题、刷新变化题，
 * 尊重本地墓碑（用户删掉的题不复活），不动用户自建的题。
 *
 * 成本控制：先读几十字节的 officialBankMeta.json，签名一致直接返回，不加载 670KB 题库 chunk。
 */
export async function autoSyncOfficialBank(): Promise<BankSeedSyncResult | null> {
  if (typeof window === 'undefined') return null

  let sig = ''
  try {
    const meta = (await import('../data/officialBankMeta.json')).default as { sig?: string }
    sig = String(meta?.sig ?? '')
  } catch {
    // 没有 meta（老版本产物）时静默跳过，不影响其他功能
    return null
  }
  if (!sig) return null
  try {
    if (window.localStorage.getItem(BANK_SEED_VERSION_KEY) === sig) return null
  } catch {
    // localStorage 不可用时按未合并处理
  }

  const seedModule = await import('../data/officialBank.json')
  const seed = (Array.isArray(seedModule.default) ? seedModule.default : []) as BankQuestion[]
  if (!seed.length) {
    markSeedVersion(sig)
    return null
  }

  let existing = readCachedAll('bank')
  // 缓存可能因 localStorage 配额写入失败而为空，回读 IndexedDB 再判断，避免误标种子版本
  if (!existing.length) existing = await listAll('bank')
  // 只在「已经导入过官方题库」的库上做增量合并：空库保持空态，交给题库页的「载入官方题库」显式入口，
  // 避免新用户首次访问就被无声写入 670KB 题库（含 base64 图）。
  // 注意：这里也必须先记下种子版本，否则用户随后手动导入同版本题库后刷新，
  // 种子合并会把本地编辑过的题目按原始种子内容覆盖回去（编辑保存后刷新失效的根因）。
  if (!existing.some((item) => String(item.id).startsWith('ob-'))) {
    markSeedVersion(sig)
    return null
  }
  const deleted = readDeleted('bank')
  const plan = planBankSeedMerge(seed, existing, deleted, Date.now())

  // 分批写入，避免一次性触发过多同步事件与 localStorage 序列化
  for (let i = 0; i < plan.toWrite.length; i += 20) {
    await Promise.all(plan.toWrite.slice(i, i + 20).map((item) => put('bank', item)))
  }
  // 题库变了，已推送到前台的套卷是旧的 questions 快照——必须同步重建，
  // 否则在线刷题题号/题目与题库管理对不上（本次修复的线上问题）。
  // put 会同步写缓存，所以重建时读缓存拿到的已是合并后的最新题库。
  if (plan.toWrite.length) await rebuildPublishedPapers()

  // 已挂载的题库页/刷题页监听该事件，重新读取缓存即可看到新数据
  if (plan.toWrite.length) emitSyncApplied()

  markSeedVersion(sig)

  return { total: seed.length, added: plan.added, updated: plan.updated, sig }
}

/** 记录已合并的种子版本；写失败时下次启动重跑合并，planBankSeedMerge 是幂等的 */
function markSeedVersion(sig: string): void {
  try {
    window.localStorage.setItem(BANK_SEED_VERSION_KEY, sig)
  } catch {
    // localStorage 不可用时忽略
  }
}

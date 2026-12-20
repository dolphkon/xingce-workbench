import { listAll, put, readCachedAll, remove } from './db'
import { emitSyncApplied, readDeleted } from './snapshot'
import { planBankSeedMerge, planImageBackfill, planOptionTextRepair } from './bankSeedPlan'
import { planBankReconcile, bankDigest } from './bankReconcile'
import { rebuildPublishedPapers } from './bankSets'
import { resolveSeedSig } from './bankIndex'
import type { BankQuestion } from '../types'

/** 已合并到的种子版本（存 localStorage，跨会话有效） */
export const BANK_SEED_VERSION_KEY = 'xingce-bank-seed-version'

/**
 * 选项文本一次性修复版本。历史版本把多空选项空格吞掉、尾部串入模块标题，
 * 本地 IndexedDB 里已污染的官方题靠种子合并（sig 相同则跳过）修不回来，
 * 需要独立版本号触发一次「只换 options、保留用户校对字段」的精准迁移。
 */
const OPTION_REPAIR_KEY = 'xingce-option-text-repair-version'
// v2：v1 只按 ob- 前缀匹配，旧格式 ID（q-/uid()）用户被漏修却被标记完成；
// v2 改为内容指纹匹配（source+no+module），并强制这批用户重跑一次。
const OPTION_REPAIR_VERSION = 'v3-partial-pollution-rerender-20261209'

/**
 * 图片回填一次性版本。官方题库图片在某个版本后才补进种子，老用户本地副本仍是
 * 无图旧版；种子合并按 sig 判断，sig 未变时不会重跑。用独立版本号触发一次
 * 「只补 images/hasImage、保留校对字段」的迁移（2026-12-12 图形题没图）。
 */
const IMAGE_BACKFILL_KEY = 'xingce-image-backfill-version'
const IMAGE_BACKFILL_VERSION = 'v1-official-images-20261212'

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
 * 成本控制：先读几十字节的分层索引（回退 officialBankMeta.json），签名一致直接返回，
 * 不加载 8MB 题库 chunk。二期按套拆包后，索引将登记各分册签名。
 */
export async function autoSyncOfficialBank(): Promise<BankSeedSyncResult | null> {
  if (typeof window === 'undefined') return null

  // 签名优先读分层索引（地基 C），索引缺失时回退 officialBankMeta.json（老版本产物兼容）
  const sig = await resolveSeedSig()
  if (!sig) return null

  // 判断是否都已处理：种子合并按签名，选项文本修复按独立版本号。
  // 两者任一未完成都要加载 seed（8MB chunk），但只加载一次、各自幂等。
  let seedSynced = false
  let optionRepaired = false
  let imageBackfilled = false
  try {
    seedSynced = window.localStorage.getItem(BANK_SEED_VERSION_KEY) === sig
    optionRepaired = window.localStorage.getItem(OPTION_REPAIR_KEY) === OPTION_REPAIR_VERSION
    imageBackfilled = window.localStorage.getItem(IMAGE_BACKFILL_KEY) === IMAGE_BACKFILL_VERSION
  } catch {
    // localStorage 不可用时按未处理，保证修复逻辑仍执行
  }
  if (seedSynced && optionRepaired && imageBackfilled) return null

  const seedModule = await import('../data/officialBank.json')
  const seed = (Array.isArray(seedModule.default) ? seedModule.default : []) as BankQuestion[]
  if (!seed.length) return null

  // 一次性选项文本迁移：独立于种子签名。老用户本地被吞空格/串标题的选项，
  // 靠 sig 相同的种子合并永远修不回来，必须从干净种子「只换 options」恢复。
  if (!optionRepaired) await repairOptionTextOnce(seed)

  // 一次性图片回填：独立于种子签名。老用户本地官方题是补图前的无图旧版，
  // 种子合并 sig 未变不会重跑；只补 images/hasImage，保留用户校对过的答案。
  if (!imageBackfilled) await backfillOfficialImagesOnce(seed)

  if (seedSynced) return null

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

/**
 * 一次性选项文本修复：从干净种子恢复被污染的官方题 options，
 * 只改 options 字段、保留用户校对过的答案/解析/审核状态。
 * 用独立版本号控制只跑一次；完成后重建已发布套卷快照并通知前端刷新。
 */
async function repairOptionTextOnce(seed: BankQuestion[]): Promise<void> {
  const local = await listAll('bank')
  // 空库（新用户尚未导入官方题库）不标记完成：将来导入后仍应执行一次迁移
  if (!local.length) return
  const plan = planOptionTextRepair(seed, local, readDeleted('bank'))
  for (let i = 0; i < plan.toWrite.length; i += 20) {
    await Promise.all(plan.toWrite.slice(i, i + 20).map((item) => put('bank', item)))
  }
  if (plan.toWrite.length) {
    await rebuildPublishedPapers()
    emitSyncApplied()
  }
  // 标记完成：迁移幂等且只针对历史污染，无需反复执行；写失败则下次启动重跑
  try {
    window.localStorage.setItem(OPTION_REPAIR_KEY, OPTION_REPAIR_VERSION)
  } catch {
    // localStorage 不可用时下次启动重跑，幂等安全
  }
}

/**
 * 一次性图片回填：给本地官方题里「无图旧版」补回种子里的官方图片。
 * 用独立版本号控制只跑一次；只写 images/hasImage，答案/解析/审核状态等用户产物原样保留。
 */
async function backfillOfficialImagesOnce(seed: BankQuestion[]): Promise<void> {
  const local = await listAll('bank')
  // 空库（新用户尚未导入官方题库）不标记完成：将来导入后仍应执行一次迁移
  if (!local.length) return
  const plan = planImageBackfill(seed, local, readDeleted('bank'))
  for (let i = 0; i < plan.toWrite.length; i += 20) {
    await Promise.all(plan.toWrite.slice(i, i + 20).map((item) => put('bank', item)))
  }
  if (plan.toWrite.length) {
    await rebuildPublishedPapers()
    emitSyncApplied()
  }
  // 标记完成：迁移幂等且只针对缺图官方题，无需反复执行；写失败则下次启动重跑
  try {
    window.localStorage.setItem(IMAGE_BACKFILL_KEY, IMAGE_BACKFILL_VERSION)
  } catch {
    // localStorage 不可用时下次启动重跑，幂等安全
  }
}

/** 记录已合并的种子版本；写失败时下次启动重跑合并，planBankSeedMerge 是幂等的 */
function markSeedVersion(sig: string): void {
  try {
    window.localStorage.setItem(BANK_SEED_VERSION_KEY, sig)
  } catch {
    // localStorage 不可用时忽略
  }
}

/* ------------------------------ 数据对账自愈 ------------------------------ */

/**
 * 对账摘要 key：记录「已对账到的数据摘要 + 种子签名」。
 * 与固定版本号不同——数据一旦变化（污染/同步/用户编辑）摘要即变，触发重新对账，
 * 彻底根治「标记写死导致坏数据无法自愈」。
 */
const RECONCILE_KEY = 'xingce-bank-reconcile-v1'

interface ReconcileMark { sig: string; digest: string }

function readReconcileMark(): ReconcileMark | null {
  try {
    const raw = window.localStorage.getItem(RECONCILE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as ReconcileMark
    return parsed && typeof parsed.sig === 'string' && typeof parsed.digest === 'string' ? parsed : null
  } catch {
    return null
  }
}

function writeReconcileMark(mark: ReconcileMark): void {
  try {
    window.localStorage.setItem(RECONCILE_KEY, JSON.stringify(mark))
  } catch {
    // 写失败下次重跑，幂等安全
  }
}

/**
 * 题库数据对账自愈（每次启动执行，幂等 + 摘要快速跳过）。
 *
 * 仅当「种子签名变化」或「本地数据摘要变化」时才加载 seed 做完整对账：
 *   - 正常设备：摘要稳定 → 零开销跳过；
 *   - 污染设备：坏数据摘要与上次不同 → 触发对账 → 补缺失/去重/归一 source/回填图；
 *   - 同步落地后数据变化 → 摘要变 → 再次对账，防止坏版经云同步反复扩散。
 *
 * 对账结果以 now 作为 updatedAt 写回，确保修复版时间戳大于污染版、经云同步覆盖其它端。
 */
export async function autoReconcileBank(): Promise<{ added: number; deduped: number; imagesFixed: number; sourceFixed: number } | null> {
  if (typeof window === 'undefined') return null
  const sig = await resolveSeedSig()
  if (!sig) return null

  const local = await listAll('bank')
  // 空库 / 尚未导入官方题库（无 ob- 题）不处理，交给用户显式导入
  if (!local.some((item) => String(item.id).startsWith('ob-'))) return null

  const digest = bankDigest(local)
  const mark = readReconcileMark()
  if (mark && mark.sig === sig && mark.digest === digest) return null

  const seedModule = await import('../data/officialBank.json')
  const seed = (Array.isArray(seedModule.default) ? seedModule.default : []) as BankQuestion[]
  if (!seed.length) return null

  const plan = planBankReconcile(seed, local, readDeleted('bank'), Date.now())
  if (plan.toPut.length || plan.toDelete.length) {
    for (let i = 0; i < plan.toPut.length; i += 20) {
      await Promise.all(plan.toPut.slice(i, i + 20).map((item) => put('bank', item)))
    }
    for (let i = 0; i < plan.toDelete.length; i += 20) {
      await Promise.all(plan.toDelete.slice(i, i + 20).map((id) => remove('bank', id)))
    }
    await rebuildPublishedPapers()
    emitSyncApplied()
  }
  // 记录对账后的目标摘要：下一次直接用修复后的数据比对，避免重复对账
  const after = await listAll('bank')
  writeReconcileMark({ sig, digest: bankDigest(after) })

  return {
    added: plan.added,
    deduped: plan.deduped,
    imagesFixed: plan.imagesFixed,
    sourceFixed: plan.sourceFixed,
  }
}

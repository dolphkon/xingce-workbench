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

/**
 * 判断本地选项是否为干净种子选项的「污染版」。只认两种明确的污染形态，避免误伤用户主动校对过的文字：
 *   1) 空格粘连/多余空格——去掉所有空白后与种子完全一致（如「花拳绣腿刻不容缓」vs「花拳绣腿 刻不容缓」）；
 *   2) 尾部串入模块标题/邻题题号——本地去掉空白后以种子开头，且多出的尾部是模块说明文字
 *      （如「⑥②①④③⑤三.数量关系：在这部分试题中……」vs「⑥②①④③⑤」）。
 */
function isPollutedOption(local: string, clean: string): boolean {
  const strip = (s: string) => s.replace(/\s+/g, '').trim()
  const l = strip(local)
  const c = strip(clean)
  if (l === c) return true
  if (c && l.startsWith(c) && l.length > c.length) {
    const tail = l.slice(c.length)
    return /^(?:[一二三四五六七八九十]\s*[.．、]?\s*)?(?:数量关系|言语理解|判断推理|资料分析|常识判断|政治理论)|在这部分试题中|本部分包括|呈现一段表述|A[.．]?B[.．]?C[.．]?D[.．]?\d/.test(tail)
  }
  return false
}

export interface OptionTextRepairPlan {
  /** 需要写回的记录（只改 options，其余字段全部保留本地值） */
  toWrite: BankQuestion[]
  repaired: number
}

/**
 * 一次性迁移：修复本地官方题被历史版本 formatQuestionText 吞掉空格/串入标题的选项文本。
 *
 * 与 planBankSeedMerge 的区别：后者用种子整条覆盖（会冲掉用户校对的答案/解析）；
 * 本函数**只**把 options 换成干净种子文本，answer / analysis / answerReview / aiDerivation
 * 等用户校对产物原样保留。且仅在确认是「污染版」时才修复，用户主动改过的文字不会被误伤。
 */
/**
 * 内容指纹：不依赖题目 ID。历史坑——本地题库可能是旧格式 ID（q-2026yn-xxx / uid() 随机串），
 * 只按 ob- 前缀匹配会整批漏修，且迁移标记写了「完成」导致再也不重跑（强刷无效的根因）。
 * 用「source + no + module」唯一定位一道官方题；缺失字段时退化为「题干前 40 字」兜底。
 */
function repairFingerprint(q: BankQuestion): string {
  const source = String(q.source ?? '').trim()
  const no = q.no == null ? '' : String(q.no).trim()
  const module = String(q.module ?? '').trim()
  if (source && no && module) return `${source}|${no}|${module}`
  return `STEM|${String(q.stem ?? '').replace(/\s+/g, '').slice(0, 40)}`
}

export function planOptionTextRepair(
  seed: BankQuestion[],
  existing: BankQuestion[],
  deleted: Iterable<string> = [],
  now: number = Date.now(),
): OptionTextRepairPlan {
  const tombstoned = new Set(deleted)
  // 按内容指纹建索引，兼容本地 ID 为 ob- / q- / uid() 任意格式
  const seedByFingerprint = new Map<string, BankQuestion>()
  for (const s of seed) {
    if (!s || !String(s.id).startsWith('ob-')) continue
    const key = repairFingerprint(s)
    if (key && !seedByFingerprint.has(key)) seedByFingerprint.set(key, s)
  }
  const toWrite: BankQuestion[] = []
  for (const local of existing) {
    if (!local) continue
    if (tombstoned.has(local.id)) continue
    const clean = seedByFingerprint.get(repairFingerprint(local))
    if (!clean) continue
    // 本地若已是干净种子 ID 且与种子逐字相同，无需处理
    const localOpts = local.options ?? []
    const cleanOpts = clean.options ?? []
    if (localOpts.length !== cleanOpts.length) continue
    if (JSON.stringify(localOpts) === JSON.stringify(cleanOpts)) continue
    // 逐选项粒度合并：只替换确证被污染的选项（吞空格/串模块标题），
    // 用户主动编辑过的选项原样保留。避免老逻辑要求「所有选项都污染」导致
    // 仅单个选项串标题（如第45题只有 D 串入模块大标题）整题被跳过。
    const merged = localOpts.map((o, i) => {
      const localText = String(o ?? '')
      const cleanText = String(cleanOpts[i] ?? '')
      if (localText === cleanText) return localText
      return isPollutedOption(localText, cleanText) ? cleanText : localText
    })
    if (JSON.stringify(merged) === JSON.stringify(localOpts)) continue
    toWrite.push({ ...local, options: merged, updatedAt: now })
  }
  return { toWrite, repaired: toWrite.length }
}

export interface ImageBackfillPlan {
  /** 需要写入的记录（只含补齐的图片字段，其余保留本地值） */
  toWrite: BankQuestion[]
  /** 补齐条数 */
  filled: number
}

/**
 * 一次性迁移：给「本地官方题缺图」的题目补回种子里的官方图片。
 *
 * 背景：题库是本地优先的，图片在某个历史版本后才补进 officialBank.json；
 * 老用户本地 IndexedDB 里的题仍是「无图旧版」。而 planBankSeedMerge 用种子整条
 * 覆盖会冲掉用户校对过的答案/解析/审核状态，不能靠它补图。本函数只针对缺图题，
 * 按内容指纹匹配（兼容 ob-/q-/uid() 任意 ID），**只写 images / hasImage**，
 * 答案、解析、选项、answerReview 等用户产物一律原样保留。
 *
 * 边界：
 *   - 只补「本地无图且种子有图」的题；本地已有图（含用户自己补的）一律不动，
 *     避免覆盖用户手动修正的图；
 *   - 尊重本地墓碑，用户删掉的题不复活；
 *   - 非官方题（指纹匹配不到种子）不参与。
 */
export function planImageBackfill(
  seed: BankQuestion[],
  existing: BankQuestion[],
  deleted: Iterable<string> = [],
  now: number = Date.now(),
): ImageBackfillPlan {
  const tombstoned = new Set(deleted)
  const seedByFingerprint = new Map<string, BankQuestion>()
  for (const s of seed) {
    if (!s || !String(s.id).startsWith('ob-')) continue
    const key = repairFingerprint(s)
    if (key && !seedByFingerprint.has(key)) seedByFingerprint.set(key, s)
  }
  const toWrite: BankQuestion[] = []
  for (const local of existing) {
    if (!local) continue
    if (tombstoned.has(local.id)) continue
    const clean = seedByFingerprint.get(repairFingerprint(local))
    if (!clean) continue
    const cleanImages = (clean.images ?? []).filter((src) => typeof src === 'string' && src.length > 0)
    if (!cleanImages.length) continue
    const localImages = (local.images ?? []).filter((src) => typeof src === 'string' && src.length > 0)
    if (localImages.length) continue // 本地已有图，绝不覆盖
    toWrite.push({ ...local, images: [...cleanImages], hasImage: true, updatedAt: now })
  }
  return { toWrite, filled: toWrite.length }
}

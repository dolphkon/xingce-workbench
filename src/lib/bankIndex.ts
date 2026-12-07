/**
 * 题库分层索引加载器（地基 C · 3.4.1 接口预留）。
 *
 * 现状：题库仍是单文件 officialBank.json，index.json 的 sets 为空。
 * 二期按 source 拆包后，sets 填入各分册的 id/file/sig/total/imageCount，
 * 加载器接口不变，业务层无需改动。
 *
 * 设计要点：
 * - 索引是轻量元数据（几十字节~几 KB），先于大题库加载；
 * - 加载失败（老版本产物无此文件）返回空索引，不抛错，保证向后兼容；
 * - sig 与 officialBankMeta.json 保持一致，一期由同步脚本维护，二期改为索引汇总生成。
 */
export interface BankSetEntry {
  /** 稳定 id，如 '2023-yunnan-real' */
  id: string
  /** 相对 src/data/bank 的文件名，如 'sets/2023-yunnan-real.json' */
  file: string
  /** 内容签名，用于增量判断 */
  sig: string
  /** 题数 */
  total: number
  /** 图片数 */
  imageCount: number
}

export interface BankIndex {
  version: number
  /** 整体签名：一期等于 officialBankMeta.sig，二期由各分册 sig 汇总 */
  sig: string
  sets: BankSetEntry[]
}

const EMPTY_INDEX: BankIndex = { version: 0, sig: '', sets: [] }

let cached: Promise<BankIndex> | null = null

/** 加载索引；缺省（文件不存在/格式异常）返回空索引而非抛错 */
export function loadBankIndex(): Promise<BankIndex> {
  if (!cached) {
    cached = import('../data/bank/index.json')
      .then((m) => {
        const raw = m.default as Partial<BankIndex>
        if (!raw || !Array.isArray(raw.sets)) return EMPTY_INDEX
        return {
          version: Number(raw.version) || 0,
          sig: String(raw.sig ?? ''),
          sets: raw.sets,
        }
      })
      .catch(() => EMPTY_INDEX)
  }
  return cached
}

/**
 * 解析当前种子签名：优先读分层索引，索引缺失/无 sig 时回退 officialBankMeta.json。
 * 这样一期单文件、二期分册两条路径都能拿到正确签名。
 */
export async function resolveSeedSig(): Promise<string> {
  const index = await loadBankIndex()
  if (index.sig) return index.sig
  try {
    const meta = (await import('../data/officialBankMeta.json')).default as { sig?: string }
    return String(meta?.sig ?? '')
  } catch {
    return ''
  }
}

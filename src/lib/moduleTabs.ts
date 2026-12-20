/**
 * 错题库模块 tab 的归一化、排序与选中态持久化。
 *
 * 背景：同一「常识判断」模块历史上存在两种数据名——预置模块叫「常识判断」，
 * 题库同步/旧错题写的是「常识」。若不归一化，tab 栏会同时出现两个入口，
 * 点其中一个又筛不到另一种命名的错题。这里统一到「常识判断」，并把
 * 「政治理论 / 常识判断」置顶，其余模块保持原有相对顺序。
 *
 * 纯函数 + localStorage 小封装，便于 scripts/test-module-tabs.mjs 直接单测。
 */

/** 模块别名归一：常识 → 常识判断；其余原样返回（去首尾空白） */
export function canonicalModuleName(name: string | undefined | null): string {
  const value = (name ?? '').trim()
  return value === '常识' ? '常识判断' : value
}

/** 「全部」之后固定置顶的两个模块，其余模块保持原相对顺序 */
const PINNED_TABS: readonly string[] = ['政治理论', '常识判断']

/** 对已收集到的模块名做归一化 + 去重 + 置顶排序 */
export function orderModuleTabs(names: string[]): string[] {
  const unique = Array.from(new Set(names.map(canonicalModuleName).filter(Boolean)))
  const pinned = PINNED_TABS.filter((n) => unique.includes(n))
  const rest = unique.filter((n) => !PINNED_TABS.includes(n))
  return [...pinned, ...rest]
}

/** 生成「全部」之后的模块 tab 列表 */
export function buildModuleTabs(
  activeItems: { type: string }[],
  categories: { id: string; name: string }[],
): string[] {
  const present = new Set(activeItems.map((i) => canonicalModuleName(i.type)))
  const order: string[] = []
  categories.forEach((c) => {
    const isSeed = c.id.startsWith('seed-category-')
    const name = canonicalModuleName(c.name)
    // 有题的模块显示；非预置（用户自建）模块即使空也显示，保持原有观感
    if (present.has(name) || !isSeed) {
      if (!order.includes(name)) order.push(name)
    }
  })
  present.forEach((name) => { if (!order.includes(name)) order.push(name) })
  return orderModuleTabs(order)
}

const STORAGE_KEY = 'xingce-mistakes-module-tab'
/** 考试类别（左侧竖排 tab）单独持久化：返回错题库时先恢复类别，再恢复该类别的模块 tab */
const EXAM_STORAGE_KEY = 'xingce-mistakes-exam-category'

function safeStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

/** 读取某考试类别上次选中的模块 tab；无记录/异常时返回「全部」 */
export function readActiveModule(examCategory: string): string {
  const store = safeStorage()
  if (!store) return '全部'
  try {
    const raw = store.getItem(STORAGE_KEY)
    if (!raw) return '全部'
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const value = parsed?.[examCategory]
    return typeof value === 'string' ? canonicalModuleName(value) : '全部'
  } catch {
    return '全部'
  }
}

/** 记住某考试类别当前选中的模块 tab（按类别隔离，切类别互不干扰） */
export function writeActiveModule(examCategory: string, name: string): void {
  const store = safeStorage()
  if (!store) return
  try {
    const raw = store.getItem(STORAGE_KEY)
    const parsed = raw ? (JSON.parse(raw) as Record<string, string>) : {}
    store.setItem(STORAGE_KEY, JSON.stringify({ ...parsed, [examCategory]: canonicalModuleName(name) }))
  } catch {
    // 存储不可用（隐私模式/配额满）时静默降级，不影响 tab 切换
  }
}

/** 读取上次选中的考试类别；返回空串表示无记录（由调用方回退到默认「行测」） */
export function readActiveExam(): string {
  const store = safeStorage()
  if (!store) return ''
  try {
    return store.getItem(EXAM_STORAGE_KEY) || ''
  } catch {
    return ''
  }
}

/** 记住当前选中的考试类别 */
export function writeActiveExam(examCategory: string): void {
  const store = safeStorage()
  if (!store) return
  try {
    store.setItem(EXAM_STORAGE_KEY, examCategory)
  } catch {
    // 静默降级
  }
}

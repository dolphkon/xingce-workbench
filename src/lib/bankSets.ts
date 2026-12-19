/**
 * 题库套卷分组：把散落在 bank 集合里的题目按来源聚合成「套卷」，
 * 供题库管理页左侧列表展示、一键推送到前台（在线刷题）使用。
 */
import { listAll, put } from './db'
import type { BankQuestion, Paper, QuizQuestion } from '../types'
import { bankQuestionToQuiz } from './bankSync'

/** 没有来源信息的题目归入此组 */
export const UNGROUPED_SET = '未分组题目'

/**
 * 题库管理页与前台题库共用的考区顺序：新增/调整时只改这里，
 * 保证「历年真题」页的考区 tab 与后台筛选栏完全一致。
 */
export const BANK_REGIONS = [
  '推荐', '国家', '北京市', '天津市', '河北省', '山西省', '内蒙古', '辽宁省', '吉林省', '黑龙江',
  '上海市', '江苏省', '浙江省', '安徽省', '福建省', '江西省', '山东省', '河南省', '湖北省', '湖南省',
  '广东省', '广西', '海南省', '重庆市', '四川省', '贵州省', '云南省', '西藏', '陕西省', '甘肃省',
  '青海省', '宁夏', '新疆', '广州市', '深圳市', '政法干警',
] as const

/** 年份顺序：新→旧，覆盖 2027–2017；推荐表示不限 */
export const BANK_YEARS = ['推荐', '2027', '2026', '2025', '2024', '2023', '2022', '2021', '2020', '2019', '2018', '2017'] as const

/** 前台题库的三个数据模块，数据均来自题库管理已推送的套卷 */
export type BankSetModule = 'real' | 'special' | 'mock'

/**
 * 按套卷名归类到前台三模块：
 * - mock：机构模拟卷/套卷/预测卷（含未明确标注的机构题集）
 * - special：机构专项刷题集（专项、题集、强化训练等）
 * - real：历年真题（公务员录用考试/真题/回忆版等）
 * 顺序有意把 mock 前置，避免「国考模拟题」被误判为真题。
 */
export function classifyBankSetModule(name: string): BankSetModule {
  if (/模拟|模考|预测|押题|冲刺|全真|套题|套卷/.test(name)) return 'mock'
  if (/专项|刷题集|题集|专训|强化|练习|训练/.test(name)) return 'special'
  if (/公务员录用考试|真题|历年|回忆版|国考|省考|事业单位/.test(name)) return 'real'
  return 'mock'
}

/** 前台题库三模块的展示信息 */
export const BANK_SET_MODULES: Array<{ key: BankSetModule; label: string; desc: string; icon: string; tone: string }> = [
  { key: 'real', label: '历年真题', desc: '公务员录用考试真题', icon: 'filetext', tone: 'blue' },
  { key: 'special', label: '机构专项刷题集', desc: '分模块专项强化训练', icon: 'notepad', tone: 'teal' },
  { key: 'mock', label: '机构套卷模拟', desc: '机构模考与预测套卷', icon: 'layers', tone: 'orange' },
]

/** 三模块对应的独立列表页路由片段 */
export const BANK_MODULE_ROUTES: Record<BankSetModule, string> = {
  real: 'real-exams',
  special: 'special-sets',
  mock: 'mock-sets',
}

/** 路由片段反查模块，非法值回退到历年真题 */
export function bankModuleFromRoute(route?: string): BankSetModule {
  return (Object.keys(BANK_MODULE_ROUTES) as BankSetModule[]).find((key) => BANK_MODULE_ROUTES[key] === route) ?? 'real'
}

/** 稳定字符串哈希，保证套卷 ID 跨刷新一致（推送幂等、选中态不丢） */
function hashName(name: string): string {
  let h = 5381
  for (let i = 0; i < name.length; i++) h = ((h << 5) + h + name.charCodeAt(i)) | 0
  return (h >>> 0).toString(36)
}

/**
 * 从 source 中提取套卷名：剥掉「 · 第N题 · 官方答案」这类逐题后缀，
 * 以及 iPad 套卷错题写回的「（套卷练习）/（在线试卷）」来源标记。
 * 例：四海公考2026下半年一期行测套题1 · 第21题 · 官方答案 → 四海公考2026下半年一期行测套题1
 *     2027国考行测（网友回忆版）（套卷练习） → 2027国考行测（网友回忆版）
 */
export function extractSetName(source?: string): string {
  if (!source || !source.trim()) return UNGROUPED_SET
  const cleaned = source
    .split(/\s*[·•]\s*第\s*\d+\s*题/)[0]
    .replace(/\s*[·•]\s*(官方答案|AI答案待核对|查看答案|待核对).*$/i, '')
    .replace(/\s*（\s*(套卷练习|在线试卷)\s*）\s*$/u, '')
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

/**
 * 题号升序比较器：无题号的题排最后，随后严格用拆题顺序 order，
 * 最后才用创建时间与 ID 兜底，保证题库列表 / 套卷 / 刷题三端一致。
 * 题库管理列表、套卷分组、推送到前台三处必须共用同一规则，
 * 否则「拆题时的题号顺序」在页面与刷题端会对不上。
 */
export function compareByQuestionNo(a: BankQuestion, b: BankQuestion): number {
  const noDiff = (a.no ?? Infinity) - (b.no ?? Infinity)
    || (a.order ?? Infinity) - (b.order ?? Infinity)
    || a.createdAt - b.createdAt
  return noDiff || a.id.localeCompare(b.id)
}

/** 同题去重指纹：优先「套卷名 + 题号」，其次题干指纹；兼容 iPad 导入题的 #N 尾号 */
function bankQuestionKey(q: BankQuestion): string {
  const stem = String(q.stem || '').replace(/\s+/g, '')
  const no = q.no ?? (/#(\d+)$/.exec(q.id || '')?.[1] ? Number(/#(\d+)$/.exec(q.id || '')![1]) : undefined)
  const source = extractSetName(q.source)
  if (source && no) return `n:${source}|${no}`
  if (stem) return `s:${stem}`
  return `id:${q.id}`
}

/** 重复题取「信息更全」的一份：有图 > 有材料 > 有解析，最后才比更新时间 */
function bankQuestionScore(q: BankQuestion): number {
  return (q.images?.length ? 8 : 0)
    + (q.materialHtml ? 2 : 0)
    + (q.analysisHtml ? 1 : 0)
    + (q.analysis ? 0.5 : 0)
}

/** 按套卷名聚合题库；同一题只保留信息最全的一份；按题号排序，套卷按题数降序 */
export function groupBankIntoSets(items: BankQuestion[], publishedNames: Set<string> = new Set()): BankSet[] {
  const map = new Map<string, Map<string, BankQuestion>>()
  items.forEach((q) => {
    const name = extractSetName(q.source)
    const byKey = map.get(name) ?? new Map<string, BankQuestion>()
    const key = bankQuestionKey(q)
    const current = byKey.get(key)
    if (!current || bankQuestionScore(q) > bankQuestionScore(current)
      || (bankQuestionScore(q) === bankQuestionScore(current) && q.updatedAt > current.updatedAt)) {
      byKey.set(key, q)
    }
    map.set(name, byKey)
  })
  return Array.from(map.entries()).map(([name, byKey]) => {
    const questions = Array.from(byKey.values())
    return {
      id: `set-${hashName(name)}`,
      name,
      questions: questions.sort(compareByQuestionNo),
      count: questions.length,
      answeredCount: questions.filter((q) => q.answer.trim()).length,
      published: publishedNames.has(name),
    }
  }).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh'))
}

/** 把一套题库题转成可推送到在线刷题的 Paper；existing 用于幂等更新 */
export function bankSetToPaper(set: BankSet, existing?: Paper): Paper {
  const now = Date.now()
  // 传入原试卷题作为 base：保留收藏/页码/分组等上下文，只让题库里真正可编辑的字段生效
  const questions: QuizQuestion[] = set.questions.map((q, i) => bankQuestionToQuiz(q, existing?.questions[i]))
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

/** 试卷题内容指纹：覆盖题库编辑页可改的全部字段，避免只改答案/解析时前台仍显示旧内容 */
function quizContentKey(q: QuizQuestion | undefined): string {
  if (!q) return ''
  const images = (q.images ?? [])
    .map((src) => `${src.length}:${src.slice(0, 40)}:${src.slice(-40)}`)
    .join('|')
  return JSON.stringify([
    q.id, q.title, q.options, q.answer, q.analysis, q.type, q.subModule, q.no, q.order,
    q.material, q.materialHtml, q.materialGroupId, q.section, q.page, images,
  ])
}

/**
 * 按当前题库重建已发布的「题库套卷」Paper，修复刷题顺序与题库管理不一致。
 *
 * 根因：Paper 是推送那一刻的 questions 快照。题库侧补题/种子合并/校对后，
 * 题库管理按 no 排序展示的是新数据，但在线刷题仍读旧快照——表现就是同一题号
 * 在两页对应的题目对不上（如管理页第 76 题是判断推理、刷题页第 76 题是数量关系）。
 *
 * 只处理 fileType === '题库套卷' 的卷子，文档拆题生成的卷子保持原样。
 * 已有 Paper 按 title 匹配套卷，沿用其 id/createdAt，保证答题记录、会话 ID 不变。
 * 数据源必须是 IndexedDB（listAll），不能只读 localStorage 镜像：图片题会让镜像超配额写失败，
 * 旧镜像会吞掉「题库补图」这类变更，导致刷题页一直显示无图快照。
 *
 * @returns 实际发生变化的 Paper 数量
 */
export async function rebuildPublishedPapers(bank?: BankQuestion[]): Promise<number> {
  // 必须以 IndexedDB 为准：题库/套卷都带 base64 图片，localStorage 镜像会超配额写失败，
  // 此时 readCachedAll 返回的是旧快照（无图），重建会误判「无变化」而永远不把图片写进 Paper。
  // listAll 会按 updatedAt 合并 DB 与内存镜像，DB 超时则回退缓存，不会阻塞页面。
  const [bankFromDb, papersFromDb] = await Promise.all([listAll('bank'), listAll('papers')])
  const allBank = bank ?? bankFromDb
  const targets = papersFromDb.filter((p) => p.fileType === BANK_PAPER_FILE_TYPE)
  if (!targets.length) return 0

  const sets = groupBankIntoSets(allBank)
  let changed = 0
  for (const paper of targets) {
    const set = sets.find((s) => s.name === paper.title)
    // 题库里该套卷已不存在（被清空）时不重建，避免把空卷推给前台
    if (!set || !set.questions.length) continue
    const rebuilt = bankSetToPaper(set, paper)
    // 题号顺序、题干/选项/答案/解析/图片任一变化都写回
    const same = rebuilt.questionCount === paper.questionCount
      && rebuilt.questions.every((q, i) => quizContentKey(q) === quizContentKey(paper.questions[i]))
    if (same) continue
    await put('papers', rebuilt)
    changed += 1
  }
  return changed
}

/** 套卷筛选维度：类别 / 考区 / 年份（从套卷名解析，供题库管理页顶部三栏筛选使用） */
export interface BankSetMeta {
  category: string
  region: string
  year: string
}

const REGION_KEYWORDS: Array<[string, string]> = [
  ['国家公务员', '国家'], ['国考', '国家'], ['四海', '国家'], ['云南', '云南省'],
  ['北京', '北京市'], ['上海', '上海市'], ['广东', '广东省'], ['江苏', '江苏省'],
  ['浙江', '浙江省'], ['四川', '四川省'], ['山东', '山东省'], ['河南', '河南省'],
  ['河北', '河北省'], ['湖南', '湖南省'], ['湖北', '湖北省'], ['福建', '福建省'],
  ['安徽', '安徽省'], ['江西', '江西省'], ['辽宁', '辽宁省'], ['吉林', '吉林省'],
  ['黑龙江', '黑龙江'], ['陕西', '陕西省'], ['山西', '山西省'], ['重庆', '重庆市'],
  ['天津', '天津市'], ['贵州', '贵州省'], ['广西', '广西'], ['甘肃', '甘肃省'],
  ['青海', '青海省'], ['宁夏', '宁夏'], ['新疆', '新疆'], ['海南', '海南省'],
  ['西藏', '西藏'], ['内蒙古', '内蒙古'],
]

/** 从套卷名推断类别/考区/年份；无法识别时归入「全部/推荐/推荐」 */
export function parseBankSetMeta(name: string): BankSetMeta {
  const category = /职测\s*A|事业单位\s*A/.test(name) ? '职测A类'
    : /职测\s*C|事业单位\s*C/.test(name) ? '职测C类' : '行测'
  const region = REGION_KEYWORDS.find(([kw]) => name.includes(kw))?.[1] ?? '推荐'
  const match = /(20\d{2})/.exec(name)
  const year = match ? match[1] : '推荐'
  return { category, region, year }
}

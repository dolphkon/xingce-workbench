/**
 * 选项文本渲染层清洗。
 *
 * 背景：历史版本 formatQuestionText 曾把选项里的空格吞掉、并把下一模块大标题
 * 串到选项尾部。数据层的一次性迁移（bankSeedPlan）只能修 bank 记录并重建
 * 「题库推送」的 Paper 快照；但 QuizQuestion 没有 source/module 字段，且存在
 * 用户旧快照 / 非题库推送套卷 / 迁移标记已写死等场景，导致答题界面仍读脏数据。
 *
 * 因此渲染层做无副作用的最后一道清洗：
 *  1) 截断选项尾部串入的模块大标题（如「⑥②①④③⑤三.数量关系：在这部分试题中…」）
 *  2) 去空白后查种子映射表，恢复被吞的空格（如「努力束手无策」→「努力 束手无策」）
 *
 * 只改展示文本，不写回数据；映射表由 scripts/gen-option-text-map.mjs 从干净种子生成。
 * 严格保守：仅在能确证是污染形态时才改写，用户真实编辑的选项不动。
 */
import optionTextMap from '../data/optionTextMap.json'

/** 模块大标题起始标志：一、言语理解与表达 / 三.数量关系：在这部分试题中… */
const MODULE_HEADING_RE = /(?:[一二三四五六七八九十]+[、.．]|[一二三四五六七八九十]\s+)?(?:言语理解(?:与表达)?|数量关系|判断推理|资料分析|常识判断|政治理论|数量关系：?\s*在这部分试题中)[:：]?\s*(?:本部分包括|在这部分试题中|每道题|本部分共有|这部分试题|本部分试题|要求你|呈现一段|包括以下几)/

/** 已知的完整模块说明开头（更宽松，用于容纳不同措辞） */
const MODULE_INTRO_RE = /(?:[一二三四五六七八九十]+[、.．]|[一二三四五六七八九十]\s+)(?:言语理解(?:与表达)?|数量关系|判断推理|资料分析|常识判断|政治理论)[:：]?\s*(?:本部分|在这部分|每道题|这部分|要求你|呈现|包括|共有)/

/**
 * 截断选项尾部串入的模块大标题。
 * 判定依据：正则必须匹配到「模块名 + 成句的 module 说明文字」（如
 * 「数量关系：在这部分试题中，每道题呈现…」），正常选项内容不会这样写，
 * 因此无需依赖位置比例；仅要求截断后剩余文本非空、且匹配串本身足够长（成句）。
 */
function stripModuleHeading(text: string): string {
  const candidates = [MODULE_HEADING_RE, MODULE_INTRO_RE]
  for (const re of candidates) {
    const m = re.exec(text)
    if (!m || m.index <= 0) continue
    if (m[0].length < 12) continue // 说明文字需成句，避免误伤仅含模块名的正常选项
    const head = text.slice(0, m.index).trim()
    if (head) return head
  }
  return text
}

/**
 * 选项尾部串入的 AI 提示语残留。拆题时提示词要求模型「计算出答案」「选出一个最恰当的答案」，
 * 历史笔记曾把这句提示直接拼进 D 项尾部（如「⑤②④③①⑥计算出答案。」「82个选项中选出一个最恰当的答案。」）。
 * 只在句尾、且前面有实质内容时截断，避免误伤正常选项。
 */
const AI_PROMPT_TAIL_RE = /(\d*个选项中的?)?(?:选出?一个?最恰当的?(?:答案|一项)|计算出答案|请选出?|答案是)[。.！!]?\s*$/

/**
 * 选项里的 Obsidian 图片内链：历史上有些图形选项写成 `![[xxx.png]]`，内链文件并不存在，
 * 前端会把源码原样显示成字符串。真实选项图通常挂在题目 images 里，这里统一收敛为「见上图」。
 */
const OPTION_IMAGE_WIKILINK_RE = /!\[\[([^\]|]+\.(?:png|jpe?g|gif|webp|bmp|svg))(?:\|[^\]]*)?\]\]/gi

/** 去空白查映射表恢复空格；未命中返回原文 */
function restoreSpaces(text: string): string {
  const key = text.replace(/\s+/g, '')
  return (optionTextMap as Record<string, string>)[key] ?? text
}

/** 清洗单个选项文本（幂等） */
export function sanitizeOptionText(text: string): string {
  if (typeof text !== 'string' || !text) return text
  let out = stripModuleHeading(text)
  // 图片内链 → 「见上图」（保留末尾字母标注：见上图A/B/C/D）
  if (OPTION_IMAGE_WIKILINK_RE.test(out)) {
    out = out.replace(OPTION_IMAGE_WIKILINK_RE, '见上图')
    // `见上图` 连续重复时只留一处，如 4 个内链 → 单个「见上图」
    out = out.replace(/(?:见上图){2,}/g, '见上图')
  }
  // 尾部 AI 提示语截断：要求截断后仍保留可读内容（如序号/数字/文字）。
  // 「82个选项中选出一个最恰当的答案。」这类把数字也吞进匹配时，用捕获组把数字还回去。
  const tailMatch = AI_PROMPT_TAIL_RE.exec(out)
  if (tailMatch) {
    const prefix = tailMatch[1] ? tailMatch[1].replace(/个选项中的?$/, '') : ''
    const head = out.slice(0, tailMatch.index) + prefix
    if (head.trim()) out = head.trim()
  }
  return restoreSpaces(out)
}

/** 清洗整组选项；仅在有任何变化时返回新数组，否则原样返回（避免无谓重渲染） */
export function sanitizeOptions(options: string[] | undefined): string[] | undefined {
  if (!options) return options
  let changed = false
  const next = options.map((o) => {
    const cleaned = sanitizeOptionText(o)
    if (cleaned !== o) changed = true
    return cleaned
  })
  return changed ? next : options
}

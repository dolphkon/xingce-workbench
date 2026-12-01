import type { DocBlock } from '../types'

/**
 * 规范化用户输入的自定义序号：
 * - 去掉换行、限制长度，避免破坏块布局；
 * - 纯数字自动补英文句点（输入 5 → 显示 5.），已带句点或非数字（如 ①、a)、2.1）原样保留。
 */
export function normalizeNumberLabel(raw: string): string {
  const text = raw.replace(/[\r\n]+/g, '').trim().slice(0, 16)
  if (!text) return ''
  return /^\d{1,4}$/.test(text) ? `${text}.` : text
}

/** 从显示序号中取阿拉伯数字起点；非数字序号返回 null（不影响后续自动编号） */
export function sequenceNumber(label: string): number | null {
  const match = /^(\d{1,4})\.?$/.exec(label.trim())
  return match ? Number(match[1]) : null
}

/**
 * 计算每个块的有序列表显示序号，返回与 blocks 等长的数组（非 number 块为空串）。
 * 规则：连续 number 块自动递增；自定义纯数字序号成为后续自动项的起点；
 * 非数字自定义序号只作用于本项，后续自动项沿用之前的数字序列。
 */
export function numberLabels(blocks: DocBlock[]): string[] {
  const labels: string[] = []
  let display = 0
  blocks.forEach((block) => {
    if (block.type !== 'number') {
      labels.push('')
      display = 0
      return
    }
    const custom = normalizeNumberLabel(block.numberLabel ?? '')
    if (custom) {
      labels.push(custom)
      const start = sequenceNumber(custom)
      if (start !== null) display = start
      return
    }
    display += 1
    labels.push(`${display}.`)
  })
  return labels
}

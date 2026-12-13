/**
 * test-official-answers.mjs — 固化「已按官方 PDF 人工核对」的真题答案，防止被 AI 重新推导覆盖
 *
 * 背景：云南卷 2023/2024/2025 已逐题对照粉笔「网友回忆版」PDF 勘误。
 * 这些答案是人工核对的最终结论，优先级高于任何 AI 推导/后处理。
 * 任何后续流程（拆题、同步、LLM 回填）若把这些题改成别的答案，本测试会失败。
 *
 * 数据来源：
 *   - 2023 云南卷：PDF 100 题逐题核对，26 处勘误（Q55 为 PDF 缺失题，按同源真题补全保留 D）
 *   - 2024 云南卷：PDF 核对，Q78 由 D 勘误为 C
 *   - 2025 云南卷：PDF 核对，17 处勘误
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const BANK = path.resolve(HERE, '..', 'src', 'data', 'officialBank.json')
const bank = JSON.parse(fs.readFileSync(BANK, 'utf-8'))
const answerOf = new Map(bank.map((q) => [q.id, q.answer]))

// 2023 云南卷：与官方 PDF 一致的答案（含勘误后的正确值）
const y2023 = {
  1: 'C', 5: 'C', 10: 'B', 36: 'A', 37: 'B', 42: 'A', 47: 'B', 48: 'A', 49: 'D',
  56: 'D', 57: 'D', 58: 'D', 59: 'B', 61: 'A', 66: 'D', 67: 'B', 71: 'A', 72: 'C',
  73: 'A', 76: 'B', 81: 'B', 83: 'C', 97: 'C', 99: 'B', 100: 'D',
  // Q55：PDF 标注「题目正在征集，选A默认得分」，A 为占位符；同源真题补全后答案 D，保留
  55: 'D',
}
// 2024 云南卷：仅记录已勘误题
const y2024 = { 78: 'C' }
// 2025 云南卷：17 处 PDF 勘误题
const y2025 = {
  27: 'A', 32: 'B', 36: 'D', 37: 'D', 50: 'D', 61: 'A', 62: 'D', 63: 'A', 64: 'D',
  65: 'B', 66: 'D', 67: 'A', 80: 'C', 82: 'B', 83: 'D', 85: 'C', 86: 'A',
}

let failed = 0
function check(year, no, expected) {
  const id = `ob-q-${year}yn-${String(no).padStart(3, '0')}`
  const got = answerOf.get(id)
  if (got === expected) return
  failed++
  console.log(`FAIL ${id}: 期望 ${expected}，实际 ${got}`)
}
for (const [no, a] of Object.entries(y2023)) check(2023, no, a)
for (const [no, a] of Object.entries(y2024)) check(2024, no, a)
for (const [no, a] of Object.entries(y2025)) check(2025, no, a)

const total = Object.keys(y2023).length + Object.keys(y2024).length + Object.keys(y2025).length
if (failed) {
  console.log(`\n${failed}/${total} 官方答案被改动，请检查是否被 AI 推导或同步流程覆盖！`)
  process.exit(1)
}
console.log(`All ${total} official answers verified (2023:26 / 2024:1 / 2025:17)`)

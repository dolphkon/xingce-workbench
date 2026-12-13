/**
 * test-official-answers.mjs — 固化「已按官方 PDF 人工核对」的真题答案，防止被 AI 重新推导覆盖
 *
 * 背景：云南卷 2022/2023/2024/2025 已逐题对照粉笔「网友回忆版」PDF 核对。
 * 这些答案是人工核对的最终结论，优先级高于任何 AI 推导/后处理。
 * 任何后续流程（拆题、同步、LLM 回填）若把这些题改成别的答案，本测试会失败。
 *
 * 数据来源：
 *   - 2022 云南卷：PDF 100 题逐题核对，61 处补齐/勘误（Q34 为 PDF 缺失题，按全网征集题统一排版设默认 A，不纳入真题断言）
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

// 2022 云南卷：全部 99 题（Q34 为全网征集占位题，默认答案 A，非真题，不纳入断言）
const y2022 = {
  1: 'D', 2: 'D', 3: 'A', 4: 'B', 5: 'D', 6: 'C', 7: 'A', 8: 'C', 9: 'C', 10: 'C',
  11: 'A', 12: 'D', 13: 'B', 14: 'A', 15: 'D', 16: 'A', 17: 'B', 18: 'D', 19: 'B', 20: 'D',
  21: 'C', 22: 'C', 23: 'B', 24: 'B', 25: 'C', 26: 'B', 27: 'D', 28: 'D', 29: 'C', 30: 'A',
  31: 'A', 32: 'A', 33: 'B', 35: 'A', 36: 'B', 37: 'D', 38: 'B', 39: 'A', 40: 'A', 41: 'B',
  42: 'C', 43: 'C', 44: 'B', 45: 'B', 46: 'B', 47: 'B', 48: 'D', 49: 'A', 50: 'C', 51: 'C',
  52: 'B', 53: 'B', 54: 'C', 55: 'B', 56: 'A', 57: 'D', 58: 'A', 59: 'D', 60: 'B', 61: 'C',
  62: 'C', 63: 'A', 64: 'C', 65: 'D', 66: 'B', 67: 'D', 68: 'C', 69: 'B', 70: 'C', 71: 'D',
  72: 'C', 73: 'D', 74: 'B', 75: 'B', 76: 'C', 77: 'B', 78: 'C', 79: 'B', 80: 'D', 81: 'B',
  82: 'D', 83: 'D', 84: 'C', 85: 'B', 86: 'C', 87: 'A', 88: 'B', 89: 'D', 90: 'D', 91: 'C',
  92: 'B', 93: 'C', 94: 'A', 95: 'C', 96: 'C', 97: 'C', 98: 'B', 99: 'D', 100: 'D',
}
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
for (const [no, a] of Object.entries(y2022)) check(2022, no, a)
for (const [no, a] of Object.entries(y2023)) check(2023, no, a)
for (const [no, a] of Object.entries(y2024)) check(2024, no, a)
for (const [no, a] of Object.entries(y2025)) check(2025, no, a)

const total = Object.keys(y2022).length + Object.keys(y2023).length + Object.keys(y2024).length + Object.keys(y2025).length
if (failed) {
  console.log(`\n${failed}/${total} 官方答案被改动，请检查是否被 AI 推导或同步流程覆盖！`)
  process.exit(1)
}
console.log(`All ${total} official answers verified (2022:99 / 2023:26 / 2024:1 / 2025:17)`)

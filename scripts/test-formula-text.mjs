// 公式 OCR 文本归一化纯函数回归（由 test:blocks 打包后执行）
import { normalizeFormulaText } from '../node_modules/.cache/formula-text.mjs'

const cases = [
  ['  α × β ≤ π  ', '\\alpha \\times \\beta \\le \\pi'],
  ['√（x＋1）', '\\sqrt{x+1}'],
  ['√x + 1', '\\sqrt{x} + 1'],
  ['ａ\n ｂ', 'ab'],
  ['３０ ÷ ５ = ６', '30 \\div 5 = 6'],
  ['   ', ''],
]

let failed = 0
for (const [input, expected] of cases) {
  const actual = normalizeFormulaText(input)
  if (actual !== expected) {
    failed += 1
    console.error(`FAIL: ${JSON.stringify(input)} => ${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`)
  }
}
console.log(failed ? `\n公式归一化 FAIL（${failed}/${cases.length}）` : `\n公式归一化 PASS（${cases.length}/${cases.length}）`)
process.exit(failed ? 1 : 0)

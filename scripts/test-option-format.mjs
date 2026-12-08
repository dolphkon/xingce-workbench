#!/usr/bin/env node
/**
 * test-option-format.mjs — 选项文本排版回归用例
 *
 * 锁定 formatOptionText / formatQuestionText 的分工：
 *   - 选项必须保留多空之间的语义空格（花拳绣腿 刻不容缓）；
 *   - 题干/解析仍由 formatQuestionText 清理 OCR 冗余空格；
 *   - 类比推理的语义空格在两处都不能被吞。
 */
import assert from 'node:assert/strict'

const { formatOptionText, formatQuestionText } = await import('../node_modules/.cache/arch-uid.mjs')

let passed = 0
const cases = []
function test(name, fn) {
  cases.push(name)
  try {
    fn()
    passed += 1
    console.log('PASS', name)
  } catch (err) {
    console.error('FAIL', name, '\n ', err.message)
    process.exitCode = 1
  }
}

test('多空选项空格保留（双空）', () => {
  assert.equal(formatOptionText('花拳绣腿 刻不容缓'), '花拳绣腿 刻不容缓')
  assert.equal(formatOptionText('叶公好龙 积重难返'), '叶公好龙 积重难返')
})

test('多空选项空格保留（三空）', () => {
  assert.equal(formatOptionText('甲乙 丙丁 戊己'), '甲乙 丙丁 戊己')
})

test('全角空格 / 制表符归一为半角空格', () => {
  assert.equal(formatOptionText('花拳绣腿\u3000刻不容缓'), '花拳绣腿 刻不容缓')
  assert.equal(formatOptionText('时刻\t可移植性'), '时刻 可移植性')
})

test('连续空格收敛、首尾去空白', () => {
  assert.equal(formatOptionText('  花拳绣腿   刻不容缓  '), '花拳绣腿 刻不容缓')
})

test('题干仍清理汉字间 OCR 冗余空格', () => {
  assert.equal(formatQuestionText('这是 一段 有 冗余空格 的 题干'), '这是一段有冗余空格的题干')
})

test('题干保留类比推理语义空格', () => {
  assert.equal(
    formatQuestionText('提纲挈领 对于 （ ） 相当于 德才兼备 对于 （ ）'),
    '提纲挈领 对于 （ ） 相当于 德才兼备 对于 （ ）',
  )
})

console.log(`\n选项文本排版：${passed}/${cases.length} 通过`)

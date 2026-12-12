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

const { formatOptionText, formatQuestionText, formatMaterialText } = await import('../node_modules/.cache/arch-uid.mjs')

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

// 材料分段复刻（2026-12-12，2027gkzf-126~130 踩坑）：已按原文分行的材料逐行保留，
// 绝不在「其中，/分品种看，/从…看，」处二次断段；整则压成单行的历史材料仍会兜底断段。
test('材料自然段逐行复刻，不再二次断段', () => {
  const material = [
    '2025年，全国饲料工业总产值12909.6亿元，比上年增长2.3%；总营业收入12350.4亿元，增长2.9%。其中，饲料产品产值11498.7亿元，营业收入10964.3亿元，分别增长2.3%、2.7%。',
    '全国工业饲料总产量34225.3万吨，比上年增长8.6%。其中，配合饲料产量31946.0万吨，增长8.8%。分品种看，猪饲料产量16639.4万吨，增长15.6%。',
    '全国饲料添加剂总产量1762.8万吨，比上年增长9.4%，其中，单一饲料添加剂产量1620.0万吨，增长9.0%。',
    '2025年，全国年产10万吨以上规模饲料生产厂1127家，比上年增加95家。',
  ].join('\n')
  assert.equal(formatMaterialText(material).split('\n').length, 4)
  assert.equal(formatMaterialText(material), material)
})

test('单行长材料仍按段首标志兜底断段', () => {
  const flat = '2025年，全国饲料工业总产值12909.6亿元，比上年增长2.3%；总营业收入12350.4亿元，增长2.9%。分品种看，猪饲料产量16639.4万吨，增长15.6%；蛋禽饲料产量3282.0万吨，增长1.4%。从销售方式看，散装饲料总量17045.8万吨，比上年增长18.0%。全国饲料添加剂总产量1762.8万吨，比上年增长9.4%，其中，单一饲料添加剂产量1620.0万吨，增长9.0%。'
  assert.ok(formatMaterialText(flat).split('\n').length > 1)
})

console.log(`\n选项文本排版：${passed}/${cases.length} 通过`)

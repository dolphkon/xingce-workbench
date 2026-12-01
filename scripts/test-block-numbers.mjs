// 有序列表自定义序号纯函数回归：规范化、连续编号、Markdown 往返、HTML 导出
import assert from 'node:assert/strict'
import { numberLabels, normalizeNumberLabel, sequenceNumber } from '../node_modules/.cache/number-labels.mjs'
import { markdownToBlocks, blocksToHtml } from '../node_modules/.cache/blocks.mjs'

const number = (text, numberLabel) => ({ id: `n-${text}`, type: 'number', html: text, text, ...(numberLabel ? { numberLabel } : {}) })
const text = (value) => ({ id: `t-${value}`, type: 'text', html: value, text: value })

// 1) 输入规范化
assert.equal(normalizeNumberLabel('5'), '5.')
assert.equal(normalizeNumberLabel(' 5. '), '5.')
assert.equal(normalizeNumberLabel('①'), '①')
assert.equal(normalizeNumberLabel('a\n b'), 'a b')
assert.equal(normalizeNumberLabel(''), '')
assert.equal(sequenceNumber('5.'), 5)
assert.equal(sequenceNumber('①'), null)

// 2) 自动连续编号；非列表块打断序列
assert.deepEqual(numberLabels([number('甲'), number('乙'), text('分隔'), number('丙')]), ['1.', '2.', '', '1.'])

// 3) 自定义数字成为后续自动编号起点
assert.deepEqual(numberLabels([number('甲', '5'), number('乙'), number('丙')]), ['5.', '6.', '7.'])

// 4) 非数字自定义只影响本项，不打断数字序列
assert.deepEqual(numberLabels([number('甲'), number('乙'), number('丙', '①'), number('丁')]), ['1.', '2.', '①', '3.'])

// 5) Markdown 导入：仅偏离自动递增的数字记为自定义序号
const parsed = markdownToBlocks('1. 甲\n2. 乙\n5. 丙\n6. 丁')
assert.deepEqual(numberLabels(parsed), ['1.', '2.', '5.', '6.'])
assert.equal(parsed[0].numberLabel, undefined)
assert.equal(parsed[2].numberLabel, '5')
assert.equal(parsed[3].numberLabel, undefined)

// 6) HTML 导出保留起点与逐项自定义值
const html = blocksToHtml([number('甲', '5'), number('乙')])
assert.ok(html.includes('<ol start="5">'), html)
assert.ok(html.includes('<li value="5">甲</li>'), html)
assert.ok(html.includes('<li value="6">乙</li>'), html)

console.log('PASS: 有序列表自定义序号（6 组断言）')

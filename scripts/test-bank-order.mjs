// 题库顺序 / 套卷归一化单测：题号优先，缺题号时严格按拆题顺序 order，最后才用时间戳/ID 兜底。
import assert from 'node:assert/strict'
import { compareByQuestionNo, extractSetName, groupBankIntoSets } from '../node_modules/.cache/bank-sets.mjs'

const base = {
  category: '单选题', module: '常识', material: '', stem: '', options: [], answer: '',
  analysis: '', images: [], createdAt: 1, updatedAt: 1,
}
const q = (id, no, order, createdAt = 1) => ({ ...base, id, no, order, createdAt })

const cases = [
  {
    name: '不同题号按题号升序，拆题顺序不越权',
    input: [q('b', 2, 0), q('a', 1, 9)],
    expected: ['a', 'b'],
  },
  {
    name: '相同题号按拆题顺序，避免随机 ID 乱序',
    input: [q('z', 5, 2), q('a', 5, 1)],
    expected: ['a', 'z'],
  },
  {
    name: '无题号题目按拆题顺序，排在已有题号之后',
    input: [q('b', undefined, 2), q('a', undefined, 1), q('c', 3, 0)],
    expected: ['c', 'a', 'b'],
  },
  {
    name: '题号与拆题顺序都缺失时才用时间戳兜底',
    input: [q('late', undefined, undefined, 9), q('early', undefined, undefined, 2)],
    expected: ['early', 'late'],
  },
]

for (const item of cases) {
  const actual = [...item.input].sort(compareByQuestionNo).map((item) => item.id)
  assert.deepEqual(actual, item.expected, item.name)
  console.log(`PASS ${item.name}`)
}

// 套卷名归一化：iPad 套卷练习/在线试卷来源不得派生出重复套卷
const SET = '2027年国家公务员录用考试《行测》题（行政执法卷网友回忆版）'
assert.equal(extractSetName(`${SET}（套卷练习）`), SET, '应剥掉（套卷练习）来源后缀')
assert.equal(extractSetName(`${SET}（在线试卷）`), SET, '应剥掉（在线试卷）来源后缀')
assert.equal(extractSetName(`${SET} · 第76题（套卷练习）`), SET, '应剥掉逐题后缀与练习标记')
assert.equal(extractSetName('四海公考2026套题1 · 第21题 · 官方答案'), '四海公考2026套题1', '原有逐题后缀清洗不得回退')

// 同套卷同题去重：iPad 导入的无图题不得把原题库题挤掉，也不得变成第二个套卷
const bankQ = (id, no, source, images, updatedAt = 1) => ({
  ...base, id, no, source, stem: SET + '题' + no, images, updatedAt,
})
const sets = groupBankIntoSets([
  bankQ('ob-q-2027gkzf-076', 76, SET, ['data:image/png;base64,orig']),
  bankQ(`${SET}#76`, 76, `${SET}（套卷练习）`, [], 9),
  bankQ('ob-q-2027gkzf-077', 77, SET, ['data:image/png;base64,orig2']),
])
assert.equal(sets.length, 1, '归一化后应只有一套 2027 套卷')
assert.equal(sets[0].count, 2, '同一题号只保留一份，不得因练习导入变成 3 题')
assert.equal(sets[0].questions[0].id, 'ob-q-2027gkzf-076', '有图原题应胜过无图导入题')
console.log('PASS 套卷名归一化与同题去重')

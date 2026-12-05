// 题库顺序单测：题号优先，缺题号时严格按拆题顺序 order，最后才用时间戳/ID 兜底。
import assert from 'node:assert/strict'
import { compareByQuestionNo } from '../node_modules/.cache/bank-sets.mjs'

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

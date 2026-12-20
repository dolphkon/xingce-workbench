// 回归：题库跨端污染自愈——补齐漏题 / 去重 / 归一碎片卷 source / 回填图片，
// 且严格保留用户校对字段、尊重墓碑、幂等可重复执行。
import assert from 'node:assert/strict'
import { bankFingerprint, planBankReconcile, bankDigest } from '../node_modules/.cache/bank-reconcile.mjs'

let passed = 0
function check(name, cond, detail) {
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`)
  passed += 1
  console.log(`  ✓ ${name}`)
}

const NOW = 1_800_000_000_000
const mk = (o) => ({
  id: '', category: '单选题', module: '', material: '', stem: '', options: ['A', 'B', 'C', 'D'],
  answer: '', analysis: '', images: [], ...o,
})

console.log('— 指纹（完整键：题干+模块+来源+题号）—')
check('去空白与标点后同指纹', bankFingerprint(mk({ stem: '题干 A，正确吗？', module: '资料分析', source: 'S', no: 1 }))
  === bankFingerprint(mk({ stem: '题干A正确吗', module: '资料分析', source: 'S', no: 1 })))
check('模块不同指纹不同', bankFingerprint(mk({ stem: '题干A', module: '资料分析', source: 'S', no: 1 }))
  !== bankFingerprint(mk({ stem: '题干A', module: '常识判断', source: 'S', no: 1 })))
check('同题干不同年份/卷子指纹不同（不误删真题）', bankFingerprint(mk({ stem: '题干A', module: '资料分析', source: '2022云南', no: 1 }))
  !== bankFingerprint(mk({ stem: '题干A', module: '资料分析', source: '2023国考', no: 1 })))

console.log('— 权威 seed（干净完整）—')
const seed = [
  mk({ id: 'ob-1', stem: '题干A', module: '资料分析', source: '2027国考', no: 1, images: ['data:imgA'], hasImage: true, analysis: '标准解析A', answer: 'A' }),
  mk({ id: 'ob-2', stem: '题干B', module: '资料分析', source: '2027国考', no: 2, images: ['data:imgB'], hasImage: true, analysis: '标准解析B', answer: 'B' }),
  mk({ id: 'ob-3', stem: '题干C', module: '常识判断', source: '2027国考', no: 3, images: [], analysis: '标准解析C', answer: 'C' }),
]

console.log('— 坏电脑本地数据（碎片卷 + 图被清空 + 漏 ob-2 + 重复 + 用户校对）—')
const local = [
  mk({ id: 'ob-1', stem: '题干A', module: '资料分析', source: '2027国考·第1题', no: 1, images: [], analysis: '用户校对解析A', answer: 'A', updatedAt: 100 }),
  mk({ id: 'ob-1-dup', stem: '题干A', module: '资料分析', source: '2027国考', no: 1, images: [], analysis: '', answer: 'A', updatedAt: 50 }),
  mk({ id: 'my-1', stem: '我的自建题', module: '自定义', source: '本地导入', images: [], updatedAt: 90 }),
]
const plan = planBankReconcile(seed, local, ['ob-3'], NOW)

check('补齐漏题 ob-2', plan.added === 1 && plan.toPut.some((q) => q.id === 'ob-2'), `added=${plan.added}`)
check('重复题 ob-1-dup 走墓碑删除', plan.deduped === 1 && plan.toDelete.includes('ob-1-dup'), plan.toDelete.join(','))
check('回填资料分析图', plan.imagesFixed === 1 && plan.toPut.find((q) => q.id === 'ob-1')?.images?.[0] === 'data:imgA')
check('归一碎片卷 source', plan.sourceFixed === 1 && plan.toPut.find((q) => q.id === 'ob-1')?.source === '2027国考')
check('保留用户校对解析（不被 seed 覆盖）', plan.toPut.find((q) => q.id === 'ob-1')?.analysis === '用户校对解析A')
check('保留用户答案', plan.toPut.find((q) => q.id === 'ob-1')?.answer === 'A')
check('墓碑题 ob-3 不复活', !plan.toPut.some((q) => q.id === 'ob-3'))
check('自建题 my-1 不动', !plan.toPut.some((q) => q.id === 'my-1') && !plan.toDelete.includes('my-1'))
check('写入时间戳为 now（可覆盖云端污染版）', plan.toPut.every((q) => q.updatedAt === NOW))

console.log('— 幂等性（对修复后数据再跑一次应无写操作）—')
const repaired = [
  mk({ ...local[0], source: '2027国考', images: ['data:imgA'], hasImage: true, updatedAt: NOW }),
  seed[1], // 已补入的 ob-2
  local[2],
]
const plan2 = planBankReconcile(seed, repaired, ['ob-3'], NOW + 1000)
check('再次对账无新增/去重/回填/归一', plan2.added === 0 && plan2.deduped === 0 && plan2.imagesFixed === 0 && plan2.sourceFixed === 0,
  JSON.stringify({ added: plan2.added, deduped: plan2.deduped, imagesFixed: plan2.imagesFixed, sourceFixed: plan2.sourceFixed }))
check('再次对账无写入', plan2.toPut.length === 0 && plan2.toDelete.length === 0)

console.log('— 数据摘要（判断是否需要触发对账）—')
check('同数据不同顺序摘要一致', bankDigest(seed) === bankDigest([...seed].reverse()))
const changed = seed.map((q, i) => (i === 0 ? { ...q, updatedAt: NOW } : q))
check('任一题变化摘要即变', bankDigest(seed) !== bankDigest(changed))
check('题数变化摘要即变', bankDigest(seed) !== bankDigest(seed.slice(0, 2)))
const imgStripped = seed.map((q, i) => (i === 0 ? { ...q, images: [] } : q))
check('图片被清空摘要即变（触发自愈）', bankDigest(seed) !== bankDigest(imgStripped))

console.log(`\n✓ bank-reconcile 全部通过：${passed} 断言`)

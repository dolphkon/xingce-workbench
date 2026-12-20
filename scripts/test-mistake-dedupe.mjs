// 回归：错题库内容级去重——同题跨类别/套卷重复录入后，
// 读取层去重消除界面重复，store 层自愈合并用户字段并走墓碑。
import assert from 'node:assert/strict'
import {
  mistakeFingerprint, dedupeMistakes, mergeMistakes, planMistakeDedupe,
} from '../node_modules/.cache/mistake-dedupe.mjs'

let passed = 0
function check(name, cond, detail) {
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`)
  passed += 1
  console.log(`  ✓ ${name}`)
}

const NOW = 1_800_000_000_000
const mk = (o) => ({
  id: '', title: '', type: '判断推理', options: ['见上图A', '见上图B', '见上图C', '见上图D'],
  answer: 'A', userAnswer: 'B', analysis: '', tags: [], images: [],
  createdAt: 100, updatedAt: 100, reviewCount: 0, correctCount: 0, ...o,
})

console.log('— 指纹 —')
check('题干+选项相同（仅差空白标点）→ 同指纹', mistakeFingerprint(mk({ title: '从所给的四个选项中，选择最合适的一个填入问号处', type: '判断推理' }))
  === mistakeFingerprint(mk({ title: ' 从所给的四个选项中,选择最合适的一个填入问号处 ', type: '判断推理' })))
check('模块不同 → 指纹不同', mistakeFingerprint(mk({ title: '同一题' }))
  !== mistakeFingerprint(mk({ title: '同一题', type: '资料分析' })))
check('选项不同 → 指纹不同', mistakeFingerprint(mk({ title: '同一题', options: ['A', 'B'] }))
  !== mistakeFingerprint(mk({ title: '同一题', options: ['C', 'D'] })))
check('题干与选项都空 → 空指纹（保守不去重）', mistakeFingerprint(mk({ title: '', options: [] })) === '')

console.log('— 读取层去重 —')
const dupGroup = [
  mk({ id: 'm1', title: '图形推理题', images: ['imgA'], reviewCount: 1, ebStage: 0, updatedAt: 100 }),
  mk({ id: 'm2', title: '图形推理题', images: [], notes: '<b>我的笔记</b>', reviewCount: 3, ebStage: 2, updatedAt: 200 }),
  mk({ id: 'm3', title: '图形推理题', images: ['imgB'], analysisHtml: '<img src="x">', updatedAt: 150 }),
]
const deduped = dedupeMistakes(dupGroup)
check('3 条同题 → 1 条', deduped.length === 1)
check('保留 id 为信息最全者', deduped[0].id === 'm2', deduped[0].id)
check('读取层合并图片并集', JSON.stringify(deduped[0].images.sort()) === JSON.stringify(['imgA', 'imgB']))
check('读取层保留笔记', deduped[0].notes === '<b>我的笔记</b>')
check('读取层保留解析富文本', deduped[0].analysisHtml === '<img src="x">')
check('读取层保留最高复习进度', deduped[0].reviewCount === 3 && deduped[0].ebStage === 2)

console.log('— 不同题不去重 —')
const distinct = [
  mk({ id: 'm1', title: '题A' }),
  mk({ id: 'm2', title: '题B' }),
  mk({ id: 'm3', title: '', options: [] }), // 无法判定身份，保留
]
check('不同题 + 空指纹题全部保留', dedupeMistakes(distinct).length === 3)

console.log('— store 层自愈计划 —')
const plan = planMistakeDedupe(dupGroup, [], NOW)
check('合并组数 1', plan.merged === 1)
check('写回 1 条', plan.toPut.length === 1 && plan.toPut[0].id === 'm2')
check('删除 2 条重复 id', plan.toDelete.length === 2 && plan.toDelete.includes('m1') && plan.toDelete.includes('m3'))
check('写回时间戳为 now', plan.toPut[0].updatedAt === NOW)
check('写回合并图片并集', plan.toPut[0].images.length === 2)
check('写回保留笔记', plan.toPut[0].notes === '<b>我的笔记</b>')

console.log('— 墓碑题不参与 —')
const plan2 = planMistakeDedupe(dupGroup, ['m1', 'm3'], NOW)
check('墓碑掉重复项后只剩一条，无合并', plan2.merged === 0 && plan2.toPut.length === 0 && plan2.toDelete.length === 0)

console.log('— 幂等 —')
const plan3 = planMistakeDedupe([plan.toPut[0]], [], NOW + 1000)
check('合并后再跑无操作', plan3.merged === 0 && plan3.toPut.length === 0 && plan3.toDelete.length === 0)

console.log(`\n✓ mistake-dedupe 全部通过：${passed} 断言`)

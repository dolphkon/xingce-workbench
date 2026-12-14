// 错题跨端同步归一化单测：iPad 旧格式 title（【共用材料】…【题目】…）在 Web 读取层拆分。
import assert from 'node:assert/strict'
import { normalizeMistakePayload, splitLegacyMistake } from '../node_modules/.cache/mistake-normalize.mjs'

const cases = [
  {
    name: '旧格式：材料+题干拆分，material 自动补齐',
    input: { title: '【共用材料】某地坚持民生导向推进整治。【题目】这一案例主要体现了：', tags: ['套卷练习'] },
    expect: { title: '这一案例主要体现了：', material: '某地坚持民生导向推进整治。' },
  },
  {
    name: '旧格式：正文含多段【题目】时按首处拆分，题干不丢',
    input: { title: '【共用材料】MAT【题目】STEM 含【题目】字样' },
    expect: { title: 'STEM 含【题目】字样', material: 'MAT' },
  },
  {
    name: '已有 material：只用 title 里的题干，material 不被覆盖',
    input: { title: '【共用材料】旧材料【题目】正确答案是什么', material: '权威材料' },
    expect: { title: '正确答案是什么', material: '权威材料' },
  },
  {
    name: '平铺重复：title 以 material 开头时去掉前缀',
    input: { title: '材料正文\n真正的题干', material: '材料正文' },
    expect: { title: '真正的题干', material: '材料正文' },
  },
  {
    name: '新格式：无标记原样返回（同一引用，避免无谓重渲染）',
    input: { title: '下列关于我国港口的说法正确的是：', material: '' },
    expect: { title: '下列关于我国港口的说法正确的是：', material: '' },
  },
]

for (const c of cases) {
  const before = c.input
  const out = normalizeMistakePayload(c.input)
  assert.equal(out.title, c.expect.title, `${c.name} · title`)
  assert.equal(out.material ?? '', c.expect.material, `${c.name} · material`)
  if (c.name.startsWith('新格式')) assert.equal(out, before, '新格式应保持同一引用')
  console.log(`PASS ${c.name}`)
}

const split = splitLegacyMistake('【共用材料】ABC【题目】DEF')
assert.deepEqual(split, { stem: 'DEF', material: 'ABC' })
console.log('PASS splitLegacyMistake 与 iPad 同口径')

const real = normalizeMistakePayload({
  id: '2027国考行政执法卷#6',
  title: '【共用材料】习近平总书记强调，要统筹各领域资源，打好“组合拳”。【题目】关于健全美丽中国建设保障体系，下列说法正确的是（）。\n①强化价格政策支持\n②实施最严格的治理制度',
  tags: ['套卷练习'], options: ['①②③', '②③④'], answer: 'A', userAnswer: 'D',
  images: [], reviewStatus: 'unmastered', createdAt: 1797172949665, updatedAt: 1797172949665,
})
assert.equal(real.title.startsWith('关于健全美丽中国建设保障体系'), true)
assert.equal(real.material.startsWith('习近平总书记强调'), true)
assert.equal(real.id, '2027国考行政执法卷#6')
assert.deepEqual(real.options, ['①②③', '②③④'])
console.log('PASS 云端真实 2027 国考错题样例拆分正确')

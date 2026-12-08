// 拆题阶段 AI 推导答案的持久化测试：
// 1) 主站 aiDerivation 对象导入后保留；
// 2) Obsidian 笔记的 aiAnswer/aiConfidence 字段导入后归一为 aiDerivation；
// 3) 未推导题不产生 aiDerivation，答案管理按「AI 不确定」处理。
import { normalizeBankImport } from '../node_modules/.cache/bank-import.mjs'

const base = {
  category: '单选题',
  module: '言语理解',
  stem: '填入画横线部分最恰当的一项是：',
  options: { A: '甲', B: '乙', C: '丙', D: '丁' },
  answer: 'B',
  material: '',
  analysis: '',
  no: 1,
}

const cases = [
  {
    name: '主站 aiDerivation 对象原样保留',
    run: () => normalizeBankImport([{
      ...base,
      id: 'q1',
      aiDerivation: { answer: 'C', confidence: 'high', derivedAt: 1234 },
    }], 9999).questions[0].aiDerivation,
    expect: (g) => JSON.stringify(g) === JSON.stringify({ answer: 'C', confidence: 'high', derivedAt: 1234 }),
    detail: (g) => JSON.stringify(g),
  },
  {
    name: 'Obsidian aiAnswer/aiConfidence 归一为 aiDerivation',
    run: () => normalizeBankImport([{
      ...base,
      id: 'q2',
      aiAnswer: ' d ',
      aiConfidence: 'low',
    }], 9999).questions[0].aiDerivation,
    expect: (g) => g?.answer === 'D' && g.confidence === 'low' && g.derivedAt === 9999,
    detail: (g) => JSON.stringify(g),
  },
  {
    name: '未推导题不写入 aiDerivation',
    run: () => normalizeBankImport([{ ...base, id: 'q3', aiAnswer: '' }], 9999).questions[0].aiDerivation,
    expect: (g) => g === undefined,
    detail: (g) => JSON.stringify(g),
  },
  {
    name: 'aiAnswer 非法字符被剥离，多选题可连写',
    run: () => normalizeBankImport([{ ...base, id: 'q4', aiAnswer: 'a,b' }], 9999).questions[0].aiDerivation,
    expect: (g) => g?.answer === 'AB',
    detail: (g) => JSON.stringify(g),
  },
]

let failed = 0
for (const c of cases) {
  const out = c.run()
  if (c.expect(out)) console.log(`PASS ${c.name}`)
  else { failed++; console.log(`FAIL ${c.name}\n  got: ${c.detail(out)}`) }
}
console.log(failed ? `\n${failed}/${cases.length} failed` : `\nAll ${cases.length} cases passed`)
process.exit(failed ? 1 : 0)

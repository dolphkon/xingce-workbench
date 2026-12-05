import { extractReplacement, buildStrategyFromEdit, applyStrategies, loadStrategies, fingerprintOf } from '../node_modules/.cache/refine-strategy.mjs'

let failed = 0
const check = (cond, msg) => { if (!cond) throw new Error(msg) }
const test = (name, fn) => {
  try { fn(); console.log(`PASS ${name}`) }
  catch (e) { failed += 1; console.log(`FAIL ${name}: ${e.message}`) }
}

const BASE = {
  id: 'q1',
  no: 1,
  source: '四海公考2026下半年一期行测套题1 · 第1题',
  category: '单选题',
  module: '常识',
  material: '材料原文',
  stem: '下列说法正确的是⑥：',
  options: ['甲', '乙', '丙', '丁'],
  answer: 'B',
  analysis: '原解析',
  createdAt: 1,
  updatedAt: 1,
}

test('提取 before → after 的最小替换片段', () => {
  const r = extractReplacement('下列说法正确的是⑥：', '下列说法正确的是④：')
  check(!!r && r.find === '⑥' && r.replace === '④', `get ${JSON.stringify(r)}`)
})

test('纯插入不生成替换规则', () => {
  check(extractReplacement('甲乙', '甲乙丙') === null, '纯插入不应生成全局替换规则')
})

test('从人工校对差异生成策略（文本 + 同题覆盖）', () => {
  const after = { ...BASE, stem: '下列说法正确的是④：', answer: 'C' }
  const s = buildStrategyFromEdit(BASE, after)
  check(!!s, '应生成策略')
  check(s.textRules.length === 1 && s.textRules[0].find === '⑥', `textRules=${JSON.stringify(s.textRules)}`)
  check(s.answerOverride === 'C', `answerOverride=${s.answerOverride}`)
  check(s.fingerprint === fingerprintOf(BASE), `fingerprint=${s.fingerprint}`)
  check(/题干/.test(s.summary) && /答案/.test(s.summary), `summary=${s.summary}`)
})

test('没有任何改动时不生成策略', () => {
  check(buildStrategyFromEdit(BASE, { ...BASE }) === null, '无差异不应生成策略')
})

test('文本规则对所有后续题目生效', () => {
  const s = { id: 'x', textRules: [{ field: 'stem', find: '⑥', replace: '④' }] }
  const out = applyStrategies({ ...BASE, id: 'q2', no: 2 }, [s])
  check(out.stem === '下列说法正确的是④：', `stem=${out.stem}`)
})

test('选项按索引应用规则', () => {
  const s = { id: 'x', textRules: [{ field: 'options.1', find: '乙', replace: '乙（修正）' }] }
  const out = applyStrategies(BASE, [s])
  check(out.options[1] === '乙（修正）', `options=${JSON.stringify(out.options)}`)
})

test('答案/模块覆盖只对同一题生效', () => {
  const s = { id: 'x', fingerprint: fingerprintOf(BASE), textRules: [], answerOverride: 'C', moduleOverride: '言语理解' }
  const same = applyStrategies(BASE, [s])
  const other = applyStrategies({ ...BASE, id: 'q2', no: 2 }, [s])
  check(same.answer === 'C' && same.module === '言语理解', `same=${JSON.stringify(same)}`)
  check(other.answer === 'B' && other.module === '常识', `other=${JSON.stringify(other)}`)
})

test('无 window 环境（单测）读取策略为空', () => {
  check(Array.isArray(loadStrategies()) && loadStrategies().length === 0, 'loadStrategies 应安全降级')
})

console.log(failed ? `\n${failed}/${9} failed` : '\nAll 9 cases passed')
process.exit(failed ? 1 : 0)

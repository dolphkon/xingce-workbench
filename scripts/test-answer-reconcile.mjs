import {
  normalizeAnswer, isAiReliable, reconcileAnswers, resolveAnswerReview,
} from '../node_modules/.cache/answer-reconcile.mjs'

const cases = [
  {
    name: '归一化：小写、空格、重复字母',
    run: () => normalizeAnswer(' b, b A '),
    expect: (g) => g === 'BA',
    detail: (g) => JSON.stringify(g),
  },
  {
    name: 'AI 可靠：仅 high 且非空答案',
    run: () => [isAiReliable({ answer: 'B', confidence: 'high' }), isAiReliable({ answer: 'B', confidence: 'low' }), isAiReliable(null), isAiReliable({ answer: '', confidence: 'high' })],
    expect: (g) => JSON.stringify(g) === JSON.stringify([true, false, false, false]),
    detail: (g) => JSON.stringify(g),
  },
  {
    name: '规则一：一致 → 最终答案且无冲突标记',
    run: () => reconcileAnswers([
      { id: 'q1', ocrAnswer: 'B', ai: { answer: 'b', confidence: 'high' } },
    ], 1000),
    expect: (g) => g.answers.q1 === 'B' && g.reviews.q1 === null && g.stats.agreed === 1 && g.stats.conflicts === 0,
    detail: (g) => JSON.stringify(g),
  },
  {
    name: '规则二：不一致 → 暂用图片答案并标记待人工校验',
    run: () => reconcileAnswers([
      { id: 'q1', ocrAnswer: 'A', ai: { answer: 'C', confidence: 'high' } },
    ], 1000),
    expect: (g) => g.answers.q1 === 'A' && g.reviews.q1.status === 'conflict'
      && g.reviews.q1.kind === 'conflict' && g.reviews.q1.aiAnswer === 'C'
      && g.reviews.q1.finalAnswer === 'A' && g.stats.conflicts === 1,
    detail: (g) => JSON.stringify(g),
  },
  {
    name: '一致优先：AI 置信度低但与图片答案一致 → 最终答案，不标记',
    run: () => reconcileAnswers([
      { id: 'q1', ocrAnswer: 'B', ai: { answer: 'B', confidence: 'low' } },
    ], 1000),
    expect: (g) => g.answers.q1 === 'B' && g.reviews.q1 === null && g.stats.agreed === 1 && g.stats.aiUncertain === 0,
    detail: (g) => JSON.stringify(g),
  },
  {
    name: '规则三：AI 置信度低且不一致 → 暂用图片答案并标记 AI 不确定待校验',
    run: () => reconcileAnswers([
      { id: 'q1', ocrAnswer: 'D', ai: { answer: 'B', confidence: 'low' } },
    ], 1000),
    expect: (g) => g.answers.q1 === 'D' && g.reviews.q1.status === 'conflict'
      && g.reviews.q1.kind === 'ai-uncertain' && g.reviews.q1.aiAnswer === 'B'
      && g.reviews.q1.finalAnswer === 'D' && g.stats.aiUncertain === 1,
    detail: (g) => JSON.stringify(g),
  },
  {
    name: '规则三：AI 未给出答案 / 拆题时未推导 → 暂用图片答案并标记待校验',
    run: () => reconcileAnswers([
      { id: 'q1', ocrAnswer: 'D', ai: { answer: '', confidence: 'high' } },
      { id: 'q2', ocrAnswer: 'C' },
    ], 1000),
    expect: (g) => g.answers.q1 === 'D' && g.answers.q2 === 'C'
      && g.reviews.q1.kind === 'ai-uncertain' && g.reviews.q1.aiAnswer === ''
      && g.reviews.q2.kind === 'ai-uncertain' && g.reviews.q2.aiConfidence === 'unknown'
      && g.stats.aiUncertain === 2,
    detail: (g) => JSON.stringify(g),
  },
  {
    name: '无图片答案：不写库也不改动旧标记',
    run: () => reconcileAnswers([
      { id: 'q1', ocrAnswer: '', ai: { answer: 'A', confidence: 'high' } },
    ], 1000),
    expect: (g) => g.answers.q1 === undefined && g.reviews.q1 === undefined && g.stats.skipped === 1,
    detail: (g) => JSON.stringify(g),
  },
  {
    name: '多选题：AB 一致 / 冲突按整串比较',
    run: () => reconcileAnswers([
      { id: 'q1', ocrAnswer: 'ab', ai: { answer: 'AB', confidence: 'high' } },
      { id: 'q2', ocrAnswer: 'AB', ai: { answer: 'AC', confidence: 'high' } },
    ], 1000),
    expect: (g) => g.answers.q1 === 'AB' && g.reviews.q1 === null
      && g.reviews.q2.status === 'conflict' && g.reviews.q2.aiAnswer === 'AC',
    detail: (g) => JSON.stringify(g),
  },
  {
    name: '人工校验：resolved 保留核对痕迹',
    run: () => resolveAnswerReview({
      status: 'conflict', ocrAnswer: 'A', aiAnswer: 'C', aiConfidence: 'high',
      finalAnswer: 'A', createdAt: 1000,
    }, 'C', 2000),
    expect: (g) => g.status === 'resolved' && g.finalAnswer === 'C' && g.resolvedAt === 2000
      && g.kind === undefined,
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

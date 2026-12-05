import { computePaperReportStats, composePaperReview } from '../node_modules/.cache/paper-report.mjs'

let failed = 0
const check = (cond, msg) => { if (!cond) throw new Error(msg) }
const test = (name, fn) => {
  try { fn(); console.log(`PASS ${name}`) }
  catch (e) { failed += 1; console.log(`FAIL ${name}: ${e.message}`) }
}

const record = (correct, total) => ({
  id: 'r' + Math.random(), paperId: 'p1', paperTitle: '试卷', startedAt: 0, finishedAt: 1,
  elapsed: 100, total, correct, wrong: total - correct, skipped: 0,
  details: [], createdAt: 0, updatedAt: 0,
})

test('无历史：得分=本次正确率折算，最高分/平均分为本次，难度按本次正确率', () => {
  const s = computePaperReportStats([], 0, 110, 0)
  check(s.myScore === 0, `myScore=${s.myScore}`)
  check(s.highScore === 0, `highScore=${s.highScore}`)
  check(s.averageScore === 0, `averageScore=${s.averageScore}`)
  check(s.beatPercent === 0, `beat=${s.beatPercent}`)
  check(s.difficulty === 5, `difficulty=${s.difficulty}`)
  check(s.playerCount === 1, `playerCount=${s.playerCount}`)
})

test('满分：得分100、难度1.0、击败率100（无历史）', () => {
  const s = computePaperReportStats([], 100, 100, 100)
  check(s.myScore === 100, `myScore=${s.myScore}`)
  check(s.difficulty === 1, `difficulty=${s.difficulty}`)
  check(s.beatPercent === 100, `beat=${s.beatPercent}`)
})

test('有历史：最高分/平均分/击败率基于历史', () => {
  const history = [record(50, 100), record(80, 100), record(20, 100)]
  const s = computePaperReportStats(history, 60, 100, 60)
  check(s.myScore === 60, `myScore=${s.myScore}`)
  check(s.highScore === 80, `highScore=${s.highScore}`)
  check(s.averageScore === 52.5, `average=${s.averageScore}`)
  // 历史中低于60的有 50、20 两条 → 2/3 ≈ 67%
  check(s.beatPercent === 67, `beat=${s.beatPercent}`)
  check(s.playerCount === 4, `playerCount=${s.playerCount}`)
})

test('难度基于历史平均正确率而非本次', () => {
  const history = [record(90, 100), record(90, 100)] // 平均正确率90% → 难度 5-90/20=0.5→clamp 1
  const s = computePaperReportStats(history, 0, 100, 0)
  check(s.difficulty === 1, `difficulty=${s.difficulty}`)
})

test('零题不崩溃', () => {
  const s = computePaperReportStats([], 0, 0, 0)
  check(s.myScore === 0 && s.playerCount === 0, JSON.stringify(s))
})

test('卷面点评含得分档位、强弱模块与建议', () => {
  const text = composePaperReview({
    accuracy: 55, elapsed: 900, total: 100,
    modules: [
      { name: '政治理论', total: 20, correct: 18 },
      { name: '数量关系', total: 20, correct: 4 },
    ],
  })
  check(/55%/.test(text), text)
  check(/政治理论/.test(text) && /数量关系/.test(text), text)
  check(/错题库/.test(text) || /专项/.test(text), text)
})

test('卷面点评：全对且模块持平时给均衡评价', () => {
  const text = composePaperReview({
    accuracy: 100, elapsed: 300, total: 10,
    modules: [
      { name: '常识', total: 5, correct: 5 },
      { name: '言语理解', total: 5, correct: 5 },
    ],
  })
  check(/发挥出色/.test(text), text)
  check(/均衡/.test(text), text)
})

if (failed) {
  console.error(`\n${failed} test(s) failed`)
  process.exit(1)
}
console.log('\nAll paper-report cases passed')

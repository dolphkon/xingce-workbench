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

// 公考加权赋分（对齐粉笔）：传入 modules 时 myScore 走模块加权而非简单正确率
test('公考赋分：模块全对得分100', () => {
  const mods = [
    { name: '政治理论', total: 20, correct: 20 },
    { name: '常识', total: 15, correct: 15 },
    { name: '言语理解', total: 30, correct: 30 },
    { name: '数量关系', total: 10, correct: 10 },
    { name: '判断推理', total: 35, correct: 35 },
    { name: '资料分析', total: 20, correct: 20 },
  ]
  const s = computePaperReportStats([], 130, 130, 100, mods)
  check(s.myScore === 100, `myScore=${s.myScore}`)
})

test('公考赋分：高价值模块（资料/数量）权重高于常识', () => {
  // 国考口径：资料20题全对(权重1.0)、常识15题全错(权重0.5)
  const mods = [
    { name: '资料分析', total: 20, correct: 20 },
    { name: '常识', total: 15, correct: 0 },
  ]
  const s = computePaperReportStats([], 20, 35, 57, mods, { title: '2027年国家公务员录用考试《行测》题（行政执法卷）', region: '国家' })
  // earned=20, full=20+15*0.5=27.5 → round(20/27.5*100)=73
  check(s.myScore === 73, `myScore=${s.myScore}`)
  check(s.myScore > 57, `加权分应高于简单正确率57，实际${s.myScore}`)
  check(s.paperType === 'national', `paperType=${s.paperType}`)
  check(/国考/.test(s.scoringProfile), `scoringProfile=${s.scoringProfile}`)
})

test('公考赋分：国考/省考/事业单位职测三套权重表得分不同', () => {
  // 数量10题全对、言语30题全错：数量单题权重在三类试卷中差异最大
  const mods = [
    { name: '数量关系', total: 10, correct: 10 },
    { name: '言语理解', total: 30, correct: 0 },
  ]
  const national = computePaperReportStats([], 10, 40, 25, mods, { title: '2027年国家公务员录用考试《行测》题（行政执法卷）', region: '国家', category: '行测' })
  const provincial = computePaperReportStats([], 10, 40, 25, mods, { title: '2025年云南公务员录用考试《行测》题', region: '云南省', category: '行测' })
  const institution = computePaperReportStats([], 10, 40, 25, mods, { title: '2025年事业单位职测A类', region: '推荐', category: '职测A类' })
  // 国考: 10*1.0/(10*1.0+30*0.8)=29；省考: 10*0.95/(10*0.95+30*0.85)=27；职测A: 20/(20+30*1.2)=36
  check(national.myScore === 29, `国考=${national.myScore}`)
  check(provincial.myScore === 27, `省考=${provincial.myScore}`)
  check(institution.myScore === 36, `职测=${institution.myScore}`)
  check(institution.paperType === 'institution' && /职测/.test(institution.scoringProfile), institution.scoringProfile)
})

test('公考赋分：广东省考判断推理权重特例', () => {
  const mods = [
    { name: '判断推理', total: 40, correct: 40 },
    { name: '常识', total: 15, correct: 0 },
  ]
  const gd = computePaperReportStats([], 40, 55, 73, mods, { title: '2025年广东省公务员录用考试《行测》题', region: '广东省', category: '行测' })
  const lk = computePaperReportStats([], 40, 55, 73, mods, { title: '2025年云南公务员录用考试《行测》题', region: '云南省', category: '行测' })
  // 广东: 判断1.05、常识0.6 → 42/(42+9)=82；联考: 判断0.75、常识0.55 → 30/(30+8.25)=78
  check(gd.myScore === 82, `广东=${gd.myScore}`)
  check(lk.myScore === 78, `联考=${lk.myScore}`)
  check(/广东/.test(gd.scoringProfile), gd.scoringProfile)
})

test('公考赋分：国考副省级与地市/执法卷权重不同', () => {
  const mods = [
    { name: '数量关系', total: 15, correct: 15 },
    { name: '常识', total: 15, correct: 0 },
  ]
  const province = computePaperReportStats([], 15, 30, 50, mods, { title: '2027年国家公务员录用考试《行测》题（副省级）', region: '国家' })
  const city = computePaperReportStats([], 15, 30, 50, mods, { title: '2027年国家公务员录用考试《行测》题（行政执法卷）', region: '国家' })
  // 副省: 数量0.8、常识0.7 → 12/(12+10.5)=53；地市: 数量1.0、常识0.5 → 15/(15+7.5)=67
  check(province.myScore === 53, `副省=${province.myScore}`)
  check(city.myScore === 67, `地市=${city.myScore}`)
  check(/副省/.test(province.scoringProfile), province.scoringProfile)
})

test('公考赋分：全错得分0、无模块回退到正确率折算', () => {
  const mods = [{ name: '资料分析', total: 20, correct: 0 }]
  check(computePaperReportStats([], 0, 20, 0, mods).myScore === 0, '全错应为0')
  check(computePaperReportStats([], 7, 10, 70).myScore === 70, '无模块应回退正确率折算70')
})

if (failed) {
  console.error(`\n${failed} test(s) failed`)
  process.exit(1)
}
console.log('\nAll paper-report cases passed')

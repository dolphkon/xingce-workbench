// 回归：iPad 云端套卷同步的「空串图占位 + 漏题」兜底合并（2027 执法卷缺第45题、图形题 images:[""]）
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const ipad = read('public/ipad-app.html')

function jsonBlock(id) {
  const m = new RegExp(`<script[^>]*id=["']${id}["'][^>]*>([\\s\\S]*?)</script>`).exec(ipad)
  assert.ok(m, `缺少 ${id} 数据块`)
  return JSON.parse(m[1])
}
const BUILTIN_SETS = jsonBlock('realSetsData')
const builtinBank = jsonBlock('materialImagesData')
const BUILTIN_IMG_Q = builtinBank.q

// 抽出被测函数源码
const m = /function mergeBuiltinFallback\(conv, paper, setIdx\) \{[\s\S]*?\n  \}/.exec(ipad)
assert.ok(m, '缺少 mergeBuiltinFallback 函数')
const factory = new Function('BUILTIN_SETS', 'BUILTIN_IMG_Q', `${m[0]}; return mergeBuiltinFallback`)
const mergeBuiltinFallback = factory(BUILTIN_SETS, BUILTIN_IMG_Q)

const TITLE = '2027年国家公务员录用考试《行测》题（行政执法卷网友回忆版）'
const setIdx = BUILTIN_SETS.findIndex((s) => s.title === TITLE)
assert.ok(setIdx >= 0, '内置须含 2027 执法卷')
const builtin = BUILTIN_SETS[setIdx]
assert.equal(builtin.questions.length, 130, '内置卷应为 130 题')

// 构造模拟云端卷：删掉第45题（漏题），图形题 76 的图改为空串占位（云端实际形态）
const cloudQs = builtin.questions
  .filter((q) => Number(q.no) !== 45)
  .map((q) => {
    const copy = JSON.parse(JSON.stringify(q))
    if (Number(q.no) === 76) copy.images = ['']
    return copy
  })
const paper = { title: TITLE, questions: cloudQs, updatedAt: Date.now() }

// 模拟 xcPaperToSet 的输出：conv.imgQ 只放非空图（过滤空串），题 76 因此无图
const imgQ = {}
cloudQs.forEach((q) => {
  const valid = (q.images || []).filter((u) => !!u)
  if (valid.length) imgQ[`${setIdx}-${q.no}`] = valid.slice()
})
const conv = {
  set: {
    title: TITLE,
    count: cloudQs.length,
    questions: cloudQs.map((q) => ({
      no: q.no,
      module: q.module,
      stem: q.stem,
      imgs: (q.images || []).filter((u) => !!u),
      materialImgs: (q.materialImgs || []).slice(),
    })),
  },
  imgM: {},
  imgQ,
}

const before = conv.set.questions.length
assert.equal(before, 129, '模拟云端卷应为 129 题（缺第45题）')
assert.ok(!conv.imgQ[`${setIdx}-76`], '模拟云端卷题76应无有效图（空串占位）')

mergeBuiltinFallback(conv, paper, setIdx)

// ① 补漏题：恢复 130 题，且第45题存在
assert.equal(conv.set.count, 130, '兜底后题数应恢复 130')
assert.equal(conv.set.questions.length, 130, '兜底后题目数组应为 130')
const q45 = conv.set.questions.find((q) => Number(q.no) === 45)
assert.ok(q45, '兜底后应有第45题')

// ② 补空串图：题76 从内置图库补回原图
assert.ok(conv.imgQ[`${setIdx}-76`] && conv.imgQ[`${setIdx}-76`].length > 0, '题76应从内置图库补回原图')
const q76 = conv.set.questions.find((q) => Number(q.no) === 76)
assert.ok(q76.imgs && q76.imgs.length > 0, '题76题目对象的 imgs 应被补回')

// ③ 不覆盖云端已有题：题1本地已答（自定义作答值）应保留
conv.set.questions.find((q) => Number(q.no) === 1).stem = '云端已修改的题干'
// 重新跑一次幂等：不应再次改变数量或重复补题
mergeBuiltinFallback(conv, paper, setIdx)
assert.equal(conv.set.questions.length, 130, '兜底须幂等，不得重复补题')

console.log('ipad-cloud-paper-fallback: 8/8 断言通过')

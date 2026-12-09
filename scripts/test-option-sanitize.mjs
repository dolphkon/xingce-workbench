/**
 * 渲染层选项清洗单测：验证尾部模块标题截断 + 吞空格恢复，且不误伤正常选项。
 * 用法：先 esbuild 打包 src/lib/optionSanitize.ts 到 node_modules/.cache/option-sanitize.mjs
 */
import assert from 'node:assert/strict'

const { sanitizeOptionText, sanitizeOptions } = await import('../node_modules/.cache/option-sanitize.mjs')

let passed = 0
const cases = []
function test(name, fn) {
  cases.push([name, fn])
}
function run(name, fn) {
  try { fn(); passed++; console.log(`  ✅ ${name}`) }
  catch (e) { console.error(`  ❌ ${name}: ${e.message}`); process.exitCode = 1 }
}

const heading = '三.数量关系：在这部分试题中，每道题呈现一段表述数字关系的文字，要求你迅速、准确地计算出答案。'

test('第25题：吞空格选项恢复（全库映射表）', () => {
  assert.equal(sanitizeOptionText('努力束手无策'), '努力 束手无策')
  assert.equal(sanitizeOptionText('追求心猿意马'), '追求 心猿意马')
  assert.equal(sanitizeOptionText('实践郁郁寡欢'), '实践 郁郁寡欢')
  assert.equal(sanitizeOptionText('钻研索然无味'), '钻研 索然无味')
})

test('第45题：选项尾部串入模块标题被截断', () => {
  assert.equal(sanitizeOptionText(`⑥②①④③⑤${heading}`), '⑥②①④③⑤')
})

test('其他模块标题形态（言语/资料/判断）也被截断', () => {
  assert.equal(sanitizeOptionText('②④①⑥⑤③一、言语理解与表达：本部分包括一段文字，每道题给出一个陈述。'), '②④①⑥⑤③')
  assert.equal(sanitizeOptionText('①②③四.资料分析：本部分共有若干小题，根据所给材料回答。'), '①②③')
})

test('正常排序选项不受影响', () => {
  const opts = ['②④①⑥⑤③', '②⑥④①⑤③', '⑥④①⑤③②', '⑥②①④③⑤']
  for (const o of opts) assert.equal(sanitizeOptionText(o), o)
})

test('含模块名但非说明句的正常选项不误伤', () => {
  assert.equal(sanitizeOptionText('反对数量关系这种表述方式'), '反对数量关系这种表述方式')
  assert.equal(sanitizeOptionText('言语理解与表达能力的考查'), '言语理解与表达能力的考查')
})

test('幂等：清洗两次结果一致', () => {
  const once = sanitizeOptionText(`努力束手无策${heading}`)
  const twice = sanitizeOptionText(once)
  assert.equal(twice, once)
})

test('sanitizeOptions 无变化返回原数组引用', () => {
  const opts = ['②④①⑥⑤③', '②⑥④①⑤③']
  assert.strictEqual(sanitizeOptions(opts), opts)
  const dirty = ['努力束手无策']
  assert.notStrictEqual(sanitizeOptions(dirty), dirty)
  assert.deepEqual(sanitizeOptions(dirty), ['努力 束手无策'])
})

test('AI 提示语尾部残留被截断（2024yn-045/020/055）', () => {
  assert.equal(sanitizeOptionText('⑤②④③①⑥计算出答案。'), '⑤②④③①⑥')
  assert.equal(sanitizeOptionText('82个选项中选出一个最恰当的答案。'), '82')
  assert.equal(sanitizeOptionText('削了皮的苹果变色是一种化学反应，会影响苹果的口感选出一个最恰当的答案。'), '削了皮的苹果变色是一种化学反应，会影响苹果的口感')
})

test('选项内 Obsidian 图片内链收敛为「见上图」', () => {
  assert.equal(sanitizeOptionText('![[yn2023/p25_1.png]]'), '见上图')
  assert.equal(sanitizeOptionText('![[attachments/fig.png|300]]'), '见上图')
  assert.equal(sanitizeOptionText('见上图A'), '见上图A') // 正常文本不误伤
})

console.log('\n渲染层选项清洗：')
for (const [name, fn] of cases) run(name, fn)
console.log(`\n选项清洗：${passed}/${cases.length} 通过`)

/**
 * 资料分析材料自动分段单测。
 * 用法：先 esbuild 打包 src/lib/utils.ts 到 node_modules/.cache/utils-material.mjs
 */
import assert from 'node:assert/strict'

const { formatMaterialText, segmentMaterialParagraphs } = await import('../node_modules/.cache/utils-material.mjs')

let passed = 0
const cases = []
function test(name, fn) { cases.push([name, fn]) }
function run(name, fn) {
  try { fn(); passed++; console.log(`  ✅ ${name}`) }
  catch (e) { console.error(`  ❌ ${name}: ${e.message}`); process.exitCode = 1 }
}

test('2022yn-086 种业材料按年份标志断为 2 段', () => {
  const input = '2021年全国共有138个国家级区域性良种繁育基地，其中山东、黑龙江分别有16和12个基地，云南、湖北均以10个居于其后，2021年全国通过国审的水稻品种有677个，其中湖南有169个；玉米通过国审的919个品种中，134个来自北京，其后是吉林99个、河南95个；与水稻、玉米相比，大豆种源高度依赖进口，2021年仅有86个国审品种，其中黑龙江18个、山东14个；棉花39个国审品种中，最多的是新疆，有12个，其次为河南，有6个。2021年，我国农作物自主选育品种面积占比超95%，水稻、小麦两大口粮作物品种100%自给。大豆种子对外依赖度高达86%，胡萝卜、茄子、菠菜、洋葱、高端品种番茄及甜菜等种子的进口依赖度超过90%。'
  const out = formatMaterialText(input)
  const paras = out.split('\n').filter(Boolean)
  assert.equal(paras.length, 2)
  assert.ok(paras[0].startsWith('2021年全国共有138个'))
  assert.ok(paras[1].startsWith('2021年，我国农作物'))
})

test('2023yn-088 发电材料按「分品种看/分产业看/年份」断为 5 段', () => {
  const input = '2022年1~7月，全国规模以上工业发电4.77万亿千瓦时，同比增长1.4%。7月份，全国发电量8059亿千瓦时，同比增长4.5%。分品种看，7月份火电由降转增，同比增长5.3%；太阳能发电同比增长13.0%。2022年1~7月，全社会用电量累计49303亿千瓦时，同比增长3.4%。分产业看，第一产业用电量634亿千瓦时，同比增长11.1%。7月份，全社会用电量8324亿千瓦时，同比增长6.3%。分产业看，第一产业用电量121亿千瓦时，同比增长14.3%。'
  const paras = formatMaterialText(input).split('\n').filter(Boolean)
  assert.equal(paras.length, 5)
  assert.ok(paras[1].startsWith('分品种看'))
  assert.ok(paras[4].startsWith('分产业看'))
})

test('2023yn-091 PMI 材料按「其中/年份」断为 3 段', () => {
  const input = '制造业采购经理人指数PMI由5个分类指数加权计算而成，5个分类指数及其权数是依据其对经济的先行影响程度确定的。具体包括：新订单指数，权数为30%。其中，供应商配送时间指数为逆指数，在合成制造业PMI指数时进行反向运算，即100%减供应商配送时间指数。2022年8月份，制造业PMI指数为49.4%，低于PMI指数临界点，比上月上升0.4个百分点。'
  const paras = formatMaterialText(input).split('\n').filter(Boolean)
  assert.equal(paras.length, 3)
  assert.ok(paras[1].startsWith('其中，'))
  assert.ok(paras[2].startsWith('2022年8月份'))
})

test('已有换行的材料不再二次拆分（幂等）', () => {
  const input = '第一段文字，比较短。\n第二段文字，也比较短。\n第三段。'
  assert.equal(formatMaterialText(input), input)
  assert.equal(formatMaterialText(formatMaterialText(input)), formatMaterialText(input))
})

test('短材料与无句号文本不误伤', () => {
  const short = '2016—2023年数字经济核心产业全球发明专利授权量及占全球发明专利授权量比重（折线为比重，柱形为授权量，单位：万件）；2023年数字经济核心产业各大类产业全球发明专利授权量及同比增速。'
  assert.equal(segmentMaterialParagraphs(short), short)
  assert.equal(formatMaterialText(''), '')
})

console.log('\n资料分析材料自动分段：')
for (const [name, fn] of cases) run(name, fn)
console.log(`\n材料分段：${passed}/${cases.length} 通过`)

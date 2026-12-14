// 回归：iPad 错题库切页/滑动性能 + 需巩固入口收敛 + 列表手写入口
import { readFileSync } from 'node:fs'

const file = new URL('../public/ipad-app.html', import.meta.url).pathname
const html = readFileSync(file, 'utf8')
let pass = 0
const ok = (cond, msg) => {
  if (!cond) throw new Error('断言失败: ' + msg)
  pass++
}

const renderBlock = html.slice(html.indexOf('function ebComputeLists()'), html.indexOf('function ebOpen('))

// 1. 一次渲染只扫描一次错题库
ok(html.includes('function ebComputeLists()'), '存在统一列表计算函数 ebComputeLists')
ok(renderBlock.includes('var active = ebActive()'), '活跃题列表只计算一次')
ok(renderBlock.includes("today: active.filter"), '今日复盘复用 active 结果')
ok(renderBlock.includes("regressed: active.filter"), '需巩固复用 active 结果')
ok(renderBlock.includes("ladder: active.slice()"), '复习阶梯复用 active 结果')
ok(renderBlock.includes('archive: ebArchived()'), '归档列表一次计算')
ok(html.includes('function ebRenderTab()'), '存在仅切 tab 的轻量渲染')
ok(html.slice(html.indexOf('function ebSetView(v, hash)'), html.indexOf("window.addEventListener('hashchange'")).includes('ebRenderTab()'), 'tab 切换走轻量渲染')
ok(html.slice(html.indexOf("window.addEventListener('hashchange'")).includes('ebRenderTab()'), 'hash 切换走轻量渲染')
const viewBlock = html.slice(html.indexOf('function ebRenderView('), html.indexOf('function ebRender()'))
ok(!/\beb(?:Due|Regressed|Ladder|Archived)\(\)/.test(viewBlock), '列表渲染不再重复过滤整库')

// 2. 需巩固取消「针对性复盘」整批入口（单题复盘仍保留）
ok(!html.includes('data-ebact="regressed"'), '需巩固列表不再输出针对性复盘按钮')
ok(!html.includes("'>针对性复盘</button>"), '页面不再出现针对性复盘文案')
ok(html.includes("if (eb.view === 'regressed')"), '需巩固视图本身保留')
ok(html.includes("ebOpen([id], eb.view === 'regressed' ? '针对性记忆' : '单题复盘'"), '单题复盘入口仍可用')

// 3. 错题库列表手写按钮 + 画布跨页面可用
ok(html.includes('data-ebsketch='), '错库题卡输出手写按钮')
ok(html.slice(html.indexOf('function ebRow(q)'), html.indexOf('function ebRenderView(')).includes('data-ebsketch='), '按钮由 ebRow 输出')
ok(html.includes("qsEnter(ebs.dataset.ebsketch, 'eb')"), '手写入口调用独立 scope 的全屏画布')
const layerPos = html.indexOf('id="qsFullLayer"')
const tabsPos = html.indexOf('<nav class="tabs" id="tabs"')
ok(layerPos > 0 && tabsPos > layerPos, '手写层位于所有 screen 之外，错题库页也能显示')

console.log(`eb-perf: ${pass}/${pass} 断言通过`)

// 回归：iPad 待复盘重刷动态卷按模块稳定聚合，同模块题（常识第1题+第6-15题）合并为一组
// 约束：模块按首次出现顺序、模块内保持原相对顺序；今日复盘与归档重刷两个分支都应用聚合
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const file = new URL('../public/ipad-app.html', import.meta.url).pathname
const html = readFileSync(file, 'utf8')

let pass = 0
function ok(cond, msg) {
  if (!cond) throw new Error('断言失败: ' + msg)
  pass++
}

// 1. 聚合函数存在且两个分支都调用（今日复盘 + 归档重刷各一次）
ok(html.includes('function stableGroupByModule('), '存在稳定聚合函数 stableGroupByModule')
const todayBranch = html.slice(html.indexOf('arr = ebDedupQuestions(ebDue().slice())'), html.indexOf('eb.drillIds = arr.map'))
ok(todayBranch.includes('stableGroupByModule(arr)'), '今日复盘分支应用聚合')
const archiveBranch = html.slice(html.indexOf('arr = ebArchived().filter'), html.indexOf("label = '错题重刷 · 已归档错题'"))
ok(archiveBranch.includes('stableGroupByModule(arr)'), '归档重刷分支应用聚合')
ok((html.match(/stableGroupByModule\(arr\)/g) || []).length === 2, '聚合恰好在两个分支各调用一次')

// 2. 提取 EB_MOD 与聚合函数，在隔离沙箱中执行验证行为
const modDef = html.slice(html.indexOf('var EB_MOD = {'), html.indexOf('var EB_SEED'))
const fnDef = html.slice(html.indexOf('function stableGroupByModule('), html.indexOf('function ebDrillStart('))
const ctx = {}
vm.createContext(ctx)
vm.runInContext(modDef + '\n' + fnDef, ctx)
const group = ctx.stableGroupByModule

// 复刻截图里的题目模块序列：题1常识、题2资料、题3-4言语、题5判断、题6-15常识
const seq = ['m1', 'm5', 'm2', 'm2', 'm4', 'm1', 'm1', 'm1', 'm1', 'm1', 'm1', 'm1', 'm1', 'm1', 'm1']
const input = seq.map((m, i) => ({ id: 'q' + (i + 1), module: m }))
const out = group(input)
const outMods = out.map(q => q.module)

// 聚合后：常识(11) → 资料(1) → 言语(2) → 判断(1)，模块按首次出现顺序
ok(outMods[0] === 'm1' && outMods[10] === 'm1', '常识题合并为连续一段（位置1-11）')
ok(out.slice(0, 11).every(q => q.module === 'm1'), '11 道常识题全部聚到一起')
ok(outMods[11] === 'm5', '资料分析紧随其后（首次出现顺序）')
ok(outMods[12] === 'm2' && outMods[13] === 'm2', '言语理解两题连续')
ok(outMods[14] === 'm4', '判断推理在最后')
ok(out.length === 15, '题目总数不变')

// 模块内相对顺序保持：常识依次为原题 m1 的 id q1,q6..q15
ok(out.slice(0, 11).map(q => q.id).join(',') === ['q1','q6','q7','q8','q9','q10','q11','q12','q13','q14','q15'].join(','), '常识模块内保持原相对顺序')
ok(out.slice(11).map(q => q.id).join(',') === 'q2,q3,q4,q5', '其余模块内保持原相对顺序')

// 3. 未命中模块归常识判断（与 questions.map 口径一致）
const mixed = group([{ module: 'zzz' }, { module: 'm2' }])
ok(mixed[0].module === 'zzz' && mixed.length === 2, '未知模块不抛错，保留原值供 map 兜底')

console.log(`drill-group: ${pass}/${pass} 断言通过`)

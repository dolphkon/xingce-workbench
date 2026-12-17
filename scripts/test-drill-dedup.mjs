// 回归：iPad 今日复盘（待复盘重刷）重复题目——数据源入口 + 组卷入口统一内容级去重
// 根因：Web 端同一题跨考试类别重复录入 → 不同 id/相同内容 → 云同步全部进入待复盘
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const html = readFileSync(new URL('../public/ipad-app.html', import.meta.url), 'utf8')
let pass = 0
function ok(cond, msg) { if (!cond) throw new Error('断言失败: ' + msg); pass++ }

// 1. 去重函数与五个应用点齐全
ok(html.includes('function ebQuestionKey('), '存在内容指纹函数 ebQuestionKey')
ok(html.includes('function ebDedupQuestions('), '存在 EB 去重函数 ebDedupQuestions')
ok(html.includes('function ebPayloadKey('), '存在 payload 去重函数 ebPayloadKey')
ok(html.includes('function ebDedupPayloads('), '存在 payload 去重函数 ebDedupPayloads')
const pulls = html.slice(html.indexOf('function xcPullMistakes('), html.indexOf('function xcUpdateSyncBar('))
ok(pulls.includes('items = ebDedupPayloads(items)'), '云同步拉取入口须内容去重')
const apply = html.slice(html.indexOf('function xcApplyMistakes('), html.indexOf('function ebReset('))
ok(apply.includes('items = ebDedupPayloads(items)'), 'Web 导入入口须内容去重')
const reset = html.slice(html.indexOf('function ebReset('), html.indexOf('function ebById('))
ok(reset.includes('pool = ebDedupPayloads(pool)'), '重置入口须内容去重')
const drill = html.slice(html.indexOf('function ebDrillStart('), html.indexOf('function ebRenderReal('))
ok(drill.includes('arr = ebDedupQuestions(ebDue().slice())'), '今日复盘组卷入口须去重且在 slice 之前')
ok(drill.indexOf('ebDedupQuestions') < drill.indexOf('arr.slice(0, savedCnt)'), '去重必须发生在 15 题截断之前，避免重复题挤掉真实题')
ok(drill.includes('arr = ebDedupQuestions(arr)'), '归档重刷组卷入口须去重')
ok((drill.match(/ebDedupQuestions\(/g) || []).length >= 2, '两个组卷分支都应调用去重')

// 2. 提取真实函数到沙箱，验证行为（不依赖浏览器）
const fnDef = html.slice(html.indexOf('function ebQuestionKey('), html.indexOf('function normalizeQuestionForDisplay('))
const ctx = {}
vm.createContext(ctx)
vm.runInContext(fnDef, ctx)
const { ebDedupQuestions, ebDedupPayloads } = ctx

// 场景：截图场景——同一道题跨行测/模考行测重复录入，webId 不同、题干选项相同
const qA = { id: 1, webId: 'xingce-001', module: 'm4', stem: '某团队准备拍摄一部专题纪录片，下列标题不恰当的是：', opt: ['龙门石窟：卢舍那大佛的千年守望', '拙政园：藏在花窗里的吴门旧梦', '黄鹤楼：崔颢题诗在上头'] }
const qB = { id: 2, webId: 'mock-0099', module: 'm4', stem: qA.stem, opt: qA.opt.slice() }
const qC = { id: 3, webId: 'xingce-002', module: 'm4', stem: '规划作物种植时需要考虑当地自然条件。下列安排最合理的是：', opt: ['在黄土高原种植水稻', '在长江中下游平原种植油菜'] }
let out = ebDedupQuestions([qA, qB, qC])
ok(out.length === 2, '内容相同、id 不同的两道重复题应合并为一道')
ok(out[0] === qA && out[1] === qC, '去重保留首次出现的题目且维持原顺序')

// 空白/换行差异应视为同一题
const qD = { id: 4, webId: 'xingce-003', module: 'm4', stem: '  ' + qA.stem.slice(0, 8) + '\n' + qA.stem.slice(8) + '  ', opt: qA.opt }
out = ebDedupQuestions([qA, qD])
ok(out.length === 1, '题干标点/空白差异应判为同一题')

// 不同模块即使题干相同也不合并（跨模块同名题保留）
const qE = { id: 5, webId: 'xingce-004', module: 'm5', stem: qA.stem, opt: qA.opt }
out = ebDedupQuestions([qA, qE])
ok(out.length === 2, '不同模块的同题干题不应被误合并')

// 无法判定身份的异常项应保留，避免误删真实题
const qF = { id: 6, stem: '', opt: [] }
out = ebDedupQuestions([qF, qF])
ok(out.length === 2, '无题干无选项且无 webId 的异常项全部保留，防止误删')

// 3. payload 去重：字段口径与 EB 一致
const pA = { id: 'xingce-001', module: '判断推理', title: '某团队准备拍摄一部专题纪录片，下列标题不恰当的是：', options: ['龙门石窟', '拙政园'], reviewStatus: 'unmastered' }
const pB = { id: 'mock-0099', module: '判断推理', title: pA.title, options: pA.options.slice(), reviewStatus: 'unmastered' }
const pC = { id: 'xingce-002', module: '判断推理', title: '另一道题', options: ['甲', '乙'], reviewStatus: 'unmastered' }
out = ebDedupPayloads([pA, pB, pC])
ok(out.length === 2 && out[0] === pA && out[1] === pC, 'payload 内容去重生效且保序')

console.log(`drill-dedup: ${pass}/${pass} 断言通过`)

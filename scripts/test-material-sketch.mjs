// 回归：iPad 材料分栏弹出后手写「无工具栏 + 卡顿」根治
// ① 材料页手写态必须显示工具栏；② 历史快照 O(1)；③ 触点采样；④ 关闭材料退出手写态
import { readFileSync } from 'node:fs'

const html = readFileSync(new URL('../public/ipad-app.html', import.meta.url).pathname, 'utf8')
let pass = 0
function ok(cond, msg) { if (!cond) throw new Error('断言失败: ' + msg); pass++ }
function slice(a, b) {
  const i = html.indexOf(a), j = html.indexOf(b, i)
  if (i < 0 || j < 0) throw new Error('未找到片段: ' + a + ' / ' + b)
  return html.slice(i, j)
}

// 1. 材料页手写态工具栏可见且贴顶（粉笔同款：top:0，顶栏让位成等高透明占位）
ok(html.includes('.app.material-open .qs-tools { display: none; }'), '材料页默认隐藏工具栏规则仍在')
ok(html.includes('.app.material-open.qs-sketching .qs-tools.show { display: flex; top: env(safe-area-inset-top, 0px); }'), '手写态工具栏覆盖为显示，且避开状态栏安全区（不遮挡白底黑字状态栏）')
ok(html.includes('.app.material-open.qs-sketching .ms-topbar { flex-basis: 52px; height: 52px; visibility: hidden; }'), '手写态顶栏变等高透明占位，材料内容不被遮挡')
ok(!html.includes('qs-sketching .qs-tools.show { display: flex; top: 60px; }'), '旧的下移 60px 规则已移除')
ok(html.includes('.app.material-open .sheet-dock { display: none; }'), '材料页仍隐藏答题卡（拆成独立规则）')

// 2. 历史快照改为笔画数量（O(1)），不再深拷贝整份笔迹
const model = slice('function qsClone(', 'function qsLoadStrokes(')
ok(model.includes('function qsSnapshot(qi) { return (qsStrokes[qi] || []).length }'), 'qsSnapshot 返回笔画数量 O(1)')
ok(!model.includes('function qsSnapshot(qi) { return qsClone('), 'qsSnapshot 不再深拷贝全部笔画（卡顿主因消除）')
ok(model.includes("typeof snapshot === 'number'"), 'qsApply 兼容数字快照')
ok(model.includes('.slice(0, snapshot)'), '数字快照按笔画数量截断恢复')

// 3. 触点采样：距离过近丢弃，避免点数爆炸
const draw = slice('function qsDraw(x, y)', 'function qsEndDraw()')
ok(draw.includes('Math.abs(p.x - qsLast.x) + Math.abs(p.y - qsLast.y) < 1.5'), '落笔触点有最小距离采样')
ok(draw.includes('return'), '过近触点被跳过')

// 4. 关闭材料时退出手写态，避免全屏画布/全局 touch 拦截残留
const closeMat = slice('function closeMaterial()', 'function renderMaterialSplit(')
ok(closeMat.includes("runnerState.sketchId !== null"), '关闭材料检测手写态')
ok(closeMat.includes('qsExit()'), '关闭材料主动退出手写态')

// 5. 语法底线：关键函数齐全
for (const fn of ['qsExit', 'qsSnapshot', 'qsApply', 'qsDraw', 'closeMaterial', 'openMaterial', 'renderMaterialSplit']) {
  ok(html.includes('function ' + fn), '函数存在: ' + fn)
}

console.log(`material-sketch: ${pass}/${pass} 断言通过`)

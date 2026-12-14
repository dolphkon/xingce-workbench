// 回归：iPad「弹出材料」在手写态下无反应的根治
// 根因：全屏手写画布 qs-full-layer(z-index:50) 盖住材料分栏层(z-index:42)，分栏虽打开却被画布遮挡+拦截触摸。
// 修复：openMaterial 开头先 qsExit() 退出手写，再开分栏；分栏内仍可重新进入手写。
import { readFileSync } from 'node:fs'

const html = readFileSync(new URL('../public/ipad-app.html', import.meta.url).pathname, 'utf8')
let pass = 0
function ok(cond, msg) { if (!cond) throw new Error('断言失败: ' + msg); pass++ }
function slice(a, b) {
  const i = html.indexOf(a), j = html.indexOf(b, i)
  if (i < 0 || j < 0) throw new Error('未找到片段: ' + a + ' / ' + b)
  return html.slice(i, j)
}

// 1. openMaterial 开头先退出手写态（关键修复）
const open = slice('function openMaterial(gi) {', 'function closeMaterial()')
ok(open.includes("runnerState.sketchId !== null && typeof qsExit === 'function'"), 'openMaterial 检测到手写态')
ok(open.indexOf('qsExit()') < open.indexOf('classList.add(\'material-open\')'), '在打开分栏之前先退出手写（顺序关键）')
ok(open.includes('if (app) app.classList.add(\'material-open\')'), '分栏 material-open 类仍正常添加')
ok(open.includes('if (layer) layer.classList.add(\'show\')'), '分栏 show 类仍正常添加')
ok(open.includes('renderMaterialSplit(true)'), '分栏内容仍正常渲染')

// 2. closeMaterial 同样保留退出手写（对称，防止来回切换残留）
const close = slice('function closeMaterial() {', 'function renderMaterialSplit(resetScroll)')
ok(close.includes('qsExit()'), 'closeMaterial 关闭分栏时也退出手写（对称守护）')

// 3. 层级关系：分栏层 42 < 全屏画布 50，正是遮挡根因（保留断言提醒后来者）
ok(html.includes('.material-split { display: none; position: fixed; inset: 0; z-index: 42;'), '材料分栏层 z-index:42')
ok(html.includes('.qs-full-layer { display: none; position: fixed; inset: 0; z-index: 50;'), '全屏手写画布 z-index:50（高于分栏，故必须先退出手写）')

// 4. 流畅度守护：弹出材料后在分栏内重新进入手写仍走已优化的轻量绘制链路
ok(html.includes('function qsSnapshot(qi) { return (qsStrokes[qi] || []).length }'), 'O(1) 笔画数快照仍在（流畅度守护）')
ok(html.includes('Math.abs(p.x - qsLast.x) + Math.abs(p.y - qsLast.y) < 1.5'), '1.5px 触点采样仍在（流畅度守护）')
ok(html.includes('.app.material-open.qs-sketching .qs-tools.show { display: flex; top: env(safe-area-inset-top, 0px); }'), '分栏内手写工具栏可见且避开状态栏')

console.log(`material-pop: ${pass}/${pass} 断言通过`)

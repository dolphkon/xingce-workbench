// 回归：iPad 全屏手写「删除无反应 + 卡顿」根治
// 约束：清空/撤销/重做/落笔快照不得依赖整屏 toDataURL；清空必须先清屏再压历史
import { readFileSync } from 'node:fs'

const file = new URL('../public/ipad-app.html', import.meta.url).pathname
const html = readFileSync(file, 'utf8')

function slice(startMark, endMark) {
  const a = html.indexOf(startMark)
  const b = html.indexOf(endMark, a)
  if (a < 0 || b < 0) throw new Error(`未找到片段: ${startMark}`)
  return html.slice(a, b)
}

let pass = 0
function ok(cond, msg) {
  if (!cond) throw new Error('断言失败: ' + msg)
  pass++
}

// 1. 轻量笔画模型存在
ok(html.includes('var qsStrokes = {}'), '存在轻量笔画状态 qsStrokes')
ok(html.includes('function qsClone('), '存在笔画快照函数 qsClone')
ok(html.includes('function qsRedraw('), '存在笔画重绘函数 qsRedraw')
ok(html.includes('function qsApply('), '存在笔画落盘函数 qsApply')

// 2. 持久化改为 JSON，不再整屏 PNG
const save = slice('function qsSave(qi)', 'function qsFit(')
ok(save.includes('JSON.stringify({ v: 2, strokes:'), 'qsSave 持久化轻量笔画 JSON')
ok(!save.includes('toDataURL'), 'qsSave 不再整屏 toDataURL')

// 3. clear 先清屏、不阻塞；历史用笔画快照
const clear = slice('function qsClear()', 'function qsUndo()')
ok(!clear.includes('toDataURL'), 'qsClear 不含 toDataURL（删除键不再被 PNG 编码阻塞）')
ok(!clear.includes('new Image'), 'qsClear 不含异步 Image 解码')
ok(clear.includes('qsSnapshot(qi)'), 'qsClear 压入笔画快照供撤销')
ok(clear.indexOf('qsApply(qi, [])') > clear.indexOf('stack.push'), 'qsClear 先快照后即时清屏')
ok(clear.includes('runnerState.sketchRedo[hk] = []'), 'qsClear 清空重做栈（按 scope 隔离）')

// 4. undo/redo 用笔画快照，无 PNG
const undoRedo = slice('function qsUndo()', '/* ===== 收藏')
ok(!undoRedo.includes('toDataURL'), '撤销/重做不含 toDataURL')
ok(!undoRedo.includes('img.onload'), '撤销/重做不再异步解码 PNG')
ok(undoRedo.includes('qsApply(qi, prev)'), '撤销恢复上一笔画快照')
ok(undoRedo.includes('qsApply(qi, next)'), '重做恢复下一笔画快照')
ok(undoRedo.includes('prev === undefined'), '空画布快照 0 不被误判为空，撤销有响应')
ok(undoRedo.includes('next === undefined'), '空画布快照 0 不被误判为空，重做有响应')

// 5. 落笔/移动/抬笔不编码，抬笔只存 JSON
const draw = slice('function qsBegin(x, y)', 'document.addEventListener(\'pointerdown\'')
ok(!draw.includes('toDataURL'), '落笔/笔迹记录不含 toDataURL（根治书写卡顿）')
ok(draw.includes('cur.points.push([x, y])'), '笔画按点数组实时记录')
ok(draw.includes('qsSave(runnerState.sketchId)'), '抬笔只保存轻量 JSON')

// 6. 旧 PNG 草稿兼容 + 重开清空
ok(html.includes("raw.indexOf('data:image/png') === 0"), '兼容旧版本 PNG 草稿作为底图')
ok(html.includes('qsStrokes = {}'), '重开新一轮清空笔画缓存')

// 7. 今日复盘重刷：工具栏触摸必须放行，删除/撤销/退出按键不会被全局 preventDefault 吞掉
const touchGuard = slice('function qsIsToolTarget(t)', 'document.addEventListener(\'change\'')
ok(touchGuard.includes("t.closest('#qsTools') || t.closest('.qs-tools')"), '工具栏触摸目标被识别并放行')
ok(touchGuard.includes('e.stopPropagation()'), '工具栏自身阻断触摸冒泡，双保险')
ok(html.includes('touch-action: manipulation'), '工具栏按钮关闭双击缩放等待，点击更跟手')

// 8. 错题库列表与做题页共用画布：按 scope 隔离存储键与历史
ok(html.includes('function qsKey(qi)') && html.includes("qsScope() === 'eb'"), '错题库手写使用独立存储键')
ok(html.includes("qsEnter(ebs.dataset.ebsketch, 'eb')"), '错题库列表手写入口已接入')
ok(html.includes('data-ebsketch='), '错题库题卡输出手写按钮')

// 9. 主逻辑语法由 node --check 单独校验，这里确认关键函数未被硬编码删除
for (const fn of ['qsLoadStrokes', 'qsRedraw', 'qsEnter', 'qsExit', 'qsBegin', 'qsDraw', 'qsEndDraw']) {
  ok(html.includes('function ' + fn), '函数存在: ' + fn)
}

console.log(`ipad-sketch: ${pass}/${pass} 断言通过`)

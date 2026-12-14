// 回归：iPad 手写工具栏复刻粉笔风格 + 流畅度守护
// ① 粉笔风格样式（深墨底/居中分组/激活圆角高亮/可见三色）；② DOM 三分组结构；
// ③ 流畅度守护：绘制链路 O(1) 快照 + 触点采样 + 抬笔才序列化，均未被样式改动破坏。
import { readFileSync } from 'node:fs'

const html = readFileSync(new URL('../public/ipad-app.html', import.meta.url).pathname, 'utf8')
let pass = 0
function ok(cond, msg) { if (!cond) throw new Error('断言失败: ' + msg); pass++ }
function slice(a, b) {
  const i = html.indexOf(a), j = html.indexOf(b, i)
  if (i < 0 || j < 0) throw new Error('未找到片段: ' + a + ' / ' + b)
  return html.slice(i, j)
}

// 1. 粉笔风格 CSS
const css = slice('/* 粉笔风格手写工具栏', '/* 答题卡：Web pe-sheet 同款 */')
ok(css.includes('background: #2b2d31'), '工具栏改为粉笔深墨底 #2b2d31')
ok(!css.includes('background: #37414f'), '移除原深蓝灰底 #37414f')
ok(css.includes('justify-content: center'), '图标居中分组（不再 space-around 稀疏铺开）')
ok(!css.includes('justify-content: space-around'), '原 space-around 已移除')
ok(css.includes('.qs-tools .qs-group'), '存在分组容器样式')
ok(css.includes('.qs-tools .qs-divider'), '存在分隔线样式')
ok(css.includes('button.active { color: #4a90e2; background: rgba(74,144,226,.16); }'), '激活工具为蓝色圆角高亮')
ok(css.includes('border-radius: 10px'), '按钮圆角 10px 精致化')
ok(css.includes('.qs-tools .qs-colors { display: flex'), '三色圆点区由 none 改为 flex 显示')
ok(css.includes('.qs-swatch.active { border-color: #fff; transform: scale(1.18)'), '当前颜色圆点白色描边放大')
// 纯色背景，无合成开销（流畅度守护：不引入毛玻璃/滤镜）
ok(!css.includes('backdrop-filter') && !css.includes('filter:'), '工具栏无毛玻璃/滤镜，避免合成开销影响手写流畅')

// 2. DOM 三分组结构
const tools = html.slice(html.indexOf('<div class="qs-tools" id="qsTools"'), html.indexOf('</div>', html.indexOf('data-qsact="clear"')) + 6)
ok((tools.match(/class="qs-group"/g) || []).length === 3, 'DOM 分为 3 组（退出 / 画笔+橡皮 / 撤销重做清空）')
ok((tools.match(/class="qs-divider"/g) || []).length === 2, '两组间有 2 条分隔线')
ok((tools.match(/<button/g) || []).length === 6, '保留 6 个功能按钮')
ok((tools.match(/class="qs-swatch/g) || []).length === 3, '保留红黑蓝三色圆点')
ok(tools.indexOf('data-qstool="pen"') < tools.indexOf('data-qstool="eraser"'), '笔在橡皮之前')
ok(tools.indexOf('data-qsact="undo"') < tools.indexOf('data-qsact="redo"'), '撤销在重做之前')

// 3. 流畅度守护：绘制链路关键优化仍在（本轮样式改动不得破坏）
const model = slice('function qsClone(', 'function qsLoadStrokes(')
ok(model.includes('function qsSnapshot(qi) { return (qsStrokes[qi] || []).length }'), '快照仍为 O(1) 笔画数量')
ok(!model.includes('function qsSnapshot(qi) { return qsClone('), '快照未回退为深拷贝')
const draw = slice('function qsDraw(x, y)', 'function qsEndDraw()')
ok(draw.includes('Math.abs(p.x - qsLast.x) + Math.abs(p.y - qsLast.y) < 1.5'), '触点采样仍在')
const end = slice('function qsEndDraw()', 'document.addEventListener(\'pointerdown\'')
ok(end.includes('qsSave('), '仍在抬笔时才序列化，绘制中零存储写入')

// 4. 点击委托仍覆盖三色与工具切换
ok(html.includes("e.target.closest('[data-qscolor]')"), '三色点击委托仍在')
ok(html.includes("document.querySelectorAll('#qsTools .qs-swatch')"), '颜色 active 状态同步仍在')

console.log(`pen-toolbar: ${pass}/${pass} 断言通过`)

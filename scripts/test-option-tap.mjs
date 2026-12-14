// 回归：iPad 刷题选项点击无延迟 + 长按排除不再误吞普通点选
import { readFileSync } from 'node:fs'

const file = new URL('../public/ipad-app.html', import.meta.url).pathname
const html = readFileSync(file, 'utf8')
let pass = 0
const ok = (cond, msg) => {
  if (!cond) throw new Error('断言失败: ' + msg)
  pass++
}

// 1. iOS 点击延迟：选项必须声明 touch-action: manipulation（消除约 300ms 双击缩放等待）
const optionLines = html.split('\n').filter(l => l.trim().startsWith('.exam-option {'))
ok(optionLines.some(l => l.includes('touch-action: manipulation')), '选项声明 touch-action: manipulation，消除 iOS 点击延迟')
ok(optionLines.some(l => l.includes('-webkit-tap-highlight-color: transparent')), '选项去除点击高亮闪动')

// 2. 长按排除仅触摸启用；一次性时间戳抑制替代固定 400ms 全局抑制窗口
const lpStart = html.indexOf('// 长按排除选项')
const lpEnd = html.indexOf("document.addEventListener('contextmenu'")
const lpBlock = html.slice(lpStart, lpEnd)
ok(lpBlock.includes("if (e.pointerType === 'mouse') return"), '鼠标点击不进入长按判定')
ok(lpBlock.includes('}, 550)'), '长按阈值提升到 550ms，降低轻按误触发概率')
ok(lpBlock.includes('lpFiredAt = Date.now()'), '长按触发时记录一次性时间戳')
ok(!/window\.__lpSuppress/.test(html), '移除会吞掉后续 400ms 点选的 __lpSuppress 全局抑制窗口')
ok(lpBlock.includes('function lpShouldSuppressClick()'), '存在一次性 click 抑制判定')
ok(lpBlock.includes('lpFiredAt = 0'), '抑制判定一次性消费标记，不影响下一次点选')
ok(lpBlock.includes('Date.now() - lpFiredAt) < 700'), '仅吞掉长按后紧随的 click')

// 3. 点选处理器使用一次性判定，普通点击立即生效
const pickAt = html.indexOf("var pick = e.target.closest('[data-pick]')")
const pickBlock = html.slice(pickAt, pickAt + 300)
ok(pickBlock.includes('if (lpShouldSuppressClick()) return'), '点选处理器使用一次性抑制判定')

// 4. 全局触摸拦截仅在全屏画布真正显示时生效，避免残留 sketchId 吞掉刷题点击
const touchAt = html.indexOf('function qsIsBlocking()')
const touchEnd = html.indexOf(';(function bindQsToolTouch()')
const touchBlock = html.slice(touchAt, touchEnd)
ok(touchBlock.includes("layer.classList.contains('show')"), '全局拦截要求画布处于 show 状态')
ok(touchBlock.split('if (!qsIsBlocking()) return').length >= 3, 'touchstart 与 touchmove 均由 qsIsBlocking 守卫')
ok(touchBlock.includes('qsIsToolTarget(e.target)'), '手写工具栏触摸继续放行')

console.log(`option-tap: ${pass}/${pass} 断言通过`)

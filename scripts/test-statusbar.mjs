// 回归：iPad 顶部系统状态栏固定白底黑字（粉笔效果），且任何后续任务/脚本都无法改写
// ① meta 配置 default + #ffffff；② JS 守护 forceLightStatusBar + MutationObserver + 可见性/显示事件；
// ③ 工具栏/深色层避开 status bar 安全区，不遮挡状态栏。
import { readFileSync } from 'node:fs'

const html = readFileSync(new URL('../public/ipad-app.html', import.meta.url).pathname, 'utf8')
let pass = 0
function ok(cond, msg) { if (!cond) throw new Error('断言失败: ' + msg); pass++ }
function slice(a, b) {
  const i = html.indexOf(a), j = html.indexOf(b, i)
  if (i < 0 || j < 0) throw new Error('未找到片段: ' + a + ' / ' + b)
  return html.slice(i, j)
}

// 1. meta 配置（白底黑字）
ok(html.includes('<meta name="apple-mobile-web-app-status-bar-style" content="default"'), '状态栏样式 meta=default（白底黑字）')
ok(html.includes('<meta name="theme-color" content="#ffffff"'), 'theme-color=#ffffff（浅色）')
ok(!html.includes('status-bar-style" content="black'), '未使用 black / black-translucent 深色状态栏')

// 2. JS 运行时守护
const g = slice('function forceLightStatusBar()', 'forceLightStatusBar()\n  // 页面重新可见')
ok(g.includes("sm.getAttribute('content') !== 'default'"), '守护强制 status-bar-style=default')
ok(g.includes("tm.getAttribute('content') !== '#ffffff'"), '守护强制 theme-color=#ffffff')
ok(g.includes("style.colorScheme !== 'light'"), '守护强制 color-scheme=light')
ok(g.includes("document.createElement('meta')"), 'meta 缺失时自动补建')
ok(html.includes('forceLightStatusBar()\n  // 页面重新可见'), '启动时立即执行一次守护')
ok(html.includes("document.addEventListener('visibilitychange'"), '绑定 visibilitychange 重新可见时再守护')
ok(html.includes("window.addEventListener('pageshow', forceLightStatusBar)"), '绑定 pageshow 再守护')
ok(html.includes('new MutationObserver'), '用 MutationObserver 监听 meta 被改写')
ok(html.includes("attributeFilter: ['content']"), '监听 content 属性变化')
ok(html.includes(".observe(document.head"), '监听范围覆盖 head 内 meta')

// 3. 工具栏/深色层避开状态栏安全区
ok(html.includes('.qs-tools { position: fixed; left: 0; right: 0; top: env(safe-area-inset-top, 0px);'), '基础工具栏 top 用状态栏安全区，不遮挡状态栏')
ok(html.includes('.app.material-open.qs-sketching .qs-tools.show { display: flex; top: env(safe-area-inset-top, 0px); }'), '材料页手写态工具栏同样避开安全区')
ok(!html.includes('.qs-tools { position: fixed; left: 0; right: 0; top: 0;'), '基础工具栏不再 top:0 覆盖状态栏')
ok(html.includes('html, body { width: 100%; height: 100%; overflow: hidden; background: #ffffff; }'), '页面背景白色，状态栏区域透出白底')
ok(html.includes('html { color-scheme: light; }'), 'color-scheme 固定 light')

console.log(`statusbar: ${pass}/${pass} 断言通过`)

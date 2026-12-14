// 回归：Web 首页（根路径 index.html，主屏幕图标独立模式）顶部状态栏固定白底黑字（粉笔效果）
// 与 ipad-app.html 是独立入口，必须各自带齐 meta + 运行时守护，避免「加了图标状态栏不变色」。
import { readFileSync } from 'node:fs'

const html = readFileSync(new URL('../index.html', import.meta.url).pathname, 'utf8')
let pass = 0
function ok(cond, msg) { if (!cond) throw new Error('断言失败: ' + msg); pass++ }

// 1. 独立模式 + meta 白底黑字
ok(html.includes('name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover"'), 'viewport 含 viewport-fit=cover，状态栏区域内容正确避让')
ok(html.includes('<meta name="apple-mobile-web-app-capable" content="yes"'), '独立模式 capable=yes（主屏幕图标全屏）')
ok(html.includes('<meta name="apple-mobile-web-app-status-bar-style" content="default"'), '状态栏样式 meta=default（白底黑字）')
ok(html.includes('<meta name="theme-color" content="#ffffff"'), 'theme-color=#ffffff（浅色）')
ok(!html.includes('status-bar-style" content="black'), '未使用 black / black-translucent 深色状态栏')

// 2. 内联运行时守护（script 在 head 里，先于业务脚本执行）
ok(html.includes('function forceLightStatusBar()'), 'Web 首页含状态栏守护函数')
ok(html.includes("sm.getAttribute('content') !== 'default'"), '守护强制 status-bar-style=default')
ok(html.includes("tm.getAttribute('content') !== '#ffffff'"), '守护强制 theme-color=#ffffff')
ok(html.includes("style.colorScheme !== 'light'"), '守护强制 color-scheme=light')
ok(html.includes("document.createElement('meta')"), 'meta 缺失时自动补建')
ok(/forceLightStatusBar\(\)\s*\n?\s*if \(document\.addEventListener\)/.test(html), '启动时立即执行一次守护')
ok(html.includes("document.addEventListener('visibilitychange'"), '绑定 visibilitychange 重新可见时再守护')
ok(html.includes("window.addEventListener('pageshow', forceLightStatusBar)"), '绑定 pageshow 再守护')
ok(html.includes('new MutationObserver'), '用 MutationObserver 监听 meta 被改写')
ok(html.includes("attributeFilter: ['content']"), '监听 content 属性变化')

console.log(`index-statusbar: ${pass}/${pass} 断言通过`)

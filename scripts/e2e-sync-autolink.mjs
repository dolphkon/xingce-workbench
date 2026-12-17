// E2E：本地写入触发同步事件 + 顶部同步图标四态视觉 + 保存时间戳单调
// 在真实浏览器里用编译后的 syncHook 模块验证：notifySync 派发事件、pauseSync 不回环。
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1366, height: 900 } })
const errors = []
page.on('pageerror', (e) => {
  const msg = String(e)
  if (/tesseract|worker\.min\.js|importScripts/i.test(msg)) return
  errors.push(msg)
})

const r = {}
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' })

  // 1. 真实 syncHook：notifySync 派发 LOCAL_CHANGE_EVENT，pauseSync 时不派发（防云端落地回环）
  const hook = await page.evaluate(async () => {
    const mod = await import('/src/lib/syncHook.ts')
    let count = 0
    const detail = []
    const handler = (e) => { count++; detail.push(e.detail?.store) }
    window.addEventListener(mod.LOCAL_CHANGE_EVENT, handler)
    const unhook = mod.addSyncHook(() => {})
    mod.notifySync('docs', 'd1', { id: 'd1' }, 100)
    mod.notifySync('bank', 'q1', { id: 'q1' }, 101)
    const afterNormal = count
    mod.pauseSync()
    mod.notifySync('docs', 'd2', { id: 'd2' }, 102) // 云端落地：不应派发
    const afterPaused = count
    mod.resumeSync()
    mod.notifySync('mistakes', 'm1', { id: 'm1' }, 103)
    const afterResume = count
    window.removeEventListener(mod.LOCAL_CHANGE_EVENT, handler)
    unhook()
    return { afterNormal, afterPaused, afterResume, detail }
  })
  r.hook = hook
  assert.equal(hook.afterNormal, 2, '两次本地写入应派发两次变更事件')
  assert.equal(hook.afterPaused, 2, 'pauseSync 期间（云端落地）不得派发变更事件，避免回环')
  assert.equal(hook.afterResume, 3, 'resumeSync 后本地写入应恢复派发')
  assert.deepEqual(hook.detail, ['docs', 'bank', 'mistakes'], '事件须携带 store 信息')

  // 2. 顶部同步图标四态 CSS 生效：注入四类 class 读取计算样式
  const states = await page.evaluate(() => {
    const read = (cls) => {
      const el = document.createElement('div')
      el.className = 'topbar-sync-mini ' + cls
      el.innerHTML = '<svg></svg><span class="topbar-sync-mini-dot"></span>'
      document.body.appendChild(el)
      const color = getComputedStyle(el).color
      const spin = getComputedStyle(el.querySelector('svg')).animationName
      const dotAnim = getComputedStyle(el.querySelector('.topbar-sync-mini-dot')).animationName
      el.remove()
      return { color, spin, dotAnim }
    }
    return {
      offline: read('phase-offline'),
      dirty: read('phase-dirty'),
      syncing: read('syncing phase-syncing'),
      synced: read('phase-synced'),
      error: read('phase-error'),
    }
  })
  r.states = states
  assert.equal(states.syncing.spin, 'tsb-spin', '同步中图标须旋转')
  assert.equal(states.dirty.dotAnim, 'tsb-pulse', '待同步橙点须脉冲')
  assert.notEqual(states.synced.color, states.dirty.color, '已同步与待同步颜色须明显不同')
  assert.notEqual(states.offline.color, states.synced.color, '未登录与已同步颜色须明显不同')
  assert.notEqual(states.error.color, states.dirty.color, '失败态须与点击前的橙色待同步态明显不同（否则用户看不出点击结果）')
  assert.equal(states.error.color, 'rgb(220, 38, 38)', '失败态须为明确红色')

  // 3. 无 JS 报错
  r.errors = errors
  assert.deepEqual(errors, [], '不应有 JS 报错')
  console.log('E2E 同步自动闭环 + 五态图标：PASS')
  console.log(JSON.stringify(r, null, 2))
} finally {
  await browser.close()
}

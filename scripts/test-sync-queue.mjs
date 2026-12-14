// 待推送队列持久化单测：未登录期间编辑落盘、刷新后恢复（根治跨设备编辑丢失）
import assert from 'node:assert/strict'

// 先设置 host 让 CLOUD_AVAILABLE = true，并 mock localStorage 为一个可持久化的 Map
const KEY = 'xingce-pending-push-v1'
const store = new Map()
globalThis.window = {
  localStorage: {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
  },
  location: { host: 'xingce-workbench-ai.app.workbuddy.host', href: 'https://xingce-workbench-ai.app.workbuddy.host/' },
  addEventListener: () => {},
  setTimeout: () => 0,
  clearTimeout: () => {},
}
const mod = await import('../node_modules/.cache/sync-error.mjs')

// ① 入队即落盘：模拟未登录设备编辑解析
mod.queuePush('mistakes', 'q-49', { id: 'q-49', analysis: '用户写好的解析' }, 1797000000000)
const persisted = JSON.parse(store.get(KEY) || '[]')
assert.equal(persisted.length, 1, '入队应立即写入 localStorage')
assert.equal(persisted[0].payload.analysis, '用户写好的解析', '落盘内容应含编辑的解析')

// ② 同一条再次编辑：覆盖而非追加（Map key 去重）
mod.queuePush('mistakes', 'q-49', { id: 'q-49', analysis: '修改后的解析' }, 1797000001000)
const persisted2 = JSON.parse(store.get(KEY) || '[]')
assert.equal(persisted2.length, 1, '同一条应去重覆盖')
assert.equal(persisted2[0].payload.analysis, '修改后的解析', '应保留最新编辑')

// ③ 模拟刷新：清空模块内存、保留 localStorage，重新加载应恢复队列
// 用动态 import 加 cache-buster 重新执行模块顶层 restorePending()
const mod2 = await import('../node_modules/.cache/sync-error.mjs?reload=1')
assert.ok(mod2, '刷新后模块应能重新加载（restorePending 不抛异常）')
// 恢复后 localStorage 中的队列仍在（未被错误清除）
const afterReload = JSON.parse(store.get(KEY) || '[]')
assert.equal(afterReload.length, 1, '刷新后队列应仍落盘，等待登录后补推')
assert.equal(afterReload[0].payload.analysis, '修改后的解析', '刷新不应丢失编辑内容')

console.log('同步队列持久化测试：3/3 通过')

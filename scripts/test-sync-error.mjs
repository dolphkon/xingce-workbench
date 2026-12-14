// 云同步错误文案提取单测：确保 SDK 的 CloudError / PostgrestError 普通对象不再被吞成兜底文案
import assert from 'node:assert/strict'

// sync.ts 顶层会执行 restorePending() 访问 window.localStorage，测试环境注入最小 mock
globalThis.window = {
  localStorage: { getItem: () => null, setItem: () => {} },
  location: { host: 'example.com', href: 'http://example.com/' },
  addEventListener: () => {},
  setTimeout: () => 0,
  clearTimeout: () => {},
}
const { describeSyncError } = await import('../node_modules/.cache/sync-error.mjs')

// ① 标准 Error
assert.equal(describeSyncError(new Error('网络超时')), '网络超时', '标准 Error 应取 message')

// ② 云 SDK 归一化 CloudError（普通对象，非 Error 实例）——旧代码在此返回兜底文案
const cloudErr = { kind: 'network', message: 'Failed to fetch', status: 0, code: 'network' }
assert.equal(describeSyncError(cloudErr), 'Failed to fetch · 错误码 network · 类型 network', 'CloudError 应提取 message/code/kind')

// ③ PostgrestError（含 hint，hint 往往是关键排查信息）
const pgErr = { message: 'new row violates row-level security policy', details: null, hint: '检查 owner_id', code: '42501' }
assert.equal(describeSyncError(pgErr), 'new row violates row-level security policy · 检查 owner_id · 错误码 42501', 'PostgrestError 应提取 message/hint/code')

// ④ OAuth 错误体 error_description
assert.equal(describeSyncError({ error: 'invalid_grant', error_description: '登录已过期' }), '登录已过期', 'OAuth 错误应取 error_description')

// ⑤ 纯字符串
assert.equal(describeSyncError('boom'), 'boom', '字符串错误原样返回')

// ⑥ 有 cause 无 message：递归提取
assert.equal(describeSyncError({ kind: 'unknown', cause: new Error('底层原因') }), '底层原因', '应从 cause 递归提取')

// ⑦ null / undefined 不抛异常
assert.ok(describeSyncError(null).includes('无错误信息'), 'null 应返回安全文案')
assert.ok(describeSyncError(undefined).includes('无错误信息'), 'undefined 应返回安全文案')

console.log('同步错误文案测试：7/7 通过')

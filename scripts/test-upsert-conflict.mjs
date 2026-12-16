// upsert 冲突目标回归测试：防止 23505 duplicate key 复发
// 云表唯一约束是 UNIQUE(owner_id, store, item_id)，所有 upsert 必须显式指定 onConflict，
// 否则 PostgREST 按自增主键 id 冲突（前端不带 id）→ 退化为 INSERT → 重复推送即撞唯一约束。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const syncSrc = readFileSync(new URL('../src/lib/sync.ts', import.meta.url), 'utf8')
const ipadSrc = readFileSync(new URL('../public/ipad-app.html', import.meta.url), 'utf8')

/** 找出所有 .upsert( 出现位置，取其后的窗口判断是否带 onConflict（避开嵌套括号干扰） */
function upsertCalls(src) {
  const out = []
  let idx = 0
  while ((idx = src.indexOf('.upsert(', idx)) !== -1) {
    out.push(src.slice(idx, idx + 700))
    idx += 8
  }
  return out
}

// ① 常量值必须与云端唯一约束列顺序完全一致
const constMatch = syncSrc.match(/UPSERT_ON_CONFLICT\s*=\s*'([^']+)'/)
assert.ok(constMatch, 'sync.ts 应定义 UPSERT_ON_CONFLICT 常量')
assert.equal(constMatch[1], 'owner_id,store,item_id', '冲突目标须与 UNIQUE(owner_id,store,item_id) 一致')

// ② Web 端所有 upsert 调用都必须带 onConflict（syncNow + flushPushes 共 2 处）
const webUpserts = upsertCalls(syncSrc)
assert.equal(webUpserts.length, 2, 'sync.ts 应有 2 处 upsert')
webUpserts.forEach((call, i) => {
  assert.ok(call.includes('onConflict: UPSERT_ON_CONFLICT'), `Web upsert #${i + 1} 必须传 onConflict`)
})

// ③ iPad 端所有 upsert 调用都必须带 onConflict（完整版 2 处：导入 Web 错题上云 + 掌握库回写）
const ipadUpserts = upsertCalls(ipadSrc)
assert.equal(ipadUpserts.length, 2, 'ipad-app.html 应有 2 处 upsert（防止完整版被退化版覆盖）')
ipadUpserts.forEach((call, i) => {
  assert.ok(call.includes("onConflict: 'owner_id,store,item_id'"), `iPad upsert #${i + 1} 必须传 onConflict`)
})

console.log('upsert 冲突目标测试：3/3 通过')

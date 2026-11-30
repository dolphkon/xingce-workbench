#!/usr/bin/env node
/**
 * test-bank-seed.mjs — 官方题库种子自动合并的回归用例
 *
 * 覆盖 planBankSeedMerge 的核心契约：
 *   1. 空库 → 全量新增
 *   2. 内容一致的题跳过（幂等，重复启动不写库）
 *   3. 本地墓碑不复活（用户删掉的题不能被种子重新塞回来）
 *   4. 内容变化 → 更新，且保留本地 createdAt、刷新 updatedAt
 *   5. 图片新增能触发更新（「图形题没图」正是这条没生效导致的）
 *   6. 用户自建题不受影响
 */
import assert from 'node:assert/strict'

const { planBankSeedMerge } = await import('../node_modules/.cache/bank-seed-plan.mjs')

const NOW = 1_800_000_000_000

function q(id, patch = {}) {
  return {
    id,
    module: '判断推理',
    category: '单选题',
    material: '',
    stem: '题干',
    options: ['A1', 'B1', 'C1', 'D1'],
    answer: 'A',
    analysis: '解析',
    images: [],
    source: '测试套卷',
    no: 1,
    subModule: '',
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  }
}

let passed = 0
const cases = []
function test(name, fn) {
  try {
    fn()
    passed += 1
  } catch (err) {
    console.error(`\n[FAIL] ${name}`)
    console.error(err instanceof Error ? err.message : err)
    process.exitCode = 1
  }
  cases.push(name)
}

// 1) 空库全量新增
test('空库 → 全部新增', () => {
  const seed = [q('a'), q('b')]
  const plan = planBankSeedMerge(seed, [], [], NOW)
  assert.equal(plan.toWrite.length, 2)
  assert.equal(plan.added, 2)
  assert.equal(plan.updated, 0)
  assert.deepEqual(plan.skipped, [])
})

// 2) 幂等：内容一致不重复写
test('内容一致 → 不写库', () => {
  const seed = [q('a'), q('b')]
  const plan = planBankSeedMerge(seed, seed.map((item) => ({ ...item })), [], NOW)
  assert.equal(plan.toWrite.length, 0)
})

// 3) 墓碑不复活
test('本地删除的题不复活', () => {
  const seed = [q('a'), q('b')]
  const plan = planBankSeedMerge(seed, [q('a')], ['b'], NOW)
  assert.equal(plan.toWrite.length, 0)
  assert.deepEqual(plan.skipped, ['b'])
})

// 4) 内容变化 → 更新并保留 createdAt
test('内容变化 → 更新，保留 createdAt', () => {
  const seed = [q('a', { stem: '新题干' })]
  const existing = [q('a', { stem: '旧题干', createdAt: 999, updatedAt: 111 })]
  const plan = planBankSeedMerge(seed, existing, [], NOW)
  assert.equal(plan.updated, 1)
  assert.equal(plan.toWrite.length, 1)
  assert.equal(plan.toWrite[0].stem, '新题干')
  assert.equal(plan.toWrite[0].createdAt, 999, 'createdAt 应保留本地值')
  assert.equal(plan.toWrite[0].updatedAt, NOW, 'updatedAt 应刷新以便同步层取新值')
})

// 5) 补图触发更新（本次线上「图形题没图」的直接回归点）
test('新增图片 → 触发更新', () => {
  const seed = [q('a', { images: ['data:image/png;base64,AAA'], hasImage: true })]
  const existing = [q('a')]
  const plan = planBankSeedMerge(seed, existing, [], NOW)
  assert.equal(plan.updated, 1)
  assert.equal(plan.toWrite[0].images.length, 1)
})

// 6) 选项变化 → 触发更新
test('选项变化 → 触发更新', () => {
  const seed = [q('a', { options: ['新A', '新B', '新C', '新D'] })]
  const plan = planBankSeedMerge(seed, [q('a')], [], NOW)
  assert.equal(plan.updated, 1)
})

// 7) 用户自建题不受影响
test('用户自建题不受影响', () => {
  const seed = [q('a')]
  const existing = [q('a'), q('custom-1', { source: '用户自建' })]
  const plan = planBankSeedMerge(seed, existing, [], NOW)
  assert.equal(plan.toWrite.length, 0)
  assert.ok(!plan.toWrite.some((item) => item.id === 'custom-1'))
})

// 8) 忽略非法记录
test('忽略空 id 记录', () => {
  const plan = planBankSeedMerge([q(''), q('a')], [], [], NOW)
  assert.equal(plan.toWrite.length, 1)
})

console.log(`\n题库种子自动合并：${passed}/${cases.length} 通过`)

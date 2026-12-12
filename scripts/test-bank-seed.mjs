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

const { planBankSeedMerge, planOptionTextRepair, planImageBackfill } = await import('../node_modules/.cache/bank-seed-plan.mjs')
const { buildSyncEntries, hasRealImage, reconcileImageSync } = await import('../node_modules/.cache/sync-source.mjs')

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



// ============ 选项文本一次性迁移（历史污染修复）============

test('多空选项空格粘连 → 用种子恢复，且保留本地答案/解析', () => {
  const clean = q('ob-q-2022yn-023', { options: ['花拳绣腿 刻不容缓', '叶公好龙 积重难返', '金玉其外 危如累卵', '沽名钓誉 病入膏肓'] })
  const polluted = q('ob-q-2022yn-023', {
    options: ['花拳绣腿刻不容缓', '叶公好龙积重难返', '金玉其外危如累卵', '沽名钓誉病入膏肓'],
    answer: 'B', analysis: '用户校对过的解析', answerReview: { status: 'resolved' },
  })
  const plan = planOptionTextRepair([clean], [polluted], [], NOW)
  assert.equal(plan.repaired, 1)
  assert.deepEqual(plan.toWrite[0].options, clean.options)
  assert.equal(plan.toWrite[0].answer, 'B')
  assert.equal(plan.toWrite[0].analysis, '用户校对过的解析')
  assert.equal(plan.toWrite[0].answerReview.status, 'resolved')
})

test('选项尾部串入模块标题 → 用种子截断恢复', () => {
  const clean = q('ob-q-2022yn-045', { options: ['②④①⑥⑤③', '②⑥④①⑤③', '⑥④①⑤③②', '⑥②①④③⑤'] })
  const polluted = q('ob-q-2022yn-045', { options: ['②④①⑥⑤③', '②⑥④①⑤③', '⑥④①⑤③②', '⑥②①④③⑤三.数量关系：在这部分试题中，每道题呈现一段表述数字关系的文字'] })
  const plan = planOptionTextRepair([clean], [polluted], [], NOW)
  assert.equal(plan.repaired, 1)
  assert.deepEqual(plan.toWrite[0].options, clean.options)
})

test('选项与种子一致 → 不修复（幂等）', () => {
  const clean = q('ob-q-1', { options: ['甲 乙', '丙 丁', '戊 己', '庚 辛'] })
  const plan = planOptionTextRepair([clean], [clean], [], NOW)
  assert.equal(plan.repaired, 0)
  assert.equal(plan.toWrite.length, 0)
})

test('用户主动改过的选项文字（非污染形态）→ 不误伤', () => {
  const clean = q('ob-q-2', { options: ['花拳绣腿 刻不容缓', '其他', '其他', '其他'] })
  const edited = q('ob-q-2', { options: ['画蛇添足 刻不容缓', '其他', '其他', '其他'] })
  const plan = planOptionTextRepair([clean], [edited], [], NOW)
  assert.equal(plan.repaired, 0)
})

test('非官方题（用户自建）不参与迁移', () => {
  const seed = q('custom-1', { options: ['花拳绣腿 刻不容缓', '叶公好龙 积重难返', '金玉其外 危如累卵', '沽名钓誉 病入膏肓'] })
  const local = q('custom-1', { options: ['花拳绣腿刻不容缓', '叶公好龙积重难返', '金玉其外危如累卵', '沽名钓誉病入膏肓'] })
  const plan = planOptionTextRepair([seed], [local], [], NOW)
  assert.equal(plan.repaired, 0)
})

test('本地墓碑题不复活', () => {
  const clean = q('ob-q-3', { options: ['花拳绣腿 刻不容缓', 'B', 'C', 'D'] })
  const polluted = q('ob-q-3', { options: ['花拳绣腿刻不容缓', 'B', 'C', 'D'] })
  const plan = planOptionTextRepair([clean], [polluted], ['ob-q-3'], NOW)
  assert.equal(plan.repaired, 0)
})

// ===== 旧格式 ID 用户（本次根因：v1 只认 ob- 前缀导致漏修）=====

test('旧格式 ID q- 前缀 → 按内容指纹修复（本次根因回归）', () => {
  const clean = q('ob-q-2022yn-025', {
    source: '2022年云南公务员录用考试《行测》题（网友回忆版）', no: 25, module: '言语理解',
    stem: '年轻人应该更好地认识自己，选择自己真正擅长、真正愿意去____的方向',
    options: ['努力 束手无策', '追求 心猿意马', '实践 郁郁寡欢', '钻研 索然无味'],
  })
  const polluted = q('q-2022yn-025', {
    source: clean.source, no: 25, module: '言语理解', stem: clean.stem,
    options: ['努力束手无策', '追求心猿意马', '实践郁郁寡欢', '钻研索然无味'],
    answer: 'C',
  })
  const plan = planOptionTextRepair([clean], [polluted], [], NOW)
  assert.equal(plan.repaired, 1)
  assert.deepEqual(plan.toWrite[0].options, clean.options)
  assert.equal(plan.toWrite[0].id, 'q-2022yn-025') // 保留本地 ID，不篡改
  assert.equal(plan.toWrite[0].answer, 'C')
})

test('uid() 随机 ID → 按内容指纹修复', () => {
  const clean = q('ob-q-2022yn-026', {
    source: '2022年云南公务员录用考试《行测》题（网友回忆版）', no: 26, module: '言语理解',
    stem: '对于企业来说，投资一个项目和自己做一个项目很不一样',
    options: ['储备金 开拓', '战斗力 试探', '机动性 占领', '常备军 创造'],
  })
  const polluted = q('m3x7k9a1b2', {
    source: clean.source, no: 26, module: '言语理解', stem: clean.stem,
    options: ['储备金开拓', '战斗力试探', '机动性占领', '常备军创造'],
  })
  const plan = planOptionTextRepair([clean], [polluted], [], NOW)
  assert.equal(plan.repaired, 1)
  assert.deepEqual(plan.toWrite[0].options, clean.options)
  assert.equal(plan.toWrite[0].id, 'm3x7k9a1b2')
})

test('不同套卷/题号 → 指纹不同，不误修', () => {
  const clean = q('ob-q-2022yn-025', {
    source: '2022年云南公务员录用考试《行测》题（网友回忆版）', no: 25, module: '言语理解',
    options: ['努力 束手无策', '追求 心猿意马', '实践 郁郁寡欢', '钻研 索然无味'],
  })
  const other = q('q-2022yn-099', {
    source: '2022年云南公务员录用考试《行测》题（网友回忆版）', no: 99, module: '言语理解',
    options: ['努力束手无策', '追求心猿意马', '实践郁郁寡欢', '钻研索然无味'],
  })
  const plan = planOptionTextRepair([clean], [other], [], NOW)
  assert.equal(plan.repaired, 0)
})

test('v3: 仅单个选项串模块标题（第45题）→ 修该项，其余干净项不变', () => {
  const heading = '三.数量关系：在这部分试题中，每道题呈现一段表述数字关系的文字，要求你迅速、准确地计算出答案。'
  const clean = q('ob-q-2022yn-045', {
    source: '2022年云南公务员录用考试《行测》题（网友回忆版）', no: 45, module: '言语理解',
    stem: '①科学技术发展也呈现出明显的大科学、定量化特点',
    options: ['②④①⑥⑤③', '②⑥④①⑤③', '⑥④①⑤③②', '⑥②①④③⑤'],
  })
  const polluted = q('q-2022yn-045', {
    source: clean.source, no: 45, module: '言语理解', stem: clean.stem,
    options: [clean.options[0], clean.options[1], clean.options[2], clean.options[3] + heading],
  })
  const plan = planOptionTextRepair([clean], [polluted], [], NOW)
  assert.equal(plan.repaired, 1)
  assert.deepEqual(plan.toWrite[0].options, clean.options)
})

test('v3: 部分污染 + 用户编辑项 → 只修污染项，保留用户编辑', () => {
  const clean = q('ob-q-2022yn-025', {
    source: '2022年云南公务员录用考试《行测》题（网友回忆版）', no: 25, module: '言语理解',
    options: ['努力 束手无策', '追求 心猿意马', '实践 郁郁寡欢', '钻研 索然无味'],
  })
  const mixed = q('q-2022yn-025', {
    source: clean.source, no: 25, module: '言语理解',
    // A 吞空格（污染）、B 用户主动改过（非污染形态）、C/D 与种子相同
    options: ['努力束手无策', '我自己改的选项', clean.options[2], clean.options[3]],
  })
  const plan = planOptionTextRepair([clean], [mixed], [], NOW)
  assert.equal(plan.repaired, 1)
  assert.equal(plan.toWrite[0].options[0], '努力 束手无策')
  assert.equal(plan.toWrite[0].options[1], '我自己改的选项') // 用户编辑保留
})

// ============ 图片一次性回填（老用户本地无图旧版）============

test('本地无图 → 从种子补图，且保留本地校对答案/解析/审核状态', () => {
  const clean = q('ob-q-2022yn-019', {
    source: '2022云南行测', no: 19, module: '常识',
    images: ['data:image/png;base64,WEATHER'], hasImage: true,
  })
  const localOld = q('ob-q-2022yn-019', {
    source: clean.source, no: 19, module: '常识',
    images: [], hasImage: false,
    answer: 'D', analysis: '用户校对过的解析', answerReview: { status: 'resolved' },
  })
  const plan = planImageBackfill([clean], [localOld], [], NOW)
  assert.equal(plan.filled, 1)
  assert.deepEqual(plan.toWrite[0].images, clean.images)
  assert.equal(plan.toWrite[0].hasImage, true)
  assert.equal(plan.toWrite[0].answer, 'D')
  assert.equal(plan.toWrite[0].analysis, '用户校对过的解析')
  assert.equal(plan.toWrite[0].answerReview.status, 'resolved')
  assert.equal(plan.toWrite[0].updatedAt, NOW)
})

test('本地已有图 → 不覆盖（含用户手动补的图）', () => {
  const clean = q('ob-q-2025yn-061', {
    source: '2025云南行测', no: 61, module: '判断推理',
    images: ['data:image/png;base64,OFFICIAL'], hasImage: true,
  })
  const localWithImg = q('q-2025yn-061', {
    source: clean.source, no: 61, module: '判断推理',
    images: ['data:image/png;base64,USER'], hasImage: true,
  })
  const plan = planImageBackfill([clean], [localWithImg], [], NOW)
  assert.equal(plan.filled, 0)
  assert.equal(plan.toWrite.length, 0)
})

test('旧格式 ID（q-/uid）→ 按内容指纹补图', () => {
  const clean = q('ob-q-2025yn-096', {
    source: '2025云南行测', no: 96, module: '资料分析',
    images: ['data:image/png;base64,CHART'], hasImage: true,
  })
  const oldId = q('m3x7k9', {
    source: clean.source, no: 96, module: '资料分析', images: [],
  })
  const plan = planImageBackfill([clean], [oldId], [], NOW)
  assert.equal(plan.filled, 1)
  assert.equal(plan.toWrite[0].id, 'm3x7k9') // 保留本地 ID
  assert.deepEqual(plan.toWrite[0].images, clean.images)
})

test('种子无图 / 墓碑题 / 用户自建题 → 不填', () => {
  const cleanNoImg = q('ob-q-1', { source: 'S', no: 1, module: '常识', images: [] })
  const cleanWithImg = q('ob-q-2', { source: 'S', no: 2, module: '常识', images: ['data:x'], hasImage: true })
  const noImgLocal = q('ob-q-1', { source: 'S', no: 1, module: '常识', images: [] })
  const tombLocal = q('ob-q-2', { source: 'S', no: 2, module: '常识', images: [] })
  const custom = q('custom-x', { source: '自建', no: 3, module: '常识', images: [] })
  const plan = planImageBackfill([cleanNoImg, cleanWithImg], [noImgLocal, tombLocal, custom], [tombLocal.id], NOW)
  assert.equal(plan.filled, 0)
  assert.equal(plan.toWrite.length, 0)
})

test('图片回填幂等：补过一次后不再重复写', () => {
  const clean = q('ob-q-2022yn-019', {
    source: '2022云南行测', no: 19, module: '常识',
    images: ['data:image/png;base64,WEATHER'], hasImage: true,
  })
  const filled = q('ob-q-2022yn-019', {
    source: clean.source, no: 19, module: '常识', images: [...clean.images], hasImage: true,
  })
  const plan = planImageBackfill([clean], [filled], [], NOW)
  assert.equal(plan.filled, 0)
})

/* ===== 云同步数据源：完整数据优先，避免无图精简版覆盖真源 ===== */
test('同步源优先用 IndexedDB 完整数据（大图不丢）', () => {
  const full = [{ id: 'q1', images: ['data:image/png;base64,AAA'], updatedAt: 100 }]
  const lite = [{ id: 'q1', images: [''], cacheLite: true, updatedAt: 100 }]
  const map = buildSyncEntries(full, lite, [])
  assert.deepEqual(map.get('q1').payload.images, ['data:image/png;base64,AAA'])
  assert.equal('cacheLite' in map.get('q1').payload, false)
})

test('IndexedDB 缺失的 id 用缓存兜底', () => {
  const cached = [{ id: 'q2', images: [''], cacheLite: true, updatedAt: 90 }]
  const map = buildSyncEntries([], cached, [])
  assert.equal(map.get('q2').payload.updatedAt, 90)
  // 兜底条目同样剔除 cacheLite
  assert.equal('cacheLite' in map.get('q2').payload, false)
})

test('同一 id 同时出现在 full 与 fallback 时 full 覆盖（即使 fallback 更新时间更大）', () => {
  const full = [{ id: 'q3', images: ['data:FULL'], updatedAt: 50 }]
  const lite = [{ id: 'q3', images: [''], cacheLite: true, updatedAt: 999 }]
  const map = buildSyncEntries(full, lite, [])
  assert.deepEqual(map.get('q3').payload.images, ['data:FULL'])
})

test('墓碑以空 payload 标记，供删除传播', () => {
  const map = buildSyncEntries([], [], ['gone-id'])
  assert.deepEqual(map.get('gone-id').payload, {})
  assert.equal(map.get('gone-id').updatedAt, 0)
})

test('墓碑优先级最高：即使 full 仍有该 id 也标记为空', () => {
  const full = [{ id: 'q4', images: ['data:X'], updatedAt: 100 }]
  const map = buildSyncEntries(full, [], ['q4'])
  assert.deepEqual(map.get('q4').payload, {})
})

/* ===== 存量修复：真实图片优先于无图精简版 ===== */
test('hasRealImage 只认 dataURL 真图', () => {
  assert.equal(hasRealImage({ images: ['data:image/png;base64,AAA'] }), true)
  assert.equal(hasRealImage({ images: [''] }), false)
  assert.equal(hasRealImage({ images: [] }), false)
  assert.equal(hasRealImage({ materialHtml: '<img src="data:image/png;base64,X">' }), true)
  assert.equal(hasRealImage(undefined), false)
})

test('本地有图云端无图：强制加入推送', () => {
  const local = new Map([['bank', new Map([[
    'q1', { payload: { id: 'q1', images: ['data:X'] }, updatedAt: 100 },
  ]])]])
  const remote = new Map([['bank', new Map([[
    'q1', { payload: { id: 'q1', images: [''] }, updatedAt: 100 },
  ]])]])
  const r = reconcileImageSync(local, remote, [], [])
  assert.equal(r.promoted, 1)
  assert.equal(r.pushes.length, 1)
  assert.deepEqual(r.pushes[0].payload.images, ['data:X'])
})

test('本地有图云端也有图：不重复推送', () => {
  const local = new Map([['bank', new Map([[
    'q1', { payload: { id: 'q1', images: ['data:X'] }, updatedAt: 100 },
  ]])]])
  const remote = new Map([['bank', new Map([[
    'q1', { payload: { id: 'q1', images: ['data:Y'] }, updatedAt: 100 },
  ]])]])
  const r = reconcileImageSync(local, remote, [], [])
  assert.equal(r.promoted, 0)
  assert.equal(r.pushes.length, 0)
})

test('挡掉用云端无图版覆盖本地有图版的 applies', () => {
  const local = new Map([['bank', new Map([[
    'q1', { payload: { id: 'q1', images: ['data:X'] }, updatedAt: 100 },
  ]])]])
  const remote = new Map([['bank', new Map([[
    'q1', { payload: { id: 'q1', images: [''] }, updatedAt: 200 }, // 云端更新但无图
  ]])]])
  const applies = [{ store: 'bank', item: { id: 'q1', images: [''] }, deleteId: null }]
  const r = reconcileImageSync(local, remote, [], applies)
  assert.equal(r.applies.length, 0) // 无图覆盖被挡掉
  assert.equal(r.pushes.length, 1) // 本地真图被推送
})

test('已在 pushes 中的条目不重复提升', () => {
  const local = new Map([['bank', new Map([[
    'q1', { payload: { id: 'q1', images: ['data:X'] }, updatedAt: 100 },
  ]])]])
  const remote = new Map([['bank', new Map()]])
  const pushes = [{ store: 'bank', item_id: 'q1', payload: { id: 'q1', images: ['data:X'] }, updatedAt: 100, deleted: false }]
  const r = reconcileImageSync(local, remote, pushes, [])
  assert.equal(r.promoted, 0)
  assert.equal(r.pushes.length, 1)
})

console.log(`\n题库种子自动合并：${passed}/${cases.length} 通过`)

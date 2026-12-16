// 回归：Web 端消费 iPad 艾宾浩斯档位（D0-D30）
// 防复发点：① Mistake 声明 eb* 字段 ② 档位 label/chip/isArchived 工具函数与 iPad 口径一致
// ③ 错题库/归档库/详情/刷题/统计/组卷统一用 isArchived 归档判断 ④ 编辑保存透传 eb 字段不抹档位
// ⑤ web 不推进档位（不写 xcPushOne/ebAdvance 类逻辑）
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const types = read('src/types.ts')
const mistakes = read('src/features/mistakes/MistakesPage.tsx')
const archive = read('src/features/mistakes/ArchivePage.tsx')
const detail = read('src/features/mistakes/MistakeDetail.tsx')
const form = read('src/features/mistakes/MistakeForm.tsx')
const practice = read('src/features/mistakes/PracticePage.tsx')
const dashboard = read('src/features/dashboard/Dashboard.tsx')
const composer = read('src/lib/paperComposer.ts')
const ipad = read('public/ipad-app.html')

let n = 0
const ok = (cond, msg) => { assert.ok(cond, msg); n++ }

// ① Mistake 字段声明（与 iPad payload 对齐）
for (const field of ['ebStage?: number', 'ebArchived?: boolean', 'ebArchivedDate?: string', 'ebDueIn?: number', 'ebStreak?: number', 'ebLastReview?: { d: string; k: string; t: number }']) {
  ok(types.includes(field), `Mistake 需声明字段：${field}`)
}

// ② 档位常量与函数，口径与 iPad EB_LABELS 完全一致
ok(types.includes("EB_STAGE_LABELS = ['D0', 'D1', 'D3', 'D7', 'D15', 'D30', '归档']"), '档位文案须与 iPad 一致')
ok(types.includes('EB_ARCHIVED_STAGE = 6'), '归档档位索引须为 6')
ok(ipad.includes("EB_LABELS = ['D0', 'D1', 'D3', 'D7', 'D15', 'D30', '归档']"), 'iPad 档位文案基线未变')
ok(/export function ebStageOf\([\s\S]*?masteryOf\(item\) === 'learning' \? 3 : 0/.test(types), '无 ebStage 时按掌握度推算：掌握中→D7(3)、未掌握→D0(0)')
ok(/ebStageOf\(item\) >= EB_ARCHIVED_STAGE/.test(types), 'isArchived 统一以档位>=6 为准')
ok(types.includes('if (item.ebArchived || masteryOf(item) === \'mastered\') return EB_ARCHIVED_STAGE'), 'ebArchived/已掌握须归一到归档档位')

// ③ 消费点：错题库列表 chip 显示档位、归档判断统一
ok(mistakes.includes('ebStageLabel(item)') && mistakes.includes('ebStageChip(item)'), '错题库列表 chip 须显示档位')
ok(/filter\(\(i\) => !isArchived\(i\)\)/.test(mistakes), '错题库活跃列表须排除归档')
ok(!/masteryChip\(|masteryLabel\(/.test(mistakes), '错题库不应再显示「未掌握/掌握中」')
ok(mistakes.includes('连续通过 ${item.ebStreak}/6 档'), '档位 chip 须带连续通过进度提示')

// ④ 归档库：归类统一 + 移回清 eb 标记 + 顶部模块 tab + 底部分页
ok(/items\.filter\(\(i\) => isArchived\(i\)\)/.test(archive), '归档库须用 isArchived 归类')
ok(archive.includes('ebArchived: false') && archive.includes('ebStage: 0'), '移回错题库须清 eb 归档标记，否则移回无效')
ok(archive.includes('ebStageLabel(item)'), '归档库 chip 显示档位')
ok(archive.includes('className="module-tabs"') && archive.includes('role="tablist"'), '归档库须有顶部模块 tab 栏')
ok(archive.includes('className="bank-pagination"') && archive.includes('第 {currentPage} / {pageCount} 页'), '归档库须有底部分页')
ok(/setPage\(1\)/.test(archive) && /Math\.min\(page, pageCount\)/.test(archive), '切 tab 回第一页且页码收敛')

// ⑤ 详情页：档位 chip + 归档判断统一
ok(detail.includes('ebStageLabel(item)') && detail.includes('ebStageChip(item)'), '详情页须显示档位 chip')
ok(detail.includes('isArchived as isItemArchived'), '详情页归档判断须用统一函数')

// ⑥ 录入/编辑表单：透传 eb 字段（关键：web 编辑不得抹掉 iPad 档位）
for (const field of ['ebStage', 'ebArchived', 'ebArchivedDate', 'ebDueIn', 'ebStreak', 'ebLastReview']) {
  ok(form.includes(`${field}: initial?.${field}`), `编辑保存须透传 ${field}，防止抹掉 iPad 档位`)
}

// ⑦ 刷题/统计/组卷口径统一
ok(practice.includes('isArchived(item)'), '专项刷题须排除已归档题')
ok(/mistakes\.items\.filter\(\(item\) => !isArchived\(item\)\)/.test(dashboard), '总览统计须排除已归档题')
ok(composer.includes('!isArchived(item)'), '智能组卷抽错题须排除已归档题')

// ⑧ web 不推进档位：不引入 iPad 的复盘推进函数
ok(!mistakes.includes('ebAdvance') && !form.includes('ebAdvance') && !detail.includes('ebAdvance'), 'web 端不得推进艾宾浩斯档位（只查看/重做）')

console.log(`test-eb-sync: PASS (${n} 组断言)`)

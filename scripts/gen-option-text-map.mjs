/**
 * 生成「选项文本映射表」：从干净种子中提取所有含空白的选项，
 * 以「去空白文本」为 key、干净原文为 value。
 *
 * 用途：浏览器本地题库/Paper 快照里被历史 formatQuestionText 吞掉空格的选项，
 * 去空白后与种子完全相同，渲染时可用本表反查恢复，不依赖题目 ID / source 字段
 * （QuizQuestion 没有 source/module，数据层指纹迁移够不到 Paper 快照，故需渲染层兜底）。
 *
 * 冲突处理：若两个不同的干净文本去空白后相同，删除该 key，避免误伤用户编辑。
 *
 * 用法：node scripts/gen-option-text-map.mjs
 * 产物：src/data/optionTextMap.json
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const SEED_PATH = path.join(ROOT, 'src/data/officialBank.json')
const OUT_PATH = path.join(ROOT, 'src/data/optionTextMap.json')

const raw = JSON.parse(fs.readFileSync(SEED_PATH, 'utf8'))
const seed = Array.isArray(raw) ? raw : (raw.questions ?? [])
const map = Object.create(null)
const conflicts = new Set()

for (const q of seed) {
  for (const opt of q.options ?? []) {
    if (typeof opt !== 'string') continue
    const key = opt.replace(/\s+/g, '')
    if (!key || key === opt) continue // 无空白 → 无需映射
    if (map[key] && map[key] !== opt) {
      conflicts.add(key)
      continue
    }
    map[key] = opt
  }
}
for (const key of conflicts) delete map[key]

fs.writeFileSync(OUT_PATH, JSON.stringify(map), 'utf8')
console.log(`[option-text-map] 种子 ${seed.length} 题，生成 ${Object.keys(map).length} 条映射（冲突 ${conflicts.size} 条已剔除）→ ${path.relative(ROOT, OUT_PATH)}`)

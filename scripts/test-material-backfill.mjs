// 资料分析错题材料回填单测：题干指纹一致 + 缺料判定（iPad 同步丢材料的场景）
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stemFingerprint, needsMaterialBackfill, backfillMistakeImagesFromBank } from '../node_modules/.cache/material-backfill.mjs'

const base = {
  id: 'x', title: '2025年四季度末，全国电动汽车私人充电设施（枪）相比三季度末增量约是公共充电设施（枪）的多少倍？',
  type: '资料分析', options: ['7.4', '6.3', '5.2', '4.1'], answer: 'A', userAnswer: 'B',
  analysis: '', tags: [], images: [], createdAt: 1, updatedAt: 1, reviewCount: 1, correctCount: 0,
}

// ① 题干指纹：去空白与标点，两端格式差异不影响匹配
const fp1 = stemFingerprint(base.title)
const fp2 = stemFingerprint('2025年四季度末全国电动汽车私人充电设施枪相比三季度末增量约是公共充电设施枪的多少倍')
assert.equal(fp1, fp2, '空白/括号/标点差异应归一为同一指纹')
assert.ok(fp1.length > 20 && !/[\s（）()，。]/.test(fp1), '指纹应无空白与常见标点')

// ② 缺料判定：资料分析 + 材料/图片全空 → 需回填
assert.equal(needsMaterialBackfill(base), true, '云端同步的资料分析空材料题需回填')

// ③ 已有材料文字 → 不回填
assert.equal(needsMaterialBackfill({ ...base, material: '某年数据…' }), false)

// ④ 已有 materialHtml → 不回填
assert.equal(needsMaterialBackfill({ ...base, materialHtml: '<p>材料</p>' }), false)

// ⑤ 已有材料图（materialImages）→ 不回填，避免覆盖用户校对过的数据
assert.equal(needsMaterialBackfill({ ...base, materialImages: ['data:image/png;base64,xxx'] }), false)

// ⑥ 已有题干图（images）→ 不回填，避免重复展示
assert.equal(needsMaterialBackfill({ ...base, images: ['data:image/png;base64,xxx'] }), false)

// ⑦ 非资料分析题即使无材料也不回填
assert.equal(needsMaterialBackfill({ ...base, type: '常识判断' }), false)

// ⑧ 通用题图回填：不限题型，按「套卷名+题号」或题干指纹命中题库原图
assert.equal(typeof backfillMistakeImagesFromBank, 'function', '须导出通用题图回填函数')
const src = readFileSync(new URL('../src/lib/materialBackfill.ts', import.meta.url), 'utf8')
assert.ok(src.includes('questionImagePatch.json'), '须使用轻量题图补丁，避免整库扫描 30s+')
assert.ok(src.includes('extractSetName(entry.source) === source && entry.no === no'), '须按套卷名+题号命中补丁')
assert.ok(src.includes('entry.k === key'), '须支持题干指纹兜底匹配')
assert.ok(src.includes('images: hit.images.slice()'), '回填须使用题库原图数组')
assert.ok(!/if \(item\.type !== ['"]资料分析['"]\) return null/.test(src.slice(src.indexOf('backfillMistakeImagesFromBank'))), '通用回填不得限定题型')

console.log('材料回填测试：8/8 通过')

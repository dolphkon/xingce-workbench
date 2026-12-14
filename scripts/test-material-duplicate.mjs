import fs from 'node:fs'
import vm from 'node:vm'

const file = '/Users/kondolph/WorkBuddy/2026-11-22-08-46-41/public/ipad-app.html'
const html = fs.readFileSync(file, 'utf8')
let pass = 0
const ok = (cond, msg) => {
  if (!cond) throw new Error(msg)
  pass++
}

const mat = '①高温时，橡胶分子链的运动会加剧\n②在如此巨大的温差变化下，橡胶轮胎面临着严峻的考验\n③月球表面的温度环境极为极端'
const ask = '将上述6个句子重新排列，语序正确的一项是：'

ok(html.includes('function normalizeQuestionForDisplay('), '缺少渲染前题干归一化函数')
ok(html.slice(html.indexOf('function xcPaperToSet('), html.indexOf('function applyCloudPapers(')).includes('splitLegacyMistakeText(qq.title, qq.material)'), '云端卷入库未拆开拼合题干/材料')

const fnDef = html.slice(html.indexOf('function splitLegacyMistakeText('), html.indexOf('function xcMistakeToEB('))
const ctx = {}
vm.createContext(ctx)
vm.runInContext(fnDef, ctx)
const split = ctx.splitLegacyMistakeText
const norm = ctx.normalizeQuestionForDisplay

// 截图场景：云端 title 内嵌【共用材料】…【题目】…，material 字段又单独存了一份
const combined = `【共用材料】${mat}【题目】${ask}`
let r = split(combined, mat)
ok(r.stem === ask, '标记在开头时应拆出纯提问题干')
ok(r.material === mat, '材料字段保持不变')

// 标记前有题号等前缀
r = split(`第56题 ${combined}`, '')
ok(r.stem === ask, '标记不在开头时也应正确拆分')
ok(r.material === mat, '无 material 字段时应从题干回填材料')

// 无标记的历史拼合数据
r = split(`${mat}\n${ask}`, mat)
ok(r.stem === ask, '题干开头重复材料时应去掉材料前缀')

// 合法数据不误伤：题干只提问、材料单独存字段（内置语句排序题口径）
r = split(ask, mat)
ok(r.stem === ask && r.material === mat, '合法题干/材料分字段不应被改动')

// 内置老题：题干自带材料且无独立 material 字段，原样保留
r = split(`${mat}\n${ask}`, '')
ok(r.stem === `${mat}\n${ask}`, '无独立材料字段时不应误删题干内容')

// 渲染前兜底：绕过入库转换的题对象也能清理
const q = { stem: combined, embed: mat }
norm(q)
ok(q.stem === ask, 'normalizeQuestionForDisplay 应清理题干')
ok(q.embed === mat, 'normalizeQuestionForDisplay 应保留材料')
norm(q)
ok(q.stem === ask, '重复归一化应保持幂等')

console.log(`material-duplicate: ${pass}/${pass} 断言通过`)

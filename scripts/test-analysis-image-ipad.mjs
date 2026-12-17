// 回归：① 解析支持粘贴/插入图片（两侧同源） ② 移除母题关联 ③ iPad cloud:// 图片水合加固
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const mistakeForm = read('src/features/mistakes/MistakeForm.tsx')
const bankForm = read('src/features/bank/BankForm.tsx')
const detail = read('src/features/mistakes/MistakeDetail.tsx')
const sync = read('src/lib/bankMistakeSync.ts')
const types = read('src/types.ts')
const ipad = read('public/ipad-app.html')

let n = 0
const ok = (cond, msg) => { assert.ok(cond, msg); n++ }

// ① 解析富文本：两侧都用 RichTextEditor + analysisHtml，支持内嵌图片并同源
for (const [name, src] of [['错题编辑', mistakeForm], ['题库校对', bankForm]]) {
  ok(src.includes('const [analysisHtml, setAnalysisHtml]'), `${name}解析须用 analysisHtml 富文本状态`)
  ok(/<RichTextEditor[\s\S]{0,200}value=\{analysisHtml\}/.test(src), `${name}解析须用富文本编辑器（支持粘贴/插入图片）`)
  ok(src.includes('analysisHtml: safeAnalysisHtml || undefined'), `${name}保存须持久化含图富文本`)
  ok(src.includes('analysis: richTextToPlain(safeAnalysisHtml)'), `${name}保存须写纯文本兼容副本`)
}
ok(types.includes('analysisHtml?: string'), 'Mistake/BankQuestion 须声明 analysisHtml 字段')
ok(sync.includes('analysisHtml: sanitizeRichHtml'), '题库↔错题同步须含 analysisHtml，保证图片同源')
ok(detail.includes('richHtmlForPreview(item.analysisHtml)'), '详情须渲染含图解析预览')

// ② 母题关联移除：编辑表单不含开关/指定母题，详情不含关联母题卡片
ok(!mistakeForm.includes('label="关联母题"') && !mistakeForm.includes('>关联母题<'), '错题编辑页不得再渲染「关联母题」开关')
ok(!mistakeForm.includes('指定母题'), '错题编辑页不得再出现「指定母题」下拉')
ok(!/linkMother:\s*linkMother/.test(mistakeForm) && !/motherId:\s*linkMother/.test(mistakeForm), '错题编辑页不得再写 linkMother/motherId 字段')
ok(!detail.includes('关联母题'), '错题详情不得再展示「关联母题」卡片')

// ③ iPad cloud:// 水合加固：失败不永久标记 seen，渲染后补水
ok(ipad.includes("ref.indexOf('cloud://') !== 0"), 'iPad 须识别 cloud:// 图片引用')
ok(ipad.includes('xcCloudImgSeen.delete(img)'), '水合失败须撤销 seen 标记，允许重试（根治首帧早于 SDK 导致永久空白）')
ok(ipad.includes('function xcRetryCloudImgs()'), '须有云图补水函数')
ok(/ebRender[\s\S]{0,400}xcRetryCloudImgs\(\)/.test(ipad), '错题列表渲染后须触发云图补水')
ok(ipad.includes('eb-sketch-btn') && ipad.includes("qsEnter(ebs.dataset.ebsketch, 'eb')"), 'iPad 错题库列表须保留手写按钮与入口')

console.log(`analysis-image-ipad: ${n}/${n} 断言通过`)

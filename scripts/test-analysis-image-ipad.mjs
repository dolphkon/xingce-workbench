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
const bankSets = read('src/lib/bankSets.ts')
const materialBackfill = read('src/lib/materialBackfill.ts')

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

// ④ 图片粘贴归属：富文本编辑器内的图片不再被表单全局 OCR 监听抢走
const editor = read('src/components/RichTextEditor.tsx')
const material = read('src/components/QuestionMaterial.tsx')
const editorCss = read('src/styles/global.css')
const editorRich = read('src/lib/richText.ts')
ok(editor.includes('event.stopPropagation()'), '编辑器粘贴图片须阻止冒泡到全局 OCR 监听')
ok(/target\?\.closest\('\.rte-body, \[contenteditable="true"\]'\)/.test(mistakeForm), '错题表单全局粘贴监听须跳过富文本编辑区')
ok(/images\.includes\(src\)/.test(material), '材料预览只去重同一张图，不得误删富文本内嵌公式图')

// ④b 内联混排：图片插到光标处、与文字同行、图片后可继续输入（文字→公式图→文字）
ok(editor.includes('const caretRef = useRef<Range | null>(null)'), '须保存光标快照，压缩异步后插回原光标位置')
ok(editor.includes('const saveCaret = () =>'), '压缩前须保存光标快照')
ok(editor.includes('range.cloneRange()'), '光标快照须克隆 Range，避免异步后失效')
ok(/onClick=\{\(\) => \{ saveCaret\(\); fileRef\.current\?\.click\(\) \}\}/.test(editor), '插入图片按钮须在点击瞬间保存光标（文件对话框会打断焦点）')
ok(editor.includes("if (!caretRef.current) saveCaret()"), '文件选择回调仅在无快照时兜底保存，避免覆盖按钮点击时的光标')
ok(editor.includes('range.deleteContents()'), '有选区时原位替换，不强制追加到末尾')
ok(editor.includes('document.createDocumentFragment()'), '须用 DocumentFragment 一次插入，保证多图顺序')
ok(editor.includes("document.createTextNode('\\u200b')"), '图片后须插零宽字符锚点，光标可落其后继续输入')
ok(editor.includes('after.setStartAfter(lastAnchor)'), '插入后须把光标落到最后一张图之后')
ok(!/class=\"rt-image\"[^\n]*<br>/.test(editor) && !editor.includes('<br><span id='), '图片后不得再强制 <br> 换行（否则公式无法内联）')
ok(!editor.includes("document.execCommand('insertHTML'"), '图片插入不得再用 execCommand(Webview 下会静默失败)')
ok(editorRich.includes("replace(/\\u200b/g, '')"), '纯文本须清洗零宽字符锚点，避免污染解析/搜索')
ok(/\.rt-image \{[^}]*display: inline-block[^}]*vertical-align: middle/.test(editorCss), '图片包装须 inline-block + 垂直居中，实现与文字同行')
ok(/\.analysis-block img \{[^}]*display: inline[^}]*vertical-align: middle/.test(editorCss), '详情解析里的公式图须内联显示')

// ④c 预览字号协调：解析公式图高度绑定正文字号(em)，2.4em 让图内公式更可读且与正文协调
ok(/\.analysis-block img \{[^}]*height:\s*2\.4em/.test(editorCss), '详情解析公式图高度须按 em 随正文字号缩放，不得按原始 px 渲染')
ok(/\.analysis-block img \{[^}]*width:\s*auto/.test(editorCss), '详情解析公式图宽度须 auto 保持比例')
ok(/\.mistake-notes img \{[^}]*height:\s*2\.4em/.test(editorCss), '笔记公式图须同样按 em 缩放，与解析区协调')
ok(/\.bank-item-analysis img \{[^}]*height:\s*2\.4em/.test(editorCss), '题库解析公式图须按 em 缩放')
// 材料区大图不得被 em 规则误伤（保持按容器宽度自适应展示）
ok(/\.bank-item-material-rich img \{[^}]*max-height:\s*520px/.test(editorCss), '材料区大图须保持原展示规则，不受公式图缩放影响')

// ⑤ iPad 从富文本取图：覆盖 materialHtml/analysisHtml 与三条渲染链路
ok(ipad.includes('function htmlImageSources(html)'), 'iPad 须能从 materialHtml/analysisHtml 提取内嵌图片')
ok(ipad.includes('htmlImageSources(p.materialHtml)'), 'iPad 错题映射须把材料富文本图并入 materialImgs')
ok(ipad.includes('analysisHtml: richHtmlForIpad(p.analysisHtml)'), 'iPad 须保留解析富文本及其图片')
ok(ipad.includes('imageHtml(q.materialImgs, \'eb-q-images\')'), 'iPad 答题页须渲染材料富文本图')
ok(ipad.includes('q.analysisHtml || ebTipOf(q)'), 'iPad 归档解析须优先渲染含图富文本')
ok(/ebRenderTab[\s\S]{0,200}xcRetryCloudImgs\(\)/.test(ipad), '切 tab/翻页后须补云图水合')
ok(/runnerList'\).innerHTML = listHtml[\s\S]{0,200}xcRetryCloudImgs\(\)/.test(ipad), '重刷答题页渲染后须补云图水合')

// ⑥ 套卷错题缺图修复：来源归一化 + 同题去重 + 双端按题库回填题图
ok(bankSets.includes('套卷练习|在线试卷'), '套卷名须剥离 iPad 来源后缀，避免同名套卷重复')
ok(bankSets.includes('bankQuestionKey'), '题库套卷聚合须按同题指纹去重，避免练习导入把题数拆散')
ok(bankSets.includes('bankQuestionScore'), '同题去重须保留信息更全（有图）的原题库题')
ok(materialBackfill.includes('backfillMistakeImagesFromBank'), 'Web 错题详情须支持从题库回填题图')
ok(detail.includes('backfillMistakeImagesFromBank'), '错题详情加载时须调用通用题图回填')
ok(!/if \(q\.module !== 'm5'\) return q/.test(ipad), 'iPad 题图回填不得再限定资料分析模块')
ok(ipad.includes('found.ownImages.length && (!q.imgs || !q.imgs.length)'), 'iPad 须按内置图库回填题干图')

// ⑦ 云端卷兜底修复：空串占位图 + 漏题 + 内置图回补
ok(ipad.includes('function mergeBuiltinFallback(conv, paper, setIdx)'), 'iPad 须有云端卷内置兜底合并函数')
ok(/conv = mergeBuiltinFallback\(conv, paper, idx\)/.test(ipad), 'applyCloudPapers 须在覆盖内置卷前调用兜底合并')
ok(ipad.includes("if (!cur) {"), '兜底须补回云端缺失题号（漏题）')
ok(ipad.includes("conv.set.count = conv.set.questions.length"), '补漏题后须同步更新题数')
ok(ipad.includes("conv.imgQ[key] = bimgs2.slice()"), '云端题无有效图时须用内置同题号图补回')
ok(ipad.includes("(BUILTIN_IMG_Q[builtinIdx + '-' + no] || [])"), '补漏题须同时补回该题内置图')
ok(/if \(!own\.length && meta\.no\)/.test(ipad), '错题回填须在 IMAGE_BANK 无图时按内置卷名+题号兜底')
ok(ipad.includes("BUILTIN_IMG_Q[bj + '-' + meta.no]"), '错题回填兜底须按内置卷名索引取图')

// ⑧ 答题卡显示题量：sheet-tab b 不得再隐藏
ok(!/\.sheet-tab b \{[^}]*display:\s*none/.test(ipad), '答题卡题量徽标须可见（原 display:none 已移除）')
ok(/\.sheet-tab b \{[^}]*display:\s*inline-block/.test(ipad), '答题卡题量徽标须以行内块显示')
ok(ipad.includes("getElementById('sheetProgress').textContent = (idx + 1) + '/' + arr.length"), '答题卡进度须含当前/总题量')

console.log(`analysis-image-ipad: ${n}/${n} 断言通过`)

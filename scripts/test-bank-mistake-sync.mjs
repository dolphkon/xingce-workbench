// 回归：题库校对解析区自适应 + 新增模块题型/知识点编辑 + 题库↔错题库解析同源
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')
const bankForm = read('features/bank/BankForm.tsx')
const manager = read('features/categories/CategoryManager.tsx')
const mistakeForm = read('features/mistakes/MistakeForm.tsx')
const bankPage = read('features/bank/QuestionBankPage.tsx')
const css = read('styles/global.css')
const syncSrc = read('lib/bankMistakeSync.ts')
const syncSource = read('lib/syncSource.ts')
const utils = read('lib/utils.ts')

let n = 0
const ok = (cond, msg) => { assert.ok(cond, msg); n += 1 }

// ① 解析区支持粘贴/插入图片（富文本），自适应高度由 contentEditable 原生承担
ok(bankForm.includes('const [analysisHtml, setAnalysisHtml]'),
  '题库校对解析区须使用 analysisHtml 富文本状态，支持图片')
ok(/<RichTextEditor[\s\S]{0,160}value=\{analysisHtml\}/.test(bankForm),
  '题库校对解析区须用富文本编辑器（可粘贴/插入图片）')
ok(bankForm.includes('analysis: richTextToPlain(safeAnalysisHtml)') && bankForm.includes('analysisHtml: safeAnalysisHtml'),
  '题库校对保存须同时写入纯文本与富文本解析')
ok(mistakeForm.includes('const [analysisHtml, setAnalysisHtml]') && mistakeForm.includes('value={analysisHtml}'),
  '错题编辑页解析须同样支持富文本图片，两侧保持一致')
ok(syncSrc.includes('analysisHtml'), '题库↔错题同步须包含 analysisHtml，保证解析图片同源')
ok(syncSource.includes("'analysisHtml', 'notes'"), '同步源须识别解析/笔记富文本中的图片，避免被判为无图')

// ② 新增模块同时提供题型与知识点编辑框
ok(manager.includes('新增题型，如：片段阅读') && manager.includes('新增知识点，如：主旨概括'),
  '模块展开区须同时提供题型与知识点输入框')
ok(manager.includes('aria-label="新增知识点"') && manager.includes('title="添加知识点"'),
  '知识点输入与添加按钮须有语义标签')
ok(manager.includes('const addPoint =') && manager.includes('const removePoint ='),
  '知识点须支持新增与删除')
ok(manager.includes('typePoints: syncTypePoints(d.typePoints, value, true)'),
  '新增知识点须同步到各题型考点映射')

// ③ 两侧保存与打开编辑均走同一套解析同步
ok(mistakeForm.includes('syncMistakeToBank(record)') && mistakeForm.includes('reconcileMistakeWithBank'),
  '错题保存须同步题库，打开前须按版本对齐')
ok(bankPage.includes('syncBankToMistake(reviewed)') && bankPage.includes('reconcileBankWithMistake(item)'),
  '题库校对保存须同步错题，打开前须按版本对齐')
ok(/export function (findLinkedMistake|findLinkedBank|syncBankToMistake|syncMistakeToBank|reconcileMistakeWithBank|reconcileBankWithMistake)/.test(syncSrc),
  '须有统一的题库↔错题关联与解析同步模块')
ok(utils.includes('export function formatAnalysisText'), '须有保留换行的统一解析清洗函数')
ok(bankForm.includes('analysis: richTextToPlain(safeAnalysisHtml)') && mistakeForm.includes('analysis: richTextToPlain(safeAnalysisHtml)'),
  '题库与错题解析保存须使用同一套富文本转纯文本规则，保留换行且两侧一致')

// ④ 运行时：用真实 db 缓存镜像验证双向同步与版本对齐
const mem = new Map()
globalThis.window = {
  localStorage: {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
    clear: () => mem.clear(),
    key: (i) => [...mem.keys()][i] ?? null,
    get length() { return mem.size },
  },
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
  location: { host: 'example.com', href: 'http://example.com/' },
}
const cached = (store) => JSON.parse(mem.get(`xingce-cache-v1-${store}`) || '[]')
const setCached = (store, items) => mem.set(`xingce-cache-v1-${store}`, JSON.stringify(items))
const load = (tag) => import(`../node_modules/.cache/bank-mistake-sync.mjs?case=${tag}`)

const STEM = '甲以加速度a行驶三十分钟后追上乙求乙的速度是多少'
const baseBank = () => ({
  id: 'b1', category: '单选题', module: '数量关系', material: '', stem: STEM,
  options: ['30', '45', '60', '75'], answer: 'B', analysis: '旧解析', source: '国考真题',
  images: [], no: 42, order: 7, createdAt: 1000, updatedAt: 2000,
})
const baseMistake = () => ({
  id: 'm1', bankId: 'b1', title: STEM, type: '数量关系',
  options: ['30', '45', '60', '75'], answer: 'B', analysis: '旧解析', source: '国考真题',
  notes: '<p>我的复盘笔记</p>', reviewStatus: 'mastering', tags: ['易错'],
  images: [], reviewCount: 3, correctCount: 2, createdAt: 1000, updatedAt: 2000,
})

setCached('bank', [baseBank()])
setCached('mistakes', [baseMistake()])
{
  const m = await load(1)
  const next = await m.syncBankToMistake({ ...baseBank(), analysis: '题库新解析：v2 完整推导', updatedAt: 3000 })
  ok(next?.analysis === '题库新解析：v2 完整推导', '题库校对解析须同步到错题')
  ok(next?.notes === '<p>我的复盘笔记</p>' && next?.reviewStatus === 'mastering' && next?.reviewCount === 3,
    '同步解析不得覆盖错题专属字段（笔记/掌握度/复盘统计）')
  ok(next?.updatedAt >= 3000, '同步后时间戳须单调不回退')
  ok(next?.bankId === 'b1', '同步须建立显式 bankId 关联')
  ok(cached('mistakes')[0].analysis === '题库新解析：v2 完整推导', '同步结果须落到缓存镜像')

  const back = await m.syncMistakeToBank({ ...next, analysis: '错题新解析：v3 从错题侧编辑', updatedAt: 4000 })
  ok(back?.analysis === '错题新解析：v3 从错题侧编辑', '错题编辑解析须同步到题库')
  ok(back?.no === 42 && back?.order === 7, '同步解析不得覆盖题库元数据（题号/顺序）')
  ok(back?.updatedAt >= 4000, '题库同步后时间戳须单调不回退')
  ok(cached('bank')[0].analysis === '错题新解析：v3 从错题侧编辑', '错题侧解析须落到题库缓存')
}

// ⑤ 跨设备较新版题库解析：打开错题编辑前自动对齐
setCached('bank', [{ ...baseBank(), analysis: '云端新解析：v4', updatedAt: 90000 }])
setCached('mistakes', [baseMistake()])
{
  const m = await load(2)
  const aligned = m.reconcileMistakeWithBank(baseMistake())
  ok(aligned?.analysis === '云端新解析：v4', '题库解析较新时错题编辑须展示最新解析')
  ok(aligned?.bankId === 'b1', '对齐须补齐 bankId 显式关联')
  ok(cached('mistakes')[0].analysis === '云端新解析：v4', '对齐结果须落库，保证详情/列表展示一致')
}

// ⑥ 跨设备较新版错题解析：打开题库校对前自动对齐
setCached('bank', [baseBank()])
setCached('mistakes', [{ ...baseMistake(), analysis: '错题侧新解析：v5', updatedAt: 99000 }])
{
  const m = await load(3)
  const aligned = m.reconcileBankWithMistake(baseBank())
  ok(aligned?.analysis === '错题侧新解析：v5', '错题解析较新时题库校对须展示最新解析')
  ok(cached('bank')[0].analysis === '错题侧新解析：v5', '对齐结果须落库，保证题库与刷题展示一致')
}

// ⑦ 历史数据无 bankId：按题干指纹匹配同一道题
setCached('bank', [baseBank()])
setCached('mistakes', [{ ...baseMistake(), bankId: undefined, analysis: '历史错题解析' }])
{
  const m = await load(4)
  const linked = m.findLinkedBank({ ...baseMistake(), bankId: undefined })
  ok(linked?.id === 'b1', '无 bankId 的历史错题须按题干指纹关联到题库题')
  const next = await m.syncBankToMistake({ ...baseBank(), analysis: '指纹匹配同步解析', updatedAt: 3000 })
  ok(next?.analysis === '指纹匹配同步解析' && next?.bankId === 'b1', '历史数据同步后须补齐 bankId')
}

console.log(`bank-mistake-sync: ${n}/${n} 断言通过`)

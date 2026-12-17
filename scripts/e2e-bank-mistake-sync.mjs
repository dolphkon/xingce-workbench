// E2E：题库校对解析区自适应增高 + 题库↔错题库解析双向同步
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1366, height: 900 } })
const errors = []
page.on('pageerror', (e) => {
  const msg = String(e)
  if (/tesseract|worker\.min\.js|importScripts/i.test(msg)) return
  errors.push(msg)
})

const STEM = '甲以加速度a行驶三十分钟后追上乙求乙的速度是多少'
const LONG_ANALYSIS = Array.from({ length: 14 }, (_, i) => `第${i + 1}步：设甲加速度为a，乙速度为v，按追及距离列方程并求解。`).join('\n')
const SHORT_ANALYSIS = '错题侧编辑后的最新解析：v=E乙=45a，校对完成。'

await page.goto(BASE + '#/question-bank', { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1200)
await page.evaluate(({ stem }) => {
  const bank = {
    id: 'e2e-b1', category: '单选题', module: '数量关系', material: '', stem,
    options: ['30', '45', '60', '75'], answer: 'B', analysis: '旧解析',
    source: '2027年国家公务员录用考试《行测》题（行政执法卷）',
    images: [], no: 42, order: 1, createdAt: 1000, updatedAt: 2000,
  }
  const mistake = {
    id: 'e2e-m1', bankId: 'e2e-b1', title: stem, type: '数量关系',
    options: ['30', '45', '60', '75'], answer: 'B', analysis: '旧解析',
    notes: '<p>复盘笔记不应被同步覆盖</p>', reviewStatus: 'mastering', tags: [],
    images: [], reviewCount: 3, correctCount: 2, createdAt: 1000, updatedAt: 2000,
  }
  localStorage.setItem('xingce-cache-v1-bank', JSON.stringify([bank]))
  localStorage.setItem('xingce-cache-v1-mistakes', JSON.stringify([mistake]))
}, { stem: STEM })
await page.reload({ waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1500)

const r = {}
// 1. 打开题库校对弹窗，解析框初始高度应足够大
await page.locator('.btn-edit-question').first().click()
const analysis = page.locator('[data-field="bank-analysis"]')
await analysis.waitFor({ state: 'visible' })
r.initialHeight = await analysis.evaluate((el) => el.getBoundingClientRect().height)
assert.ok(r.initialHeight >= 240, `解析区初始高度应≥240px，实际 ${r.initialHeight}`)

// 2. 输入长解析后高度自动增大（无内容截断）
await analysis.fill(LONG_ANALYSIS)
await page.waitForTimeout(120)
r.grownHeight = await analysis.evaluate((el) => el.getBoundingClientRect().height)
assert.ok(r.grownHeight > r.initialHeight + 100, `解析区应随内容增高，实际 ${r.grownHeight} vs ${r.initialHeight}`)

// 3. 题库校对保存 → 同步到关联错题，且不覆盖错题专属字段
await page.getByRole('button', { name: /保存修改/ }).click()
await page.waitForTimeout(400)
const readStore = (name) => page.evaluate((n) => JSON.parse(localStorage.getItem(`xingce-cache-v1-${n}`) || '[]'), name)
let mistakes = await readStore('mistakes')
let banks = await readStore('bank')
r.bankSavedAnalysis = banks.find((x) => x.id === 'e2e-b1')?.analysis
r.mistakeAfterBankSave = mistakes.find((x) => x.id === 'e2e-m1')
assert.equal(r.bankSavedAnalysis, LONG_ANALYSIS, '题库解析须保存成功')
assert.equal(r.mistakeAfterBankSave?.analysis, LONG_ANALYSIS, '题库校对保存后错题须展示同一套解析')
assert.equal(r.mistakeAfterBankSave?.notes, '<p>复盘笔记不应被同步覆盖</p>', '同步不得覆盖错题笔记')
assert.equal(r.mistakeAfterBankSave?.reviewStatus, 'mastering', '同步不得覆盖掌握度')

// 4. 错题编辑页打开即展示最新解析；改解析保存后同步回题库
await page.goto(BASE + '#/mistakes', { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1200)
await page.locator('.list-item', { hasText: STEM.slice(0, 12) }).locator('button[title="编辑"]').click()
const mistakeAnalysis = page.locator('.analysis-textarea')
await mistakeAnalysis.waitFor({ state: 'visible' })
r.mistakeFormAnalysis = await mistakeAnalysis.inputValue()
assert.equal(r.mistakeFormAnalysis, LONG_ANALYSIS, '错题编辑页须展示题库侧最新解析')
await mistakeAnalysis.fill(SHORT_ANALYSIS)
await page.getByRole('button', { name: /保存修改/ }).click()
await page.waitForTimeout(400)
banks = await readStore('bank')
mistakes = await readStore('mistakes')
r.bankAfterMistakeSave = banks.find((x) => x.id === 'e2e-b1')?.analysis
r.mistakeSavedAnalysis = mistakes.find((x) => x.id === 'e2e-m1')?.analysis
assert.equal(r.mistakeSavedAnalysis, SHORT_ANALYSIS, '错题解析须保存成功')
assert.equal(r.bankAfterMistakeSave, SHORT_ANALYSIS, '错题保存后题库须展示同一套解析')

// 5. 回到题库校对，确认展示错题侧最新解析
await page.goto(BASE + '#/question-bank', { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1200)
await page.locator('.btn-edit-question').first().click()
r.bankFormAnalysis = await page.locator('[data-field="bank-analysis"]').inputValue()
assert.equal(r.bankFormAnalysis, SHORT_ANALYSIS, '题库校对页须展示错题侧最新解析')
assert.deepEqual(errors, [], `不应有 JS 报错：${errors.join('; ')}`)

console.log('E2E 题库解析自适应 + 双向同源：PASS')
console.log({ initialHeight: r.initialHeight, grownHeight: r.grownHeight, finalAnalysis: r.bankFormAnalysis, errors })
await browser.close()

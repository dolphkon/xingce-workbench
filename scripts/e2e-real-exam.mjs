import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const errors = []
page.on('pageerror', (e) => {
  const msg = String(e)
  if (/tesseract|worker\.min\.js|importScripts/i.test(msg)) return
  errors.push(msg)
})

const r = {}

async function prep() {
  await page.goto(BASE)
  await page.evaluate(() => {
    for (const k of ['bank', 'papers']) {
      localStorage.removeItem(`xingce-cache-v1-${k}`)
      localStorage.removeItem(`xingce-deleted-v1-${k}`)
    }
  })
  await page.goto(BASE + '#/question-bank')
  await page.waitForSelector('.page-title', { timeout: 8000 })
  await page.getByRole('button', { name: /载入官方题库/ }).first().click()
  await page.waitForTimeout(1000)
  page.once('dialog', async (d) => { await d.accept() })
  await page.getByRole('button', { name: /确认入库/ }).click({ noWaitAfter: true })
  await page.waitForTimeout(2500)
}

await prep()

// 1. 首页：历年真题入口在智能组卷之前
await page.goto(BASE + '#/online-practice')
await page.waitForSelector('.op-home-quick', { timeout: 8000 })
const quickLabels = (await page.locator('.op-home-quick-card h3').allTextContents()).map((s) => s.trim())
r.quickLabels = quickLabels
r.realIndex = quickLabels.indexOf('历年真题')
r.composeIndex = quickLabels.indexOf('智能组卷')

// 2. 点击历年真题 → 弹层列出真题套卷（云南 2022/2023/2024）
await page.locator('.op-home-quick-real').click()
await page.waitForSelector('.op-home-modal', { timeout: 8000 })
r.realExamItems = await page.locator('.op-real-exam-item').count()
r.realExamTitles = (await page.locator('.op-real-exam-main b').allTextContents()).map((s) => s.trim())
r.realExamHasYunnan = r.realExamTitles.some((t) => /云南/.test(t))

// 3. 选第一套真题开始刷题
await page.locator('.op-real-exam-item .btn-primary').first().click()
await page.waitForSelector('.pe-topbar', { timeout: 8000 })
await page.waitForTimeout(500)
r.runnerTitle = (await page.locator('.pe-title').textContent() || '').trim()
r.runnerGuideCount = await page.locator('.module-guide-banner').count()
r.runnerGuideFirst = (await page.locator('.module-guide-banner .module-guide-title').first().textContent() || '').trim()

// 4. 答题卡按模块分组
await page.locator('.pe-sheet-tab').click()
await page.waitForTimeout(300)
r.sheetGroupCount = await page.locator('.pe-sheet-group').count()
r.sheetGroupTitles = (await page.locator('.pe-sheet-group-title').allTextContents()).map((s) => s.replace(/\s+/g, ' ').trim())
r.sheetNumCount = await page.locator('.pe-sheet-num').count()
// 点击第 2 题定位
await page.locator('.pe-sheet-num').nth(1).click()
await page.waitForTimeout(300)
r.jumpActiveIndex = await page.locator('.pe-question.active').getAttribute('id')

// 5. 作答几题后交卷（选前 3 题的 A）
for (let i = 0; i < 3; i += 1) {
  await page.locator('.pe-question').nth(i).locator('.pe-option').first().click()
}
await page.locator('.pe-submit').click()
await page.waitForTimeout(300)
r.submitDialog = await page.getByText(/确认交卷吗/).count()
await page.getByRole('button', { name: '确认', exact: true }).click()
await page.waitForSelector('.pe-report', { timeout: 8000 })
await page.waitForTimeout(500)

// 6. 交卷详情：得分数据、文字点评、模块统计、无分布图
r.reportScoreSection = await page.locator('.pr-score-section').count()
r.myScore = (await page.locator('.pr-score-value').first().textContent() || '').trim()
r.scoreLabels = (await page.locator('.pr-score-label, .pr-score-mini span').allTextContents()).map((s) => s.trim())
r.difficultyText = (await page.locator('.pr-difficulty').textContent() || '').trim()
r.reviewText = (await page.locator('.pr-review-text').textContent() || '').trim()
r.reviewLength = r.reviewText.length
r.hasDistributionChart = await page.locator('.pr-distribution, .pr-chart, [class*=distribution]').count()
r.examSection = await page.locator('.pr-section').filter({ hasText: '考试情况' }).count()
r.moduleRows = await page.locator('.pr-module-row').count()
r.firstModuleRow = (await page.locator('.pr-module-row').nth(1).textContent() || '').replace(/\s+/g, ' ').trim()
// 题目回顾含模块横幅
r.reportGuideCount = await page.locator('.module-guide-banner').count()

// 7. 无横向溢出、无 JS 报错
r.overflowX = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
r.errors = errors

console.log(JSON.stringify(r, null, 2))

const ok =
  r.realIndex === 0
  && r.composeIndex === 1
  && r.realExamItems >= 3
  && r.realExamHasYunnan
  && /云南/.test(r.runnerTitle)
  && r.runnerGuideCount >= 5
  && /题/.test(r.runnerGuideFirst)
  && r.sheetGroupCount >= 5
  && r.sheetNumCount >= 100
  && r.sheetGroupTitles.some((t) => /常识判断/.test(t))
  && r.sheetGroupTitles.some((t) => /言语理解与表达/.test(t))
  && r.jumpActiveIndex === 'paper-practice-q-1'
  && r.submitDialog === 1
  && r.reportScoreSection === 1
  && /\/100/.test(r.myScore)
  && r.scoreLabels.includes('我的得分')
  && r.scoreLabels.includes('最高分')
  && r.scoreLabels.includes('平均分')
  && r.scoreLabels.includes('已击败考生')
  && /难度/.test(r.difficultyText)
  && r.reviewLength > 30
  && r.hasDistributionChart === 0
  && r.examSection === 1
  && r.moduleRows >= 6
  && /总题数/.test(r.firstModuleRow)
  && r.reportGuideCount >= 5
  && r.overflowX === 0
  && r.errors.length === 0

await browser.close()
if (!ok) {
  console.error('E2E FAIL: 历年真题 / 答题 / 答题卡分组 / 交卷详情验证未通过')
  process.exit(1)
}
console.log('E2E PASS: 历年真题 → 答题 → 答题卡分组 → 交卷详情 全链路通过')

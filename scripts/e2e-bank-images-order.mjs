// E2E：题库图片显示 + 刷题顺序与题库管理一致
// 复现用户场景：
//   1) 题库管理列表 / 校对弹窗应显示 Obsidian 同步的题目原图（第 76/77 题）；
//   2) 已发布套卷的 paper 是旧快照时，刷题页第 76 题仍显示旧顺序的题目——
//      进入题库页 / 刷题页后应自动按当前题库（题号 no 升序）重建，两页顺序一致。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/officialBank.json'), 'utf8'))
const seedMeta = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/officialBankMeta.json'), 'utf8'))
const SET_NAME = '四海公考2026下半年一期行测套题1'

// 造一份「陈旧 paper」：题目顺序错乱（按数组原始序，第 76 位应是 no=46），
// 题库本身是完整的新数据（130 题、含图）。
const stalePaperQuestions = seed.slice(0, 130).map((q, i) => ({
  id: q.id,
  title: q.material ? `【共用材料】${q.material}【题目】${q.stem}` : q.stem,
  options: q.options,
  answer: q.answer,
  analysis: q.analysis || '',
  type: q.module,
  no: q.no,
  images: [], // 旧快照连图都没有
  hasImage: false,
  // i 未用：保持原始数组顺序（与 no 排序不同），正是线上错序的来源
}))
const stalePaper = {
  id: 'paper-set-stale',
  title: SET_NAME,
  fileName: SET_NAME,
  fileType: '题库套卷',
  questions: stalePaperQuestions,
  parseMethod: '题库套卷推送',
  questionCount: stalePaperQuestions.length,
  createdAt: Date.now() - 100000,
  updatedAt: Date.now() - 100000,
}

const result = { errors: [], steps: {} }
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('pageerror', (err) => result.errors.push(String(err).slice(0, 200)))

await page.addInitScript(({ bank, paper, sig }) => {
  localStorage.setItem('xingce-cache-v1-bank', JSON.stringify(bank))
  localStorage.setItem('xingce-cache-v1-papers', JSON.stringify([paper]))
  localStorage.setItem('xingce-bank-seed-version', sig)
  localStorage.setItem('xingce-deleted-v1-bank', JSON.stringify([]))
}, { bank: seed, paper: stalePaper, sig: seedMeta.sig })

// ---- 1) 题库管理：列表图可见 + 校对弹窗图可见 ----
await page.goto(BASE + '#/question-bank', { waitUntil: 'domcontentloaded' })
await page.waitForSelector('.bank-list .bank-item', { timeout: 15000 })

// 翻到第 4 页（第 61-80 题）才能看到第 76/77 题
const pageButtons = page.locator('.bank-pagination .btn')
await pageButtons.last().click()
await pageButtons.last().click()
await pageButtons.last().click()
await page.waitForTimeout(300)

result.steps.listPage = await page.evaluate(() => {
  const items = Array.from(document.querySelectorAll('.bank-item'))
  const has76 = items.some((el) => el.textContent?.includes('第 76 题'))
  const images = document.querySelectorAll('.bank-item-images img').length
  return { items: items.length, has76, images }
})

// 找到第 76 题所在项，点校对
const item76 = page.locator('.bank-item').filter({ hasText: '第 76 题' }).first()
await item76.locator('button', { hasText: '校对' }).click()
await page.waitForSelector('.bank-form-images img', { timeout: 8000 })
result.steps.formImage = await page.evaluate(() => ({
  images: document.querySelectorAll('.bank-form-images img').length,
  firstSrc: document.querySelector('.bank-form-images img')?.getAttribute('src')?.slice(0, 30) ?? '',
}))
// 取消校对，避免影响后续
await page.locator('.modal .btn', { hasText: '取消' }).first().click()
await page.waitForTimeout(200)

// ---- 2) 顺序修复：旧快照应被重建，刷题第 76 位 = no 76 ----
// 刷新进入刷题页，触发 rebuildPublishedPapers
await page.goto(BASE + '#/online-practice', { waitUntil: 'domcontentloaded' })
await page.waitForSelector('.op-set-card', { timeout: 15000 })
await page.waitForTimeout(600)

result.steps.rebuiltPaper = await page.evaluate(() => {
  const papers = JSON.parse(localStorage.getItem('xingce-cache-v1-papers') || '[]')
  const p = papers[0]
  return {
    count: p?.questions?.length,
    q76: p?.questions?.[75]?.no,
    q76Module: p?.questions?.[75]?.type,
    q77: p?.questions?.[76]?.no,
    q77Images: p?.questions?.[76]?.images?.length ?? 0,
  }
})

// 进入答题，核对界面题号与题目内容
await page.locator('.op-set-card .btn-primary', { hasText: '开始刷题' }).click()
await page.waitForSelector('.pe-question', { timeout: 10000 })
result.steps.runner = await page.evaluate(() => {
  const cards = Array.from(document.querySelectorAll('.pe-question'))
  const find76 = cards.find((el) => el.querySelector('.pe-q-no')?.textContent?.trim() === '76.')
  return {
    cards: cards.length,
    has76Card: Boolean(find76),
    q76Text: find76?.textContent?.slice(0, 60) ?? '',
    q76Images: find76?.querySelectorAll('img').length ?? 0,
  }
})

await browser.close()

const s = result.steps
const checks = [
  ['题库列表含第76题', s.listPage?.has76 === true],
  ['题库列表显示原图', s.listPage?.images >= 2],
  ['校对弹窗显示原图', s.formImage?.images >= 1 && s.formImage?.firstSrc.startsWith('data:image/')],
  ['paper重建为130题', s.rebuiltPaper?.count === 130],
  ['paper第76位=no76', s.rebuiltPaper?.q76 === 76],
  ['paper第77位带图', s.rebuiltPaper?.q77Images >= 1],
  ['刷题界面第76题存在', s.runner?.has76Card === true],
  ['刷题界面显示题目图片', s.runner?.q76Images >= 1],
  ['无页面异常', result.errors.length === 0],
]
for (const [name, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`)
console.log('DETAILS', JSON.stringify(result, null, 2))
if (checks.some(([, ok]) => !ok)) process.exit(1)

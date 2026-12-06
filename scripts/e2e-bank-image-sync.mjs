// E2E：题库管理有图、题库套卷无图的回归用例。
// 场景一：localStorage 镜像超配额写失败，仍是旧快照（无图），IndexedDB 题库已补图；
//         直接进套卷刷题，Paper 必须按 DB 题库重建并带图。
// 场景二：历史题库把题目原图作为裸 <img> 存进 materialHtml（images 为空）；
//         题库管理与刷题页必须一致显示这些图片。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const SET_NAME = '2022年云南公务员录用考试《行测》题（网友回忆版）'
const SEED_SIG = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/officialBankMeta.json'), 'utf8')).sig
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/wFk6ZkAAAAASUVORK5CYII='
const PNG2 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

const baseQuestion = {
  id: 'ob-q-2022yn-019', category: '单选题', module: '常识', material: '', materialHtml: '',
  stem: '下列关于气象预警信号的对应关系正确的是：', options: ['A', 'B', 'C', 'D'], answer: 'B',
  analysis: '解析', source: SET_NAME, no: 19, order: 19,
  createdAt: 1796342400000,
}
const staleQuestion = { ...baseQuestion, images: [], hasImage: false, updatedAt: 1796342400000 }
const staleQuiz = (extra = {}) => ({
  id: baseQuestion.id, title: baseQuestion.stem, options: baseQuestion.options, answer: 'B',
  analysis: '解析', type: '常识', no: 19, order: 19, images: [], hasImage: false, ...extra,
})
const makePaper = (quiz) => ({
  id: 'paper-image-sync', title: SET_NAME, fileName: SET_NAME, fileType: '题库套卷',
  questions: [quiz], parseMethod: '题库套卷推送', questionCount: 1,
  createdAt: 1796342400000, updatedAt: 1796342400000,
})

const result = { errors: [], steps: {} }
const browser = await chromium.launch({ executablePath: CHROME, headless: true })

async function writeFreshBank(page, question) {
  await page.evaluate(async ({ q }) => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('xingce-workbench', 6)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    await new Promise((resolve, reject) => {
      const tx = db.transaction('bank', 'readwrite')
      tx.objectStore('bank').put(q)
      tx.oncomplete = resolve
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  }, { q: question })
}

async function openSetAndReadRunner(page) {
  await page.goto(BASE + '#/online-practice/real-exams?category=' + encodeURIComponent('行测'), { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.qb-list-item', { timeout: 15000 })
  await page.waitForTimeout(700)
  result.steps.paperImages = await page.evaluate(() => {
    const p = JSON.parse(localStorage.getItem('xingce-cache-v1-papers') || '[]')[0]
    return p?.questions?.[0]?.images?.length ?? 0
  })
  await page.locator('.qb-list-item').filter({ hasText: SET_NAME }).first().click()
  await page.waitForSelector('.pe-question', { timeout: 10000 })
  return page.evaluate(() => ({
    cards: document.querySelectorAll('.pe-question').length,
    images: document.querySelectorAll('.pe-q-text img').length,
  }))
}

// ---- 场景一：localStorage 镜像超配额 + DB 题库已补图 ----
{
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', (err) => result.errors.push(String(err).slice(0, 200)))
  const paper = makePaper(staleQuiz())
  await page.addInitScript(({ bank, papers, sig }) => {
    localStorage.setItem('xingce-cache-v1-bank', JSON.stringify(bank))
    localStorage.setItem('xingce-cache-v1-papers', JSON.stringify(papers))
    localStorage.setItem('xingce-deleted-v1-bank', JSON.stringify([]))
    localStorage.setItem('xingce-deleted-v1-papers', JSON.stringify([]))
    localStorage.setItem('xingce-bank-seed-version', sig)
    // 题库/套卷图片令镜像超出配额：persistCache 只能更新内存镜像，localStorage 仍是旧值
    try { localStorage.setItem('xingce-quota-fill', 'x'.repeat(4.6 * 1024 * 1024)) } catch { /* 已接近配额 */ }
  }, { bank: [staleQuestion], papers: [paper], sig: SEED_SIG })

  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await writeFreshBank(page, { ...baseQuestion, images: [PNG, PNG], hasImage: true, updatedAt: Date.now() })
  result.steps.quotaRunner = await openSetAndReadRunner(page)
  await page.close()
}

// ---- 场景二：图片作为裸 <img> 留在 materialHtml ----
{
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', (err) => result.errors.push(String(err).slice(0, 200)))
  const materialHtml = `<p><img src="${PNG}"><img src="${PNG}"></p>`
  const question = { ...baseQuestion, images: [], hasImage: true, materialHtml, updatedAt: 1796342400000 }
  const paper = makePaper(staleQuiz({ material: '', materialHtml }))
  await page.addInitScript(({ bank, papers, sig }) => {
    localStorage.setItem('xingce-cache-v1-bank', JSON.stringify(bank))
    localStorage.setItem('xingce-cache-v1-papers', JSON.stringify(papers))
    localStorage.setItem('xingce-deleted-v1-bank', JSON.stringify([]))
    localStorage.setItem('xingce-deleted-v1-papers', JSON.stringify([]))
    localStorage.setItem('xingce-bank-seed-version', sig)
  }, { bank: [question], papers: [paper], sig: SEED_SIG })

  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  result.steps.embeddedRunner = await openSetAndReadRunner(page)
  await page.close()
}

// ---- 场景三：资料分析材料图只在材料卡展示，题干卡不重复 ----
{
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', (err) => result.errors.push(String(err).slice(0, 200)))
  const materialHtml = `<p><img src="${PNG}"><img src="${PNG}"></p>`
  const question = { ...baseQuestion, module: '资料分析', material: '材料', materialHtml, images: [], hasImage: true, updatedAt: 1796342400000 }
  const paper = makePaper(staleQuiz({ type: '资料分析', material: '材料', materialHtml }))
  await page.addInitScript(({ bank, papers, sig }) => {
    localStorage.setItem('xingce-cache-v1-bank', JSON.stringify(bank))
    localStorage.setItem('xingce-cache-v1-papers', JSON.stringify(papers))
    localStorage.setItem('xingce-deleted-v1-bank', JSON.stringify([]))
    localStorage.setItem('xingce-deleted-v1-papers', JSON.stringify([]))
    localStorage.setItem('xingce-bank-seed-version', sig)
  }, { bank: [question], papers: [paper], sig: SEED_SIG })

  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await openSetAndReadRunner(page)
  result.steps.groupedRunner = await page.evaluate(() => ({
    material: document.querySelectorAll('.pe-material-rich img').length,
    stem: document.querySelectorAll('.pe-q-text img').length,
  }))
  await page.close()
}

// ---- 场景四：题组内后续题自带图时，不重复渲染材料里已有的图 ----
{
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', (err) => result.errors.push(String(err).slice(0, 200)))
  const materialHtml = `<p><img src="${PNG}"></p>`
  const shared = { module: '资料分析', material: '材料', materialHtml, materialGroupId: 'g1', hasImage: true, updatedAt: 1796342400000 }
  const q1 = { ...baseQuestion, ...shared, images: [], no: 19, order: 19 }
  const q2 = { ...baseQuestion, ...shared, id: 'ob-q-2022yn-020', stem: '根据资料，下列说法正确的是：', images: [PNG2], no: 20, order: 20 }
  const quiz1 = staleQuiz({ type: '资料分析', material: '材料', materialHtml, materialGroupId: 'g1' })
  const quiz2 = { ...staleQuiz({ type: '资料分析', material: '材料', materialHtml, materialGroupId: 'g1' }), id: q2.id, title: q2.stem, no: 20, order: 20, images: [PNG2], hasImage: true }
  const paper = { ...makePaper(quiz1), questions: [quiz1, quiz2], questionCount: 2 }
  await page.addInitScript(({ bank, papers, sig }) => {
    localStorage.setItem('xingce-cache-v1-bank', JSON.stringify(bank))
    localStorage.setItem('xingce-cache-v1-papers', JSON.stringify(papers))
    localStorage.setItem('xingce-deleted-v1-bank', JSON.stringify([]))
    localStorage.setItem('xingce-deleted-v1-papers', JSON.stringify([]))
    localStorage.setItem('xingce-bank-seed-version', sig)
  }, { bank: [q1, q2], papers: [paper], sig: SEED_SIG })

  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await openSetAndReadRunner(page)
  result.steps.groupOwnImages = await page.evaluate(() => ({
    material: document.querySelectorAll('.pe-material-rich img').length,
    stem: document.querySelectorAll('.pe-q-text img').length,
  }))
  await page.close()
}

await browser.close()

const s = result.steps
const checks = [
  ['配额写失败时刷题页显示图片', s.quotaRunner?.images >= 2],
  ['materialHtml 内嵌图在刷题页显示', s.embeddedRunner?.images >= 2],
  ['资料分析材料图不重复渲染到题干卡', s.groupedRunner?.material === 2 && s.groupedRunner?.stem === 0],
  ['题组内自带图不重复渲染材料图', s.groupOwnImages?.material === 1 && s.groupOwnImages?.stem === 1],
  ['刷题页题卡数量正确', s.quotaRunner?.cards === 1 && s.embeddedRunner?.cards === 1],
  ['无页面异常', result.errors.length === 0],
]
for (const [name, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`)
console.log('DETAILS', JSON.stringify(result, null, 2))
if (checks.some(([, ok]) => !ok)) process.exit(1)

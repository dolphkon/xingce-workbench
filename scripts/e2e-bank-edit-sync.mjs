// E2E：题库管理校对编辑后，前台套卷自动同步（含清空 material / 修改题号）
// 核心链路：题库内容变化 -> rebuildPublishedPapers() -> 前台 Paper 以题库为准更新。
// 关键回归：旧快照不得通过 || / ?? 回退覆盖题库已清空/已修改的字段。
// 使用两个独立浏览器上下文（各自 localStorage + IndexedDB），模拟「校对前快照」与「校对后题库」，
// 避免运行时改 localStorage 被 IndexedDB listAll 覆盖（db 的读写特性）。
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const SET_NAME = 'E2E校对同步套卷'
const now = Date.now()

function bankQ(no, material, stem, answer) {
  return {
    id: `e2e-sync-q-${no}`,
    category: '单选题', module: '资料分析', material, stem,
    options: ['甲', '乙', '丙', '丁'], answer, analysis: '',
    images: [], source: SET_NAME, no, order: no - 1, createdAt: now + no, updatedAt: now + no,
  }
}

// 旧 Paper 快照：题号错（1/2）、首题材料塞入、次题残留材料、答案旧（B）
const stalePaper = {
  id: 'paper-e2e-bank-edit-sync', title: SET_NAME, fileName: SET_NAME,
  fileType: '题库套卷', parseMethod: '题库套卷推送',
  createdAt: now - 100000, updatedAt: now - 100000,
  questionCount: 2,
  questions: [
    { id: 'e2e-sync-q-10', title: '【共用材料】E2E原始材料【题目】第一题：原始题干', options: ['甲', '乙', '丙', '丁'], answer: 'B', type: '资料分析', no: 1, images: [] },
    { id: 'e2e-sync-q-11', title: '第二题：原始题干', options: ['甲', '乙', '丙', '丁'], answer: 'B', type: '资料分析', no: 2, material: 'E2E旧快照残留材料', images: [] },
  ],
}

const browser = await chromium.launch({ executablePath: CHROME, headless: true })

async function readPaperWithBank(bank) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (err) => errors.push(String(err).slice(0, 200)))
  await page.addInitScript(({ bank: bankData, paper, sig }) => {
    localStorage.setItem('xingce-cache-v1-bank', JSON.stringify(bankData))
    localStorage.setItem('xingce-cache-v1-papers', JSON.stringify([paper]))
    localStorage.setItem('xingce-bank-seed-version', sig)
    localStorage.setItem('xingce-deleted-v1-bank', JSON.stringify([]))
    localStorage.setItem('xingce-deleted-v1-papers', JSON.stringify([]))
  }, { bank, paper: stalePaper, sig: 'e2e-bank-edit-sync' })
  await page.goto(BASE + '#/online-practice', { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.op-set-card .btn-primary', { timeout: 15000 })
  await page.waitForTimeout(800)
  const data = await page.evaluate(() => {
    const papers = JSON.parse(localStorage.getItem('xingce-cache-v1-papers') || '[]')
    const p = papers.find((item) => item.title === 'E2E校对同步套卷')
    return (p?.questions ?? []).map((q) => ({
      no: q.no, answer: q.answer, material: q.material || '', title: q.title,
    }))
  })
  await context.close()
  return { data, errors }
}

// 场景 A：题库原始内容
const bankBefore = [
  bankQ(10, 'E2E原始材料：某地工业增加值增长百分之五。', '第一题：增长率是多少？', 'A'),
  bankQ(11, '', '第二题：总量是多少？', 'A'),
]
// 场景 B：校对后——清空首题材料、题号改 20、题干与答案都改
const bankAfter = [
  bankQ(20, '', '第一题（校对后）：新题干', 'C'),
  bankQ(11, '', '第二题：总量是多少？', 'A'),
]

const before = await readPaperWithBank(bankBefore)
const after = await readPaperWithBank(bankAfter)
await browser.close()

const result = { before: before.data, after: after.data, errors: [...before.errors, ...after.errors] }
// 按题号定位题目：校对改题号后按题号排序会换位，不能依赖数组位置
const byNo = (rows, no) => rows.find((q) => q.no === no) || {}
const beforeQ10 = byNo(result.before, 10)
const beforeQ11 = byNo(result.before, 11)
const editedQ11 = byNo(result.after, 11)
const editedQ20 = byNo(result.after, 20)
const checks = [
  ['rebuild 以题库题号为准', beforeQ10.no === 10 && beforeQ11.no === 11],
  ['rebuild 清除旧快照残留材料', beforeQ11.material === ''],
  ['rebuild 答案来自题库', beforeQ10.answer === 'A'],
  ['校对清空材料后前台同步清除', editedQ20.material === ''],
  ['校对改题号后前台同步', editedQ20.no === 20],
  ['校对改题干后前台同步', String(editedQ20.title).includes('校对后')],
  ['校对改答案后前台同步', editedQ20.answer === 'C'],
  ['未编辑题保持原样', editedQ11.answer === 'A' && String(editedQ11.title).includes('第二题')],
  ['无页面异常', result.errors.length === 0],
]
for (const [name, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`)
console.log('DETAILS', JSON.stringify(result, null, 2))
if (checks.some(([, ok]) => !ok)) process.exit(1)

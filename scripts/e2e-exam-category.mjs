import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'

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

const CATS = ['行测', '模考行测', '职测A类', '职测C类', '模考职测A类', '模考职测C类']
await page.goto(BASE)
// 预置错题：行测 2 题（无类别字段=历史数据）、职测A类 1 题；预置模块：行测「言语理解」、职测A类同名「言语理解」
await page.evaluate(() => {
  const now = Date.now()
  const mk = (id, title, type, examCategory) => ({
    id, title, type, options: ['A', 'B', 'C', 'D'], answer: 'A', userAnswer: '', analysis: '', tags: [],
    images: [], createdAt: now, updatedAt: now, reviewCount: 0, correctCount: 0, reviewStatus: 'unmastered',
    ...(examCategory ? { examCategory } : {}),
  })
  localStorage.setItem('xingce-cache-v1-mistakes', JSON.stringify([
    mk('m-xc-1', '行测历史题甲（无类别字段）', '言语理解'),
    mk('m-xc-2', '行测历史题乙（无类别字段）', '数量关系'),
    mk('m-za-1', '职测A类题甲', '言语理解', '职测A类'),
    mk('m-mk-1', '模考行测题甲', '言语理解', '模考行测'),
  ]))
  localStorage.setItem('xingce-cache-v1-categories', JSON.stringify([
    { id: 'seed-category-1', name: '言语理解', types: ['片段阅读'], points: ['主旨概括'], examCategory: '行测', createdAt: now, updatedAt: now },
    { id: 'cat-za-1', name: '言语理解', types: ['片段阅读'], points: ['主旨概括'], examCategory: '职测A类', createdAt: now + 1, updatedAt: now + 1 },
  ]))
  localStorage.setItem('xingce-cache-v1-docs', '[]')
})
// 同步写入 IndexedDB（useCollection 后台会用 IDB 覆盖 localStorage 缓存）
await page.evaluate(async () => {
  const now = Date.now()
  const mk = (id, title, type, examCategory) => ({
    id, title, type, options: ['A', 'B', 'C', 'D'], answer: 'A', userAnswer: '', analysis: '', tags: [],
    images: [], createdAt: now, updatedAt: now, reviewCount: 0, correctCount: 0, reviewStatus: 'unmastered',
    ...(examCategory ? { examCategory } : {}),
  })
  const mistakes = [
    mk('m-xc-1', '行测历史题甲（无类别字段）', '言语理解'),
    mk('m-xc-2', '行测历史题乙（无类别字段）', '数量关系'),
    mk('m-za-1', '职测A类题甲', '言语理解', '职测A类'),
    mk('m-mk-1', '模考行测题甲', '言语理解', '模考行测'),
  ]
  const categories = [
    { id: 'seed-category-1', name: '言语理解', types: ['片段阅读'], points: ['主旨概括'], examCategory: '行测', createdAt: now, updatedAt: now },
    { id: 'cat-za-1', name: '言语理解', types: ['片段阅读'], points: ['主旨概括'], examCategory: '职测A类', createdAt: now + 1, updatedAt: now + 1 },
  ]
  await new Promise((resolve, reject) => {
    const req = indexedDB.open('xingce-workbench', 6)
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const db = req.result
      const tx = db.transaction(['mistakes', 'categories'], 'readwrite')
      const ms = tx.objectStore('mistakes')
      const cs = tx.objectStore('categories')
      ms.clear(); cs.clear()
      mistakes.forEach((m) => ms.put(m))
      categories.forEach((c) => cs.put(c))
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onerror = () => { db.close(); reject(tx.error) }
    }
  })
})
await page.goto(BASE + '#/mistakes')
await page.waitForSelector('.exam-cat-nav', { timeout: 10000 })

const r = {}
// 1. 左侧 6 类 tab 渲染
const tabs = await page.locator('.exam-cat-tab').allTextContents()
r.tabLabels = tabs.map((t) => t.trim())
assert.deepEqual(r.tabLabels, CATS, '左侧应渲染 6 个考试类别 tab')

// 2. 默认行测：历史无类别题归入行测，应显示 2 题
r.xcCount = await page.locator('.list-item').count()
assert.equal(r.xcCount, 2, '行测页应显示 2 道历史错题（缺省类别归行测）')
r.xcSubtitle = await page.locator('.page-subtitle').textContent()
assert.ok(r.xcSubtitle.includes('当前：行测'), '副标题应显示当前类别')

// 3. 切到职测A类：只显示该类别 1 题，且模块 tab 显示该类别的同名模块
await page.getByRole('tab', { name: '职测A类', exact: true }).click()
await page.waitForTimeout(200)
r.zaCount = await page.locator('.list-item').count()
assert.equal(r.zaCount, 1, '职测A类应只显示该类别 1 题')
r.zaTitle = await page.locator('.item-title').first().textContent()
assert.ok(r.zaTitle.includes('职测A类题甲'), '列表内容应随类别切换')
const zaModules = await page.locator('.module-tab').allTextContents()
assert.ok(zaModules.some((t) => t.includes('言语理解')), '职测A类模块 tab 应显示该类别配置的模块')

// 4. 切到模考行测：显示 1 题
await page.getByRole('tab', { name: '模考行测', exact: true }).click()
await page.waitForTimeout(200)
r.mkCount = await page.locator('.list-item').count()
assert.equal(r.mkCount, 1, '模考行测应显示该类别 1 题')

// 5. 空类别（模考职测C类）：无题、管理入口可用
await page.getByRole('tab', { name: '模考职测C类', exact: true }).click()
await page.waitForTimeout(200)
r.emptyCount = await page.locator('.list-item').count()
assert.equal(r.emptyCount, 0, '模考职测C类应无题')
assert.equal(await page.locator('.module-manage-btn').count(), 1, '空类别仍应显示「管理模块」入口')

// 6. 模块管理弹窗：在该类别新增模块，归属正确
await page.locator('.module-manage-btn').click()
await page.waitForSelector('.category-manager', { timeout: 5000 })
r.manageTitle = await page.locator('.modal-header h2').first().textContent()
assert.ok(r.manageTitle.includes('管理考试模块'), '应打开模块管理弹窗')
// 当前空类别初始无模块（预置仅行测/职测A类）
r.manageBlocks = await page.locator('.category-block').count()
assert.equal(r.manageBlocks, 0, '模考职测C类初始无模块')
await page.getByRole('button', { name: /添加模块/ }).click()
await page.waitForTimeout(200)
r.manageBlocksAfter = await page.locator('.category-block').count()
assert.equal(r.manageBlocksAfter, 1, '应能在当前类别下新增模块')
// 校验落库：新模块归属「模考职测C类」
const savedCats = await page.evaluate(() => JSON.parse(localStorage.getItem('xingce-cache-v1-categories') || '[]'))
r.newCatExam = savedCats.find((c) => c.name === '新模块')?.examCategory
assert.equal(r.newCatExam, '模考职测C类', '新增模块必须归属当前考试类别')

// 6b. 模块下同时维护题型与知识点（考点），无旧式对应考点矩阵
r.noOldPointInput = await page.locator('.category-manager input[placeholder="新增考点，如：主旨概括"]').count()
assert.equal(r.noOldPointInput, 0, '不应残留旧「新增考点」占位文案')
r.noTypePointsArea = await page.locator('.category-type-points').count()
assert.equal(r.noTypePointsArea, 0, '不应再渲染旧「题型对应考点」矩阵区块')
r.pointInputs = await page.locator('.category-manager input[aria-label="新增知识点"]').count()
assert.equal(r.pointInputs, 1, '新增模块应提供知识点编辑框')
await page.locator('.category-block input[aria-label="新增题型"]').fill('片段阅读')
await page.locator('.category-block button[title="添加题型"]').click()
await page.locator('.category-manager input[aria-label="新增知识点"]').fill('主旨概括')
await page.locator('.category-manager button[title="添加知识点"]').click()
await page.waitForTimeout(200)
const savedAfterType = await page.evaluate(() => JSON.parse(localStorage.getItem('xingce-cache-v1-categories') || '[]'))
const newMod = savedAfterType.find((c) => c.name === '新模块')
r.typeSaved = newMod?.types ?? []
r.pointSynced = newMod?.points ?? []
assert.ok(r.typeSaved.includes('片段阅读'), '题型应写入 types')
assert.ok(r.pointSynced.includes('片段阅读'), '添加题型必须自动写入知识点 points')
assert.ok(r.pointSynced.includes('主旨概括'), '独立输入的知识点应写入 points')

await page.getByRole('button', { name: '完成' }).click()
await page.waitForTimeout(200)

// 7. 切回行测：仍显示 2 题，模块配置未串类
await page.getByRole('tab', { name: '行测', exact: true }).click()
await page.waitForTimeout(200)
r.xcCountBack = await page.locator('.list-item').count()
assert.equal(r.xcCountBack, 2, '切回行测应仍显示 2 题')

// 8. 右上角三按钮：每个类别 tab 下均可见且名称正确
const headerBtnLabels = ['归档库', '错题重刷', '录入错题']
r.headerBtnsByTab = {}
for (const cat of CATS) {
  await page.getByRole('tab', { name: cat, exact: true }).click()
  await page.waitForTimeout(80)
  r.headerBtnsByTab[cat] = {}
  for (const label of headerBtnLabels) {
    const links = await page.locator('.header-actions a').filter({ hasText: label }).count()
    const buttons = await page.locator('.header-actions button').filter({ hasText: label }).count()
    r.headerBtnsByTab[cat][label] = links + buttons
    assert.ok(links + buttons >= 1, `「${cat}」下应显示「${label}」按钮`)
  }
}

// 9. 无 JS 报错
r.errors = errors
assert.equal(errors.length, 0, `不应有 JS 报错：${errors.join(' | ')}`)

console.log('E2E 考试类别改造：PASS')
console.log(JSON.stringify(r, null, 2))
await browser.close()

// E2E：错题库模块 tab 归一化去重、置顶顺序、筛选命中、进入详情/刷题返回后保持选中（含跨考试类别）
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
const page = await context.newPage()
const errors = []
page.on('pageerror', (e) => { if (!/tesseract|worker\.min\.js/i.test(String(e))) errors.push(String(e)) })

await page.goto(BASE + '#/mistakes', { waitUntil: 'domcontentloaded' })
// 注入两种命名的常识错题 + 政治理论 + 言语理解（行测）；模考行测另备数量关系，覆盖跨类别返回
await page.evaluate(() => {
  const mk = (id, type, stem, examCategory) => ({
    id, title: stem, type, options: ['A', 'B', 'C', 'D'], answer: 'A', analysis: '',
    tags: [], images: [], materialImages: [], material: '', materialHtml: '',
    examCategory, reviewCount: 0, correctCount: 0, createdAt: Date.now(), updatedAt: Date.now(),
  })
  const items = [
    mk('tab-cs-1', '常识', '常识旧命名题：宪法基本原则', '行测'),
    mk('tab-cs-2', '常识判断', '常识新命名题：科技常识', '行测'),
    mk('tab-zz-1', '政治理论', '政治理论题：党史', '行测'),
    mk('tab-yy-1', '言语理解', '言语理解题：主旨概括', '行测'),
    mk('tab-mk-sl-1', '数量关系', '模考数量题：工程问题', '模考行测'),
    mk('tab-mk-zz-1', '政治理论', '模考政治题：时政', '模考行测'),
  ]
  localStorage.setItem('xingce-cache-v1-mistakes', JSON.stringify(items))
  localStorage.removeItem('xingce-mistakes-module-tab')
  localStorage.removeItem('xingce-mistakes-exam-category')
})
await page.reload({ waitUntil: 'domcontentloaded' })
await page.goto(BASE + '#/mistakes', { waitUntil: 'domcontentloaded' })
await page.waitForSelector('.module-tabs', { timeout: 30000 })

const activeTab = async () => (await page.locator('.module-tab.active').allTextContents()).map((s) => s.trim()).join(',')
const activeCat = async () => (await page.locator('.exam-cat-tab.active').allTextContents()).map((s) => s.trim()).join(',')

const tabs = await page.locator('.module-tab').allTextContents()
const names = tabs.map((t) => t.trim())
console.log('模块 tab：', names.join(' | '))

// 1) 常识/常识判断合并去重：只出一个「常识判断」，无「常识」
assert.equal(names.filter((n) => n === '常识判断').length, 1, `常识判断应只有一个：${names.join(',')}`)
assert.ok(!names.includes('常识'), `不应再有单独的「常识」tab：${names.join(',')}`)

// 2) 顺序：全部 → 政治理论 → 常识判断 → 其余保持原顺序
assert.deepEqual(names.slice(0, 3), ['全部', '政治理论', '常识判断'], `置顶顺序错误：${names.join(',')}`)
assert.ok(names.indexOf('言语理解') > 2, '言语理解应在常识判断之后')

// 3) 选中「常识判断」能筛到两种命名的题（含 type=常识 与 type=常识判断）
await page.locator('.module-tab', { hasText: /^常识判断$/ }).click()
await page.waitForTimeout(300)
assert.equal(await activeTab(), '常识判断', `点击后应选中常识判断`)
const listTexts = await page.locator('.item-title').allTextContents()
assert.equal(listTexts.length, 2, `常识判断应筛出 2 道题（含两种命名），实际 ${listTexts.length}：${listTexts.join(' | ')}`)
assert.ok(listTexts.some((t) => t.includes('宪法基本原则')) && listTexts.some((t) => t.includes('科技常识')), `两种命名都应命中：${listTexts.join(' | ')}`)

// 4) 行测类别：从该 tab 进入错题详情再返回，tab 仍保持「常识判断」
await page.locator('.item-title').first().click()
await page.waitForFunction(() => document.body?.innerText.includes('错题详情'), null, { timeout: 15000 })
await page.locator('a', { hasText: '返回错题库' }).first().click()
await page.waitForSelector('.module-tabs', { timeout: 15000 })
await page.waitForTimeout(300)
assert.equal(await activeTab(), '常识判断', `返回后应保持常识判断选中，实际：${await activeTab()}`)
assert.equal(await activeCat(), '行测', `返回后类别应保持行测，实际：${await activeCat()}`)

// 5) 重新加载页面仍恢复（持久化到 localStorage，跨路由/刷新）
await page.reload({ waitUntil: 'domcontentloaded' })
await page.waitForSelector('.module-tabs', { timeout: 15000 })
assert.equal(await activeTab(), '常识判断', `刷新后应保持常识判断选中，实际：${await activeTab()}`)

// 6) 行测类别：选中 tab → 错题重刷 → 返回，tab 保持（刷题返回路径）
await page.locator('.module-tab', { hasText: /^言语理解$/ }).click()
await page.waitForTimeout(200)
assert.equal(await activeTab(), '言语理解')
await page.locator('a', { hasText: '错题重刷' }).first().click()
await page.waitForTimeout(400)
await page.locator('a', { hasText: '返回错题库' }).first().click()
await page.waitForSelector('.module-tabs', { timeout: 15000 })
await page.waitForTimeout(300)
assert.equal(await activeTab(), '言语理解', `刷题返回后应保持言语理解，实际：${await activeTab()}`)

// 7) 核心回归：切到「模考行测」选「数量关系」→ 详情返回，类别与 tab 都保持
//     （此前类别未持久化，返回会重置为行测并读到行测的 tab —— 这正是用户反馈的 bug）
await page.locator('.exam-cat-tab', { hasText: '模考行测' }).click()
await page.waitForTimeout(200)
await page.locator('.module-tab', { hasText: /^数量关系$/ }).click()
await page.waitForTimeout(200)
assert.equal(await activeTab(), '数量关系', `模考行测应选中数量关系，实际：${await activeTab()}`)
assert.equal(await activeCat(), '模考行测', `类别应为模考行测，实际：${await activeCat()}`)
await page.locator('.item-title').first().click()
await page.waitForFunction(() => document.body?.innerText.includes('错题详情'), null, { timeout: 15000 })
await page.locator('a', { hasText: '返回错题库' }).first().click()
await page.waitForSelector('.module-tabs', { timeout: 15000 })
await page.waitForTimeout(300)
assert.equal(await activeCat(), '模考行测', `跨类别详情返回后类别应保持模考行测，实际：${await activeCat()}`)
assert.equal(await activeTab(), '数量关系', `跨类别详情返回后 tab 应保持数量关系，实际：${await activeTab()}`)

// 8) 跨类别：模考行测选 tab → 错题重刷 → 返回，类别与 tab 都保持
await page.locator('a', { hasText: '错题重刷' }).first().click()
await page.waitForTimeout(400)
await page.locator('a', { hasText: '返回错题库' }).first().click()
await page.waitForSelector('.module-tabs', { timeout: 15000 })
await page.waitForTimeout(300)
assert.equal(await activeCat(), '模考行测', `跨类别刷题返回后类别应保持模考行测，实际：${await activeCat()}`)
assert.equal(await activeTab(), '数量关系', `跨类别刷题返回后 tab 应保持数量关系，实际：${await activeTab()}`)

// 9) 跨类别刷新后仍恢复类别与 tab
await page.reload({ waitUntil: 'domcontentloaded' })
await page.waitForSelector('.module-tabs', { timeout: 15000 })
assert.equal(await activeCat(), '模考行测', `刷新后类别应保持模考行测，实际：${await activeCat()}`)
assert.equal(await activeTab(), '数量关系', `刷新后 tab 应保持数量关系，实际：${await activeTab()}`)

assert.deepEqual(errors, [], `不应有 JS 报错：${errors.join('; ')}`)
console.log('E2E 错题库模块 tab（含跨类别返回）：PASS')
await browser.close()

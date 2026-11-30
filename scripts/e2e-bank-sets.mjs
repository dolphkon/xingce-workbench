import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

await page.goto(BASE)
// 清空题库与套卷缓存，从零开始
await page.evaluate(() => {
  for (const k of ['bank', 'papers']) {
    localStorage.removeItem(`xingce-cache-v1-${k}`)
    localStorage.removeItem(`xingce-deleted-v1-${k}`)
  }
})
await page.goto(BASE + '#/question-bank')
await page.waitForSelector('.page-title', { timeout: 8000 })

const r = {}
// 空库 → 载入官方题库
await page.getByRole('button', { name: /载入官方题库/ }).first().click()
await page.waitForTimeout(1000)
page.once('dialog', async (d) => { await d.accept() })
await page.getByRole('button', { name: /确认入库/ }).click()
await page.waitForTimeout(2500)

// 1. 左右分栏存在
r.workbench = await page.locator('.qb-workbench').count()
r.sidebarVisible = await page.locator('.qb-sidebar').isVisible()
// 2. 套卷列表：130 题应聚合成 1 套
r.setCount = await page.locator('.qb-set-item').count()
r.setMeta = (await page.locator('.qb-set-item .qb-set-meta').first().textContent() || '').trim()
// 3. 右侧详情显示题目
r.detailTitle = (await page.locator('.qb-detail .pw-detail-title').textContent() || '').trim()
r.bankItems = await page.locator('.bank-item').count()
// 4. 右侧不再有「推送到错题」
r.pushToMistake = await page.getByRole('button', { name: /推送到错题/ }).count()
// 5. 左侧有「推送到前台」
r.pushToFront = await page.getByRole('button', { name: /推送到前台/ }).count()
// 5.5 题库管理页顶部按钮：同步官方题库 + 导入 JSON + 答案管理 + 智能组卷
r.bankHeaderButtons = (await page.locator('.header-actions .btn').allTextContents()).map((s) => s.trim())

// 6. 点击推送到前台 → 出现「已前台」标记 + papers 缓存写入
await page.getByRole('button', { name: /推送到前台/ }).first().click()
await page.waitForTimeout(800)
r.publishedChip = await page.locator('.qb-published').count()
r.papersCached = await page.evaluate(() => {
  const raw = localStorage.getItem('xingce-cache-v1-papers')
  if (!raw) return 0
  try { return JSON.parse(raw).length } catch { return -1 }
})
r.unpublishBtn = await page.getByRole('button', { name: /下架该题库/ }).count()

// 6.5 下架 → 状态还原（无「已前台」/ 按钮变回推送）、papers 清空、题库题目仍在
await page.getByRole('button', { name: /下架该题库/ }).first().click()
await page.waitForTimeout(800)
r.afterUnpublish = {
  publishedChip: await page.locator('.qb-published').count(),
  pushBtn: await page.getByRole('button', { name: /推送到前台/ }).count(),
  unpublishBtn: await page.getByRole('button', { name: /下架该题库/ }).count(),
  bankItems: await page.locator('.bank-item').count(),
  papersCached: await page.evaluate(() => {
    const raw = localStorage.getItem('xingce-cache-v1-papers')
    if (!raw) return 0
    try { return JSON.parse(raw).length } catch { return -1 }
  }),
}

// 6.6 重新推送，供后续「开始刷题」验证
await page.getByRole('button', { name: /推送到前台/ }).first().click()
await page.waitForTimeout(600)

// 6.7 题库列表首题 = 原题库第 1 题；底部应有「校对」「查看 JSON」
r.firstBankNo = (await page.locator('.bank-item .chip-no').first().textContent() || '').trim()
r.firstBankStem = (await page.locator('.bank-item-stem').first().textContent() || '').replace(/\s+/g, '').slice(0, 30)
r.proofreadBtn = await page.locator('.bank-item-actions').first().getByRole('button', { name: '校对' }).count()
r.viewJsonBtn = await page.locator('.bank-item-actions').first().getByRole('button', { name: '查看 JSON' }).count()
// 6.8 查看 JSON 弹窗可打开
await page.locator('.bank-item-actions').first().getByRole('button', { name: '查看 JSON' }).click()
await page.waitForTimeout(300)
r.jsonModal = await page.getByText('题目 JSON', { exact: true }).count()
r.jsonHasId = await page.locator('.bank-json-view').textContent().then((t) => /ob-q-20261129/.test(t || ''))
await page.locator('.modal-footer .btn').last().click()
await page.waitForTimeout(200)

// 6.9 打开校对页：不应有上传图片区 / 有序列表工具 / 「官方答案」来源
await page.locator('.bank-item-actions').first().getByRole('button', { name: '校对' }).click()
await page.waitForTimeout(300)
r.proofreadModal = await page.getByText('校对题库题目', { exact: true }).count()
r.uploadZoneInEdit = await page.locator('.modal .upload-zone').count()
r.orderedListTool = await page.locator('.modal .rte-tool[title="有序列表"]').count()
r.sourceHasOfficial = await page.locator('.modal input[data-field], .modal input').evaluateAll((els) => {
  const el = els.find((e) => e instanceof HTMLInputElement && (e.placeholder || '').includes('2024 国考真题'))
  return el ? /官方答案/.test(el.value) : false
})
await page.getByRole('button', { name: '取消' }).last().click()
await page.waitForTimeout(200)

// 7. 点击「开始刷题」→ 跳转到在线刷题并进入 runner
await page.getByRole('button', { name: /开始刷题/ }).click()
await page.waitForTimeout(1200)
r.urlAfterStart = page.url()
r.runnerVisible = await page.locator('.pe-topbar').count().catch(() => 0)
// 7.1 刷题首题顺序 = 题库首题（不再随机打乱）
r.firstRunnerNo = (await page.locator('.pe-q-no').first().textContent() || '').trim()
r.firstRunnerText = (await page.locator('.pe-q-text .stem-category-text').first().textContent() || '').replace(/\s+/g, '').slice(0, 30)

// 8. 退出刷题：点退出 → 确认 → 应回到在线刷题列表，不被 autoStart effect 拉回
await page.getByRole('button', { name: '退出练习' }).click()
await page.waitForTimeout(300)
r.exitDialog = await page.getByText('确认退出练习吗').count()
await page.getByRole('button', { name: '确认', exact: true }).click()
await page.waitForTimeout(1200)
r.runnerAfterExit = await page.locator('.pe-topbar').count()
r.dialogAfterExit = await page.getByText('确认退出练习吗').count()
r.listAfterExit = await page.locator('.op-set-list').count()
r.setCards = await page.locator('.op-set-card').count()
// 刷题列表页不应出现任何管理工具
r.managementButtonsOnList = await page.getByRole('button', { name: /智能组卷|答案管理|重命名|导出 JSON|删除试卷|添加题目/ }).count()
r.errors = errors

console.log(JSON.stringify(r, null, 2))

const ok = r.workbench === 1
  && r.sidebarVisible
  && r.setCount === 1
  && /130 题/.test(r.setMeta)
  && r.bankItems === 20
  && r.pushToMistake === 0
  && r.pushToFront === 1
  && r.publishedChip === 1
  && r.papersCached >= 1
  && r.unpublishBtn === 1
  && r.afterUnpublish.publishedChip === 0
  && r.afterUnpublish.pushBtn === 1
  && r.afterUnpublish.unpublishBtn === 0
  && r.afterUnpublish.bankItems === 20
  && r.afterUnpublish.papersCached === 0
  && /online-practice/.test(r.urlAfterStart)
  && r.runnerVisible >= 1
  && r.exitDialog === 1
  && r.runnerAfterExit === 0
  && r.dialogAfterExit === 0
  && r.listAfterExit === 1
  && r.setCards === 1
  && r.managementButtonsOnList === 0
  && r.bankHeaderButtons.length === 4
  && r.bankHeaderButtons.some((s) => /同步官方题库/.test(s))
  && r.bankHeaderButtons.some((s) => /导入题库 JSON/.test(s))
  && r.bankHeaderButtons.some((s) => /答案管理/.test(s))
  && r.bankHeaderButtons.some((s) => /智能组卷/.test(s))
  && /第 1 题/.test(r.firstBankNo)
  && r.proofreadBtn === 1
  && r.viewJsonBtn === 1
  && r.jsonModal === 1
  && r.jsonHasId
  && r.proofreadModal === 1
  && r.uploadZoneInEdit === 0
  && r.orderedListTool === 0
  && r.sourceHasOfficial === false
  && r.firstRunnerNo === '1.'
  && r.firstRunnerText === r.firstBankStem
  && r.errors.length === 0
await browser.close()
if (!ok) {
  console.error('E2E FAIL: 套卷分栏 / 推送到前台 / 进入刷题 验证未通过')
  process.exit(1)
}
console.log('E2E PASS: 套卷分栏 + 推送到前台 + 点击进入刷题验证通过')

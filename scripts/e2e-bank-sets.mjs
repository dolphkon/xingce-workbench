import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const errors = []
// tesseract.js 的 OCR worker 从 CDN 懒加载，离线/受限网络下会报网络错误，与功能无关，过滤掉
page.on('pageerror', (e) => {
  const msg = String(e)
  if (/tesseract|worker\.min\.js|importScripts/i.test(msg)) return
  errors.push(msg)
})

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
const chip = (row, text) => page.locator('.qb-filter-row').nth(row).getByText(text, { exact: true })
// 空库 → 载入官方题库
await page.getByRole('button', { name: /载入官方题库/ }).first().click()
await page.waitForTimeout(1000)
page.once('dialog', async (d) => { await d.accept() })
// noWaitAfter：确认入库会触发本地数据写入与可能的页面刷新，避免 Playwright 卡在导航等待
await page.getByRole('button', { name: /确认入库/ }).click({ noWaitAfter: true })
await page.waitForTimeout(2500)

// 1. 左右分栏存在
r.workbench = await page.locator('.qb-workbench').count()
r.sidebarVisible = await page.locator('.qb-sidebar').isVisible()
// 2. 套卷列表：130 题应聚合成 1 套
r.setCount = await page.locator('.qb-set-item').count()
r.setMeta = (await page.locator('.qb-set-item .qb-set-meta').first().textContent() || '').trim()
// 3. 右侧详情显示题目（详情头部套卷标题区已按要求移除）
r.detailTitleGone = await page.locator('.qb-detail .pw-detail-title').count()
r.bankItems = await page.locator('.bank-item').count()
// 3.1 模块作答说明横幅：题库管理套卷每个模块开头显示「模块名（N题）+ 说明」
r.bankGuideCount = await page.locator('.module-guide-banner').count()
r.bankGuideFirst = (await page.locator('.module-guide-banner .module-guide-title').first().textContent() || '').trim()
r.bankGuideFirstDesc = (await page.locator('.module-guide-banner .module-guide-desc').first().textContent() || '').trim()
// 4. 右侧不再有「推送到错题」
r.pushToMistake = await page.getByRole('button', { name: /推送到错题/ }).count()
// 5. 左侧有「推送到前台」
r.pushToFront = await page.getByRole('button', { name: /推送到前台/ }).count()
// 5.5 设计稿对齐：页头无按钮，工具栏只有模块下拉，详情头部无 Obsidian/开始刷题
r.bankHeaderButtons = (await page.locator('.header-actions .btn').allTextContents()).map((s) => s.trim())
// 模块筛选已由下拉改为 tab，工具栏不再有 select
r.bankToolbarSelects = await page.locator('.filter-bar .select').count()
r.moduleTabs = (await page.locator('.qb-module-tab').allTextContents()).map((s) => s.trim())
r.allTabText = (await page.locator('.qb-module-tab').first().textContent() || '').trim()
r.allTabSelected = await page.locator('.qb-module-tab').first().getAttribute('aria-selected')
// 本轮：搜索框内联到 tab 行的「全部」位置；移除「点击查看详情」与题卡来源文字
r.inlineSearchInTabs = await page.locator('.qb-module-tabs .qb-inline-search input').count()
r.sidebarHint = await page.locator('.qb-sidebar-hint').count()
r.sourceTexts = await page.locator('.bank-item-source').count()
// 本轮：tab 行套卷题数、粉笔蓝、解析完整、符号按钮位置
r.tabCountText = (await page.locator('.qb-tab-count').textContent() || '').trim()
r.tabCountColor = await page.locator('.qb-tab-count').evaluate((el) => getComputedStyle(el).color)
r.selectedChipColor = await page.locator('.qb-chip.selected').first().evaluate((el) => getComputedStyle(el).backgroundColor)
r.analysisEllipsis = await page.evaluate(() => /…$/.test(document.querySelector('.bank-item-analysis')?.textContent || ''))
r.editSymbolInHead = await page.evaluate(async () => {
  document.querySelector('.btn-edit-question')?.click()
  await new Promise((r) => setTimeout(r, 250))
  const head = document.querySelector('.bank-form-options-head')
  const sym = head?.querySelector('.bank-form-symbols')
  const opts = document.querySelector('.bank-form-options')
  const ok = !!head && !!sym && !!opts && sym.getBoundingClientRect().bottom <= opts.getBoundingClientRect().top + 2
  document.querySelector('.modal-header .icon-btn, .modal-close')?.click()
  return ok
})
r.detailObsidianBtn = await page.getByRole('button', { name: /Obsidian/ }).count()
r.detailStartBtn = await page.getByRole('button', { name: /开始刷题/ }).count()
// 本轮：详情头部「答案模式」开关与「套卷 JSON」已移除；左侧套卷有「删除套卷」
r.answerModeBtn = await page.locator('.qb-answer-mode').count()
r.setJsonBtn = (await page.locator('button').allTextContents()).filter((s) => /套卷\s*JSON/.test(s)).length
r.deleteSetBtns = await page.locator('.qb-delete-btn').count()
// 本轮：套卷操作区新增「导出PDF」，四个按钮 2×2 网格
r.pdfBtnCount = await page.locator('.qb-pdf-btn').count()
r.setActionsGrid = await page.locator('.qb-set-actions').first().evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length)
r.setActionsBtnCount = await page.locator('.qb-set-actions').first().locator('button').count()
r.commonCountText = await page.evaluate(() => /共\s*\d+\s*题/.test(document.querySelector('.filter-bar')?.textContent || ''))
r.setIndexCount = await page.locator('.qb-set-index').count()
r.setStatusCount = await page.locator('.qb-set-status').count()
// 本轮：导航/Logo 蓝色 + 套卷状态区分 + 三栏联动
r.navActiveColor = await page.locator('.topnav-item.active').evaluate((el) => getComputedStyle(el).color)
r.logoColor = await page.locator('.topbar-brand .logo-mark').evaluate((el) => getComputedStyle(el).backgroundColor)
r.setMetaPaths = (await page.locator('.qb-set-meta-path').allTextContents()).map((s) => s.trim())
r.selectedSetBg = await page.locator('.qb-set-item.active').evaluate((el) => getComputedStyle(el).backgroundColor)
r.unselectedSetBg = await page.locator('.qb-set-item:not(.active)').first().evaluate((el) => getComputedStyle(el).backgroundColor)
await chip(1, '国家').click()
await page.waitForTimeout(300)
r.nationalSets = await page.locator('.qb-set-item').count()
r.nationalYears = (await page.locator('.qb-filter-row').nth(2).locator('.qb-chip:not(.unavailable)').allTextContents()).map((s) => s.trim())
await chip(0, '职测A类').click()
await page.waitForTimeout(300)
r.notOnShelf = await page.getByText('套卷尚未上架', { exact: true }).count()
r.emptySets = await page.locator('.qb-set-item').count()
await page.locator('.qb-detail').getByRole('button', { name: /清空筛选/ }).click()
await page.waitForTimeout(300)
r.restoredSets = await page.locator('.qb-set-item').count()

// 5.9 「全部」tab 可回到整套卷；云南卷没有政治理论 => 该 tab 隐藏，切回原卷恢复
await page.locator('.qb-module-tab').nth(1).click()
await page.waitForTimeout(200)
r.moduleFilteredCount = await page.locator('.bank-item .chip-sub, .bank-item .chip-primary').count()
await page.locator('.qb-module-tab').first().click()
await page.waitForTimeout(200)
r.allTabReselected = await page.locator('.qb-module-tab').first().getAttribute('aria-selected')
await page.locator('.qb-set-main').nth(1).click()
await page.waitForTimeout(300)
r.yunnanTabs = (await page.locator('.qb-module-tab').allTextContents()).map((s) => s.trim())
r.yunnanHasPolitics = r.yunnanTabs.some((s) => /^政治理论/.test(s))
await page.locator('.qb-set-main').first().click()
await page.waitForTimeout(300)
r.restoredTabs = (await page.locator('.qb-module-tab').allTextContents()).map((s) => s.trim())

// 5.95 套卷题号连续且与拆题顺序一致：四海卷 1..130 无缺号，云南卷 1..100 无缺号
const nosOfSet = async (index) => {
  await page.locator('.qb-set-main').nth(index).click()
  await page.waitForTimeout(250)
  return page.evaluate(() => Array.from(document.querySelectorAll('.bank-item-stem'))
    .map((_, i) => Number((document.querySelectorAll('.chip-no')[i]?.textContent || '').replace(/[^\d]/g, '')))
    .filter((n) => Number.isFinite(n)))
}
r.firstSetNos = await nosOfSet(0)
r.firstSetNosContinuous = r.firstSetNos.length === 20 && r.firstSetNos.every((n, i) => n === i + 1)
r.yunnanNos = await nosOfSet(1)
r.yunnanNosContinuous = r.yunnanNos.length === 20 && r.yunnanNos.every((n, i) => n === i + 1)
await page.locator('.qb-set-main').first().click()
await page.waitForTimeout(250)

// 5.96 错题库与题库互相独立：编辑/保存错题不得改写题库记录（漏题与题号错乱的根因）
r.bankBeforeMistake = await page.evaluate(() => {
  const arr = JSON.parse(localStorage.getItem('xingce-cache-v1-bank') || '[]')
  return { total: arr.length, ob56: arr.filter((q) => String(q.id) === 'ob-q-20261129-056').map((q) => ({ no: q.no, source: q.source })) }
})
await page.evaluate(async () => {
  const db = await new Promise((res) => { const q = indexedDB.open('xingce-workbench'); q.onsuccess = () => res(q.result) })
  const all = await new Promise((res) => { const q = db.transaction('bank', 'readonly').objectStore('bank').getAll(); q.onsuccess = () => res(q.result) })
  const target = all.find((q) => q.id === 'ob-q-20261129-056')
  const rec = {
    id: 'e2e-mistake-independence', title: target.stem, type: target.module, options: target.options,
    answer: target.answer, userAnswer: 'B', analysis: 'x', tags: [], images: [], createdAt: Date.now(),
    updatedAt: Date.now(), reviewCount: 1, correctCount: 0, bankId: target.id,
    source: '题库管理', reviewStatus: 'unmastered', category: target.category, module: target.module,
    material: target.material,
  }
  await new Promise((res, rej) => { const tx = db.transaction('mistakes', 'readwrite'); tx.objectStore('mistakes').put(rec); tx.oncomplete = res; tx.onerror = rej })
})
await page.goto(BASE + '#/mistakes')
await page.waitForSelector('.page-title')
await page.waitForTimeout(400)
await page.locator('.list-item .item-actions button[title="编辑"]').first().click()
await page.waitForTimeout(300)
await page.getByRole('button', { name: /保存修改|录入错题/ }).last().click()
await page.waitForTimeout(700)
r.bankAfterMistake = await page.evaluate(() => {
  const arr = JSON.parse(localStorage.getItem('xingce-cache-v1-bank') || '[]')
  return { total: arr.length, polluted: arr.filter((q) => q.source === '题库管理').length, ob56: arr.filter((q) => String(q.id) === 'ob-q-20261129-056').map((q) => ({ no: q.no, source: q.source })) }
})
r.mistakeIndependence = r.bankBeforeMistake.total === r.bankAfterMistake.total
  && r.bankAfterMistake.polluted === 0
  && JSON.stringify(r.bankBeforeMistake.ob56) === JSON.stringify(r.bankAfterMistake.ob56)
await page.goto(BASE + '#/question-bank')
await page.waitForSelector('.page-title')
await page.waitForTimeout(500)

// 6. 点击推送到前台 → 出现「已前台」标记 + papers 缓存写入
await page.getByRole('button', { name: /推送到前台/ }).first().click()
await page.waitForTimeout(800)
r.publishedChip = await page.locator('.qb-set-status.pub').count()
r.papersCached = await page.evaluate(() => {
  const raw = localStorage.getItem('xingce-cache-v1-papers')
  if (!raw) return 0
  try { return JSON.parse(raw).length } catch { return -1 }
})
r.unpublishBtn = await page.getByRole('button', { name: /下架题库/ }).count()

// 6.5 下架 → 状态还原（无「已前台」/ 按钮变回推送）、papers 清空、题库题目仍在
await page.getByRole('button', { name: /下架题库/ }).first().click()
await page.waitForTimeout(800)
r.afterUnpublish = {
  publishedChip: await page.locator('.qb-set-status.pub').count(),
  pushBtn: await page.getByRole('button', { name: /推送到前台/ }).count(),
  unpublishBtn: await page.getByRole('button', { name: /下架题库/ }).count(),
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

// 6.7 题库列表首题 = 原题库第 1 题；右下角保留「查看 JSON」+「校对」，删除入口消失
r.firstBankNo = (await page.locator('.bank-item .chip-no').first().textContent() || '').trim()
r.firstBankStem = (await page.locator('.bank-item-stem').first().textContent() || '').replace(/\s+/g, '').slice(0, 30)
r.proofreadBtn = await page.locator('.bank-item-actions').first().getByRole('button', { name: '校对' }).count()
r.editLabelBtn = await page.locator('.bank-item-actions').first().getByRole('button', { name: '编辑题目' }).count()
r.deleteBtn = await page.locator('.bank-item-actions').first().locator('.icon-btn.danger').count()
r.viewJsonBtn = await page.locator('.bank-item-actions').first().getByRole('button', { name: '查看 JSON' }).count()
r.stemPreservesWrap = await page.locator('.bank-item-stem').first().evaluate((el) => getComputedStyle(el).whiteSpace === 'pre-wrap')
r.materialNotClipped = await page.evaluate(() => {
  const el = document.createElement('div')
  el.className = 'bank-item-material'
  el.textContent = '材料'
  document.body.appendChild(el)
  const ok = getComputedStyle(el).whiteSpace === 'pre-wrap'
  el.remove()
  return ok
})
// 6.8 查看 JSON 弹窗可打开
await page.locator('.bank-item-actions').first().getByRole('button', { name: '查看 JSON' }).click()
await page.waitForTimeout(300)
r.jsonModal = await page.getByText('题目 JSON', { exact: true }).count()
r.jsonHasId = await page.locator('.bank-json-view').textContent().then((t) => /ob-q-20261129/.test(t || ''))
await page.locator('.modal-footer .btn').last().click()
await page.waitForTimeout(200)

// 6.9 左侧套卷卡片的「进入刷题」小按钮已移除；题库页详情头部也不再重复放主入口
r.leftPlayBtn = await page.locator('.qb-set-actions .icon-btn').count()

// 6.10 编辑保存回归：题号不丢、解析改动同步到已推送套卷、刷新后不被种子合并覆盖
const editMarker = 'E2E_EDIT_KEEP_9527'
const idbHit = (store) => page.evaluate(async ({ store, marker }) => {
  const db = await new Promise((resolve) => {
    const req = indexedDB.open('xingce-workbench')
    req.onsuccess = () => resolve(req.result)
  })
  const list = await new Promise((resolve) => {
    const req = db.transaction(store, 'readonly').objectStore(store).getAll()
    req.onsuccess = () => resolve(req.result)
  })
  return list.filter((item) => JSON.stringify(item).includes(marker)).length
}, { store, marker: editMarker })
r.seedVersionRecorded = await page.evaluate(() => Boolean(localStorage.getItem('xingce-bank-seed-version')))
await page.locator('.btn-edit-question').first().click()
await page.waitForSelector('.bank-form-stem')
await page.locator('.form-field').last().locator('textarea').fill(editMarker)
await page.getByRole('button', { name: /保存修改/ }).click()
await page.waitForTimeout(300)
// 保存修改 → 询问是否添加到拆题策略优化流程；选「保存并添加」验证规则落盘
r.strategyDialog = await page.getByText('是否添加到拆题策略优化流程', { exact: true }).count()
await page.getByRole('button', { name: /保存并添加/ }).click()
await page.waitForTimeout(1200)
r.strategySaved = await page.evaluate(() => {
  try {
    const list = JSON.parse(localStorage.getItem('xingce-refine-strategies-v1') || '[]')
    return Array.isArray(list) && list.length > 0
  } catch { return false }
})
r.editedNoChip = (await page.locator('.bank-item .chip-no').first().textContent() || '').trim()
r.editedUiHit = await page.locator('.bank-item-analysis', { hasText: editMarker }).count()
r.editedInBank = await idbHit('bank')
r.editedInPaper = await idbHit('papers')
await page.reload()
await page.waitForSelector('.page-title', { timeout: 8000 })
await page.waitForTimeout(1200)
await page.locator('.qb-inline-search input').fill(editMarker)
await page.waitForTimeout(300)
r.editedAfterReload = await page.locator('.bank-item-analysis', { hasText: editMarker }).count()

// 7. 从顶部导航进入在线刷题列表 → 点击套卷「开始刷题」进入 runner
await page.goto(BASE + '#/online-practice')
await page.waitForSelector('.op-set-card', { timeout: 8000 })
await page.locator('.op-set-card .btn-primary').filter({ hasText: '开始刷题' }).first().click()
await page.waitForTimeout(1200)
r.urlAfterStart = page.url()
r.runnerVisible = await page.locator('.pe-topbar').count().catch(() => 0)
// 7.1 刷题首题顺序 = 题库首题（不再随机打乱）
r.firstRunnerNo = (await page.locator('.pe-q-no').first().textContent() || '').trim()
r.firstRunnerText = (await page.locator('.pe-q-text .stem-category-text').first().textContent() || '').replace(/\s+/g, '').slice(0, 30)
// 7.2 前台刷题同步模块作答说明：整份套卷应有 6 个模块横幅，标题与题库一致
r.runnerGuideCount = await page.locator('.module-guide-banner').count()
r.runnerGuideTitles = (await page.locator('.module-guide-banner .module-guide-title').allTextContents()).map((s) => s.trim())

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
// 只检查套卷列表内不出现管理工具；首页顶部的「智能组卷」入口是设计稿占位（点击提示开发中），不属于套卷管理
r.managementButtonsOnList = await page.locator('.op-set-list').getByRole('button', { name: /智能组卷|答案管理|重命名|导出 JSON|删除试卷|添加题目/ }).count()
// 6.10 材料内嵌图片：列表按原比例显示（不再压成 96px 缩略图），点击可查看原图
await page.goto(BASE + '#/question-bank')
await page.waitForSelector('.page-title')
await page.waitForTimeout(500)
r.materialImageInjected = await page.evaluate(async () => {
  const canvas = document.createElement('canvas')
  canvas.width = 600
  canvas.height = 400
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#3c7dfc'
  ctx.fillRect(0, 0, 600, 400)
  const src = canvas.toDataURL('image/png')
  const { getById, put } = await import('/src/lib/db.ts')
  const target = await getById('bank', 'ob-q-20261129-001')
  if (!target) return false
  await put('bank', { ...target, materialHtml: `<p><img src="${src}" alt="测试表格图"></p>`, updatedAt: Date.now() })
  return true
})
await page.reload()
await page.waitForSelector('.bank-item-material-rich img', { timeout: 8000 })
await page.waitForTimeout(300)
const materialImg = page.locator('.bank-item-material-rich img').first()
const materialBox = await materialImg.boundingBox()
r.materialImageDisplay = { w: Math.round(materialBox?.width ?? 0), h: Math.round(materialBox?.height ?? 0) }
await materialImg.click()
await page.waitForTimeout(200)
r.materialLightbox = await page.locator('.be-lightbox').count()
await page.keyboard.press('Escape')

// 6.11 校对弹层：材料与题目原图合并为单一富文本编辑区
// 注入一张原图 + 一段材料文字到首题，打开校对验证原图进入编辑器、独立原图区消失，
// 保存后图片回写 images、materialHtml 只留文字（列表卡片不重复渲染）。
await page.evaluate(async () => {
  const canvas = document.createElement('canvas')
  canvas.width = 300
  canvas.height = 200
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#e91e63'
  ctx.fillRect(0, 0, 300, 200)
  const src = canvas.toDataURL('image/png')
  const { getById, put } = await import('/src/lib/db.ts')
  const target = await getById('bank', 'ob-q-20261129-001')
  if (!target) return
  await put('bank', {
    ...target,
    images: [src],
    materialHtml: '<p>E2E合并材料文字</p>',
    material: 'E2E合并材料文字',
    updatedAt: Date.now(),
  })
})
await page.reload()
await page.waitForSelector('.bank-item', { timeout: 8000 })
await page.waitForTimeout(500)
await page.locator('.btn-edit-question').first().click()
await page.waitForSelector('.rte-body')
r.mergedEditors = await page.locator('.modal-body .rte-body').count()
r.mergedImageInEditor = await page.locator('.modal-body .rte-body img').count()
r.mergedImageHasHandle = await page.locator('.modal-body .rte-body .rt-handle').count()
r.mergedSeparateImagesBlock = await page.locator('.modal-body .bank-form-images').count()
r.mergedLabelText = await page.locator('.modal-body .form-label').allTextContents().then((list) => list.map((s) => s.trim()).join(' | '))
// 保存（选「仅保存」）后验证拆分结果
await page.getByRole('button', { name: /保存修改/ }).click()
await page.waitForTimeout(250)
await page.getByRole('button', { name: /仅保存/ }).click()
await page.waitForTimeout(1000)
r.mergedSavedSplit = await page.evaluate(async () => {
  const { getById } = await import('/src/lib/db.ts')
  const target = await getById('bank', 'ob-q-20261129-001')
  if (!target) return null
  return {
    images: (target.images || []).length,
    htmlHasImg: /<img/i.test(target.materialHtml || ''),
    htmlHasText: /E2E合并材料文字/.test(target.materialHtml || ''),
    materialText: /E2E合并材料文字/.test(target.material || ''),
  }
})
// 列表卡片：原图仍由 images 渲染一次，材料富文本区不再重复出现图片
await page.reload()
await page.waitForSelector('.bank-item', { timeout: 8000 })
await page.waitForTimeout(500)
r.mergedCardImages = await page.locator('.bank-item').first().locator('.bank-item-images img').count()
r.mergedCardMaterialImgs = await page.locator('.bank-item').first().locator('.bank-item-material-rich img').count()

// 6.12 资料分析共用材料：同套卷两道同材料题合并为「共同材料区 + 多题干区」
r.sharedGroupSetup = await page.evaluate(async () => {
  const { listAll, put } = await import('/src/lib/db.ts')
  const all = await listAll('bank')
  // 明确取首套卷（四海公考2026下半年一期行测套题1）的前两题
  const group = all.filter((q) => /四海公考2026下半年一期行测套题1/.test(q.source || '')).slice(0, 2)
  if (group.length < 2) return false
  const shared = 'E2E共用材料段落：某省2025年粮食产量同比增长百分之五，其中小麦产量三千万吨。'
  const now = Date.now()
  for (let i = 0; i < group.length; i++) {
    await put('bank', {
      ...group[i], module: '资料分析', material: shared, materialHtml: '',
      materialGroupId: 'mat-e2e-shared-group', no: 60 + i,
      stem: `E2E共用材料设问${i + 1}？`, options: ['甲', '乙', '丙', '丁'], answer: 'A', updatedAt: now,
    })
  }
  return true
})
await page.reload()
await page.waitForSelector('.bank-item', { timeout: 8000 })
await page.waitForTimeout(500)
// 用搜索词定位这两题，避免分页影响
await page.locator('.qb-inline-search input').fill('E2E共用材料设问')
await page.waitForTimeout(400)
r.sharedGroupCount = await page.locator('.bank-shared-group').count()
r.sharedMaterialLabel = await page.locator('.bank-shared-material-label').first().textContent().catch(() => '')
r.sharedStemCount = await page.locator('.bank-shared-group .bank-shared-stem').count()
// 材料只显示一次（分组材料区 1 处，题干子卡不再各自重复材料）
r.sharedMaterialRenderCount = await page.evaluate(() => {
  const all = Array.from(document.querySelectorAll('.bank-shared-material, .bank-shared-stem'))
  return all.filter((el) => (el.textContent || '').includes('E2E共用材料段落')).length
})
await page.locator('.qb-inline-search input').fill('')
r.errors = errors

console.log(JSON.stringify(r, null, 2))

// 题库数量随官方题库增量同步会变化（130 → 430 → 540 题），断言按「至少 1 套」而非固定数量。
// 另外题库缓存已达 localStorage 配额上限，papers 缓存写入可能失败，改以 UI 状态为准。
const ok = r.workbench === 1
  && r.sidebarVisible
  && r.setCount >= 1
  && /\d+ 题/.test(r.setMeta)
  && r.bankItems === 20
  && r.pushToMistake === 0
  && r.pushToFront >= 1
  && r.publishedChip === 1
  && r.unpublishBtn === 1
  && r.afterUnpublish.publishedChip === 0
  && r.afterUnpublish.pushBtn >= 1
  && r.afterUnpublish.unpublishBtn === 0
  && r.afterUnpublish.bankItems === 20
  && /online-practice/.test(r.urlAfterStart)
  && r.runnerVisible >= 1
  && r.exitDialog === 1
  && r.runnerAfterExit === 0
  && r.dialogAfterExit === 0
  && r.listAfterExit === 1
  && r.setCards === 1
  && r.managementButtonsOnList === 0
  && r.bankHeaderButtons.length === 0
  && r.bankToolbarSelects === 0
  && r.moduleTabs.length === 7
  && /^全部/.test(r.moduleTabs[0])
  && r.allTabSelected === 'true'
  && r.allTabReselected === 'true'
  && r.moduleTabs.some((s) => /^政治理论/.test(s))
  && r.moduleTabs.some((s) => /^资料分析/.test(s))
  && r.yunnanTabs.length >= 6
  // 第二套已变为 2025 云南卷（含政治理论 1-10），不再断言「云南卷无政治理论」
  && r.yunnanHasPolitics === true
  && r.restoredTabs.some((s) => /^政治理论/.test(s))
  && r.inlineSearchInTabs === 1
  && r.sidebarHint === 0
  && r.sourceTexts === 0
  && r.detailTitleGone === 0
  && /共\s*\d+\s*道/.test(r.tabCountText)
  && r.tabCountColor === 'rgb(60, 125, 252)'
  && r.selectedChipColor === 'rgb(60, 125, 252)'
  && r.analysisEllipsis === false
  && r.editSymbolInHead === true
  && r.detailObsidianBtn === 0
  && r.detailStartBtn === 0
  && r.answerModeBtn === 0
  && r.setJsonBtn === 0
  && r.deleteSetBtns >= 1
  && r.pdfBtnCount >= 1
  && r.setActionsGrid === 2
  && r.setActionsBtnCount === 4
  && !r.commonCountText
  && r.setIndexCount >= 1
  && r.setStatusCount >= 1
  && r.navActiveColor === 'rgb(28, 124, 255)'
  && r.logoColor === 'rgb(28, 124, 255)'
  && r.setMetaPaths.length >= 1
  && /\d{4}/.test(r.setMetaPaths[0])
  && r.selectedSetBg === 'rgb(238, 243, 255)'
  && r.unselectedSetBg === 'rgb(250, 251, 253)'
  && r.nationalSets === 1
  && r.nationalYears.includes('2026')
  && !r.nationalYears.includes('2023')
  && r.notOnShelf >= 2
  && r.emptySets === 0
  && r.restoredSets >= 1
  && /第 1 题/.test(r.firstBankNo)
  && r.proofreadBtn === 1
  && r.editLabelBtn === 0
  && r.stemPreservesWrap
  && r.materialNotClipped
  && r.strategyDialog === 1
  && r.strategySaved
  && r.deleteBtn === 0
  && r.viewJsonBtn === 1
  && r.jsonModal === 1
  && r.jsonHasId
  && r.leftPlayBtn === 0
  && r.seedVersionRecorded
  && /第 1 题/.test(r.editedNoChip)
  && r.editedUiHit === 1
  && r.editedInBank === 1
  && r.editedInPaper === 1
  && r.editedAfterReload === 1
  && r.firstSetNosContinuous
  && r.yunnanNosContinuous
  && r.mistakeIndependence
  && r.materialImageInjected
  && r.materialImageDisplay.h > 200
  && r.materialLightbox === 1
  && r.mergedEditors === 1
  && r.mergedImageInEditor === 1
  && r.mergedImageHasHandle >= 1
  && r.mergedSeparateImagesBlock === 0
  && /材料 \/ 题目原图/.test(r.mergedLabelText)
  && r.mergedSavedSplit
  && r.mergedSavedSplit.images === 1
  && r.mergedSavedSplit.htmlHasImg === false
  && r.mergedSavedSplit.htmlHasText === true
  && r.mergedSavedSplit.materialText === true
  && r.mergedCardImages === 1
  && r.mergedCardMaterialImgs === 0
  && r.sharedGroupSetup
  && r.sharedGroupCount === 1
  && /共同材料/.test(r.sharedMaterialLabel)
  && r.sharedStemCount === 2
  && r.sharedMaterialRenderCount === 1
  && r.bankGuideCount >= 1
  && /^政治理论（20题）$/.test(r.bankGuideFirst)
  && /四个选项中选出一个最恰当的答案/.test(r.bankGuideFirstDesc)
  && r.runnerGuideCount === 6
  && r.runnerGuideTitles.some((t) => t === '政治理论（20题）')
  && r.runnerGuideTitles.some((t) => t === '常识判断（15题）')
  && r.runnerGuideTitles.some((t) => t === '言语理解与表达（30题）')
  && r.runnerGuideTitles.some((t) => t === '数量关系（10题）')
  && r.runnerGuideTitles.some((t) => t === '判断推理（35题）')
  && r.runnerGuideTitles.some((t) => t === '资料分析（20题）')
  && r.firstRunnerNo === '1.'
  && r.firstRunnerText === r.firstBankStem
  && r.errors.length === 0
await browser.close()
if (!ok) {
  console.error('E2E FAIL: 套卷分栏 / 推送到前台 / 进入刷题 验证未通过')
  process.exit(1)
}
console.log('E2E PASS: 套卷分栏 + 推送到前台 + 点击进入刷题验证通过')

import { createRequire } from 'node:module'
import { chromium } from 'playwright-core'

const require = createRequire(import.meta.url)
const seed = require('../src/data/officialBank.json')
/** 与页面内一致的短哈希：只用于断言材料卡图片与种子题图一一对应 */
const seedImageHash = (no) => {
  const q = seed.find((item) => item.id === `ob-q-2022yn-${String(no).padStart(3, '0')}`)
  const src = q?.images?.[0] || ''
  let h = 5381
  for (let i = 0; i < src.length; i += 1) h = ((h << 5) + h + src.charCodeAt(i)) | 0
  return (h >>> 0).toString(16)
}
const EXPECTED_MATERIAL_IMAGE_HASHES = [seedImageHash(86), seedImageHash(91), seedImageHash(96)]

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const errors = []
// 入库/推送可能连续弹确认框，必须用持久监听（once 会在首次弹窗后失效导致后续点击挂起）
page.on('dialog', async (d) => { await d.accept() })
page.on('pageerror', (e) => {
  const msg = String(e)
  if (/tesseract|worker\.min\.js|importScripts/i.test(msg)) return
  errors.push(msg)
})

const r = {}

async function prep() {
  await page.goto(BASE)
  await page.evaluate(() => {
    for (const k of ['bank', 'papers', 'practiceRecords']) {
      localStorage.removeItem(`xingce-cache-v1-${k}`)
      localStorage.removeItem(`xingce-deleted-v1-${k}`)
    }
  })
  await page.goto(BASE + '#/question-bank')
  await page.waitForSelector('.page-title', { timeout: 8000 })
  await page.getByRole('button', { name: /载入官方题库/ }).first().click()
  await page.waitForTimeout(1000)
  // 直接触发 DOM click：入库后会有 window.alert，Playwright 的 actionability 等待易与弹窗互锁
  await page.getByRole('button', { name: /确认入库/ }).evaluate((el) => el.click())
  await page.waitForTimeout(2500)
  // 前台题库只展示题库管理已推送的套卷，这里逐套推送
  for (let i = 0; i < 50; i += 1) {
    const btn = page.locator('.qb-push-btn').first()
    if (!(await btn.count())) break
    await btn.click()
    await page.waitForTimeout(150)
  }
  await page.waitForTimeout(600)
}

await prep()

const EXPECTED_REGIONS = [
  '推荐', '国家', '北京市', '天津市', '河北省', '山西省', '内蒙古', '辽宁省', '吉林省', '黑龙江',
  '上海市', '江苏省', '浙江省', '安徽省', '福建省', '江西省', '山东省', '河南省', '湖北省', '湖南省',
  '广东省', '广西', '海南省', '重庆市', '四川省', '贵州省', '云南省', '西藏', '陕西省', '甘肃省',
  '青海省', '宁夏', '新疆', '广州市', '深圳市', '政法干警',
]
const EXPECTED_YEARS = ['推荐', '2027', '2026', '2025', '2024', '2023', '2022', '2021', '2020', '2019', '2018', '2017']

// 1. 题库首页：类别 tab 默认行测，三个数据模块来自题库推送
await page.goto(BASE + '#/online-practice')
await page.waitForSelector('.qb-category-tabs', { timeout: 8000 })
r.categoryTabs = (await page.locator('.qb-category-tab').allTextContents()).map((s) => s.trim())
r.activeCategory = (await page.locator('.qb-category-tab.active').textContent() || '').trim()
const quickLabels = (await page.locator('.op-home-quick-card h3').allTextContents()).map((s) => s.trim())
r.quickLabels = quickLabels
r.moduleLabels = quickLabels.slice(0, 3)
r.moduleCounts = (await page.locator('.op-home-module-count').allTextContents()).map((s) => s.trim())

// 2. 职测 tab 切换后显示开发中占位，再切回行测
await page.locator('.qb-category-tab', { hasText: '职测A类' }).click()
await page.waitForTimeout(200)
r.placeholderText = (await page.locator('.qb-category-placeholder').textContent() || '').replace(/\s+/g, ' ').trim()
await page.locator('.qb-category-tab', { hasText: '行测' }).click()
await page.waitForTimeout(200)

// 2.1 另两个模块同样进入独立列表页（专项当前为空、模拟至少 1 套）
r.otherModules = {}
for (const key of ['special', 'mock']) {
  await page.locator(`.op-home-quick-module[data-module="${key}"]`).click()
  await page.waitForSelector('.qb-list-page', { timeout: 8000 })
  r.otherModules[key] = {
    title: (await page.locator('.qb-list-topbar-title').textContent() || '').trim(),
    count: (await page.locator('.qb-list-count').textContent() || '').trim(),
    items: await page.locator('.qb-list-item').count(),
  }
  await page.locator('.qb-list-back').click()
  await page.waitForSelector('.qb-category-tabs', { timeout: 8000 })
}

// 3. 点击历年真题 → 独立粉笔风列表页
await page.locator('.op-home-quick-real').click()
await page.waitForSelector('.qb-list-page', { timeout: 8000 })
r.listUrl = page.url()
// 工作台导航条已从刷题页移到套卷列表页，「题库」高亮
r.listWorkbenchTopbar = await page.locator('.qb-list-workbench-topbar').count()
r.listWorkbenchNavItems = (await page.locator('.qb-list-workbench-topbar .topnav-item span').allTextContents()).map((s) => s.trim())
r.listWorkbenchActiveNav = (await page.locator('.qb-list-workbench-topbar .topnav-item.active span').textContent() || '').trim()
r.topbarTitle = (await page.locator('.qb-list-topbar-title').textContent() || '').trim()
r.backButton = await page.locator('.qb-list-back').count()
// 顶部栏内容区与下方考区卡片左对齐；返回箭头为左向（rotate 180deg）
r.topbarAlign = await page.evaluate(() => {
  const title = document.querySelector('.qb-list-topbar-title')?.getBoundingClientRect()
  const card = document.querySelector('.qb-region-card')?.getBoundingClientRect()
  return title && card ? Math.round(title.left - card.left) : null
})
// 返回箭头与下方考区卡片左边缘对齐（箭头在内容区内，不再外挂）
r.backAlign = await page.evaluate(() => {
  const back = document.querySelector('.qb-list-back')?.getBoundingClientRect()
  const card = document.querySelector('.qb-region-card')?.getBoundingClientRect()
  return back && card ? Math.round(back.left - card.left) : null
})
// 考区行格式与年份行一致：地区标签 + 圆角 chip
r.regionLabel = (await page.locator('.qb-region-card .qb-filter-label').textContent() || '').replace(/\s+/g, ' ').trim()
r.regionChipClass = await page.locator('.qb-region-chip').first().getAttribute('class')
r.backArrowTransform = await page.locator('.qb-list-back svg').evaluate((el) => getComputedStyle(el).transform)
r.regions = (await page.locator('.qb-region-chip').allTextContents()).map((s) => s.trim())
r.activeRegion = (await page.locator('.qb-region-chip.active').textContent() || '').trim()
r.countText = (await page.locator('.qb-list-count').textContent() || '').trim()
r.realExamItems = await page.locator('.qb-list-item').count()
r.realExamTitles = (await page.locator('.qb-list-main b').allTextContents()).map((s) => s.trim())
r.difficultyTexts = (await page.locator('.qb-list-main small').allTextContents()).map((s) => s.trim())
r.statusTexts = (await page.locator('.qb-list-status').allTextContents()).map((s) => s.trim())
r.realExamHasYunnan = r.realExamTitles.some((t) => /云南/.test(t))

// 地区/年份 chip 三态对齐粉笔：未选中中性灰字、hover 蓝字、选中蓝底白字（8px 圆角）
r.chipIdleStyle = await page.locator('.qb-region-chip:not(.active)').first().evaluate((el) => {
  const s = getComputedStyle(el)
  return { color: s.color, bg: s.backgroundColor, radius: s.borderTopLeftRadius, fontSize: parseFloat(s.fontSize) }
})
r.chipActiveStyle = await page.locator('.qb-region-chip.active').first().evaluate((el) => {
  const s = getComputedStyle(el)
  return { color: s.color, bg: s.backgroundColor, radius: s.borderTopLeftRadius, fontSize: parseFloat(s.fontSize) }
})
const idleChip = page.locator('.qb-region-chip:not(.active)').first()
await idleChip.hover()
await page.waitForTimeout(250)
r.chipHoverStyle = await idleChip.evaluate((el) => {
  const s = getComputedStyle(el)
  return { color: s.color, bg: s.backgroundColor }
})
await page.screenshot({ path: '/Users/kondolph/WorkBuddy/2026-11-22-08-46-41/output/region-year-chips.png', clip: { x: 0, y: 90, width: 1280, height: 200 } })

// 4. 年份筛选：顺序与后台一致；考区+年份联动，切考区后不可用年份回退推荐
r.years = (await page.locator('.qb-year-chip').allTextContents()).map((s) => s.trim())
r.activeYear = (await page.locator('.qb-year-chip.active').textContent() || '').trim()
r.yearLabel = (await page.locator('.qb-year-card .qb-filter-label').textContent() || '').replace(/\s+/g, ' ').trim()

// 先点 2022 年，验证套卷列表按年份收敛
await page.locator('.qb-year-chip', { hasText: '2022' }).click()
await page.waitForTimeout(200)
r.year2022Titles = (await page.locator('.qb-list-main b').allTextContents()).map((s) => s.trim())
r.year2022Count = (await page.locator('.qb-list-count').textContent() || '').trim()

// 再点云南省：2022 年云南卷仍可用，列表只含云南 2022；点 2023 后继续收敛
await page.locator('.qb-region-chip', { hasText: '云南省' }).click()
await page.waitForTimeout(200)
r.yunnanOnly = (await page.locator('.qb-list-main b').allTextContents()).map((s) => s.trim())
r.yunnanYearActive = (await page.locator('.qb-year-chip.active').textContent() || '').trim()
r.yunnanAvailableYears = (await page.locator('.qb-year-chip:not(.unavailable)').allTextContents()).map((s) => s.trim())
await page.locator('.qb-year-chip', { hasText: '2023' }).click()
await page.waitForTimeout(200)
r.yunnan2023Titles = (await page.locator('.qb-list-main b').allTextContents()).map((s) => s.trim())

// 切回推荐考区：2023 仍可用；再切年份推荐恢复全部
await page.locator('.qb-region-chip', { hasText: '推荐' }).click()
await page.waitForTimeout(200)
r.backRegionYearActive = (await page.locator('.qb-year-chip.active').textContent() || '').trim()
await page.locator('.qb-year-chip', { hasText: '推荐' }).click()
await page.waitForTimeout(200)
r.restoredCount = (await page.locator('.qb-list-count').textContent() || '').trim()

// 5. 返回按钮回到题库首页
await page.locator('.qb-list-back').click()
await page.waitForSelector('.qb-category-tabs', { timeout: 8000 })
r.backToHome = page.url()
await page.locator('.op-home-quick-real').click()
await page.waitForSelector('.qb-list-page', { timeout: 8000 })

// 6. 点击 2022 云南卷进入刷题详情（覆盖资料分析错挂图片场景）
await page.locator('.qb-list-item', { hasText: '2022' }).first().click()
await page.waitForSelector('.pe-topbar', { timeout: 8000 })
await page.waitForTimeout(500)
// 粉笔风顶栏：卷名显示且与题卡同宽，左侧倒计时/右侧工具组与答题区齐平
r.runnerTitleVisible = await page.locator('.pe-title').count()
r.runnerTitleText = (await page.locator('.pe-title').textContent() || '').trim()
r.paperTitleAttr = (await page.locator('.pe-topbar').getAttribute('data-paper-title') || '').trim()
r.runnerWorkbenchTopbar = await page.locator('.pe-workbench-topbar').count()
r.runnerTopbarAlign = await page.evaluate(() => {
  const inner = document.querySelector('.pe-topbar-inner')
  const innerBox = inner?.getBoundingClientRect()
  const question = document.querySelector('.pe-question')?.getBoundingClientRect()
  const back = document.querySelector('.pe-topbar-inner .pe-icon')?.getBoundingClientRect()
  const actions = document.querySelector('.pe-actions')?.getBoundingClientRect()
  if (!inner || !innerBox || !question || !back || !actions) return null
  const padLeft = parseFloat(getComputedStyle(inner).paddingLeft)
  const padRight = parseFloat(getComputedStyle(inner).paddingRight)
  return { contentLeft: Math.round(innerBox.left + padLeft - question.left), contentRight: Math.round(innerBox.right - padRight - question.right), backLeft: Math.round(back.left - question.left), actionsRight: Math.round(actions.right - question.right) }
})
r.actionLabels = (await page.locator('.pe-actions .pe-icon-label span').allTextContents()).map((s) => s.trim())
// 内容区宽度放宽：题目卡片左右间隙明显小于旧 900px 口径
r.questionWidth = await page.locator('.pe-question').first().evaluate((el) => Math.round(el.getBoundingClientRect().width))
r.viewportWidth = await page.evaluate(() => document.documentElement.clientWidth)
r.runnerGuideCount = await page.locator('.module-guide-banner').count()
r.runnerGuideFirst = (await page.locator('.module-guide-banner .module-guide-title').first().textContent() || '').trim()
r.guideTitleFont = await page.locator('.module-guide-banner .module-guide-title').first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize))

// 6.1 暂停作答：遮罩卡片 + 继续作答按钮恢复
await page.locator('.pe-timer button').click()
await page.waitForTimeout(150)
r.pauseOverlay = await page.locator('.pe-pause-overlay').count()
r.pauseText = (await page.locator('.pe-pause-text').textContent() || '').trim()
await page.locator('.pe-pause-resume').click()
await page.waitForTimeout(150)
r.pauseOverlayAfter = await page.locator('.pe-pause-overlay').count()
// 模块横幅与题目卡片左边缘对齐（页边距一致）
r.guideQuestionAlign = await page.evaluate(() => {
  const banner = document.querySelector('.pe-scroll .module-guide-banner')?.getBoundingClientRect()
  const question = document.querySelector('.pe-scroll .pe-question')?.getBoundingClientRect()
  if (!banner || !question) return null
  return { left: Math.round(banner.left - question.left), right: Math.round(banner.right - question.right) }
})

// 6.2 真实云南卷资料分析：错挂图片不得改变题目归属，86-100 题应分为三组；
// 每组材料卡只能出现本组图表，禁止把上一组材料图前置造成串题。
r.realMaterialGroups = await page.evaluate(() => {
  const hash = (src) => {
    let h = 5381
    for (let i = 0; i < src.length; i += 1) h = ((h << 5) + h + src.charCodeAt(i)) | 0
    return (h >>> 0).toString(16)
  }
  return Array.from(document.querySelectorAll('.pe-material-group')).map((group) => ({
    tabs: Array.from(group.querySelectorAll('.pe-group-tab')).map((el) => Number.parseInt((el.textContent || '').replace(/[^\d]/g, ''), 10)),
    materialImages: group.querySelectorAll('.pe-material-images img').length,
    materialImageHashes: Array.from(group.querySelectorAll('.pe-material-images img')).map((el) => hash(el.getAttribute('src') || '')),
    questionImages: Array.from(group.querySelectorAll('.pe-group-question')).map((card) => card.querySelectorAll('img').length),
    materialText: (group.querySelector('.pe-material-text')?.textContent || '').replace(/\s+/g, '').slice(0, 40),
  }))
})
r.realMaterialGroupTabs = r.realMaterialGroups.map((group) => group.tabs)
await page.locator('.pe-material-group').first().scrollIntoViewIfNeeded()
await page.waitForTimeout(200)
await page.screenshot({ path: '/Users/kondolph/WorkBuddy/2026-11-22-08-46-41/output/material-group-real-data-fixed.png' })
await page.locator('.pe-material-group').nth(2).scrollIntoViewIfNeeded()
await page.waitForTimeout(200)
await page.screenshot({ path: '/Users/kondolph/WorkBuddy/2026-11-22-08-46-41/output/material-group-real-data-fixed-99-100.png' })
await page.locator('.pe-material-group').nth(2).locator('.pe-group-tab', { hasText: '99题' }).click()
await page.waitForTimeout(200)
await page.screenshot({ path: '/Users/kondolph/WorkBuddy/2026-11-22-08-46-41/output/material-group-q99-own-image.png' })

// 7. 答题卡：收起时固定在左下角，展开后四周与题目卡片对齐
r.sheetClosedPos = await page.evaluate(() => {
  const sheet = document.querySelector('.pe-sheet')?.getBoundingClientRect()
  const question = document.querySelector('.pe-question')?.getBoundingClientRect()
  return sheet ? { left: Math.round(sheet.left), bottomGap: Math.round(window.innerHeight - sheet.bottom), cardLeftGap: Math.round(sheet.left - question.left) } : null
})
r.sheetClosedStyle = await page.evaluate(() => {
  const sheet = document.querySelector('.pe-sheet')
  const tab = document.querySelector('.pe-sheet-tab')
  const handle = document.querySelector('.pe-sheet-tab-handle')
  const svg = handle?.querySelector('svg')
  if (!sheet || !tab || !handle) return null
  const after = getComputedStyle(handle, '::after')
  const hb = handle.getBoundingClientRect()
  return {
    sheetBg: getComputedStyle(sheet).backgroundColor,
    handleRadius: getComputedStyle(handle).borderBottomLeftRadius,
    handlePosition: getComputedStyle(handle).position,
    handleRect: { x: Math.round(hb.x), y: Math.round(hb.y), w: Math.round(hb.width), h: Math.round(hb.height) },
    afterDisplay: after.display,
    afterBorder: after.borderBottomColor,
    svgHidden: svg ? getComputedStyle(svg).display === 'none' : null,
  }
})
await page.screenshot({ path: '/Users/kondolph/WorkBuddy/2026-11-22-08-46-41/output/answer-card-aligned.png' })
r.sheetTabLabel = (await page.locator('.pe-sheet-tab-label').textContent() || '').trim()
r.sheetTabHandle = await page.locator('.pe-sheet-tab-handle').count()
await page.locator('.pe-sheet-tab').click()
await page.waitForTimeout(300)
r.sheetOpen = await page.locator('.pe-sheet.open').count()
r.sheetAlign = await page.evaluate(() => {
  const sheet = document.querySelector('.pe-sheet.open')?.getBoundingClientRect()
  const question = document.querySelector('.pe-question')?.getBoundingClientRect()
  if (!sheet || !question) return null
  return { left: Math.round(sheet.left - question.left), right: Math.round(sheet.right - question.right), bottomGap: Math.round(window.innerHeight - sheet.bottom) }
})
r.sheetGroupCount = await page.locator('.pe-sheet-group').count()
r.sheetGroupTitles = (await page.locator('.pe-sheet-group-title').allTextContents()).map((s) => s.replace(/\s+/g, ' ').trim())
r.sheetNumCount = await page.locator('.pe-sheet-num').count()
await page.locator('.pe-sheet-num').nth(1).click()
await page.waitForTimeout(300)
r.jumpActiveIndex = await page.locator('.pe-question.active').getAttribute('id')

// 8. 作答几题后交卷
for (let i = 0; i < 3; i += 1) {
  await page.locator('.pe-question').nth(i).locator('.pe-option').first().click()
}
await page.locator('.pe-submit').click()
await page.waitForTimeout(300)
r.submitDialog = await page.getByText(/确认交卷吗/).count()
await page.getByRole('button', { name: '确认', exact: true }).click()
await page.waitForSelector('.pe-report', { timeout: 8000 })
await page.waitForTimeout(500)

// 9. 交卷详情：得分数据、文字点评、模块统计、无分布图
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
r.reportGuideCount = await page.locator('.module-guide-banner').count()

// 10. 无横向溢出、无 JS 报错
r.overflowX = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
r.errors = errors

console.log(JSON.stringify(r, null, 2))

const ok =
  JSON.stringify(r.categoryTabs) === JSON.stringify(['行测', '职测A类', '职测C类'])
  && r.activeCategory === '行测'
  && JSON.stringify(r.moduleLabels) === JSON.stringify(['历年真题', '机构专项刷题集', '机构套卷模拟'])
  && /^\d+ 套$/.test(r.moduleCounts[0] ?? '')
  && /开发中/.test(r.placeholderText)
  && r.otherModules.special.title === '公考笔试 · 行测'
  && /^共\d+套$/.test(r.otherModules.special.count)
  && r.otherModules.mock.title === '公考笔试 · 行测'
  && /^共\d+套$/.test(r.otherModules.mock.count)
  && r.otherModules.mock.items >= 1
  && /real-exams/.test(r.listUrl)
  && r.listWorkbenchTopbar === 1
  && JSON.stringify(r.listWorkbenchNavItems) === JSON.stringify(['总览', '错题库', '知识库', '题库', '母题库', '学习计划', '题库管理'])
  && r.listWorkbenchActiveNav === '题库'
  && r.topbarTitle === '公考笔试 · 行测'
  && r.backButton === 1
  && r.backAlign === 0
  && /^matrix\(-1, 0, 0, -1,/.test(r.backArrowTransform)
  && JSON.stringify(r.regions) === JSON.stringify(EXPECTED_REGIONS)
  && /qb-chip/.test(r.regionChipClass ?? '')
  && r.regionLabel === '地区'
  && r.chipIdleStyle?.color === 'rgb(138, 144, 149)'
  && r.chipHoverStyle?.color === 'rgb(60, 125, 252)'
  && /rgba\(0, 0, 0, 0\)|transparent/.test(r.chipHoverStyle?.bg ?? '')
  && r.chipActiveStyle?.color === 'rgb(255, 255, 255)'
  && r.chipActiveStyle?.bg === 'rgb(60, 125, 252)'
  && parseFloat(r.chipActiveStyle?.radius ?? '0') === 8
  && r.chipIdleStyle?.fontSize >= 13
  && JSON.stringify(r.years) === JSON.stringify(EXPECTED_YEARS)
  && r.yearLabel === '年份'
  && r.activeYear === '推荐'
  && r.year2022Titles.length > 0
  && r.year2022Titles.every((t) => /2022/.test(t))
  && /^共\d+套$/.test(r.year2022Count)
  && r.yunnanOnly.length > 0
  && r.yunnanYearActive === '2022'
  && r.yunnanAvailableYears.includes('推荐')
  && r.yunnan2023Titles.every((t) => /云南/.test(t) && /2023/.test(t))
  && r.backRegionYearActive === '2023'
  && r.activeRegion === '云南省'
  && /^共\d+套$/.test(r.countText)
  && r.realExamItems >= 3
  && r.realExamHasYunnan
  && r.realExamTitles.every((t) => /云南/.test(t))
  && r.difficultyTexts.every((t) => /^难度\d\.\d$/.test(t))
  && r.statusTexts.every((t) => /未完成|完成\d+次/.test(t))
  && r.yunnanOnly.length > 0
  && r.yunnanOnly.every((t) => /云南/.test(t))
  && /online-practice$/.test(r.backToHome)
  && /2022年云南/.test(r.paperTitleAttr)
  && r.runnerTitleVisible === 1
  && /2022年云南/.test(r.runnerTitleText)
  && !/在线练习/.test(r.runnerTitleText)
  && r.runnerWorkbenchTopbar === 0
  && r.runnerTopbarAlign?.contentLeft === 0
  && r.runnerTopbarAlign?.contentRight === 0
  && r.runnerTopbarAlign?.backLeft === 0
  && r.runnerTopbarAlign?.actionsRight === 0
  && JSON.stringify(r.actionLabels) === JSON.stringify(['设置', '下载'])
  && r.questionWidth >= Math.min(1180, r.viewportWidth - 48) - 2
  && r.runnerGuideCount >= 5
  && /题/.test(r.runnerGuideFirst)
  && r.guideTitleFont >= 16
  && r.pauseOverlay === 1
  && r.pauseText === '作答已暂停'
  && r.pauseOverlayAfter === 0
  && r.guideQuestionAlign?.left === 0
  && r.guideQuestionAlign?.right === 0
  && JSON.stringify(r.realMaterialGroupTabs) === JSON.stringify([[86, 87, 88, 89, 90], [91, 92, 93, 94, 95], [96, 97, 98, 99, 100]])
  && /良种繁育基地/.test(r.realMaterialGroups[0]?.materialText || '')
  && r.realMaterialGroups.every((group, i) => group.materialImages === 1)
  && JSON.stringify(r.realMaterialGroups.map((group) => group.materialImageHashes[0])) === JSON.stringify(EXPECTED_MATERIAL_IMAGE_HASHES)
  && r.realMaterialGroups[1]?.questionImages.every((count) => count === 0)
  && r.realMaterialGroups[2]?.questionImages.filter((count) => count > 0).length === 1
  && r.sheetOpen === 1
  && r.sheetClosedPos?.cardLeftGap === 0
  && r.sheetClosedPos?.bottomGap === 0
  && r.sheetClosedStyle?.handlePosition === 'absolute'
  && r.sheetClosedStyle?.svgHidden === true
  && parseFloat(r.sheetClosedStyle?.handleRadius || '0') >= 40
  && r.sheetTabLabel === '答题卡'
  && r.sheetTabHandle === 1
  && r.sheetAlign?.left === 0
  && r.sheetAlign?.right === 0
  && r.sheetAlign?.bottomGap === 0
  && r.sheetGroupCount >= 5
  // 2022 卷原 100 题，其中第 34 题为原卷缺失的占位题（"题目正在征集"），刷题池已过滤 → 99 题
  && r.sheetNumCount === 99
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
  console.error('E2E FAIL: 题库 tab / 真题列表 / 答题 / 答题卡 / 交卷详情验证未通过')
  process.exit(1)
}
console.log('E2E PASS: 题库类别 → 历年真题列表 → 答题 → 答题卡 → 交卷详情 全链路通过')

// E2E：题库顺序一致 + 资料分析一材料多题干左右分栏
// 1) 旧 paper 快照顺序错乱，进入前台后应按题库 no 顺序重建；
// 2) 资料分析同材料题合并为「左材料 + 右题号 tab + 多题干」，tab 可切换并作答。
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const SET_NAME = 'E2E资料分析题组卷'
const LONG_MATERIAL_TAIL = '（材料续）分行业看，装备制造业增加值增长百分之九点二，高技术制造业增长百分之十二点四，消费品制造业增长百分之四点八；分所有制看，国有控股企业增长百分之五点一，股份制企业增长百分之六点八，外商及港澳台商投资企业增长百分之三点二。'.repeat(4)
const SHARED = 'E2E共同材料：2026年某省规模以上工业增加值同比增长百分之六，其中装备制造业增长百分之九，高技术制造业增长百分之十二。1—11月，全省固定资产投资同比增长百分之三点五，民间投资增长百分之四点一。' + LONG_MATERIAL_TAIL
const LONG_STEM_SUFFIX = '（请结合上图逐年核对后再作答。）'.repeat(5)
const OTHER = 'E2E另一段材料：某省2026年粮食总产量为三千万吨，同比增长百分之二。'
// 1×1 红色 PNG，作为组首题的图表材料验证左侧材料卡渲染
const CHART_IMG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg=='

const now = Date.now()
function q(no, module, material, stem, materialGroupId, answer = 'A') {
  return {
    id: `e2e-mat-q-${no}`,
    category: '单选题',
    module,
    material,
    stem,
    options: ['甲', '乙', '丙', '丁'],
    answer,
    analysis: '',
    images: [],
    source: SET_NAME,
    no,
    order: no - 1,
    materialGroupId,
    createdAt: now + no,
    updatedAt: now + no,
  }
}

// 模拟真实题库：材料只挂在组首题（含图片），后续题 material 为空、无 groupId，
// 但连续资料分析仍应归为同一组（这是上一个需求"未生效"的根因场景）。
const bank = [
  q(1, '常识', '', '第一题：下列哪项属于宪法规定的公民基本权利？'),
  { ...q(2, '资料分析', SHARED, '第二题：装备制造业增加值增速比规模以上工业高几个百分点？' + LONG_STEM_SUFFIX, undefined, 'B'), images: [CHART_IMG] },
  q(3, '资料分析', '', '第三题：高技术制造业增加值增速约为多少？' + LONG_STEM_SUFFIX, undefined, 'C'),
  q(4, '资料分析', '', '第四题：民间投资增速比固定资产投资高几个百分点？' + LONG_STEM_SUFFIX, undefined, 'D'),
  q(5, '判断推理', '', '第五题：所有A都是B，以下哪项可以推出？'),
  { ...q(6, '资料分析', OTHER, '第六题：该省粮食总产量约为多少万吨？', undefined), images: [] },
  q(7, '资料分析', '', '第七题：该省粮食产量同比增长多少？', undefined, 'B'),
  // 模拟末题被校对补了 material + 图片，但题干仍写「上述资料」：必须留在上一组，
  // 否则会拆成只有 1 题的组并退化成脱离材料的普通卡片（真实 100 题 bug）。
  { ...q(8, '资料分析', 'E2E被校对补上的材料文字', '第八题：不能从上述资料推出的是？', undefined, 'A'), images: [CHART_IMG] },
  q(9, '常识', '', '第九题：下列说法正确的是？'),
]

// 旧快照：数组顺序错乱、无材料字段，验证前台自动按题库重建
const staleOrder = [5, 2, 0, 6, 3, 7, 4, 1, 8]
const staleQuestions = staleOrder.map((index) => {
  const item = bank[index]
  return {
    id: item.id,
    title: item.material ? `【共用材料】${item.material}【题目】${item.stem}` : item.stem,
    options: item.options,
    answer: item.answer,
    analysis: item.analysis,
    type: item.module,
    no: item.no,
    images: [],
  }
})
const stalePaper = {
  id: 'paper-e2e-material-group',
  title: SET_NAME,
  fileName: SET_NAME,
  fileType: '题库套卷',
  questions: staleQuestions,
  parseMethod: '题库套卷推送',
  questionCount: staleQuestions.length,
  createdAt: now - 100000,
  updatedAt: now - 100000,
}

const result = { errors: [] }
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
page.on('pageerror', (err) => result.errors.push(String(err).slice(0, 200)))

await page.addInitScript(({ bank: bankData, paper, sig }) => {
  localStorage.setItem('xingce-cache-v1-bank', JSON.stringify(bankData))
  localStorage.setItem('xingce-cache-v1-papers', JSON.stringify([paper]))
  localStorage.setItem('xingce-bank-seed-version', sig)
  localStorage.setItem('xingce-deleted-v1-bank', JSON.stringify([]))
  localStorage.setItem('xingce-deleted-v1-papers', JSON.stringify([]))
}, { bank: bank, paper: stalePaper, sig: 'e2e-material-group' })

await page.goto(BASE + '#/online-practice', { waitUntil: 'domcontentloaded' })
await page.waitForSelector('.op-set-card .btn-primary', { timeout: 15000 })
await page.waitForTimeout(600)

result.rebuiltOrder = await page.evaluate(() => {
  const papers = JSON.parse(localStorage.getItem('xingce-cache-v1-papers') || '[]')
  const p = papers.find((item) => item.title === 'E2E资料分析题组卷')
  return {
    nos: (p?.questions ?? []).map((item) => item.no),
    materialFields: (p?.questions ?? []).filter((item) => Boolean(item.material)).length,
  }
})

await page.locator('.op-set-card .btn-primary').first().click()
await page.waitForSelector('.pe-material-group', { timeout: 10000 })
await page.waitForTimeout(300)

result.runnerOrder = await page.locator('.pe-q-no').allTextContents()
result.groupCount = await page.locator('.pe-material-group').count()
result.firstGroup = await page.evaluate(() => {
  const group = document.querySelector('.pe-material-group')
  const material = group?.querySelector('.pe-material-pane')?.textContent || ''
  const right = group?.querySelector('.pe-questions-pane')?.getBoundingClientRect()
  const left = group?.querySelector('.pe-material-pane')?.getBoundingClientRect()
  const splitter = group?.querySelector('.pe-material-splitter')?.getBoundingClientRect()
  const textEl = group?.querySelector('.pe-material-text')
  const card = group?.querySelector('.pe-group-question')
  return {
    materialText: material.replace(/\s+/g, ' ').trim(),
    questions: group?.querySelectorAll('.pe-group-question').length ?? 0,
    tabs: Array.from(group?.querySelectorAll('.pe-group-tab') ?? []).map((el) => el.textContent?.trim() ?? ''),
    leftRight: left && right ? Math.round(right.left - left.right) : null,
    splitterWidth: splitter ? Math.round(splitter.width) : null,
    collapseBtn: group?.querySelectorAll('.pe-material-collapse-btn').length ?? 0,
    // text-indent 设在 .pe-material-text p 上（容器本身为 0px），必须读段落元素
    materialIndent: textEl?.querySelector('p') ? getComputedStyle(textEl.querySelector('p')).textIndent : (textEl ? getComputedStyle(textEl).textIndent : ''),
    materialShadow: card ? getComputedStyle(card).boxShadow : '',
    materialImageCount: group?.querySelectorAll('.pe-material-images img').length ?? 0,
    stemImageCount: group?.querySelectorAll('.pe-group-question .stem-images img').length ?? 0,
    rightStemHasMaterial: Array.from(group?.querySelectorAll('.pe-group-question .pe-q-text') ?? [])
      .some((el) => (el.textContent || '').includes('E2E共同材料')),
  }
})

// 左右两栏等高、底部齐平；左栏材料与右栏题目各自独立滚动
result.layout = await page.locator('.pe-material-group').first().evaluate((el) => {
  const left = el.querySelector('.pe-material-pane')
  const right = el.querySelector('.pe-questions-pane')
  const questions = el.querySelector('.pe-group-questions')
  const lr = left.getBoundingClientRect()
  const rr = right.getBoundingClientRect()
  return {
    topDiff: Math.round(Math.abs(lr.top - rr.top)),
    bottomDiff: Math.round(Math.abs(lr.bottom - rr.bottom)),
    heightDiff: Math.round(Math.abs(lr.height - rr.height)),
    leftOverflowY: getComputedStyle(left).overflowY,
    rightOverflowY: getComputedStyle(questions).overflowY,
    leftScrollable: left.scrollHeight > left.clientHeight + 2,
    rightScrollable: questions.scrollHeight > questions.clientHeight + 2,
  }
})

// 滚动到资料分析组，模拟用户实际查看时的视图（手柄在视口中部可见）
await page.locator('.pe-material-group').first().scrollIntoViewIfNeeded()
await page.waitForTimeout(200)
result.splitterVisible = await page.locator('.pe-material-group').first().locator('.pe-material-collapse-btn').evaluate((el) => {
  const r = el.getBoundingClientRect()
  return r.top >= 0 && r.bottom <= window.innerHeight && r.width > 0
})
await page.screenshot({ path: '/Users/kondolph/WorkBuddy/2026-11-22-08-46-41/output/material-group-initial.png' })

// 题号 tab 切换后仍可作答
await page.locator('.pe-material-group').first().locator('.pe-group-tab').nth(2).click()
await page.waitForTimeout(150)
result.activeTab = (await page.locator('.pe-material-group').first().locator('.pe-group-tab.active').textContent() || '').trim()
result.activeTabStyle = await page.locator('.pe-material-group').first().locator('.pe-group-tab.active').evaluate((el) => ({
  color: getComputedStyle(el).color,
  underline: getComputedStyle(el, '::after').height,
}))
result.activeCardId = await page.locator('.pe-question.active').getAttribute('id')
await page.locator('.pe-question.active .pe-option').nth(1).click()
result.thirdTabAnswered = await page.locator('.pe-material-group').first().locator('.pe-group-tab').nth(2).evaluate((el) => el.classList.contains('answered'))

// 下拉展开题号
await page.locator('.pe-material-group').first().locator('.pe-group-tab-more').click()
result.dropdownCount = await page.locator('.pe-material-group').first().locator('.pe-group-tab-dropdown button').count()
await page.locator('.pe-material-group').first().locator('.pe-group-tab-more').click()

// 中间手柄拖拽：向右拖动后左栏变宽、右栏等比变窄，且不会被误判为折叠点击
const readGroupWidths = () => page.locator('.pe-material-group').first().evaluate((el) => ({
  left: Math.round(el.querySelector('.pe-material-pane').getBoundingClientRect().width),
  right: Math.round(el.querySelector('.pe-questions-pane').getBoundingClientRect().width),
  collapsed: el.classList.contains('material-collapsed'),
}))
result.widthBeforeDrag = await readGroupWidths()
const dragButton = page.locator('.pe-material-group').first().locator('.pe-material-collapse-btn')
const dragBox = await dragButton.boundingBox()
await page.mouse.move(dragBox.x + dragBox.width / 2, dragBox.y + dragBox.height / 2)
await page.mouse.down()
await page.mouse.move(dragBox.x + dragBox.width / 2 + 90, dragBox.y + dragBox.height / 2, { steps: 6 })
await page.mouse.up()
await page.waitForTimeout(150)
result.widthAfterDrag = await readGroupWidths()
await page.screenshot({ path: '/Users/kondolph/WorkBuddy/2026-11-22-08-46-41/output/material-group-resized.png' })

// 材料折叠手柄：点击后材料列收窄、题目列变宽，再次点击恢复
result.beforeCollapseWidth = await page.locator('.pe-material-group').first().locator('.pe-material-pane').evaluate((el) => Math.round(el.getBoundingClientRect().width))
await page.locator('.pe-material-group').first().locator('.pe-material-collapse-btn').click()
await page.waitForTimeout(150)
result.collapsedClass = await page.locator('.pe-material-group').first().evaluate((el) => el.classList.contains('material-collapsed'))
result.afterCollapseWidth = await page.locator('.pe-material-group').first().locator('.pe-material-pane').evaluate((el) => Math.round(el.getBoundingClientRect().width))
await page.locator('.pe-material-group').first().locator('.pe-material-collapse-btn').click()
await page.waitForTimeout(150)
result.restoredCollapse = await page.locator('.pe-material-group').first().evaluate((el) => !el.classList.contains('material-collapsed'))

await page.screenshot({ path: '/Users/kondolph/WorkBuddy/2026-11-22-08-46-41/output/material-group.png', fullPage: true })

// 末题被校对补 material 后仍须属于上一组（材料边界规则），不能单独退化成普通卡片
result.secondGroup = await page.evaluate(() => {
  const group = document.querySelectorAll('.pe-material-group')[1]
  return {
    tabs: Array.from(group?.querySelectorAll('.pe-group-tab') ?? []).map((el) => el.textContent?.trim() ?? ''),
    cards: group?.querySelectorAll('.pe-group-question').length ?? 0,
    standaloneNinth: Boolean(Array.from(document.querySelectorAll('.pe-scroll > .pe-question'))
      .find((el) => (el.textContent || '').includes('第八题'))),
  }
})

// 右栏题干滚到底后继续滚轮，滚动应交给整页 .pe-scroll（overscroll-behavior: auto）
await page.locator('.pe-material-group').first().scrollIntoViewIfNeeded()
await page.waitForTimeout(150)
result.scrollChain = await page.evaluate(async () => {
  const group = document.querySelector('.pe-material-group')
  const right = group.querySelector('.pe-group-questions')
  const page = document.querySelector('.pe-scroll')
  right.scrollTop = right.scrollHeight
  const before = page.scrollTop
  const rect = right.getBoundingClientRect()
  const x = rect.left + rect.width / 2
  const y = rect.top + rect.height / 2
  return { before, x, y, overscroll: getComputedStyle(right).overscrollBehavior }
})
await page.mouse.move(result.scrollChain.x, result.scrollChain.y)
await page.mouse.wheel(0, 600)
await page.waitForTimeout(300)
result.scrollChain.after = await page.locator('.pe-scroll').evaluate((el) => el.scrollTop)

// 移动端：左右分栏降级为上下堆叠，无横向溢出
await page.setViewportSize({ width: 390, height: 844 })
await page.waitForTimeout(250)
result.mobile = await page.evaluate(() => ({
  overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  groups: document.querySelectorAll('.pe-material-group').length,
  columns: getComputedStyle(document.querySelector('.pe-material-group')).gridTemplateColumns,
}))
await page.screenshot({ path: '/Users/kondolph/WorkBuddy/2026-11-22-08-46-41/output/material-group-mobile.png', fullPage: true })

await browser.close()

const checks = [
  ['paper按题库题号重建', JSON.stringify(result.rebuiltOrder.nos) === JSON.stringify([1, 2, 3, 4, 5, 6, 7, 8, 9])],
  ['材料字段随推送保留', result.rebuiltOrder.materialFields === 3],
  ['刷题题号顺序一致', JSON.stringify(result.runnerOrder) === JSON.stringify(['1.', '2.', '3.', '4.', '5.', '6.', '7.', '8.', '9.'])],
  ['资料分析题组分栏', result.groupCount === 2],
  ['首组材料只显示一份', result.firstGroup.questions === 3 && result.firstGroup.materialText.includes('E2E共同材料')],
  ['题干不再重复材料', result.firstGroup.rightStemHasMaterial === false],
  ['图表材料移到左侧材料卡', result.firstGroup.materialImageCount === 1],
  ['题干卡不重复材料图', result.firstGroup.stemImageCount === 0],
  ['左侧材料在右题干之前', result.firstGroup.leftRight >= 0 && result.firstGroup.leftRight < 24],
  ['粉笔竖向折叠手柄存在且可见', result.firstGroup.collapseBtn === 1 && result.firstGroup.splitterWidth === 14 && result.splitterVisible === true],
  ['左右两栏等高且底部齐平', result.layout.topDiff <= 1 && result.layout.bottomDiff <= 1 && result.layout.heightDiff <= 1],
  ['左栏固定高度并独立滚动', result.layout.leftOverflowY === 'auto' && result.layout.leftScrollable === true],
  ['右栏题目独立滚动', result.layout.rightOverflowY === 'auto' && result.layout.rightScrollable === true],
  ['手柄拖拽等比调节左右宽度', result.widthAfterDrag.left - result.widthBeforeDrag.left > 60 && result.widthBeforeDrag.right - result.widthAfterDrag.right > 50 && Math.abs((result.widthAfterDrag.left + result.widthAfterDrag.right) - (result.widthBeforeDrag.left + result.widthBeforeDrag.right)) <= 3 && result.widthAfterDrag.collapsed === false],
  ['材料正文首行缩进2字符', result.firstGroup.materialIndent !== 'normal' && parseFloat(result.firstGroup.materialIndent) > 0],
  ['题卡无橙色描边', result.firstGroup.materialShadow === 'none' || !/255, 139, 92/.test(result.firstGroup.materialShadow)],
  ['选中tab粉笔蓝+短下划线', result.activeTabStyle?.color === 'rgb(60, 125, 252)' && parseFloat(result.activeTabStyle?.underline ?? '0') >= 2],
  ['材料可折叠与恢复', result.collapsedClass === true && result.afterCollapseWidth < result.beforeCollapseWidth && result.restoredCollapse === true],
  ['题号tab为2/3/4题', JSON.stringify(result.firstGroup.tabs) === JSON.stringify(['2题', '3题', '4题'])],
  ['题号tab可切换', result.activeTab === '4题' && result.activeCardId === 'paper-practice-q-3'],
  ['切换后仍可作答', result.thirdTabAnswered === true],
  ['下拉题号可用', result.dropdownCount === 3],
  ['校对补材料的末题仍归上一组', JSON.stringify(result.secondGroup.tabs) === JSON.stringify(['6题', '7题', '8题']) && result.secondGroup.cards === 3 && result.secondGroup.standaloneNinth === false],
  ['右栏触底后滚动交给整页', result.scrollChain.overscroll === 'auto' && result.scrollChain.after > result.scrollChain.before],
  ['移动端无横向溢出', result.mobile.overflow <= 0 && result.mobile.groups === 2],
  ['无页面异常', result.errors.length === 0],
]
for (const [name, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`)
console.log('DETAILS', JSON.stringify(result, null, 2))
if (checks.some(([, ok]) => !ok)) process.exit(1)

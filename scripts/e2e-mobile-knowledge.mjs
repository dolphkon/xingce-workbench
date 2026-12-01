// 手机端知识库：左侧时间分组文档管理 + 右侧文档全屏 + 置顶 / 历史月份 / 搜索
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 2,
})
// 参考截图是暗色主题，这里同步设为夜间以验证变量覆盖后的对比度
await context.addInitScript(() => localStorage.setItem('xingce-theme', 'dark'))
const page = await context.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

const r = {}
// URL 里可能保留 ?doc=，刷新后正文默认全屏；需要列表时先拉出抽屉。
const ensureDrawerOpen = async () => {
  const collapsed = await page.locator('.fw-sidebar').evaluate((el) => el.classList.contains('collapsed'))
  if (collapsed) await page.locator('.fw-mobile-list-btn').click()
}

await page.goto(BASE + '#/knowledge')
await page.waitForSelector('.fw-mobile-side-head', { timeout: 8000 })

// 初始：移动端抽屉展开，桌面文件树与折叠手柄不进入 DOM
r.initial = await page.evaluate(() => ({
  drawer: !document.querySelector('.fw-sidebar')?.classList.contains('collapsed'),
  mobileHead: document.querySelectorAll('.fw-mobile-side-head').length,
  desktopTree: document.querySelectorAll('.fw-side-head').length,
  hamburger: document.querySelectorAll('.fw-mobile-list-btn').length,
  horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
  theme: document.documentElement.dataset.theme,
}))

// 新建两篇文档并落盘，验证分组与列表标题
for (const title of ['高质量发展需培育新质生产力', '小米SU7电子手刹']) {
  await page.locator('.fw-mobile-actions button').first().click()
  await page.waitForSelector('.fw-doc-title', { timeout: 8000 })
  await page.locator('.fw-doc-title').fill(title)
  await page.waitForTimeout(900) // 自动保存 debounce 800ms
  await page.locator('.fw-mobile-list-btn').click()
  await page.waitForSelector('.fw-mobile-side-head')
}

r.groupTitles = await page.locator('.fw-mobile-group-label').allInnerTexts()
r.recentDocs = await page.locator('.fw-mobile-doc-main').allInnerTexts()

// 置顶：本地偏好写入后文档进入「置顶」分组，图标高亮
await page.locator('.fw-mobile-pin').last().click()
await page.waitForTimeout(150)
r.afterPin = await page.evaluate(() => {
  const groups = [...document.querySelectorAll('.fw-mobile-group')]
  const pinned = groups.find((g) => g.querySelector('.fw-mobile-group-label')?.textContent?.includes('置顶'))
  const recent = groups.find((g) => g.querySelector('.fw-mobile-group-label')?.textContent?.includes('7 天内'))
  return {
    groups: groups.map((g) => g.querySelector('.fw-mobile-group-label')?.textContent?.trim()),
    pinnedDocs: [...(pinned?.querySelectorAll('.fw-mobile-doc-main') ?? [])].map((el) => el.textContent),
    recentDocs: [...(recent?.querySelectorAll('.fw-mobile-doc-main') ?? [])].map((el) => el.textContent),
    pinnedIcon: document.querySelectorAll('.fw-mobile-pin.active').length,
    stored: JSON.parse(localStorage.getItem('xingce-kb-pinned') || '[]').length,
  }
})

// 注入一篇历史文档，验证「2026年5月」这类月份分组
await page.evaluate(async () => {
  const key = 'xingce-cache-v1-docs'
  const docs = JSON.parse(localStorage.getItem(key) || '[]')
  const old = {
    id: 'mobile-old-doc',
    title: '小米云同步 iPhone 备忘录问题',
    content: '历史文档',
    blocks: [{ id: 'mobile-old-block', type: 'text', html: '历史文档', text: '历史文档' }],
    category: '',
    tags: [],
    createdAt: Date.UTC(2026, 4, 10, 9, 0, 0),
    updatedAt: Date.UTC(2026, 4, 10, 9, 0, 0),
    kind: 'md',
  }
  if (!docs.some((doc) => doc.id === old.id)) docs.push(old)
  localStorage.setItem(key, JSON.stringify(docs))
  await new Promise((resolve, reject) => {
    const request = indexedDB.open('xingce-workbench', 6)
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction('docs', 'readwrite')
      tx.objectStore('docs').put(old)
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onerror = () => reject(tx.error)
    }
  })
})
await page.reload()
await page.waitForSelector('.fw-mobile-side-head', { timeout: 8000 })
await ensureDrawerOpen()
r.monthGroups = await page.locator('.fw-mobile-group-label').allInnerTexts()
r.monthDoc = await page.locator('.fw-mobile-doc-main', { hasText: '小米云同步 iPhone 备忘录问题' }).count()

// 搜索：命中标题后切换为搜索结果分组
await page.locator('.fw-mobile-side-head input').fill('SU7')
await page.waitForTimeout(120)
r.searchTexts = await page.locator('.fw-mobile-group-label').allInnerTexts()
r.searchDocs = await page.locator('.fw-mobile-doc-main').allInnerTexts()
await page.locator('.fw-mobile-side-head input').fill('')

// 打开文档后抽屉收起、正文占满视口；左上角菜单按钮可重新拉出列表
await ensureDrawerOpen()
await page.locator('.fw-mobile-doc-main', { hasText: '高质量发展需培育新质生产力' }).click()
await page.waitForSelector('.kb-be-editor .kb-be-content', { timeout: 8000 })
await page.waitForTimeout(150)
r.fullscreen = await page.evaluate(() => ({
  sidebarCollapsed: document.querySelector('.fw-sidebar')?.classList.contains('collapsed'),
  mainWidth: Math.round(document.querySelector('.fw-main').getBoundingClientRect().width),
  viewport: window.innerWidth,
  menuDisplay: getComputedStyle(document.querySelector('.fw-mobile-bar')).display,
  menuVisible: document.querySelector('.fw-mobile-list-btn')?.getBoundingClientRect().width > 30,
  outline: document.querySelectorAll('.fw-doc-outline').length,
  horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
}))
await page.locator('.fw-mobile-list-btn').click()
await page.waitForSelector('.fw-mobile-side-head')
r.reopened = await page.evaluate(() => !document.querySelector('.fw-sidebar')?.classList.contains('collapsed'))

r.errors = errors
console.log(JSON.stringify(r, null, 2))
await browser.close()

const ok = errors.length === 0
  && r.initial.drawer && r.initial.mobileHead === 1 && r.initial.desktopTree === 0
  && r.initial.hamburger === 1 && !r.initial.horizontalOverflow && r.initial.theme === 'dark'
  && r.groupTitles.includes('7 天内')
  && r.recentDocs.includes('高质量发展需培育新质生产力') && r.recentDocs.includes('小米SU7电子手刹')
  && r.afterPin.groups.includes('置顶') && r.afterPin.pinnedDocs.length === 1
  && r.afterPin.pinnedIcon === 1 && r.afterPin.stored === 1
  && r.monthGroups.includes('2026年5月') && r.monthDoc === 1
  && r.searchTexts.some((text) => text.includes('搜索结果')) && r.searchDocs.length === 1
  && r.fullscreen.sidebarCollapsed && r.fullscreen.mainWidth === r.fullscreen.viewport
  && r.fullscreen.menuDisplay === 'block' && r.fullscreen.menuVisible && r.fullscreen.outline === 0
  && !r.fullscreen.horizontalOverflow && r.reopened
console.log(ok ? '\nE2E PASS: 手机端知识库分组列表与文档全屏验证通过' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)

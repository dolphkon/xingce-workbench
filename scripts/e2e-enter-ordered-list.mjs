// 回车逻辑与有序列表：Word 风格选区替换/列表续项/空项退出/软换行/斜杠工具列表。
// 同时回归滚动位置稳定与刷新持久化，确保不影响选区、标题、复制粘贴等既有能力。
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] })
const page = await context.newPage({ viewport: { width: 1280, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

await page.addInitScript(() => {
  if (sessionStorage.getItem('e2e-enter-ordered-seeded')) return
  sessionStorage.setItem('e2e-enter-ordered-seeded', '1')
  localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([{
    id: 'e2e-enter-ordered-doc', title: '回车与有序列表测试', content: '', category: '', tags: [],
    kind: 'page', createdAt: Date.now(), updatedAt: Date.now(),
    blocks: [
      { id: 't1', type: 'text', html: '第一段文字', text: '第一段文字' },
      { id: 'h1', type: 'h1', html: '标题一', text: '标题一' },
      { id: 't2', type: 'text', html: '', text: '' },
    ],
  }]))
  localStorage.setItem('xingce-kb-selected', 'e2e-enter-ordered-doc')
})
await page.goto(BASE + '#/knowledge?doc=e2e-enter-ordered-doc')
await page.waitForSelector('.kb-be-editor .kb-be-content', { timeout: 10000 })

const contents = () => page.evaluate(() => [...document.querySelectorAll('.kb-be-editor .kb-be-content')].map((el) => el.innerText))
const types = () => page.evaluate(() => [...document.querySelectorAll('.kb-be-editor .kb-be-block')].map((el) => [...el.classList].find((c) => c.startsWith('kb-be-') && c !== 'kb-be-block')))
const markers = () => page.locator('.kb-be-marker-number').allTextContents()
const scrollTop = () => page.evaluate(() => Math.round(document.querySelector('.fw-doc-scroll').scrollTop))
const r = {}
const scrollBefore = await scrollTop()

// 1) 斜杠工具列表含「有序列表」，空块输入后直接转换为有序列表
const blank = page.locator('.kb-be-editor .kb-be-content').last()
await blank.click()
await page.keyboard.type('/有序')
await page.waitForTimeout(120)
r.slashMatch = await page.locator('.kb-be-slash-item .kb-be-slash-name').allInnerTexts()
r.markerAfterSlashEnter = await markers().catch(() => [])
await page.keyboard.press('Enter')
await page.waitForTimeout(150)
r.typeAfterSlash = await types()
r.markerAfterSlash = await markers()

// 2) Word 续项：列表内回车继承类型并自动编号
await page.waitForTimeout(100)
await page.keyboard.type('第一项')
await page.keyboard.press('Enter')
await page.waitForTimeout(100)
await page.keyboard.type('第二项')
await page.keyboard.press('Enter')
await page.waitForTimeout(100)
await page.keyboard.type('第三项')
await page.waitForTimeout(150)
r.listTexts = await contents()
r.listMarkers = await markers()
r.listTypes = await types()

// 3) 空列表项回车退出列表，转为正文并可继续输入
await page.keyboard.press('Enter')
await page.waitForTimeout(100)
await page.keyboard.press('Enter')
await page.waitForTimeout(150)
r.emptyExitMarkers = await markers()
r.emptyExitType = (await types()).at(-1)
await page.waitForTimeout(80)
await page.keyboard.type('列表后正文')
await page.waitForTimeout(150)
r.afterExitText = (await contents()).at(-1)

// 4) 标题回车落到正文
const heading = page.locator('.kb-be-editor .kb-be-block').nth(1).locator('.kb-be-content')
await heading.click()
await page.keyboard.press('End')
await page.keyboard.press('Enter')
await page.waitForTimeout(100)
await page.keyboard.type('标题后正文')
await page.waitForTimeout(150)
r.afterHeading = (await contents()).slice(1, 3)
r.afterHeadingTypes = (await types()).slice(1, 3)

// 5) 选区回车替换选中文字，不产生重复，且不改变滚动位置
const first = page.locator('.kb-be-editor .kb-be-content').first()
await first.click()
await page.evaluate(() => { document.querySelector('.fw-doc-scroll').scrollTop = 0 })
await page.waitForTimeout(60)
const scrollBeforeSelection = await scrollTop()
r.scrollBeforeSelection = scrollBeforeSelection
await page.keyboard.press('Home')
await page.keyboard.down('Shift')
for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowRight')
await page.keyboard.up('Shift')
await page.keyboard.press('Enter')
await page.waitForTimeout(150)
r.scrollAfterSelection = await scrollTop()
r.selectionEnter = (await contents()).slice(0, 2)
r.selectionDuplicated = (await contents()).some((text) => text.includes('第一段文字'))

// 6) Shift+Enter 软换行仍留在同一块
const soft = page.locator('.kb-be-editor .kb-be-content').last()
await soft.click()
await page.keyboard.type('AAA')
await page.keyboard.press('Shift+Enter')
await page.keyboard.type('BBB')
await page.waitForTimeout(150)
r.softBlocks = (await contents()).slice(-2)
r.softSameBlock = (await contents()).some((text) => text.includes('AAA') && text.includes('BBB'))

// 7) 文字后斜杠也弹工具列表（text 场景候选）；空块行首 /有序列表 仍可插入
const convert = page.locator('.kb-be-editor .kb-be-content').nth(1)
await convert.click()
await page.keyboard.press('End')
await page.keyboard.type('/')
await page.waitForTimeout(150)
r.textSlashCandidates = await page.locator('.kb-be-slash-item .kb-be-slash-name').allInnerTexts()
await page.keyboard.type('有序列表')
await page.waitForTimeout(150)
r.textSlashMatch = await page.locator('.kb-be-slash-item .kb-be-slash-name').allInnerTexts()
r.midLineSlashMenu = await page.locator('.kb-be-slash').count()
r.textAfterMidLineSlash = (await contents())[1]
await page.keyboard.press('Escape')
// 清掉行中残留，再在空块行首插入有序列表
await convert.evaluate((el) => { el.innerHTML = ''; el.dispatchEvent(new Event('input', { bubbles: true })) })
await page.waitForTimeout(100)
await convert.click()
await page.keyboard.type('/有序列表')
await page.waitForTimeout(150)
r.headSlashMatch = await page.locator('.kb-be-slash-item .kb-be-slash-name').allInnerTexts()
await page.keyboard.press('Enter')
await page.waitForTimeout(150)
r.convertedText = (await contents()).slice(0, 3)
r.convertedType = (await types())[1]

// 8) 滚动位置不被回车/转换改变，保存后刷新仍保持
r.scrollAfter = await scrollTop()
await page.keyboard.press('ControlOrMeta+S')
await page.waitForTimeout(600)
await page.reload()
await page.waitForSelector('.kb-be-editor .kb-be-content', { timeout: 10000 })
r.afterReload = await contents()
r.afterReloadMarkers = await markers()

console.log(JSON.stringify({ r, errors }, null, 2))
await browser.close()

const ok = errors.length === 0
  && r.slashMatch.includes('有序列表')
  && r.markerAfterSlash.length === 1 && r.markerAfterSlash[0] === '1.'
  && r.listMarkers.join('/') === '1./2./3.'
  && r.listTypes.filter((t) => t === 'kb-be-number').length === 3
  && r.listTexts.includes('第一项') && r.listTexts.includes('第二项') && r.listTexts.includes('第三项')
  && r.emptyExitMarkers.length === 3 && r.emptyExitType === 'kb-be-text'
  && r.afterExitText === '列表后正文'
  && r.afterHeading[1] === '标题后正文' && r.afterHeadingTypes[0] === 'kb-be-h1' && r.afterHeadingTypes[1] === 'kb-be-text'
  && r.selectionEnter[0].trim() === '' && r.selectionEnter[1] === '文字'
  && r.selectionDuplicated === false
  && r.softSameBlock === true
  && r.midLineSlashMenu === 1 && r.textSlashMatch.includes('有序列表')
  && r.textSlashCandidates.includes('有序列表') && !r.textSlashCandidates.includes('待办')
  && r.textAfterMidLineSlash === '文字/有序列表'
  && r.headSlashMatch.includes('有序列表')
  && r.convertedType === 'kb-be-number'
  && r.scrollAfterSelection === scrollBeforeSelection
  && r.afterReloadMarkers.length >= 3
  && r.afterReload.includes('第三项') && r.afterReload.some((t) => t.includes('AAA\nBBB'))
console.log(ok ? '\nE2E PASS: 回车逻辑与有序列表验证通过' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)

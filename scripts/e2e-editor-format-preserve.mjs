// 格式切换内容保留：有序列表↔无序列表、选中文字应用标题、多块顺序与内容完整；
// 大纲左侧缩进收敛（长标题不再被单行 ellipsis 截断）。
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

const DOC_ID = 'e2e-format-preserve-doc'
const ORIGINAL = [
  { id: 'n1', type: 'number', html: '塔里木盆地：我国最大的内陆盆地', text: '塔里木盆地：我国最大的内陆盆地' },
  { id: 'n2', type: 'number', html: '准格尔盆地：我国位置最北、纬度最高的盆地', text: '准格尔盆地：我国位置最北、纬度最高的盆地' },
  { id: 'n3', type: 'number', html: '柴达木盆地：我国地势最高的盆地', text: '柴达木盆地：我国地势最高的盆地' },
  { id: 'n4', type: 'number', html: '四川盆地：我国四大盆地中地势最低', text: '四川盆地：我国四大盆地中地势最低' },
]
const OUTLINE_BLOCKS = [
  { id: 'h0', type: 'h2', html: '地理常识之地形和地势', text: '地理常识之地形和地势' },
  { id: 'h1', type: 'h3', html: '知识点1：我国的四大盆地及其分布与特征', text: '知识点1：我国的四大盆地及其分布与特征' },
  { id: 'n1', type: 'number', html: '塔里木盆地', text: '塔里木盆地' },
]

// 只在首次注入一次，后续 reset 直接改 localStorage（不再由 addInitScript 覆盖）
await page.addInitScript(({ id, blocks }) => {
  if (sessionStorage.getItem('e2e-format-seeded')) return
  sessionStorage.setItem('e2e-format-seeded', '1')
  localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([{
    id, title: '格式保留 E2E', content: '', category: '', tags: [], kind: 'page',
    createdAt: Date.now(), updatedAt: Date.now(), blocks,
  }]))
  localStorage.setItem('xingce-kb-selected', id)
}, { id: DOC_ID, blocks: ORIGINAL })

await page.goto(`${BASE}/#/knowledge?doc=${DOC_ID}`)
await page.waitForSelector('.kb-be-content', { timeout: 60000 })
const r = {}

const snapshot = () => page.evaluate(() => [...document.querySelectorAll('.kb-be-block')].map((b) => ({
  type: (b.className.match(/kb-be-(number|bullet|h2|h3|text)/) || ['', '?'])[1],
  text: b.querySelector('.kb-be-content')?.innerText ?? '',
})))
const reset = async (blocks) => {
  await page.evaluate((bs) => {
    const docs = JSON.parse(localStorage.getItem('xingce-cache-v1-docs') || '[]')
    docs[0].blocks = bs
    localStorage.setItem('xingce-cache-v1-docs', JSON.stringify(docs))
  }, blocks)
  await page.reload()
  await page.waitForSelector('.kb-be-content')
}

// 1) 有序列表 → 无序列表（文字后输入 / 选无序列表，就地转换）
await reset(ORIGINAL)
const b0 = page.locator('.kb-be-block').nth(0).locator('.kb-be-content')
await b0.click()
await page.keyboard.press('End')
await page.keyboard.type('/')
await page.waitForTimeout(150)
r.slashHasBullet = (await page.locator('.kb-be-slash-item', { hasText: '无序列表' }).count()) === 1
await page.locator('.kb-be-slash-item', { hasText: '无序列表' }).first().click()
await page.waitForTimeout(180)
r.afterBullet = await snapshot()

// 2) 选中文字后应用三级标题（原本会被清空）
await reset(ORIGINAL)
const b1 = page.locator('.kb-be-block').nth(1).locator('.kb-be-content')
await b1.click()
await page.keyboard.press('Home')
await page.keyboard.press('Shift+ArrowRight')
await page.keyboard.type('/')
await page.waitForTimeout(150)
await page.locator('.kb-be-slash-item', { hasText: '三级标题' }).first().click()
await page.waitForTimeout(180)
r.afterSelectedH3 = await snapshot()

// 3) 工具栏样式下拉转换（块内选区，DOM 兜底路径）：第一块 → h3
await reset(ORIGINAL)
const b2 = page.locator('.kb-be-block').nth(0).locator('.kb-be-content')
await b2.click()
await page.keyboard.press('ControlOrMeta+A')
await page.waitForTimeout(120)
await page.locator('.kb-be-style-btn').click()
await page.waitForTimeout(100)
await page.locator('.kb-be-style-option', { hasText: '三级标题' }).click()
await page.waitForTimeout(180)
r.afterStyleH3 = await snapshot()
await page.keyboard.press('ControlOrMeta+s')
await page.waitForTimeout(250)
await page.reload()
await page.waitForSelector('.kb-be-content')
r.afterReload = await snapshot()

// 4) 大纲缩进：长标题完整显示
await reset(OUTLINE_BLOCKS)
await page.waitForTimeout(150)
r.outline = await page.evaluate(() => {
  const item = document.querySelector('.fw-outline-item.level-3')
  const text = document.querySelector('.fw-outline-item.level-3 .fw-outline-text')
  const cs = text ? getComputedStyle(text) : null
  const caret = document.querySelector('.fw-outline-item.level-3 .fw-outline-caret')
  return {
    hasL3: Boolean(item),
    text: text?.textContent ?? '',
    whiteSpace: cs?.whiteSpace ?? '',
    caretWidth: caret ? getComputedStyle(caret).width : '',
    fullTitle: text?.textContent?.includes('分布与特征') ?? false,
  }
})

console.log(JSON.stringify({ r, errors }, null, 2))
await browser.close()

const originalTexts = ORIGINAL.map((b) => b.text)
const textsOf = (arr) => arr.map((b) => b.text)
const ok = errors.length === 0
  && r.slashHasBullet
  && r.afterBullet.length === 4 && textsOf(r.afterBullet).every((t, i) => t === originalTexts[i])
  && r.afterBullet[0].type === 'bullet' && r.afterBullet.slice(1).every((b) => b.type === 'number')
  && r.afterSelectedH3.length === 4 && textsOf(r.afterSelectedH3).every((t, i) => t === originalTexts[i])
  && r.afterSelectedH3[1].type === 'h3'
  && r.afterStyleH3.length === 4 && textsOf(r.afterStyleH3).every((t, i) => t === originalTexts[i])
  && r.afterStyleH3[0].type === 'h3'
  && r.afterReload.length === 4 && textsOf(r.afterReload).every((t, i) => t === originalTexts[i])
  && r.outline.hasL3 && r.outline.fullTitle && r.outline.whiteSpace === 'normal'
  && r.outline.caretWidth === '12px'
console.log(ok ? '\nE2E PASS' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)

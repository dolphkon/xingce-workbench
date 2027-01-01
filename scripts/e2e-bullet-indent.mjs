// 无序列表与有序列表对齐 + 双击空格进二级、Tab 回一级 + 原有空格还原功能不回归
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const DOC = 'e2e-bullet-indent'

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

await page.addInitScript(({ doc }) => {
  if (sessionStorage.getItem('e2e-bullet-indent-seeded')) return
  sessionStorage.setItem('e2e-bullet-indent-seeded', '1')
  const now = Date.now()
  localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([{
    id: doc, title: '列表对齐与二级缩进', content: '', category: '', tags: [],
    kind: 'page', createdAt: now, updatedAt: now,
    blocks: [
      { id: 'n1', type: 'number', html: '收入分配是____。', text: '收入分配是____。' },
      { id: 'n2', type: 'number', html: '构建初次分配、再分配', text: '构建初次分配、再分配' },
      { id: 'b1', type: 'bullet', html: '无序列表一级', text: '无序列表一级' },
      { id: 'b2', type: 'bullet', html: '', text: '' },
      { id: 'b3', type: 'bullet', html: '', text: '' },
    ],
  }]))
  localStorage.setItem('xingce-kb-selected', doc)
}, { doc: DOC })

await page.goto(`${BASE}#/knowledge?doc=${DOC}`)
await page.waitForSelector('.kb-be-block[data-block-id="b2"]', { timeout: 10000 })
await page.waitForTimeout(200)

const r = {}
const geometry = () => page.evaluate(() => {
  const box = (sel) => {
    const b = document.querySelector(sel)
    const m = b?.querySelector('.kb-be-marker')
    const c = b?.querySelector('.kb-be-content')
    return {
      blockX: Math.round(b.getBoundingClientRect().x),
      markerX: Math.round(m.getBoundingClientRect().x),
      markerW: Math.round(m.getBoundingClientRect().width),
      contentX: Math.round(c.getBoundingClientRect().x),
      indent: b.dataset.indent,
    }
  }
  return {
    number: box('.kb-be-block[data-block-id="n1"]'),
    bullet: box('.kb-be-block[data-block-id="b1"]'),
    emptyBullet: box('.kb-be-block[data-block-id="b2"]'),
  }
})

// 1) 有序 / 无序列表标记槽与正文左边缘严格对齐
r.align = await geometry()

// 2) 空一级无序列表双击空格 -> 二级（不还原为文本、无残留空格）
await page.locator('.kb-be-block[data-block-id="b2"] .kb-be-content').click()
await page.keyboard.press('Space')
await page.keyboard.press('Space')
await page.waitForTimeout(600)
r.afterDoubleSpace = await geometry()
r.afterDoubleSpaceText = await page.locator('.kb-be-block[data-block-id="b2"] .kb-be-content').innerText()
r.afterDoubleSpaceType = await page.locator('.kb-be-block[data-block-id="b2"]').evaluate((el) => el.className)

// 3) 二级按 Tab -> 返回一级
await page.keyboard.press('Tab')
await page.waitForTimeout(600)
r.afterTab = await geometry()

// 4) 非空一级无序列表双击空格 -> 二级，正文不残留额外空格
await page.locator('.kb-be-block[data-block-id="b1"] .kb-be-content').click()
await page.keyboard.press('End')
await page.keyboard.press('Space')
await page.keyboard.press('Space')
await page.waitForTimeout(600)
r.nonEmptyDouble = await page.evaluate(() => {
  const b = document.querySelector('.kb-be-block[data-block-id="b1"]')
  return { indent: b.dataset.indent, text: b.querySelector('.kb-be-content').innerText }
})

// 5) 原有功能：空一级无序列表单次空格延迟后仍还原为普通文本
await page.locator('.kb-be-block[data-block-id="b3"] .kb-be-content').click()
await page.keyboard.press('Space')
await page.waitForTimeout(1800)
r.singleSpace = await page.locator('.kb-be-block[data-block-id="b3"]').evaluate((el) => el.className)

// 6) 二级缩进持久化（重载后保持）
await page.reload()
await page.waitForSelector('.kb-be-block[data-block-id="b1"]', { timeout: 10000 })
await page.waitForTimeout(200)
r.afterReload = await page.evaluate(() => {
  const b1 = document.querySelector('.kb-be-block[data-block-id="b1"]')
  const b3 = document.querySelector('.kb-be-block[data-block-id="b3"]')
  return {
    b1Indent: b1.dataset.indent,
    b1Text: b1.querySelector('.kb-be-content').innerText,
    b3Type: b3.className,
  }
})

console.log(JSON.stringify({ r, errors }, null, 2))
await browser.close()

const ok = errors.length === 0
  && r.align.number.markerW === r.align.bullet.markerW
  && r.align.number.contentX === r.align.bullet.contentX
  && r.align.number.markerX === r.align.bullet.markerX
  && r.afterDoubleSpace.emptyBullet.indent === '1'
  && r.afterDoubleSpace.emptyBullet.markerX - r.align.bullet.markerX === 24
  && r.afterDoubleSpace.emptyBullet.contentX - r.align.bullet.contentX === 24
  && r.afterDoubleSpaceText === ''
  && r.afterDoubleSpaceType.includes('kb-be-bullet')
  && r.afterTab.emptyBullet.indent === '0'
  && r.afterTab.emptyBullet.markerX === r.align.bullet.markerX
  && r.nonEmptyDouble.indent === '1' && r.nonEmptyDouble.text === '无序列表一级'
  && r.singleSpace.includes('kb-be-text')
  && r.afterReload.b1Indent === '1' && r.afterReload.b1Text === '无序列表一级'
  && r.afterReload.b3Type.includes('kb-be-text')
console.log(ok ? '\nE2E PASS: 列表对齐 + 无序二级缩进切换通过' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)

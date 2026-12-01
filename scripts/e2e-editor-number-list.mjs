// 有序列表：自定义编号 + 序号后退格退出列表保留正文
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

await page.addInitScript(() => {
  if (sessionStorage.getItem('e2e-number-list-seeded')) return
  sessionStorage.setItem('e2e-number-list-seeded', '1')
  localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([{
    id: 'e2e-number-doc', title: '有序列表编号测试', content: '', category: '', tags: [],
    kind: 'page', createdAt: Date.now(), updatedAt: Date.now(),
    blocks: [
      { id: 'n1', type: 'number', html: '第一项', text: '第一项' },
      { id: 'n2', type: 'number', html: '第二项', text: '第二项', numberLabel: '5' },
      { id: 'n3', type: 'number', html: '第三项', text: '第三项' },
      { id: 't1', type: 'text', html: '', text: '' },
    ],
  }]))
  localStorage.setItem('xingce-kb-selected', 'e2e-number-doc')
})
await page.goto(BASE + '#/knowledge?doc=e2e-number-doc')
await page.waitForSelector('.kb-be-marker-number', { timeout: 10000 })

const markers = () => page.locator('.kb-be-marker-number').allTextContents()
const blocks = page.locator('.kb-be-editor .kb-be-block')
const r = {}
r.initialMarkers = await markers()

// 1) 点击序号 → 输入自定义数字 → 后续自动项从新数字递增
await page.locator('.kb-be-marker-number').first().click()
await page.waitForSelector('.kb-be-number-input', { timeout: 4000 })
await page.locator('.kb-be-number-input').fill('3')
await page.keyboard.press('Enter')
await page.waitForTimeout(150)
r.afterCustom = await markers()
r.customClass = await page.locator('.kb-be-marker-number').first().evaluate((el) => el.classList.contains('custom'))

// 2) 清空自定义 → 恢复自动编号
await page.locator('.kb-be-marker-number').first().click()
await page.locator('.kb-be-number-input').fill('')
await page.keyboard.press('Enter')
await page.waitForTimeout(150)
r.afterReset = await markers()

// 3) 光标在序号后（正文起点）按退格 → 取消列表类型，正文保留
const second = blocks.nth(1)
await second.locator('.kb-be-content').click()
await page.keyboard.press('Home')
await page.keyboard.press('Backspace')
await page.waitForTimeout(180)
r.afterBackspace = {
  markers: await markers(),
  secondType: await second.getAttribute('class'),
  secondText: await second.locator('.kb-be-content').innerText(),
}

// 4) 新输入的「7. 内容」应成为自定义编号 7
await blocks.nth(3).locator('.kb-be-content').click()
await page.keyboard.type('7. 新项目')
await page.waitForTimeout(180)
r.afterTyped = await markers()

// 5) 保存后重载仍保持编号与退出列表的结果
await page.keyboard.press('ControlOrMeta+S')
await page.waitForTimeout(600)
await page.reload()
await page.waitForSelector('.kb-be-marker-number', { timeout: 10000 })
r.afterReload = {
  markers: await markers(),
  secondType: await blocks.nth(1).getAttribute('class'),
  secondText: await blocks.nth(1).locator('.kb-be-content').innerText(),
}

console.log(JSON.stringify({ r, errors }, null, 2))
await browser.close()
const ok = errors.length === 0
  && JSON.stringify(r.initialMarkers) === JSON.stringify(['1.', '5.', '6.'])
  && JSON.stringify(r.afterCustom) === JSON.stringify(['3.', '5.', '6.'])
  && r.customClass === true
  && JSON.stringify(r.afterReset) === JSON.stringify(['1.', '5.', '6.'])
  && JSON.stringify(r.afterBackspace.markers) === JSON.stringify(['1.', '1.'])
  && r.afterBackspace.secondType.includes('kb-be-text')
  && r.afterBackspace.secondText.trim() === '第二项'
  && r.afterTyped.includes('7.')
  && JSON.stringify(r.afterReload.markers) === JSON.stringify(['1.', '1.', '7.'])
  && r.afterReload.secondType.includes('kb-be-text')
  && r.afterReload.secondText.trim() === '第二项'
console.log(ok ? '\nE2E PASS: 有序列表自定义编号与退格退出验证通过' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)

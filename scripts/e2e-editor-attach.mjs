// 插入文档弹窗：深色三 tab、无大小限制、本地上传与在线文档引用
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

// 固定文档 id，便于保存后重载复验持久化；用 sessionStorage 标记只注入一次，重载不覆盖
await page.addInitScript(() => {
  if (sessionStorage.getItem('e2e-attach-seeded')) return
  sessionStorage.setItem('e2e-attach-seeded', '1')
  localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([{
    id: 'e2e-attach-doc', title: '附件测试', content: '', category: '', tags: [],
    kind: 'page', createdAt: Date.now(), updatedAt: Date.now(),
    // 斜杠基础块已移除「插入文件」；用一个历史附件块验证弹窗仍可为老文档追加
    blocks: [{ id: 'e2e-attach-block', type: 'attachment', html: '', text: '', attachments: [] }],
  }]))
  localStorage.setItem('xingce-kb-selected', 'e2e-attach-doc')
})
await page.goto(BASE + '#/knowledge?doc=e2e-attach-doc')
await page.waitForSelector('.kb-be-editor .kb-be-content', { timeout: 10000 })
const r = {}

// 1) 斜杠基础块不再提供「插入文件」；历史附件块仍可通过「＋ 添加文件」唤出弹窗
await page.locator('.kb-be-content').first().click()
await page.keyboard.type('/')
await page.waitForTimeout(180)
r.slashHasAttach = await page.locator('.kb-be-slash-item', { hasText: '插入文件' }).count()
await page.keyboard.press('Escape')
await page.locator('.kb-be-attach-add').click()
await page.waitForSelector('.kb-be-attach-modal', { timeout: 6000 })
r.modal = await page.evaluate(() => {
  const dialog = document.querySelector('.kb-be-attach-dialog')
  return {
    tabs: [...document.querySelectorAll('.kb-be-attach-tabs button:not(.kb-be-attach-close)')].map((b) => b.textContent.trim()),
    bg: dialog ? getComputedStyle(dialog).backgroundColor : '',
    choose: document.querySelector('.kb-be-attach-choose')?.textContent.trim() ?? '',
    hint: document.querySelector('.kb-be-attach-hint')?.textContent.trim() ?? '',
  }
})
r.noSizeLimit = !/2MB|大小不超过|大小限制|升级上传/i.test(r.modal.hint)

// 2) 在线文件：输入在线文档链接 + 显示名称，插入到当前块
await page.locator('.kb-be-attach-tabs button', { hasText: '在线文件' }).click()
await page.locator('.kb-be-attach-input').first().fill('docs.qq.com/doc/Dtest123')
await page.locator('.kb-be-attach-input').nth(1).fill('行测资料在线文档')
await page.locator('.kb-be-attach-insert').click()
await page.waitForTimeout(250)
r.online = await page.evaluate(() => {
  const item = document.querySelector('.kb-be-attach-item')
  const name = item?.querySelector('.kb-be-attach-name')
  return {
    count: document.querySelectorAll('.kb-be-attach-item').length,
    name: name?.textContent.trim() ?? '',
    title: name?.getAttribute('title') ?? '',
    size: item?.querySelector('.kb-be-attach-size')?.textContent.trim() ?? '',
    modalClosed: !document.querySelector('.kb-be-attach-modal'),
  }
})

// 3) 继续本地上传：隐藏 input 直传，不限制文件大小
await page.locator('.kb-be-attach-add').click()
await page.waitForSelector('.kb-be-attach-modal', { timeout: 6000 })
await page.locator('.kb-be-attach-choose input[type="file"]').setInputFiles({
  name: '本地说明.txt', mimeType: 'text/plain', buffer: Buffer.from('hello attachment'),
})
await page.waitForTimeout(300)
r.afterUpload = await page.evaluate(() => ({
  count: document.querySelectorAll('.kb-be-attach-item').length,
  names: [...document.querySelectorAll('.kb-be-attach-name')].map((n) => n.textContent.trim()),
}))

// 4) 保存后重载：在线文档与本地文件都应持久化
await page.keyboard.press('ControlOrMeta+S')
await page.waitForTimeout(500)
await page.reload()
await page.waitForSelector('.kb-be-editor .kb-be-attach-item', { timeout: 10000 })
r.afterReload = await page.evaluate(() => ({
  count: document.querySelectorAll('.kb-be-attach-item').length,
  names: [...document.querySelectorAll('.kb-be-attach-name')].map((n) => n.textContent.trim()),
  sizes: [...document.querySelectorAll('.kb-be-attach-size')].map((n) => n.textContent.trim()),
}))

console.log(JSON.stringify({ r, errors }, null, 2))
await browser.close()
const ok = errors.length === 0
  && r.slashHasAttach === 0
  && r.modal.tabs.join('/') === '本地文件/在线文件/@引用文档'
  && r.modal.bg.replace(/\s/g, '') === 'rgb(47,47,47)'
  && r.modal.choose === '选择文件(支持多选)'
  && r.noSizeLimit
  && r.online.count === 1 && r.online.name === '行测资料在线文档'
  && r.online.title.includes('https://docs.qq.com/doc/Dtest123') && r.online.size === '在线文档'
  && r.online.modalClosed
  && r.afterUpload.count === 2 && r.afterUpload.names.includes('本地说明.txt')
  && r.afterReload.count === 2
  && r.afterReload.names.includes('行测资料在线文档')
  && r.afterReload.sizes.includes('在线文档')
console.log(ok ? '\nE2E PASS: 插入文档弹窗三 tab 与在线文档引用验证通过' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)

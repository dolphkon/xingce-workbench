// E2E：知识库跨设备同步——打开文档不得刷新 updatedAt（防本地旧版压制云端新版）
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1366, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

const OLD_AT = 1000 // 模拟 Mac 本地旧版时间戳（远早于 Windows 云端写入）
const doc = {
  id: 'doc-cross-1',
  title: '跨端同步测试文档',
  content: 'Mac本地旧内容',
  blocks: [{ id: 'blk-old', type: 'text', html: 'Mac本地旧内容', text: 'Mac本地旧内容' }],
  category: '', tags: [], kind: 'md',
  createdAt: OLD_AT, updatedAt: OLD_AT,
}

const r = {}
try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  await page.evaluate((d) => {
    localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([d]))
  }, doc)
  await page.evaluate((d) => new Promise((resolve, reject) => {
    const req = indexedDB.open('xingce-workbench', 6)
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const db = req.result
      const tx = db.transaction(['docs'], 'readwrite')
      const store = tx.objectStore('docs')
      store.clear()
      store.put(d)
      tx.oncomplete = () => { db.close(); resolve(true) }
      tx.onerror = () => reject(tx.error)
    }
  }), doc)
  await page.reload({ waitUntil: 'domcontentloaded' })

  await page.goto(BASE + '#/knowledge?doc=doc-cross-1', { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.fw-doc-title', { timeout: 10000 })
  await page.waitForTimeout(400)

  r.title = await page.locator('.fw-doc-title').inputValue()
  r.textVisible = (await page.locator('.fw-doc-canvas').textContent() || '').includes('Mac本地旧内容')
  assert.equal(r.title, '跨端同步测试文档', '应打开注入的文档')
  assert.ok(r.textVisible, '文档正文应正常显示')

  // 关键：停留超过 800ms 自动保存周期，仅查看不应写库、不应刷新 updatedAt
  await page.waitForTimeout(1500)
  r.stored = await page.evaluate(() => {
    const arr = JSON.parse(localStorage.getItem('xingce-cache-v1-docs') || '[]')
    const d = arr.find((x) => x.id === 'doc-cross-1')
    return d ? { updatedAt: d.updatedAt, content: d.content } : null
  })
  assert.ok(r.stored, '文档应仍在缓存中')
  assert.equal(r.stored.updatedAt, OLD_AT,
    '仅打开文档不得刷新 updatedAt，否则本地旧版会在同步仲裁中压制 Windows 云端新版')
  assert.equal(r.stored.content, 'Mac本地旧内容', '仅查看不得改写正文内容')

  // 真实编辑仍须正常落盘并刷新 updatedAt（门控不能影响正常保存）
  await page.locator('.fw-doc-title').fill('改名后的标题')
  await page.waitForTimeout(1200)
  r.edited = await page.evaluate(() => {
    const arr = JSON.parse(localStorage.getItem('xingce-cache-v1-docs') || '[]')
    const d = arr.find((x) => x.id === 'doc-cross-1')
    return d ? { title: d.title, updatedAt: d.updatedAt } : null
  })
  assert.ok(r.edited, '编辑后文档应仍在缓存')
  assert.equal(r.edited.title, '改名后的标题', '真实编辑应正常保存标题')
  assert.ok(r.edited.updatedAt > OLD_AT, '真实编辑应刷新 updatedAt')

  // 云端新版落地（经应用数据层写入 + 同步事件，真实模拟另一设备的数据到达）
  await page.evaluate(async (d) => {
    const { put } = await import('/src/lib/db.ts')
    await put('docs', d)
    window.dispatchEvent(new Event('xingce-sync-applied'))
  }, { ...doc, title: 'Windows云端新版', updatedAt: Date.now() + 100000, blocks: [{ id: 'b2', type: 'text', html: 'Windows写入的新笔记', text: 'Windows写入的新笔记' }] })
  await page.waitForTimeout(500)
  r.cloudTitle = await page.locator('.fw-doc-title').inputValue()
  assert.equal(r.cloudTitle, 'Windows云端新版', '同步落地后应刷新正在查看的文档标题')

  r.errors = errors
  assert.deepEqual(errors, [], '不应有 JS 报错')
  console.log('e2e-doc-sync PASS ' + JSON.stringify(r))
} finally {
  await browser.close()
}

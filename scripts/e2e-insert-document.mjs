// 插入文档统一入口：斜杠创建附件块并弹窗，本地/在线/@引用三来源，引用项应用内打开与持久化
import { chromium } from 'playwright-core'

const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const DOC = 'e2e-insert-document'
const B = '.kb-be-editor [contenteditable]'
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const errors = []
const r = {}

async function fresh() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await ctx.addInitScript(({ id }) => {
    if (sessionStorage.getItem('e2e-insert-document-seeded')) return
    sessionStorage.setItem('e2e-insert-document-seeded', '1')
    const now = Date.now()
    localStorage.setItem('xingce-cache-v1-docs', JSON.stringify([
      { id, title: '插入文档 E2E', content: '', category: '', tags: [], kind: 'page', createdAt: now, updatedAt: now,
        blocks: [
          { id: 'b0', type: 'attachment', html: '', text: '', attachments: [] },
          { id: 'b1', type: 'text', html: '正文段落', text: '正文段落' },
        ] },
      { id: 'target-page', title: '行测备考指南', content: '', category: '', tags: [], kind: 'page', createdAt: now, updatedAt: now,
        blocks: [{ id: 'tp1', type: 'text', html: '目标文档', text: '目标文档' }] },
      { id: 'target-file', title: '真题合集.pdf', content: '', category: '', tags: [], kind: 'file', fileName: '真题合集.pdf',
        fileType: 'application/pdf', fileData: 'data:application/pdf;base64,SGVsbG8=', createdAt: now, updatedAt: now,
        blocks: [{ id: 'tf1', type: 'text', html: '', text: '' }] },
    ]))
    localStorage.setItem('xingce-kb-selected', id)
  }, { id: DOC })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto(`${BASE}#/knowledge?doc=${DOC}`)
  await page.waitForSelector(B, { timeout: 10000 })
  await page.waitForTimeout(250)
  return { page, ctx }
}

const attachHtml = (page) => page.locator('.kb-be-attach-block').first().evaluate((el) => el.innerHTML)

// 1) 斜杠「插入文档」→ 创建附件块并自动打开三 tab 弹窗
{
  const { page, ctx } = await fresh()
  await page.locator(B).nth(1).click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(150)
  await page.keyboard.type('/插入文档')
  await page.waitForTimeout(200)
  await page.locator('.kb-be-slash-item', { hasText: '插入文档' }).click()
  await page.waitForTimeout(220)
  r.slashModal = await page.locator('.kb-be-attach-modal').count()
  r.slashTabs = await page.locator('.kb-be-attach-tabs button:not(.kb-be-attach-close)').allInnerTexts()
  r.slashBlockType = await page.locator('.kb-be-block').nth(2).getAttribute('class')
  await ctx.close()
}

// 2) @引用：输入 @ 过滤项目文档，插入为可点击条目；点击应用内打开
{
  const { page, ctx } = await fresh()
  await page.locator('.kb-be-attach-add').click()
  await page.waitForSelector('.kb-be-attach-modal', { timeout: 6000 })
  await page.locator('.kb-be-attach-tabs button', { hasText: '@引用文档' }).click()
  r.refAllCount = await page.locator('.kb-be-attach-refs button').count()
  await page.locator('.kb-be-attach-input').fill('行测')
  await page.waitForTimeout(120)
  r.refFiltered = await page.locator('.kb-be-attach-refs button').allInnerTexts()
  await page.locator('.kb-be-attach-refs button').first().click()
  await page.waitForTimeout(220)
  r.refHtml = await attachHtml(page)
  r.refLabel = await page.locator('.kb-be-attach-size').first().innerText()
  r.refName = await page.locator('.kb-be-attach-name').first().innerText()
  // 点击引用条目 → 路由切到目标文档
  await page.locator('.kb-be-attach-name').first().click()
  await page.waitForTimeout(250)
  r.navigatedTo = await page.evaluate(() => location.hash)
  await ctx.close()
}

// 3) @引用文件类文档：用文件名搜索，确认能引用 PDF 类文档
{
  const { page, ctx } = await fresh()
  await page.locator('.kb-be-attach-add').click()
  await page.waitForSelector('.kb-be-attach-modal', { timeout: 6000 })
  await page.locator('.kb-be-attach-tabs button', { hasText: '@引用文档' }).click()
  await page.locator('.kb-be-attach-input').fill('真题')
  await page.waitForTimeout(120)
  await page.locator('.kb-be-attach-refs button').first().click()
  await page.waitForTimeout(200)
  r.fileRefName = await page.locator('.kb-be-attach-name').first().innerText()
  await ctx.close()
}

// 4) 本地文件 + 在线文件 + @引用：三种来源可共存于同一附件块并持久化
{
  const { page, ctx } = await fresh()
  await page.locator('.kb-be-attach-add').click()
  await page.locator('.kb-be-attach-choose input[type="file"]').setInputFiles({
    name: '本地笔记.txt', mimeType: 'text/plain', buffer: Buffer.from('hello'),
  })
  await page.waitForTimeout(220)
  await page.locator('.kb-be-attach-add').click()
  await page.locator('.kb-be-attach-tabs button', { hasText: '在线文件' }).click()
  await page.locator('.kb-be-attach-input').first().fill('https://docs.qq.com/doc/Dmix')
  await page.locator('.kb-be-attach-input').nth(1).fill('在线讲义')
  await page.locator('.kb-be-attach-insert').click()
  await page.waitForTimeout(220)
  await page.locator('.kb-be-attach-add').click()
  await page.locator('.kb-be-attach-tabs button', { hasText: '@引用文档' }).click()
  await page.locator('.kb-be-attach-input').fill('行测')
  await page.locator('.kb-be-attach-refs button').first().click()
  await page.waitForTimeout(220)
  r.mixedNames = await page.locator('.kb-be-attach-name').allInnerTexts()
  await page.waitForFunction(() => {
    const docs = JSON.parse(localStorage.getItem('xingce-cache-v1-docs') || '[]')
    const doc = docs.find((d) => d.id === 'e2e-insert-document')
    return (doc?.blocks?.find((b) => b.type === 'attachment')?.attachments?.length ?? 0) >= 3
  }, { timeout: 8000 }).catch(() => {})
  const stored = await page.evaluate(() => {
    const docs = JSON.parse(localStorage.getItem('xingce-cache-v1-docs') || '[]')
    const doc = docs.find((d) => d.id === 'e2e-insert-document')
    return doc?.blocks?.find((b) => b.type === 'attachment')?.attachments?.map((a) => a.name) ?? []
  })
  r.storedNames = stored
  await page.reload()
  await page.waitForSelector(B, { timeout: 10000 })
  await page.waitForTimeout(350)
  r.afterReloadBlocks = await page.evaluate(() => ({
    blocks: document.querySelectorAll('.kb-be-block').length,
    attachItems: document.querySelectorAll('.kb-be-attach-item').length,
    html: document.querySelector('.kb-be-attach-block')?.innerHTML.slice(0, 200) ?? '',
  }))
  r.persistedNames = await page.locator('.kb-be-attach-name').allInnerTexts()
  await ctx.close()
}

console.log(JSON.stringify({ r, errors }, null, 2))
await browser.close()
const ok = errors.length === 0
  && r.slashModal === 1 && r.slashTabs.join('/') === '本地文件/在线文件/@引用文档'
  && /kb-be-attachment/.test(r.slashBlockType || '')
  && r.refAllCount === 2 && r.refFiltered.length === 1 && /行测备考指南/.test(r.refFiltered[0])
  && /打开文档：行测备考指南/.test(r.refHtml) && r.refLabel === '项目文档' && r.refName === '行测备考指南'
  && r.navigatedTo.includes('target-page')
  && r.fileRefName === '真题合集.pdf'
  && r.mixedNames.length === 3 && r.mixedNames.includes('本地笔记.txt')
  && r.mixedNames.includes('在线讲义') && r.mixedNames.includes('行测备考指南')
  && r.storedNames.length === 3 && r.persistedNames.length === 3
console.log(ok ? '\nE2E PASS: 插入文档三来源、@引用应用内打开与持久化验证通过' : '\nE2E FAIL')
process.exit(ok ? 0 : 1)

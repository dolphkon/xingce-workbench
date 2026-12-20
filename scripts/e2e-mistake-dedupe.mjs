// E2E：错题库内容级去重——模拟「同题跨类别/套卷重复录入 + 云同步多端副本」，
// 启动后错题库列表/刷题/详情三界面均只剩一条，且用户字段（笔记/图片/复习进度）合并保留。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const BASE = process.env.E2E_BASE || 'http://localhost:5173/'
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const result = { errors: [], steps: {} }
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('pageerror', (err) => result.errors.push(String(err).slice(0, 200)))

// 注入 3 条同题重复错题（不同 id，题干/选项/模块相同），分别带不同用户字段。
// 用一次性标记只在首次注入，reload 不重置，保证幂等验证真实。
await page.addInitScript(() => {
  if (sessionStorage.getItem('__e2e_mistake_dedupe_seeded')) return
  sessionStorage.setItem('__e2e_mistake_dedupe_seeded', '1')
  const base = {
    title: '从所给的四个选项中，选择最合适的一个填入问号处，使之呈现一定的规律性：',
    type: '判断推理', options: ['见上图A', '见上图B', '见上图C', '见上图D'],
    answer: 'B', userAnswer: 'A', analysis: '正确答案：B。', tags: ['在线试卷'],
    material: '', materialHtml: '', materialImages: [], images: [],
    reviewCount: 0, correctCount: 0, createdAt: 1, updatedAt: 2,
  }
  const dupes = [
    { ...base, id: 'dupe-1', images: ['data:image/png;base64,AAA'], updatedAt: 100 },
    { ...base, id: 'dupe-2', notes: '<b>我的复盘笔记</b>', reviewCount: 3, ebStage: 2, updatedAt: 200 },
    { ...base, id: 'dupe-3', analysisHtml: '<img src="x">', images: ['data:image/png;base64,BBB'], updatedAt: 150 },
  ]
  localStorage.setItem('xingce-cache-v1-mistakes', JSON.stringify(dupes))
  localStorage.setItem('xingce-deleted-v1-mistakes', JSON.stringify([]))
  localStorage.removeItem('xingce-mistake-dedupe-v1')
})

await page.goto(BASE + '#/mistakes', { waitUntil: 'domcontentloaded' })
// 等启动自愈：墓碑出现两条重复 id + 去重标记写入
await page.waitForFunction(
  () => {
    try {
      const deleted = JSON.parse(localStorage.getItem('xingce-deleted-v1-mistakes') || '[]')
      return deleted.includes('dupe-1') && deleted.includes('dupe-3')
        && Boolean(localStorage.getItem('xingce-mistake-dedupe-v1'))
    } catch {
      return false
    }
  },
  null,
  { timeout: 30000 },
).catch(() => undefined)
await page.waitForTimeout(500)

// 1) 错题库列表：同题干标题只出现一次
const listCount = await page.evaluate((title) => {
  const els = Array.from(document.querySelectorAll('.item-title'))
  return els.filter((el) => (el.textContent || '').includes(title.slice(0, 12))).length
}, '从所给的四个选项中，选择最合适的一个填入问号处')
result.steps.listCount = listCount

// 2) store 层：合并后只剩一条，用户字段合并保留
const stored = await page.evaluate(() => {
  const list = JSON.parse(localStorage.getItem('xingce-cache-v1-mistakes') || '[]')
  const deleted = JSON.parse(localStorage.getItem('xingce-deleted-v1-mistakes') || '[]')
  return {
    live: list.map((q) => q.id),
    deleted,
    notes: list[0]?.notes,
    analysisHtml: list[0]?.analysisHtml,
    reviewCount: list[0]?.reviewCount,
    ebStage: list[0]?.ebStage,
    images: list[0]?.images,
    mark: localStorage.getItem('xingce-mistake-dedupe-v1'),
  }
})
result.steps.stored = stored

// 3) 刷题页：同题在刷题序列只出现一次（通过 DOM 题干计数）
await page.goto(BASE + '#/mistakes/practice', { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(800)
const practiceCount = await page.evaluate((title) => {
  const text = document.body.innerText || ''
  return text.split(title.slice(0, 12)).length - 1
}, '从所给的四个选项中，选择最合适的一个填入问号处')
result.steps.practiceCount = practiceCount

// 4) 幂等：刷新后 store 不变、标记稳定
const mark1 = stored.mark
await page.reload({ waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1000)
const second = await page.evaluate(() => {
  const list = JSON.parse(localStorage.getItem('xingce-cache-v1-mistakes') || '[]')
  return { live: list.map((q) => q.id), mark: localStorage.getItem('xingce-mistake-dedupe-v1') }
})
result.steps.secondVisit = second

await browser.close()

const ok = result.errors.length === 0
  && listCount === 1
  && practiceCount <= 1
  && stored.live.length === 1
  && stored.deleted.includes('dupe-1') && stored.deleted.includes('dupe-3')
  && stored.notes === '<b>我的复盘笔记</b>'
  && stored.analysisHtml === '<img src="x">'
  && stored.reviewCount === 3 && stored.ebStage === 2
  && stored.images.length === 2
  && Boolean(mark1)
  && second.live.length === 1 && second.mark === mark1

console.log(JSON.stringify({ ok, ...result }, null, 2))
if (!ok) {
  console.error('E2E FAIL: 错题库内容级去重未达预期')
  process.exit(1)
}
console.log('E2E PASS: 错题库内容级去重')

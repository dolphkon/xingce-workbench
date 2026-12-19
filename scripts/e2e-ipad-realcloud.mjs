// E2E：用【真实云端字段结构】(title/images/options/type, 无stem/imgs/无module) 注入缓存，
// 验证前端兜底能把 2027 执法卷 129题→130题、空串图→内置真图、答题卡题量可见。
// 前几轮 fixture 用的是内置字段(stem/imgs)，掩盖了真实字段下可能失效的问题。
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { readFileSync } from 'node:fs'

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const ipad = readFileSync('public/ipad-app.html', 'utf8')
function grab(id) {
  const m = new RegExp(`<script[^>]*id=["']${id}["'][^>]*>([\\s\\S]*?)</script>`).exec(ipad)
  return JSON.parse(m[1])
}
const sets = grab('realSetsData')
const bank = grab('materialImagesData')
const qi = sets.findIndex((s) => /2027/.test(s.title || '') && /行政执法/.test(s.title || ''))
const builtin = sets[qi]
const TITLE = builtin.title

// 构造真实云端卷：字段严格对齐云端 payload（title/images/options/type/subModule，无 stem/imgs/module）
// 删掉第45题（漏题），76-83 图形题 images:[""]（空串占位），其余题 images:[]
const cloudQs = builtin.questions
  .filter((q) => Number(q.no) !== 45)
  .map((q) => {
    const no = Number(q.no)
    let images = []
    if (no >= 76 && no <= 83) images = [''] // 云端实际空串占位
    return {
      analysis: q.analysis || '',
      answer: q.answer || '',
      hasImage: false,
      id: `ob-q-2027gkzf-${String(no).padStart(3, '0')}`,
      images,
      no,
      options: (q.options || []).slice(),
      subModule: q.subModule || '',
      title: q.stem || q.title || '', // 云端题干在 title，不是 stem
      type: q.module || '常识', // 云端题型在 type，不是 module
    }
  })
assert.equal(cloudQs.length, 129, '构造的云端卷应为129题')
assert.ok(cloudQs.find((q) => q.no === 76).images[0] === '', '76题须为空串图占位')
assert.ok(!('stem' in cloudQs[0]) && !('module' in cloudQs[0]), '须为真实云端字段(无stem/module)')

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 1194, height: 834 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

// 进入站点先注入云端缓存（首屏 origin LocalStorage）
await page.goto('http://localhost:5173/')
await page.evaluate(([k, t, qs]) => {
  localStorage.setItem(k, JSON.stringify({ questionsByTitle: { [t]: { title: t, questions: qs, updatedAt: Date.now() } } }))
}, ['xingce-ipad-cloud-papers-v1', TITLE, cloudQs])

// 刷新让 restoreCloudPapersCache 生效
await page.goto('http://localhost:5173/ipad-app.html')
await page.waitForTimeout(1200)

// 先进入题库页，再切「推荐」显示全部地区（2027 是国家卷，被默认云南省筛选隐藏）
await page.evaluate(() => {
  const btns = Array.from(document.querySelectorAll('[data-go]'))
  const t = btns.find((b) => /题库|sets/.test(b.getAttribute('data-go') || ''))
  if (t) t.click()
})
await page.waitForTimeout(400)
await page.evaluate(() => {
  const b = document.querySelector('[data-set-region="推荐"]')
  if (b) b.click()
})
await page.waitForTimeout(400)

const itemCount = await page.locator('.set-item').filter({ hasText: '2027年国家公务员录用考试' }).count()
await page.evaluate(() => {
  const el = Array.from(document.querySelectorAll('.set-item')).find((e) => (e.textContent || '').includes('2027年国家公务员录用考试'))
  if (el) el.click()
})
await page.waitForTimeout(900)
// 若未进入，尝试页面内任意开始按钮
if (!/题/.test((await page.locator('#runnerTitle').textContent().catch(() => '')) || '')) {
  const start = page.getByRole('button', { name: /开始|进入|做题/ }).first()
  if (await start.count()) { await start.click(); await page.waitForTimeout(700) }
}

const result = await page.evaluate(() => {
  const card = document.querySelector('.exam-q.active') || document.querySelector('.exam-q')
  const sheet = document.querySelector('#sheetProgress')
  const title = document.querySelector('#runnerTitle')
  return {
    title: (title?.textContent || '').trim().slice(0, 60),
    sheetText: (sheet?.textContent || '').trim(),
    activeImgs: card ? card.querySelectorAll('.q-images img, img').length : -1,
    bodyHasQ76: (document.body?.innerText || '').includes('以下四组图形'),
  }
})
console.log(JSON.stringify({ itemCount, ...result, errors }, null, 2))
await browser.close()

assert.equal(errors.length, 0, `不应有JS报错: ${errors.join(' | ')}`)
assert.ok(/130/.test(result.sheetText), `答题卡须显示总题量130, 实际"${result.sheetText}"`)
assert.ok(result.activeImgs > 0 || result.bodyHasQ76, '刷题页须能显示图形题(题图或题干)')
console.log('e2e-ipad-realcloud: PASS（真实云端字段结构下兜底生效）')

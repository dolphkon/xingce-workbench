// 一期架构地基回归：uid 唯一性 / owner 常量 / 种子前缀 / 存储抽象层边界
// 纯 Node 测试：不依赖浏览器，浏览器行为（迁移幂等、老数据兼容）由 E2E 覆盖。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { uid } = await import('../node_modules/.cache/arch-uid.mjs')
const { LOCAL_OWNER, ALL_STORES } = await import('../node_modules/.cache/arch-owner.mjs')
const { loadBankIndex } = await import('../node_modules/.cache/bank-index.mjs')

const cases = []
const check = (name, fn) => cases.push({ name, fn })

check('uid 连续两次调用结果不同', () => {
  const a = uid(), b = uid()
  if (a === b) throw new Error(`uid 重复: ${a}`)
  if (!a || typeof a !== 'string') throw new Error(`uid 非法: ${a}`)
})

check('uid 1000 次无碰撞', () => {
  const seen = new Set()
  for (let i = 0; i < 1000; i++) {
    const id = uid()
    if (seen.has(id)) throw new Error(`第 ${i} 次碰撞: ${id}`)
    seen.add(id)
  }
})

check('owner 常量为 local 且 store 清单齐全', () => {
  if (LOCAL_OWNER !== 'local') throw new Error(`LOCAL_OWNER=${LOCAL_OWNER}`)
  const expected = ['mistakes', 'docs', 'mothers', 'plans', 'categories', 'folders', 'papers', 'practiceRecords', 'bank']
  if (ALL_STORES.length !== expected.length || expected.some((s) => !ALL_STORES.includes(s))) {
    throw new Error(`ALL_STORES=${JSON.stringify(ALL_STORES)}`)
  }
})

check('officialBank 全部 id 以 ob- 开头（与用户 UUID 区分）', () => {
  const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/officialBank.json'), 'utf8'))
  const bad = seed.filter((q) => !String(q.id).startsWith('ob-'))
  if (bad.length) throw new Error(`${bad.length} 条种子 id 非 ob- 前缀，例: ${bad[0].id}`)
})

check('存储边界：IndexedDB 直接调用只在 db.ts 出现', () => {
  const srcDir = path.join(ROOT, 'src')
  const offenders = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) { walk(full); continue }
      if (!/\.(ts|tsx)$/.test(entry.name)) continue
      if (full.endsWith(path.join('lib', 'db.ts'))) continue
      const text = fs.readFileSync(full, 'utf8')
      if (/indexedDB\.open|\bopenDB\s*\(/.test(text)) offenders.push(path.relative(ROOT, full))
    }
  }
  walk(srcDir)
  if (offenders.length) throw new Error(`越界直接访问存储: ${offenders.join(', ')}`)
})

check('bankIndex 加载成功且结构与种子元数据一致', async () => {
  const index = await loadBankIndex()
  if (!index || !Array.isArray(index.sets)) throw new Error(`索引结构非法: ${JSON.stringify(index)}`)
  const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/officialBankMeta.json'), 'utf8'))
  if (index.sig && index.sig !== meta.sig) {
    throw new Error(`索引 sig=${index.sig} 与 meta sig=${meta.sig} 不一致`)
  }
  // 一期 sets 为空（尚未拆包）；二期拆包后应非空且字段齐全
  for (const s of index.sets) {
    if (!s.id || !s.file || !s.sig || typeof s.total !== 'number' || typeof s.imageCount !== 'number') {
      throw new Error(`分册条目字段缺失: ${JSON.stringify(s)}`)
    }
  }
})

let failed = 0
for (const c of cases) {
  try { await c.fn(); console.log(`PASS ${c.name}`) }
  catch (e) { failed++; console.log(`FAIL ${c.name}\n  ${e.message}`) }
}
console.log(failed ? `\n${failed}/${cases.length} failed` : `\nAll ${cases.length} cases passed`)
process.exit(failed ? 1 : 0)

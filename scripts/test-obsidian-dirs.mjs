/**
 * test-obsidian-dirs.mjs — 校验 Obsidian 题库模块目录顺序与写回映射
 *
 * 背景：Obsidian 原生只按名称排序，模块文件夹用「01-政治理论 ... 06-资料分析」
 * 数字前缀实现公考做题顺序。写回题库时文件系统目录名要带前缀，但 frontmatter
 * 的 module 必须保持纯名（build.js 靠它归类题库）。本测试锁定这两个契约。
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PROJECT = path.resolve(HERE, '..')
const ESBUILD = path.join(PROJECT, 'node_modules', '.bin', 'esbuild')
const CACHE = path.join(PROJECT, 'node_modules', '.cache', 'obsidian-sync.mjs')
const VAULT = process.env.OBSIDIAN_VAULT || '/Users/kondolph/WorkBuddy/xingce-vault'
const BANK_DIR = path.join(VAULT, '01-题库')

// 打包 obsidianSync.ts 后只调用纯映射函数，不触发 idb / 目录授权等浏览器 API
execFileSync(ESBUILD, [
  path.join(PROJECT, 'src', 'lib', 'obsidianSync.ts'),
  '--bundle', '--format=esm', '--platform=node',
  `--outfile=${CACHE}`, '--log-level=error',
], { cwd: PROJECT })
const mod = await import(pathToFileURL(CACHE).href + `?t=${Date.now()}`)

let pass = 0
let fail = 0
function check(label, cond, detail) {
  if (cond) { pass++; console.log(`  ✓ ${label}`) }
  else { fail++; console.error(`  ✗ ${label}${detail ? ` — ${detail}` : ''}`) }
}

const ORDERED_DIRS = [
  '01-政治理论', '02-常识判断', '03-言语理解',
  '04-数量关系', '05-判断推理', '06-资料分析',
]

console.log('【Obsidian 目录写回映射】')
const dirCases = [
  ['政治理论', '01-政治理论'],
  ['常识', '02-常识判断'],       // 主站用「常识」，vault 目录带前缀
  ['常识判断', '02-常识判断'],
  ['言语理解', '03-言语理解'],
  ['数量关系', '04-数量关系'],
  ['判断推理', '05-判断推理'],
  ['资料分析', '06-资料分析'],
  ['未知模块', '未知模块'],      // 历史/自定义模块保留原样
]
for (const [input, expected] of dirCases) {
  check(`toVaultDir(${input}) = ${expected}`, mod.toVaultDir(input) === expected, mod.toVaultDir(input))
}

console.log('【frontmatter module 保持纯名】')
check('toVaultModule(常识) = 常识判断', mod.toVaultModule('常识') === '常识判断', mod.toVaultModule('常识'))
check('toVaultModule(政治理论) 不带序号', mod.toVaultModule('政治理论') === '政治理论', mod.toVaultModule('政治理论'))
check('toVaultDir 不改变 toVaultModule 输出', mod.toVaultModule('言语理解') === '言语理解')

console.log('【题目模板 frontmatter module 无序号】')
const md = mod.buildVaultMarkdown({
  id: 'ob-q-e2e-001', category: '单选题', module: '常识',
  subModule: '', source: '', answer: 'A', analysis: '',
  materialHtml: '', stem: '题干', options: ['A', 'B', 'C', 'D'], createdAt: Date.now(),
})
check('module: 常识判断（无 02- 前缀）', /^module: 常识判断$/m.test(md), (md.match(/^module:.*$/m) || [])[0])
check('buildVaultMarkdown 未抛错', typeof md === 'string' && md.includes('## 题干'))

console.log('【Obsidian 文件树按名称排序 = 公考做题顺序】')
if (fs.existsSync(BANK_DIR)) {
  const dirs = fs.readdirSync(BANK_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .filter((n) => n !== 'attachments')
    .sort((a, b) => a.localeCompare(b, 'zh'))
  check('6 个模块目录顺序正确', JSON.stringify(dirs.slice(0, 6)) === JSON.stringify(ORDERED_DIRS), dirs.join(' / '))
  // 2026-12-12 起题目按「模块目录/来源子目录/」归档，需递归统计。
  const countMd = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((sum, e) => {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) return sum + countMd(full)
    return sum + (e.name.endsWith('.md') ? 1 : 0)
  }, 0)
  const total = ORDERED_DIRS.reduce((n, d) => {
    const dir = path.join(BANK_DIR, d)
    if (!fs.existsSync(dir)) return n
    return n + countMd(dir)
  }, 0)
  check('模块目录题目总数 > 0', total > 0, `total=${total}`)
  const nested = ORDERED_DIRS.some((d) =>
    fs.existsSync(path.join(BANK_DIR, d)) &&
    fs.readdirSync(path.join(BANK_DIR, d), { withFileTypes: true }).some((e) => e.isDirectory())
  )
  check('题目已按来源子目录归档', nested)
} else {
  console.log('  (跳过：vault 目录不存在，仅校验纯函数)')
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)

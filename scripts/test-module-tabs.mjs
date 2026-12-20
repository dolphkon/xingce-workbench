// 回归：错题库模块 tab 的「常识/常识判断」归一去重、置顶顺序、选中态按考试类别持久化
import assert from 'node:assert/strict'
import {
  canonicalModuleName, orderModuleTabs, buildModuleTabs, readActiveModule, writeActiveModule,
  readActiveExam, writeActiveExam,
} from '../node_modules/.cache/module-tabs.mjs'

let passed = 0
function check(name, cond, detail) {
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`)
  passed += 1
  console.log(`  ✓ ${name}`)
}

console.log('— 模块名归一化 —')
check('常识 → 常识判断', canonicalModuleName('常识') === '常识判断')
check('常识判断 保持不变', canonicalModuleName('常识判断') === '常识判断')
check('空值 → 空串', canonicalModuleName(undefined) === '' && canonicalModuleName(null) === '')
check('首尾空白清理', canonicalModuleName('  常识  ') === '常识判断')
check('其他模块不变', canonicalModuleName('言语理解') === '言语理解')

console.log('— 置顶排序 —')
const ordered = orderModuleTabs(['言语理解', '数量关系', '常识', '资料分析', '政治理论', '判断推理'])
check('政治理论第一', ordered[0] === '政治理论', ordered.join(','))
check('常识判断第二', ordered[1] === '常识判断', ordered.join(','))
check('其余保持原相对顺序', ordered.slice(2).join(',') === '言语理解,数量关系,资料分析,判断推理', ordered.join(','))
check('常识与常识判断去重', !ordered.includes('常识') && ordered.filter((n) => n === '常识判断').length === 1, ordered.join(','))
check('不存在政治理论时不占位', orderModuleTabs(['言语理解', '常识']).join(',') === '常识判断,言语理解')

console.log('— tab 生成（有题模块 + 自定义模块）—')
const categories = [
  { id: 'seed-category-1', name: '言语理解' },
  { id: 'seed-category-2', name: '数量关系' },
  { id: 'seed-category-3', name: '判断推理' },
  { id: 'seed-category-4', name: '资料分析' },
  { id: 'seed-category-5', name: '常识判断' },
  { id: 'user-cat-1', name: '政治理论' },
  { id: 'user-cat-2', name: '常识' }, // 用户自定义的同义模块，应与 seed 常识判断合并
]
const activeItems = [
  { type: '常识' }, { type: '常识判断' }, { type: '常识' }, { type: '政治理论' }, { type: '言语理解' },
]
const tabs = buildModuleTabs(activeItems, categories)
check('tab 首两位为政治理论/常识判断', tabs.slice(0, 2).join(',') === '政治理论,常识判断', tabs.join(','))
check('同义模块只出一个 tab', tabs.filter((n) => n === '常识判断').length === 1 && !tabs.includes('常识'), tabs.join(','))
check('空预置模块不显示', !tabs.includes('数量关系') && !tabs.includes('判断推理') && !tabs.includes('资料分析'), tabs.join(','))
check('有题的言语理解显示', tabs.includes('言语理解'), tabs.join(','))
check('全空错题时仅保留非预置/置顶模块', buildModuleTabs([], categories).join(',') === '政治理论,常识判断', buildModuleTabs([], categories).join(','))

console.log('— 选中态按考试类别持久化 —')
// 用内存 Storage 模拟 localStorage（模块内 safeStorage 走全局 localStorage）
const mem = new Map()
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
  clear: () => mem.clear(),
}
check('无记录默认全部', readActiveModule('行测') === '全部')
writeActiveModule('行测', '常识')
check('写入后归一化读回', readActiveModule('行测') === '常识判断')
check('另一类别不受影响（默认全部）', readActiveModule('职测A类') === '全部')
writeActiveModule('职测A类', '政治理论')
check('类别间互不干扰', readActiveModule('行测') === '常识判断' && readActiveModule('职测A类') === '政治理论')
writeActiveModule('行测', '全部')
check('可重置为全部', readActiveModule('行测') === '全部')

console.log('— 考试类别持久化（跨类别返回的根因修复）—')
check('无记录类别返回空串', readActiveExam() === '')
writeActiveExam('模考行测')
check('写入后读回类别', readActiveExam() === '模考行测')
writeActiveExam('职测A类')
check('类别覆盖更新', readActiveExam() === '职测A类')
check('类别与模块 tab 存储互不干扰（写类别不影响已存的模块 tab）', readActiveModule('职测A类') === '政治理论' && readActiveModule('行测') === '全部')

console.log(`\n模块 tab 回归：${passed} 项断言全过 PASS`)

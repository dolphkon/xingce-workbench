// 错题库考试类别改造回归测试：左侧竖排 6 类 tab + 右侧模块按类别隔离/联动
// 防复发点：① 6 类常量齐全 ② 历史数据缺省归行测 ③ 同名模块跨类别共存 ④ 模块/错题/录入/刷题全链路带类别
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const types = read('src/types.ts')
const cats = read('src/lib/categories.ts')
const mistakes = read('src/features/mistakes/MistakesPage.tsx')
const form = read('src/features/mistakes/MistakeForm.tsx')
const manager = read('src/features/categories/CategoryManager.tsx')
const practice = read('src/features/mistakes/PracticePage.tsx')
const css = read('src/styles/global.css')

// ① 6 类常量（顺序固定）+ 默认行测 + 兼容函数
const EXPECTED_CATS = ['行测', '模考行测', '职测A类', '职测C类', '模考职测A类', '模考职测C类']
const declaredCats = types.match(/EXAM_CATEGORIES = \[([^\]]*)\] as const/)?.[1] ?? ''
const actualCats = [...declaredCats.matchAll(/'([^']+)'/g)].map((m) => m[1])
assert.deepEqual(actualCats, EXPECTED_CATS, `考试类别顺序应为：${EXPECTED_CATS.join(' / ')}`)
assert.ok(/EXAM_CATEGORIES = \[[\s\S]*?\] as const/.test(types), 'EXAM_CATEGORIES 应为只读常量元组')
assert.ok(types.includes("DEFAULT_EXAM_CATEGORY: ExamCategory = '行测'"), '默认类别必须是行测')
assert.ok(/examCategoryOf\(value\?: string\): ExamCategory[\s\S]*?\?\? DEFAULT_EXAM_CATEGORY/.test(types), '历史数据缺省必须归一到行测')
assert.ok(types.includes('examCategory?: string'), 'Mistake 需带 examCategory 字段')
assert.ok(/interface QuestionCategory[\s\S]*?examCategory\?: string/.test(types), 'QuestionCategory 需带 examCategory 字段')

// ② 数据层：按类别过滤 + 同名模块跨类别共存 + 种子归行测
assert.ok(/readCategories\(examCategory\?: ExamCategory \| string\)/.test(cats), 'readCategories 需支持按类别过滤')
assert.ok(cats.includes('examCategoryOf(c.examCategory) === examCategoryOf(examCategory)'), '过滤须用归一后的类别比较')
assert.ok(cats.includes('examCategoryOf(item.examCategory)}\\u0000${name || item.id}'), '去重键必须含考试类别，否则跨类别同名模块被合并')
assert.ok(cats.includes("examCategory: '行测'"), '预置模块必须归到行测')

// ③ 错题库页面：左侧竖排 tab + 联动
assert.ok(mistakes.includes('EXAM_CATEGORIES.map'), '左侧竖排 tab 必须由 6 类常量渲染')
assert.ok(mistakes.includes('className="exam-cat-nav"'), '需有左侧竖排容器')
assert.ok(mistakes.includes('switchExamCategory'), '切换类别需有独立处理（重置筛选+重载模块）')
assert.ok(mistakes.includes('setCategories(readCategories(next))'), '切换类别必须重载该类别的模块配置')
assert.ok(/examCategoryOf\(i\.examCategory\) === examCategory/.test(mistakes), '错题列表必须按类别过滤')
assert.ok(mistakes.includes('examCategory={examCategory}'), '模块管理弹窗需接收当前类别')
assert.ok(mistakes.includes('exam: examCategory'), '专项刷题链接需带当前类别')
// 右上角三按钮：归档库 / 错题重刷 / 录入错题，全局渲染，所有类别 tab 下均可见
assert.ok(mistakes.includes('> 归档库'), '右上角按钮需恢复为「归档库」')
assert.ok(mistakes.includes('> 错题重刷'), '右上角「专项刷题」需为「错题重刷」')
assert.ok(mistakes.includes('录入错题'), '右上角需保留「录入错题」')
assert.ok(!mistakes.includes('艾宾浩斯复盘'), '不应残留旧按钮文字「艾宾浩斯复盘」')
assert.ok(!mistakes.includes('> 专项刷题'), '不应残留旧按钮文字「专项刷题」')
assert.ok(/<div className="header-actions">[\s\S]*?<\/div>/.test(mistakes), '三按钮需在全局 header-actions 中渲染（每个类别 tab 均可见）')

// ④ 模块管理：按类别增删，新增模块归属当前类别
assert.ok(/examCategory\?: ExamCategory/.test(manager), '模块管理需支持类别参数')
assert.ok(manager.includes('readCategories(category)'), '管理弹窗需只加载当前类别模块')
assert.ok(manager.includes('examCategory: category'), '新增模块需归属当前类别')
// 模块展开区同时维护题型与知识点（考点）
assert.ok(manager.includes('新增题型，如：片段阅读'), '模块展开区需保留「新增题型」入口')
assert.ok(manager.includes('新增知识点，如：主旨概括'), '模块展开区需增加「新增知识点」输入入口')
assert.ok(manager.includes('aria-label="新增知识点"'), '知识点输入需有可访问标签')
assert.ok(manager.includes('points: d.points.includes(value) ? d.points : [...d.points, value]'), '添加题型必须同步写入考点')
assert.ok(manager.includes('points: d.points.filter((p) => p !== type)'), '删除题型必须同步移除同名考点')
assert.ok(manager.includes('typePoints: syncTypePoints(d.typePoints, value, true)'), '新增知识点须同步到各题型考点映射')
assert.ok(!manager.includes('category-type-points'), '不应再渲染旧式题型对应考点矩阵区块')
assert.ok(manager.includes('className="category-body"'), '题型与知识点应双列并排展示')
assert.ok(css.includes('.category-body-single'), '单列降级样式需保留')
assert.ok(/@media \(max-width: 700px\)[\s\S]*?\.category-body/.test(css), '窄屏双列应降级为单列')

// ⑤ 录入表单：继承类别并写回
assert.ok(/examCategory\?: ExamCategory/.test(form), '录入表单需接收类别')
assert.ok(form.includes('examCategoryOf(initial?.examCategory ?? examCategory)'), '编辑时以题目自身类别为准、新建继承页面类别')
assert.ok(form.includes('examCategory: formExamCategory'), '保存时必须写入类别，防止归错 tab')
assert.ok(form.includes('readCategories(formExamCategory)'), '表单模块下拉需按类别过滤')

// ⑥ 专项刷题：显式 exam 参数才过滤，兼容老链接
assert.ok(practice.includes('params.has(\'exam\')'), '只有显式 exam 参数才按类别过滤，兼容历史链接')
assert.ok(practice.includes('filterByExam && examCategoryOf(item.examCategory) !== examCategory'), '刷题需按类别过滤')

// ⑦ 样式：竖排 + 窄屏横排降级
assert.ok(css.includes('.exam-cat-nav {'), '需有左侧竖排样式')
assert.ok(css.includes('.exam-cat-tab.active'), '需有选中态样式')
assert.ok(/@media \(max-width: 900px\)[\s\S]*?\.exam-cat-nav/.test(css), '窄屏需降级为横排滚动')

console.log('test-exam-category: PASS (7 组断言)')

// 校验官方种子题库不含 8 类已知坑（数据层回归）
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const bank = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/officialBank.json'), 'utf8'))
const errors = []
const opt = (q) => Array.isArray(q.options) ? q.options : Object.values(q.options || {})

for (const q of bank) {
  const stem = q.stem || ''
  const opts = opt(q)

  // 1) 全部已上架卷的逻辑填空横线必须是 ____、不含 NBSP、无 OCR 断行横线残留
  // （2022/2026 历史卷曾整批缺横线或断成 `_\n—`，2023/2024 曾漏横线）
  if (/填入画横线|填入文中画横线/.test(stem)) {
    if (stem.includes('\u00a0')) errors.push(`${q.id}: 逻辑填空含 NBSP`)
    if (!stem.includes('____')) errors.push(`${q.id}: 逻辑填空缺 ____ 横线`)
    if (/_\s*\n\s*[—一－]/.test(stem)) errors.push(`${q.id}: 逻辑填空横线 OCR 断行残留`)
  }
  // 2) 图片内链空/不存在由 sync 保证，此处查 base64 图完整性
  for (const img of q.images || []) {
    if (typeof img === 'string' && !/^data:image\//.test(img)) errors.push(`${q.id}: 图片非 data URL`)
  }
  // 3) 类比推理短题干保留结构助词空格
  if (/相当于|之于/.test(stem) && stem.length < 100) {
    if (/[一-龥](对于|相当于|之于)[一-龥]/.test(stem)) errors.push(`${q.id}: 类比题干缺语义空格`)
  }
  // 4) 分数题不得写「见上图」
  if (opts.some((o) => /见上图|见上方插图/.test(String(o))) && /\d+\s*\/\s*\d+/.test(stem)) {
    errors.push(`${q.id}: 分数题选项写「见上图」`)
  }
  // 5) 选项串材料：超长选项含年份/题号粘连
  for (const o of opts) {
    const s = String(o)
    if (s.length > 100 && /\d{4}年|第[一二三四五六七八九十]+[.、]|\d{2,3}[.．]/.test(s.slice(60))) {
      errors.push(`${q.id}: 选项疑似串入邻题材料`)
    }
  }
  // 6) 材料含邻题题号粘连
  if (/[A-D]\s*[.．]\s*[A-D]\s*[.．]\s*\d{2,3}\s*[.．]/.test(q.material || '')) {
    errors.push(`${q.id}: 材料含邻题题号粘连`)
  }
  // 7) 逻辑填空多空：横线数 = 选项第一项词数；选项各空以空格分隔
  if (/填入画横线|填入文中画横线/.test(stem) && opts.length >= 4) {
    const nblank = (stem.match(/____/g) || []).length
    const nword = String(opts[0] || '').trim().split(/\s+/).filter(Boolean).length
    if (nword >= 2 && nblank !== nword) errors.push(`${q.id}: 逻辑填空横线${nblank}条≠选项${nword}词`)
    if (nword >= 2 && opts.some((o) => {
      const s = String(o).trim()
      return s && !/\s/.test(s) && s.replace(/[^\u4e00-\u9fa5]/g, '').length >= 6
    })) errors.push(`${q.id}: 多空选项无空格分隔（答案挤在一起）`)
  }
  // 8) 选项串入模块大标题
  if (opts.some((o) => /[一二三四五六]\s*[.．、]\s*(数量关系|言语理解|判断推理|资料分析|常识判断|政治理论)[：:]|本部分包括(表达与理解|图形推理|四类)|在这部分试题中，每道题呈现一段表述数字关系的文字/.test(String(o)))) {
    errors.push(`${q.id}: 选项串入模块大标题`)
  }
}

if (errors.length) {
  console.error(`种子题库质量检查失败，${errors.length} 处：`)
  for (const e of errors.slice(0, 30)) console.error(' ', e)
  process.exit(1)
}
console.log(`✅ 种子题库质量检查通过（${bank.length} 题，8 类坑均无）`)

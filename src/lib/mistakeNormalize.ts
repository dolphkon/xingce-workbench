/**
 * mistakeNormalize.ts — 错题读取层归一化（跨端同步兼容）。
 *
 * 背景：iPad 端在 45aeb4f 修复之前，套卷答错入库时把「共用材料」拼进 title，
 * 形如「【共用材料】…【题目】…」，且没有独立 material 字段。这些旧错题已上云
 * （store='mistakes'），Web 端同步下来后若原样显示，材料与题干会混成一坨。
 * iPad 端用 splitLegacyMistakeText 兜底，本文件是 Web 端的同口径实现。
 *
 * 纯函数、零浏览器依赖，可在 Node 单测中独立验证。
 */
export interface MistakeLike {
  title: string
  material?: string
  materialHtml?: string
}

/**
 * 把旧格式错题归一化为「纯题干 title + 独立 material」。
 * - title 含【题目】标记：拆出材料与题干，material 缺失时补上。
 * - material 已存在且 title 以它开头：去掉重复前缀（旧版平铺数据）。
 * - 已是新格式：原样返回（不新建对象，避免正常数据每次读取都产生引用变化）。
 */
export function normalizeMistakePayload<T extends MistakeLike>(m: T): T {
  const title = String(m.title ?? '')
  if (title.includes('【题目】')) {
    const { material, stem } = splitLegacyMistake(title, m.material)
    const next: T = { ...m, title: stem || title }
    if (!m.material && material) next.material = material
    return next
  }
  if (m.material && title.startsWith(m.material)) {
    return { ...m, title: title.slice(m.material.length).replace(/^[\s\n]+/, '') }
  }
  return m
}

/** 兼容 iPad 端历史「【共用材料】X【题目】Y」以外的纯材料前缀写法 */
export function splitLegacyMistake(title: string, material?: string): { stem: string; material: string } {
  const t = String(title ?? '')
  const m = String(material ?? '')
  const hit = /^【共用材料】([\s\S]*?)【题目】([\s\S]*)$/.exec(t)
  let stem = t
  let mat = m
  if (hit) {
    if (!mat) mat = hit[1]
    stem = hit[2]
  }
  if (mat && stem.indexOf(mat) === 0) stem = stem.slice(mat.length).replace(/^[\s\n]+/, '')
  return { stem: stem.trim(), material: mat.trim() }
}

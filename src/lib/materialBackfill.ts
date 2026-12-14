/**
 * materialBackfill.ts — 资料分析错题材料回填（跨端同步兼容）。
 *
 * 背景：iPad 套卷答错上云的错题只带题干/选项/答案，material/images 全空，
 * Web 端同步下来后资料分析题看不到共用材料图表。官方题库里有同题材料，
 * 但整包 18MB 不宜为单题加载。这里预生成轻量补丁（materialPatch.json，
 * 仅含确实缺料题的题干指纹 + 材料 + 图），按指纹匹配、懒加载一次、内存缓存。
 *
 * 回填通过 put 持久化（IndexedDB + localStorage 双写），并随云同步上云，
 * 一次回填后该题永久有材料，无需每次读取都匹配。
 */
import type { Mistake } from '../types'
import { put } from './db'

interface PatchItem {
  k: string
  title: string
  material: string
  materialHtml: string
  images: string[]
}

interface MaterialPatch {
  version: number
  items: PatchItem[]
}

/** 题干指纹：去空白与常见标点，兼容两端格式差异 */
export function stemFingerprint(title: string): string {
  return String(title ?? '').replace(/\s+/g, '').replace(/[，。、（）()：:；;？?！!“”"《》·\-—（）()]/g, '')
}

/** 纯函数：判断错题是否缺材料（资料分析 + 材料字段与图片全空） */
export function needsMaterialBackfill(item: Mistake): boolean {
  if (item.type !== '资料分析') return false
  if (item.material || item.materialHtml) return false
  return !(item.materialImages?.length) && !(item.images?.length)
}

let patchPromise: Promise<MaterialPatch> | null = null

function loadPatch(): Promise<MaterialPatch> {
  if (!patchPromise) {
    patchPromise = import('../data/materialPatch.json')
      .then((m) => m.default as unknown as MaterialPatch)
      .catch(() => ({ version: 0, items: [] }))
  }
  return patchPromise
}

/**
 * 为缺材料的资料分析错题回填材料并持久化。
 * 返回回填后的新对象；无需回填或找不到匹配时返回 null（不改动原对象）。
 */
export async function backfillMistakeMaterial(item: Mistake): Promise<Mistake | null> {
  if (!needsMaterialBackfill(item)) return null
  const patch = await loadPatch()
  const key = stemFingerprint(item.title)
  const hit = patch.items.find((entry) => stemFingerprint(entry.title) === key || entry.k === key)
  if (!hit) return null
  const next: Mistake = {
    ...item,
    material: hit.material || item.material,
    materialHtml: hit.materialHtml || item.materialHtml,
    materialImages: hit.images.slice(),
    images: hit.images.length ? [] : item.images,
    updatedAt: Date.now(),
  }
  await put('mistakes', next)
  return next
}

/**
 * mistakeDedupeBoot.ts — 错题库内容级去重的启动自愈（浏览器侧）。
 *
 * 与读取层去重（hooks.useCollection）互补：读取层保证界面立即无重复；
 * 本模块在启动时把 store 里真正的重复错题合并为一条、其余走墓碑删除，
 * 并以 now 作为 updatedAt 写回，确保云同步覆盖其它端副本，避免重复反复被拉回。
 *
 * 触发用「数据摘要」：数据变化（污染/同步/新增）才重跑，稳定后零开销跳过；
 * 合并保留用户字段（笔记/图片/解析/复习进度），幂等安全。
 */
import { listAll, put, remove } from './db'
import { emitSyncApplied, readDeleted } from './snapshot'
import { planMistakeDedupe } from './mistakeDedupe'
import type { Mistake } from '../types'

const DEDUPE_KEY = 'xingce-mistake-dedupe-v1'

/** 轻量摘要：id + updatedAt + 图数 + 笔记长度，判断错题数据是否变化 */
function mistakeDigest(items: Mistake[]): string {
  const parts = [...items]
    .filter((q) => q && q.id)
    .sort((a, b) => String(a.id).localeCompare(String(b.id)))
    .map((q) => `${q.id}:${q.updatedAt ?? 0}:${(q.images ?? []).length}:${(q.notes ?? '').length}`)
  const str = parts.join('|')
  let h = 5381
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0
  return `${parts.length}.${(h >>> 0).toString(36)}`
}

function readMark(): string | null {
  try {
    return window.localStorage.getItem(DEDUPE_KEY)
  } catch {
    return null
  }
}

function writeMark(digest: string): void {
  try {
    window.localStorage.setItem(DEDUPE_KEY, digest)
  } catch {
    // 写失败下次重跑，幂等安全
  }
}

/** 启动自愈：合并重复错题并墓碑删除；返回合并组数（无变化返回 null） */
export async function autoDedupeMistakes(): Promise<{ merged: number } | null> {
  if (typeof window === 'undefined') return null
  const local = await listAll('mistakes')
  if (!local.length) return null
  const digest = mistakeDigest(local)
  if (readMark() === digest) return null

  const plan = planMistakeDedupe(local, readDeleted('mistakes'), Date.now())
  if (plan.toPut.length || plan.toDelete.length) {
    for (let i = 0; i < plan.toPut.length; i += 20) {
      await Promise.all(plan.toPut.slice(i, i + 20).map((item) => put('mistakes', item)))
    }
    for (let i = 0; i < plan.toDelete.length; i += 20) {
      await Promise.all(plan.toDelete.slice(i, i + 20).map((id) => remove('mistakes', id)))
    }
    // 已挂载的列表/刷题/详情页监听该事件，重新读取即可看到去重后的数据
    emitSyncApplied()
  }
  // 记录对账后的目标摘要：本会话内不再重复扫描
  const after = await listAll('mistakes')
  writeMark(mistakeDigest(after))

  return { merged: plan.merged }
}

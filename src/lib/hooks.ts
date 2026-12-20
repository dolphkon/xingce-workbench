import { useCallback, useEffect, useState } from 'react'
import { listAll, readCachedAll, type EntityMap, type StoreName } from './db'
import { SYNC_EVENT } from './sync'
import { dedupeMistakes } from './mistakeDedupe'

/**
 * 集合读取：首帧直接用本地缓存渲染，IndexedDB 在后台刷新。
 * 因此切换页面不再出现「加载中」，保存后调用 refresh() 也会立即更新列表。
 */
export function useCollection<K extends StoreName>(store: K) {
  // 只读视图：错题库按内容指纹去重（同一题跨类别/套卷重复录入 + 云同步多端副本），
  // 列表/刷题/详情三处都走本 hook，一处去重即可全界面生效；不改 store、不碰写入与同步路径。
  const view = useCallback((data: EntityMap[K][]): EntityMap[K][] => (
    store === 'mistakes' ? dedupeMistakes(data as never) as EntityMap[K][] : data
  ), [store])
  const [items, setItems] = useState<EntityMap[K][]>(() => view(readCachedAll(store)))
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)

  const refresh = useCallback(() => {
    setItems(view(readCachedAll(store))) // 同步生效，不等数据库
    setTick((value) => value + 1)
  }, [store, view])

  useEffect(() => {
    const onApplied = () => setItems(view(readCachedAll(store)))
    window.addEventListener(SYNC_EVENT, onApplied)
    return () => window.removeEventListener(SYNC_EVENT, onApplied)
  }, [store, view])

  useEffect(() => {
    let active = true
    listAll(store)
      .then((data) => {
        if (active) {
          setItems(view(data))
          setError(null)
        }
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : '数据加载失败')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [store, tick, view])

  return { items, loading, error, refresh }
}

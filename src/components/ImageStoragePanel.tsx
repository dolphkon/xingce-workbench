/**
 * 设置面板里的图片云存储开关 + 存量图片迁移。
 * 打开（默认）：新上传图片外置到 Storage，云端 payload 不再携带 base64；
 * 关闭：所有图片退回 dataURL 存本地（出问题时的秒级回滚开关）。
 * 开关只影响「新上传/新解析」，已有 cloud:// 引用始终能被正确读取。
 */
import { useEffect, useState } from 'react'
import { CLOUD_AVAILABLE } from '../lib/cloud'
import { imageStorageEnabled, migrateAllImages, setImageStorageEnabled } from '../lib/imageStore'
import { listAll, put, type StoreName } from '../lib/db'
import { emitSyncApplied } from '../lib/sync'
import { isDataUrl } from '../lib/imageRef'
import { Icon } from './ui'

const MIGRATABLE: StoreName[] = ['mistakes', 'mothers', 'bank', 'docs', 'papers']

export default function ImageStoragePanel() {
  const [enabled, setEnabled] = useState(imageStorageEnabled)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    const onStorage = () => setEnabled(imageStorageEnabled())
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const toggle = () => {
    const next = !enabled
    setImageStorageEnabled(next)
    setEnabled(next)
    setNotice(next ? '已开启：新图片将存云端' : '已关闭：新图片存本地；已有云端图片仍可正常查看')
  }

  /** 扫描可迁移 store，把存量 dataURL 上传并写回；完成后触发同步 */
  const migrate = async () => {
    if (!CLOUD_AVAILABLE || busy) return
    setBusy(true)
    setNotice('正在扫描存量图片…')
    try {
      const groups = await Promise.all(MIGRATABLE.map(async (store) => {
        const items = await listAll(store)
        return items
          .filter((item) => (item as { images?: string[] }).images?.some(isDataUrl)
            || (item as { materialImages?: string[] }).materialImages?.some(isDataUrl))
          .map((item) => ({ store, id: item.id, payload: item as unknown as Record<string, unknown> }))
      }))
      const entries = groups.flat()
      if (!entries.length) {
        setNotice('没有需要迁移的存量图片')
        return
      }
      const result = await migrateAllImages(
        entries,
        // bump updatedAt：让外置后的 cloud:// 引用成为「较新」版本推送上云，
        // 否则与云端旧 dataURL 时间戳相同，同步判为新旧相等而不推，云端仍挂着大 base64。
        async (store, _id, payload) => {
          await put(store as StoreName, { ...payload, updatedAt: Date.now() } as never)
        },
        (done, total) => setNotice(`正在迁移 ${done}/${total}…`),
      )
      emitSyncApplied()
      setNotice(`迁移完成：${result.migrated} 项已外置${result.failed ? `，${result.failed} 项失败（保留本地图）` : ''}`)
    } catch (err) {
      setNotice(`迁移失败：${err instanceof Error ? err.message : '未知错误'}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="is-panel">
      <button type="button" className="is-row" onClick={toggle} disabled={!CLOUD_AVAILABLE}
        title={CLOUD_AVAILABLE ? '切换图片云存储' : '当前域名不支持云存储（GitHub Pages 等本地模式）'}>
        <span className="is-label">
          图片云存储
          <span className="is-desc">{CLOUD_AVAILABLE ? '图片存云端，跨设备按需加载' : '仅发布域名可用，当前走本地存储'}</span>
        </span>
        <span className={`is-switch${enabled && CLOUD_AVAILABLE ? ' on' : ''}`} aria-hidden="true" />
      </button>
      {CLOUD_AVAILABLE && (
        <button type="button" className="btn btn-sm is-migrate" onClick={() => void migrate()} disabled={busy || !enabled}>
          <Icon name="refresh" size={14} /> {busy ? '迁移中…' : '迁移存量图片到云端'}
        </button>
      )}
      {notice && <p className="is-notice" onClick={() => setNotice(null)} role="status">{notice} · 点击关闭</p>}
    </div>
  )
}

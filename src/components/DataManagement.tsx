import { useRef, useState, type ChangeEvent } from 'react'
import { clearAll, exportAll, importAll } from '../lib/db'
import { clearPlans, loadPlans, savePlans } from '../lib/plans'
import { useAuth } from '../lib/auth'
import { emitSyncApplied } from '../lib/sync'
import type { BackupData } from '../types'
import { ConfirmDialog, Icon } from './ui'

/**
 * 设置面板内的数据管理：备份导出 / 导入 / 清空。
 * 操作后广播 SYNC_EVENT，让总览等已挂载页面即时刷新统计，不需要页面自己持有刷新函数。
 */
export default function DataManagement() {
  const fileRef = useRef<HTMLInputElement>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const { sync } = useAuth()

  const handleExport = async () => {
    try {
      const data = await exportAll()
      data.plans = await loadPlans()
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `行测工作台备份-${new Date().toISOString().slice(0, 10)}.json`
      anchor.click()
      URL.revokeObjectURL(url)
      setNotice('备份文件已下载')
    } catch (err) {
      setNotice(`导出失败：${err instanceof Error ? err.message : '未知错误'}`)
    }
  }

  const handleImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    try {
      const parsed = JSON.parse(await file.text()) as BackupData
      await importAll(parsed)
      if (Array.isArray(parsed.plans)) await savePlans(parsed.plans)
      emitSyncApplied()
      void sync(true)
      setNotice(`导入成功：错题 ${parsed.mistakes?.length ?? 0} / 文档 ${parsed.docs?.length ?? 0} / 母题 ${parsed.mothers?.length ?? 0} / 计划 ${parsed.plans?.length ?? 0}`)
    } catch (err) {
      setNotice(`导入失败：${err instanceof Error ? err.message : '文件格式不正确'}`)
    }
    event.target.value = ''
  }

  const handleClear = async () => {
    await clearAll()
    await clearPlans()
    setConfirmClear(false)
    emitSyncApplied()
    void sync(true)
    setNotice('所有数据已清空')
  }

  return (
    <div className="settings-data-management">
      <div className="settings-data-actions">
        <button className="btn btn-sm" onClick={() => void handleExport()}>
          <Icon name="download" size={14} /> 导出备份
        </button>
        <button className="btn btn-sm" onClick={() => fileRef.current?.click()}>
          <Icon name="upload" size={14} /> 导入备份
        </button>
        <button className="btn btn-sm settings-data-danger" onClick={() => setConfirmClear(true)}>
          <Icon name="trash" size={14} /> 清空数据
        </button>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        onChange={(event) => void handleImport(event)}
        style={{ display: 'none' }}
      />
      <p className="settings-hint">数据仅存于本机浏览器，请勿清理站点数据</p>
      {notice && (
        <div className="settings-notice" onClick={() => setNotice(null)} role="status">
          {notice} · 点击关闭
        </div>
      )}
      {confirmClear && (
        <ConfirmDialog
          message="将永久删除所有错题、知识文档、母题和学习计划，此操作不可撤销。建议先导出备份。"
          onCancel={() => setConfirmClear(false)}
          onConfirm={() => void handleClear()}
        />
      )}
    </div>
  )
}

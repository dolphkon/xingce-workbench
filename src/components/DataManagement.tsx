import { useRef, useState, type ChangeEvent } from 'react'
import { clearAll, exportAll, importAll } from '../lib/db'
import { clearPlans, loadPlans, savePlans } from '../lib/plans'
import { useAuth } from '../lib/auth'
import { emitSyncApplied } from '../lib/sync'
import { startLocalReset } from '../lib/localReset'
import type { BackupData } from '../types'
import { ConfirmDialog, Icon, Modal } from './ui'

/**
 * 设置面板内的数据管理：备份导出 / 导入 / 清空。
 * 操作后广播 SYNC_EVENT，让总览等已挂载页面即时刷新统计，不需要页面自己持有刷新函数。
 */
export default function DataManagement() {
  const fileRef = useRef<HTMLInputElement>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)
  const { sync, available } = useAuth()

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

  const handleResetLocal = () => {
    setConfirmReset(false)
    // 写入重置标记并整页刷新，由 CloudResetGate 在干净页面上清理本地并引导重新登录/云端恢复
    startLocalReset()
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
        <button
          className="btn btn-sm settings-data-reset"
          onClick={() => setConfirmReset(true)}
          disabled={!available}
          title={available ? '清除本机本项目的本地数据后，重新微信登录并自动从云端覆盖恢复最新数据' : '当前域名不支持云同步，无法从云端恢复数据'}
        >
          <Icon name="refresh" size={14} /> 清除本地缓存并同步云端
        </button>
      </div>
      {!available && (
        <p className="settings-hint">当前访问域名未开通云同步，清除本地数据后将无法从云端恢复，已停用该入口。</p>
      )}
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
      {confirmReset && (
        <Modal
          title="清除本地缓存并同步云端"
          onClose={() => setConfirmReset(false)}
          wide
          footer={
            <>
              <button className="btn" onClick={() => setConfirmReset(false)}>取消</button>
              <button className="btn btn-danger data-reset-confirm-btn" onClick={handleResetLocal}>
                清除并重新登录
              </button>
            </>
          }
        >
          <div className="data-reset-confirm">
            <p>将清除<b>当前浏览器中「行测工作台」的本地数据</b>，清理范围仅限本项目（当前站点），不影响其他网站或其他账号的数据，<b>也不会删除云端数据</b>：</p>
            <ul>
              <li>错题、题库、知识文档、母题、学习计划、文件夹、分类、试卷、刷题记录等本地数据与缓存</li>
              <li>待推送同步队列、图片缓存、剪贴板缓存、界面偏好与本地配置</li>
              <li>本机上的云登录会话（清除后需要重新微信登录）</li>
            </ul>
            <p>清除完成后会进入重新登录步骤，微信登录成功后<b>自动从云端拉取最新数据并覆盖本地</b>，恢复完成前应用保持锁定。</p>
            <p className="data-reset-warning"><b>注意：</b>尚未同步到云端的本地改动会随清除丢失且不可恢复，建议先「导出备份」。</p>
          </div>
        </Modal>
      )}
    </div>
  )
}

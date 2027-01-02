import { useCallback, useEffect, useRef, useState } from 'react'
import { signInWithWechat } from '../lib/sync'
import { readResetMarker, RESET_MARKER_KEY, type ResetMarker } from '../lib/resetMarker'
import { enterAfterReset, runClearPhase, runCloudRestorePhase, withResetFlowLock } from '../lib/localReset'
import { Icon } from './ui'

const STEP_LABELS = ['清除本地数据', '微信重新登录', '从云端恢复最新数据']

/** OAuth 回调回到站点根路径时 URL 上会带 code / error 参数 */
function hasOAuthCallback(): boolean {
  try {
    const params = new URLSearchParams(window.location.search)
    return params.has('code') || params.has('error')
  } catch {
    return false
  }
}

function activeStepOf(marker: ResetMarker): number {
  if (marker.phase === 'clearing') return 0
  if (marker.phase === 'awaiting-login') return 1
  if (marker.phase === 'syncing') return 2
  if (marker.phase === 'done') return STEP_LABELS.length
  // error：停在哪一步失败就高亮哪一步
  if (marker.stage === 'clear') return 0
  if (marker.stage === 'login') return 1
  return 2
}

/**
 * 重置门禁页：本地数据清除 → 重新微信登录 → 云端覆盖恢复 全程接管整个界面。
 * 未完成前不渲染主应用，避免产生新的本地改动或半同步状态；刷新 / OAuth 回跳后从标记续跑。
 */
export default function CloudResetGate() {
  const [marker, setMarker] = useState<ResetMarker | null>(() => readResetMarker())
  const [actionError, setActionError] = useState<string | null>(null)
  const [loginBusy, setLoginBusy] = useState(false)
  const [taskBusy, setTaskBusy] = useState(false)
  const startedRef = useRef(false)
  const enteredRef = useRef(false)

  const runTask = useCallback((kind: 'clear' | 'restore') => {
    setActionError(null)
    setTaskBusy(true)
    void withResetFlowLock(async () => {
      const current = readResetMarker()
      if (!current) return
      if (kind === 'clear') {
        if (current.phase !== 'clearing') return
        setMarker({ ...current })
        const next = await runClearPhase()
        setMarker(next)
        return
      }
      if (current.phase === 'clearing' || current.phase === 'done') return
      // 立即切到同步中状态，让点击重试后马上看到反馈
      setMarker({ ...current, phase: 'syncing', stage: undefined, error: undefined, updatedAt: Date.now() })
      const next = await runCloudRestorePhase()
      setMarker(next)
    }).catch((err) => {
      setActionError(err instanceof Error ? err.message : '操作失败，请重试')
    }).finally(() => {
      setTaskBusy(false)
    })
  }, [])

  // 其他标签页推进了流程（例如在另一页完成了登录/恢复）：同步展示最新状态
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== RESET_MARKER_KEY) return
      const next = readResetMarker()
      if (!next) {
        // 另一标签页已完成并移除了标记：本页也回到应用
        window.location.reload()
        return
      }
      setMarker(next)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  // 首挂载：按标记阶段自动续跑（清库 / 崩溃后继续拉取 / OAuth 回跳后自动恢复）
  useEffect(() => {
    if (startedRef.current) return
    startedRef.current = true
    const initial = readResetMarker()
    if (!initial) {
      window.location.reload()
      return
    }
    setMarker(initial)
    if (initial.phase === 'clearing') runTask('clear')
    else if (initial.phase === 'syncing') runTask('restore')
    else if (initial.phase === 'awaiting-login' && hasOAuthCallback()) runTask('restore')
  }, [runTask])

  const phase = marker?.phase ?? 'clearing'
  const failedAt = phase === 'error' ? marker?.stage ?? 'pull' : null
  const activeStep = marker ? activeStepOf(marker) : 0

  const handleLogin = async () => {
    setActionError(null)
    setLoginBusy(true)
    try {
      const err = await signInWithWechat()
      if (err) setActionError(err)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '发起微信登录失败，请重试')
    } finally {
      setLoginBusy(false)
    }
  }

  const handleRetry = () => {
    if (failedAt === 'clear') runTask('clear')
    else runTask('restore')
  }

  const handleEnter = useCallback(() => {
    if (enteredRef.current) return
    enteredRef.current = true
    enterAfterReset()
  }, [])

  // 云端数据完整落地后自动进入应用：留 1.5s 展示同步完成结果与恢复条数，期间可点按钮立即进入
  useEffect(() => {
    if (marker?.phase !== 'done' || enteredRef.current) return
    const timer = window.setTimeout(handleEnter, 1500)
    return () => window.clearTimeout(timer)
  }, [marker?.phase, handleEnter])

  return (
    <div className="cloud-reset-gate" data-phase={phase} data-stage={failedAt ?? ''} role="dialog" aria-modal="true" aria-label="清除本地数据并同步云端">
      <div className="cloud-reset-card">
        <div className="cloud-reset-brand">行测工作台</div>
        <h1 className="cloud-reset-title">清除本地数据并同步云端</h1>
        <ol className="cloud-reset-steps">
          {STEP_LABELS.map((label, index) => {
            const done = activeStep > index
            const active = activeStep === index && phase !== 'done'
            const failed = failedAt !== null && activeStep === index
            return (
              <li
                key={label}
                className={`cloud-reset-step${done ? ' done' : ''}${active ? ' active' : ''}${failed ? ' failed' : ''}`}
                data-state={failed ? 'failed' : done ? 'done' : active ? 'active' : 'pending'}
              >
                <span className="cloud-reset-step-dot">{done ? <Icon name="check" size={12} /> : index + 1}</span>
                <span className="cloud-reset-step-label">{label}</span>
              </li>
            )
          })}
        </ol>

        {phase === 'clearing' && (
          <div className="cloud-reset-body" data-state="clearing">
            <p className="cloud-reset-status"><span className="cloud-reset-spinner" aria-hidden="true" /> 正在清除本浏览器中行测工作台的本地数据…</p>
            <p className="cloud-reset-sub">仅清理当前站点下本项目的数据与登录会话，不影响其他网站，也不会删除云端数据。</p>
          </div>
        )}

        {phase === 'awaiting-login' && (
          <div className="cloud-reset-body" data-state="awaiting-login">
            <p className="cloud-reset-status">本地数据已清除，请重新微信登录</p>
            <p className="cloud-reset-sub">
              登录成功后会自动从云端拉取最新数据并覆盖本地。恢复完成前应用保持锁定，不会写入新的本地改动。
            </p>
            {marker?.error && <div className="cloud-reset-error" role="alert">{marker.error}</div>}
            {actionError && <div className="cloud-reset-error" role="alert">{actionError}</div>}
            <button className="btn btn-primary cloud-reset-login" onClick={() => void handleLogin()} disabled={loginBusy || taskBusy}>
              <Icon name="refresh" size={15} /> {loginBusy ? '正在前往微信登录…' : '微信登录并继续'}
            </button>
            <p className="cloud-reset-sub cloud-reset-scope">
              清理范围：错题 / 题库 / 知识文档 / 母题 / 学习计划 / 文件夹 / 分类 / 试卷 / 刷题记录、本地缓存与待同步队列、界面偏好、本机登录会话。
            </p>
          </div>
        )}

        {phase === 'syncing' && (
          <div className="cloud-reset-body" data-state="syncing">
            <p className="cloud-reset-status"><span className="cloud-reset-spinner" aria-hidden="true" /> 正在从云端拉取最新数据并覆盖本地…</p>
            <p className="cloud-reset-sub">已清除本地旧数据。云端数据完整写入本地前不会进入应用，请勿关闭页面。</p>
          </div>
        )}

        {phase === 'error' && (
          <div className="cloud-reset-body" data-state="error">
            <p className="cloud-reset-status cloud-reset-status-error">
              {failedAt === 'clear' ? '清除本地数据失败' : failedAt === 'login' ? '登录状态确认失败' : '从云端恢复数据失败'}
            </p>
            <div className="cloud-reset-error" role="alert">{marker?.error || actionError || '未知错误'}</div>
            <p className="cloud-reset-sub">
              应用保持锁定，不会进入半同步状态。{failedAt === 'clear'
                ? '请点击重试重新清理本地数据。'
                : '本地数据不会被写入半截内容，点击重试会重新从云端完整拉取并覆盖。'}
            </p>
            {actionError && actionError !== marker?.error && <div className="cloud-reset-error" role="alert">{actionError}</div>}
            <div className="cloud-reset-actions">
              <button className="btn btn-primary cloud-reset-retry" onClick={handleRetry} disabled={taskBusy || loginBusy}>
                <Icon name="refresh" size={15} /> {taskBusy ? '重试中…' : '重试'}
              </button>
              {failedAt !== 'clear' && (
                <button className="btn cloud-reset-relogin" onClick={() => void handleLogin()} disabled={loginBusy || taskBusy}>
                  重新微信登录
                </button>
              )}
            </div>
          </div>
        )}

        {phase === 'done' && (
          <div className="cloud-reset-body" data-state="done">
            <p className="cloud-reset-status cloud-reset-status-done">
              <Icon name="check" size={16} /> 同步完成
            </p>
            <p className="cloud-reset-result">{marker?.message || `已从云端恢复 ${marker?.pulled ?? 0} 项最新数据`}</p>
            <p className="cloud-reset-sub">
              本地数据已与云端最新数据一致{marker?.user?.name ? `（${marker.user.name}）` : ''}，即将自动进入应用。
            </p>
            <button className="btn btn-primary cloud-reset-enter" onClick={handleEnter}>
              立即进入应用
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

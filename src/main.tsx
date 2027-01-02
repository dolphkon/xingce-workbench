import React from 'react'
import ReactDOM from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import App from './App'
import CloudResetGate from './components/CloudResetGate'
import { AuthProvider } from './lib/auth'
import { hasResetMarker } from './lib/resetMarker'
import { initTheme } from './lib/theme'
import './styles/global.css'

initTheme()

/**
 * 重置门禁分流：处于「清除本地数据并同步云端」流程（含等待重新登录/恢复/失败/完成待确认）时，
 * 只渲染门禁页而不渲染主应用，避免启动种子、自动同步或用户操作在恢复完成前写入本地产生不一致状态。
 */
function Root() {
  return hasResetMarker() ? <CloudResetGate /> : <App />
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <HashRouter>
      <AuthProvider>
        <Root />
      </AuthProvider>
    </HashRouter>
  </React.StrictMode>,
)

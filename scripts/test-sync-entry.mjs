// 回归：云同步入口收敛到设置面板，顶部不再显示显眼头像/长提示
import { readFileSync } from 'node:fs'

const root = new URL('../src/', import.meta.url).pathname
const layout = readFileSync(root + 'components/Layout.tsx', 'utf8')
const css = readFileSync(root + 'styles/global.css', 'utf8')
const ui = readFileSync(root + 'components/ui.tsx', 'utf8')
let pass = 0
const ok = (cond, msg) => {
  if (!cond) throw new Error('断言失败: ' + msg)
  pass++
}

const mistakes = readFileSync(root + 'features/mistakes/MistakesPage.tsx', 'utf8')

const syncBlock = layout.slice(
  layout.indexOf('function WorkbuddySyncPanel()'),
  layout.indexOf('function GlobalGithubConfigModal()'),
)
const topbarSyncBlock = layout.slice(
  layout.indexOf('function TopbarSyncButton()'),
  layout.indexOf('function GlobalGithubConfigModal()'),
)

// 1. 顶部栏不再有显眼的头像/同步按钮
ok(!layout.includes('TopbarAvatar'), 'Layout 不再定义 TopbarAvatar')
ok(!layout.includes('<TopbarAvatar />'), '顶部栏不再渲染头像按钮')
ok(!layout.includes('topbar-avatar'), 'Layout 不含头像样式类名')
ok(!css.includes('topbar-avatar'), '样式表已移除头像规则')
ok(!css.includes('avatar-pulse'), '移除头像脉冲动画')
ok(!ui.includes('  user: <>'), '移除不再使用的 user 图标')

// 2. 同步入口完整保留在设置面板账户区
ok(layout.includes('<WorkbuddySyncPanel />'), '设置面板仍保留同步面板')
ok(layout.includes('<div className="settings-section-title">账户</div>'), '同步仍在账户区')
ok(layout.includes('aria-label="设置"'), '顶部设置入口仍在')
ok(syncBlock.includes('signIn'), '登录能力保留')
ok(syncBlock.includes('sync(true)'), '手动同步能力保留')
ok(syncBlock.includes('signOut'), '退出登录能力保留')

// 3. 文案精简
ok(!syncBlock.includes('点击登录微信账号，开启跨设备云同步'), '移除冗长登录提示')
ok(!syncBlock.includes('登录后在其它设备登录同一微信账号，即可自动同步全部数据'), '移除未登录长说明')
ok(!syncBlock.includes('换设备后登录同一微信账号，数据自动保持一致'), '移除已登录长说明')
ok(syncBlock.includes("{sessionExpired ? '重新登录' : '扫码登录'}"), '登录按钮文案精简')
ok(syncBlock.includes('登录已过期'), '过期提示保留一行短说明')

// 4. 按钮弱化：并排小按钮，退出不再是醒目危险按钮
ok(syncBlock.includes('className="sync-actions"'), '同步按钮改为并排行')
ok(!syncBlock.includes('btn-danger'), '退出不再使用危险色按钮')
ok(syncBlock.includes('onClick={() => void signOut()}>退出</button>'), '退出按钮精简为「退出」')
ok(css.includes('.sync-actions { display: flex; gap: 8px; }'), '并排按钮样式存在')

// 5. 顶部极简同步入口：小图标在设置按钮左侧，未登录登录/已登录同步，样式低调
ok(layout.includes('<TopbarSyncButton />'), '顶部栏须渲染极简同步入口')
ok(topbarSyncBlock.includes('topbar-sync-mini'), '顶部同步入口使用低调样式类')
ok(topbarSyncBlock.includes('if (user && !sessionExpired) void sync(true); else void signIn()'), '未登录/过期点击登录、已登录点击同步')
ok(topbarSyncBlock.includes('sessionExpired'), '同步入口感知登录过期')
ok(css.includes('.topbar-settings {'), '顶部同步入口样式与设置按钮同区存在')

// 6. 错题库页面不再有醒目的云同步蓝色横幅（登录/同步按钮已收敛到顶部）
ok(!mistakes.includes("'当前未登录云同步"), '移除未登录蓝色提示横幅')
ok(!mistakes.includes('登录并同步'), '移除横幅上的「登录并同步」大按钮')
ok(!mistakes.includes('云同步已开启'), '移除已登录蓝色提示横幅')
ok(!mistakes.includes('onClick={() => void sync(true).then(() => refresh())}'), '移除横幅上的「立即同步」按钮')
ok(mistakes.includes('const { ready, user, sync, subscribeApplied } = useAuth()'), '错题库仅保留首屏同步所需字段')

console.log(`sync-entry: ${pass}/${pass} 断言通过`)

// 回归：文档/文件/文件夹/错题/题库校对保存后自动触发完整双向同步 + 顶部同步图标四态
// 覆盖：本地变更事件闭环、pauseSync 不回环、拉取落地必刷新、三态图标、看门狗、时间戳单调
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const root = new URL('../src/', import.meta.url).pathname
const read = (p) => readFileSync(root + p, 'utf8')
const authSrc = read('lib/auth.tsx')
const syncHookSrc = read('lib/syncHook.ts')
const syncSrc = read('lib/sync.ts')
const layoutSrc = read('components/Layout.tsx')
const cssSrc = read('styles/global.css')
const formSrc = read('features/mistakes/MistakeForm.tsx')
const bankFormSrc = read('features/bank/BankForm.tsx')
const bankPageSrc = read('features/bank/QuestionBankPage.tsx')

let n = 0
const ok = (cond, msg) => { assert.ok(cond, msg); n += 1 }

// ---------- ① 数据层：本地写入派发变更事件，云端落地(pause)不回环 ----------
ok(syncHookSrc.includes("export const LOCAL_CHANGE_EVENT = 'xingce-local-change'"), 'syncHook 须导出本地变更事件常量')
ok(/window\.dispatchEvent\(new CustomEvent\(LOCAL_CHANGE_EVENT/.test(syncHookSrc), 'notifySync 须派发本地变更事件')
ok(/export function notifySync[\s\S]*?if \(paused\) return[\s\S]*?LOCAL_CHANGE_EVENT/.test(syncHookSrc),
  'pauseSync 期间不得派发本地变更事件（防止云端落地被当成改动回环同步）')
ok(syncHookSrc.indexOf('hooks.forEach') < syncHookSrc.indexOf('LOCAL_CHANGE_EVENT, { detail'),
  '变更事件须在快推钩子之后派发，保证队列先入队')

// ---------- ② sync.ts：重导出事件 + 每次成功同步都刷新界面 ----------
ok(syncSrc.includes("export { LOCAL_CHANGE_EVENT } from './syncHook'"), 'sync 层须重导出本地变更事件供 auth 订阅')
ok(/emitSyncApplied\(\)\s*\n\s*return \{ ok: true/.test(syncSrc),
  '每次成功同步都须 emitSyncApplied，确保多端收敛到一致（不再只在有下载项时刷新）')
ok(!/if \(applies\.length\) emitSyncApplied\(\)/.test(syncSrc), '不得退回"仅下载项才刷新"的旧行为')

// ---------- ③ auth：订阅事件防抖触发完整同步 ----------
ok(authSrc.includes('LOCAL_CHANGE_EVENT'), 'auth 须订阅本地变更事件')
ok(/window\.addEventListener\(LOCAL_CHANGE_EVENT, schedule\)/.test(authSrc), 'auth 须注册本地变更监听器')
ok(/LOCAL_CHANGE_DEBOUNCE_MS = 900/.test(authSrc), '须有本地变更防抖常量，合并连续保存')
ok(/setTimeout\(\(\) => \{\s*localChangeTimerRef\.current = null\s*void sync\(\)\s*\}, LOCAL_CHANGE_DEBOUNCE_MS\)/.test(authSrc),
  '防抖到期须触发完整 sync（推+拉），而不只是单条 push')
ok(/if \(!userRef\.current\) return/.test(authSrc), '未登录不主动同步，pending 队列落盘等登录后补推')
ok(authSrc.includes('dirtyRef.current = true'), '本地变更须置脏，供状态机判断')

// ---------- ④ 状态机五态 + 看门狗 + 失败态 ----------
ok(authSrc.includes("export type SyncPhase = 'offline' | 'dirty' | 'syncing' | 'synced' | 'error'"), '须声明五态状态机类型（含 error 失败态）')
ok(authSrc.includes('syncPhase: SyncPhase'), 'AuthState 须暴露 syncPhase')
ok(authSrc.includes('syncError: string | null'), 'AuthState 须暴露失败原因 syncError')
ok(/setSyncPhase\('syncing'\)/.test(authSrc), '同步开始须切到 syncing')
ok(/setSyncError\(reason \?\? '同步失败，请点击重试'\)[\s\S]{0,80}setSyncPhase\('error'\)/.test(authSrc), '同步失败须落到 error 态并记录原因，而非回落到点击前相同的 dirty 橙色')
ok(/setSyncPhase\('offline'\)/.test(authSrc), '退出/过期须切回 offline')
// 会话过期只由 onAuthStateChange 的 SIGNED_OUT + confirmSignedOut 二次确认判定，sync 一次"请先登录"不得误判
ok(/const confirmSignedOut = \(expectedPrevId: string\)/.test(authSrc), '过期须由 confirmSignedOut 二次确认判定')
ok(/if \(prevId === expectedPrevId && !manualSignOutRef\.current\) \{[\s\S]{0,600}setSessionExpired\(true\)/.test(authSrc), '仅 SIGNED_OUT 二次确认无会话且无句柄才标记过期')
// sync 的会话未就绪分支：退避等待、不 setSessionExpired、不误报红色失败
const syncBlock = authSrc.slice(authSrc.indexOf('const sync = useCallback'), authSrc.indexOf('// 保持最新 sync 引用'))
ok(!/setSessionExpired\(true\)/.test(syncBlock), 'sync 一次失败绝不能标记会话过期（刚登录 session 未落盘会误报）')
ok(/SESSION_RETRY_DELAYS_MS/.test(syncBlock) && /waitingForSession/.test(syncBlock), '未拿到会话须退避等待并自动重试，而非判过期/报失败')
ok(/if \(\(!userRef\.current && !sessionRecoveringRef\.current\) \|\| sessionExpiredRef\.current\) \{[\s\S]{0,800}setSyncPhase\('offline'\)/.test(syncBlock), '确实未登录且不在会话恢复中/已过期时静默落 offline，不提示过期')
ok(/if \(syncingRef\.current\) \{[\s\S]{0,300}pendingManualRef\.current = true/.test(authSrc), '同步中被点击/本地写入须排队补跑，保证点击有反馈且不丢改动')
ok(/syncRef\.current\?\.\(true\)/.test(authSrc), '补跑须通过最新 sync 引用触发')
ok(/SYNC_WATCHDOG_MS = 20_000/.test(authSrc), '须有同步看门狗超时常量')
ok(/watchdogTimerRef\.current = window\.setTimeout/.test(authSrc), '须启动看门狗定时器')
ok(/同步超时，强制结束同步状态/.test(authSrc), '超时须强制结束同步，杜绝一直转圈')
ok(/finishSyncing\(true,/.test(authSrc) && /finishSyncing\(false,/.test(authSrc), '同步结束须按结果落状态并携带失败原因')

// ---------- ⑤ Layout 顶部图标五态视觉 ----------
ok(layoutSrc.includes('syncPhase'), '顶部按钮须消费 syncPhase')
ok(layoutSrc.includes('syncError'), '顶部按钮须消费失败原因 syncError')
ok(/const phase = !user \|\| sessionExpired \? 'offline' : syncing \? 'syncing' : syncPhase/.test(layoutSrc),
  '须按 未登录/过期>同步中>状态机 优先级计算图标状态，且直接消费 syncPhase（含 error）')
ok(/phase === 'synced' \? 'check' : phase === 'error' \? 'alert' : 'refresh'/.test(layoutSrc), '已同步显示对勾、失败显示警示、其余显示刷新图标')
ok(layoutSrc.includes('phase-${phase}'), '五态须通过 phase-* 样式类区分')
ok(layoutSrc.includes('同步失败：'), '失败态须有明确文案')
ok(layoutSrc.includes('有改动待同步'), '待同步须有明确文案')
ok(layoutSrc.includes('已同步，点击立即同步'), '已同步须有明确反馈文案')
ok(cssSrc.includes('.topbar-sync-mini.phase-dirty'), '待同步橙色视觉须存在')
ok(cssSrc.includes('.topbar-sync-mini.phase-error'), '失败态红色警示视觉须存在，和橙色待同步明显区分')
ok(cssSrc.includes('@keyframes tsb-error'), '失败态呼吸动画须存在')
ok(cssSrc.includes('@keyframes tsb-pulse'), '待同步脉冲动画须存在')
ok(cssSrc.includes('.topbar-sync-mini.syncing svg,\n.topbar-sync-mini.phase-syncing svg { animation: tsb-spin'), '同步中旋转动画须保留')

// ---------- ⑥ 时间戳单调保护：错题/题库校对/就地改答案 ----------
ok(/Math\.max\(Date\.now\(\), Number\(initial\?\.updatedAt \?\? 0\) \+ 1\)/.test(formSrc), '错题保存须单调时间戳')
ok(/Math\.max\(Date\.now\(\), Number\(initial\?\.updatedAt \?\? 0\) \+ 1\)/.test(bankFormSrc), '题库校对保存须单调时间戳')
ok(/Math\.max\(Date\.now\(\), Number\(verifying\.updatedAt \?\? 0\) \+ 1\)/.test(bankPageSrc), '题库就地改答案须单调时间戳')

console.log(`sync-autolink: ${n}/${n} 断言通过`)

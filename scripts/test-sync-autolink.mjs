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

// ---------- ④ 状态机四态 + 看门狗 ----------
ok(authSrc.includes("export type SyncPhase = 'offline' | 'dirty' | 'syncing' | 'synced'"), '须声明四态状态机类型')
ok(authSrc.includes('syncPhase: SyncPhase'), 'AuthState 须暴露 syncPhase')
ok(/setSyncPhase\('syncing'\)/.test(authSrc), '同步开始须切到 syncing')
ok(/setSyncPhase\(dirtyRef\.current \? 'dirty' : 'synced'\)/.test(authSrc), '同步失败且有改动须停在 dirty')
ok(/setSyncPhase\('offline'\)/.test(authSrc), '退出/过期须切回 offline')
ok(/SYNC_WATCHDOG_MS = 20_000/.test(authSrc), '须有同步看门狗超时常量')
ok(/watchdogTimerRef\.current = window\.setTimeout/.test(authSrc), '须启动看门狗定时器')
ok(/同步超时，强制结束同步状态/.test(authSrc), '超时须强制结束同步，杜绝一直转圈')
ok(/finishSyncing\(result\.ok\)/.test(authSrc) && /finishSyncing\(false\)/.test(authSrc), '同步结束须按结果落状态')

// ---------- ⑤ Layout 顶部图标三态视觉 ----------
ok(layoutSrc.includes('syncPhase'), '顶部按钮须消费 syncPhase')
ok(/const phase = !user \? 'offline' : syncing \? 'syncing' : syncPhase === 'dirty' \? 'dirty' : 'synced'/.test(layoutSrc),
  '须按 未登录>同步中>待同步>已同步 优先级计算图标状态')
ok(/phase === 'synced' \? 'check' : 'refresh'/.test(layoutSrc), '已同步显示对勾，其余显示刷新图标')
ok(layoutSrc.includes('phase-${phase}'), '四态须通过 phase-* 样式类区分')
ok(layoutSrc.includes('有改动待同步'), '待同步须有明确文案')
ok(layoutSrc.includes('已同步，点击立即同步'), '已同步须有明确反馈文案')
ok(cssSrc.includes('.topbar-sync-mini.phase-dirty'), '待同步橙色视觉须存在')
ok(cssSrc.includes('@keyframes tsb-pulse'), '待同步脉冲动画须存在')
ok(cssSrc.includes('.topbar-sync-mini.syncing svg,\n.topbar-sync-mini.phase-syncing svg { animation: tsb-spin'), '同步中旋转动画须保留')

// ---------- ⑥ 时间戳单调保护：错题/题库校对/就地改答案 ----------
ok(/Math\.max\(Date\.now\(\), Number\(initial\?\.updatedAt \?\? 0\) \+ 1\)/.test(formSrc), '错题保存须单调时间戳')
ok(/Math\.max\(Date\.now\(\), Number\(initial\?\.updatedAt \?\? 0\) \+ 1\)/.test(bankFormSrc), '题库校对保存须单调时间戳')
ok(/Math\.max\(Date\.now\(\), Number\(verifying\.updatedAt \?\? 0\) \+ 1\)/.test(bankPageSrc), '题库就地改答案须单调时间戳')

console.log(`sync-autolink: ${n}/${n} 断言通过`)

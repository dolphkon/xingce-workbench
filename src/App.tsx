import { useEffect } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { ensureCategories } from './lib/categories'
import { autoSyncOfficialBank, autoReconcileBank } from './lib/bankSeed'
import { autoDedupeMistakes } from './lib/mistakeDedupeBoot'
import { migrateOwnerOnBoot } from './lib/migrateOwner'
import Layout from './components/Layout'
import Dashboard from './features/dashboard/Dashboard'
import MistakesPage from './features/mistakes/MistakesPage'
import MistakeDetail from './features/mistakes/MistakeDetail'
import ArchivePage from './features/mistakes/ArchivePage'
import PracticePage from './features/mistakes/PracticePage'
import OnlinePracticePage from './features/paper/OnlinePracticePage'
import BankSetListPage from './features/paper/BankSetListPage'
import QuestionBankPage from './features/bank/QuestionBankPage'
import KnowledgePage from './features/knowledge/KnowledgePage'
import DocEditor from './features/knowledge/DocEditor'
import MothersPage from './features/mothers/MothersPage'
import MotherDetail from './features/mothers/MotherDetail'
import PlansPage from './features/plans/PlansPage'

export default function App() {
  useEffect(() => {
    void ensureCategories()
    // 官方题库种子版本变化时自动增量合并（补齐 Obsidian 侧补图/修题后的内容）
    void autoSyncOfficialBank()
      .catch(() => undefined)
      // 种子合并后做数据对账自愈：修复跨端同步污染的题数少/重复/碎片卷/无图，
      // 以数据摘要触发（不依赖会写死的固定版本号），幂等且能覆盖其它端坏数据
      .then(() => autoReconcileBank())
      .catch(() => undefined)
      // 错题库内容级去重自愈：同题跨类别/套卷的重复副本合并并墓碑删除，
      // 与题库对账并行推进（不同 store），摘要触发、幂等
      .then(() => autoDedupeMistakes())
      .catch(() => undefined)
      // 种子合并与对账后再补 owner，避免两边并发写同一批记录
      .then(() => migrateOwnerOnBoot())
  }, [])
  return (
    <Routes>
      {/* 独立粉笔风套卷列表页：不套主框架，返回按钮回到题库首页 */}
      <Route path="/online-practice/:module" element={<BankSetListPage />} />
      <Route element={<Layout />}>
        <Route path="/" element={<Dashboard />} />
        <Route path="/mistakes" element={<MistakesPage />} />
        <Route path="/archive" element={<ArchivePage />} />
        <Route path="/mastered" element={<Navigate to="/archive" replace />} />
        <Route path="/mistakes/practice" element={<PracticePage />} />
        <Route path="/online-practice" element={<OnlinePracticePage />} />
        <Route path="/question-bank" element={<QuestionBankPage />} />
        <Route path="/mistakes/:id" element={<MistakeDetail />} />
        <Route path="/knowledge" element={<KnowledgePage />} />
        <Route path="/knowledge/:id" element={<DocEditor />} />
        <Route path="/mothers" element={<MothersPage />} />
        <Route path="/mothers/:id" element={<MotherDetail />} />
        <Route path="/plans" element={<PlansPage />} />
        <Route path="*" element={<Dashboard />} />
      </Route>
    </Routes>
  )
}

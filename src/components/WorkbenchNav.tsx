import { NavLink } from 'react-router-dom'
import { Icon } from './ui'

/** 工作台顶部导航项：Layout 与全屏刷题页共用同一顺序与选中态 */
export const WORK_NAV_ITEMS = [
  { to: '/', label: '总览', icon: 'home', end: true },
  { to: '/mistakes', label: '错题库', icon: 'target', end: false },
  { to: '/knowledge', label: '知识库', icon: 'book', end: false },
  { to: '/online-practice', label: '题库', icon: 'play', end: false },
  { to: '/mothers', label: '母题库', icon: 'layers', end: false },
  { to: '/plans', label: '学习计划', icon: 'calendar', end: false },
  { to: '/question-bank', label: '题库管理', icon: 'database', end: false },
] as const

export function WorkbenchBrand() {
  return (
    <NavLink to="/" className="topbar-brand" title="行测工作台首页">
      <span className="logo-mark">行</span>
      <span className="topbar-brand-text">行测工作台<small>XINGCE WORKBENCH</small></span>
    </NavLink>
  )
}

export function WorkbenchNavLinks() {
  return (
    <nav className="topnav" aria-label="工作区导航">
      {WORK_NAV_ITEMS.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.end}
          className={({ isActive }) => `topnav-item${isActive ? ' active' : ''}`}
          title={item.label}
        >
          <Icon name={item.icon} size={17} />
          <span>{item.label}</span>
        </NavLink>
      ))}
    </nav>
  )
}

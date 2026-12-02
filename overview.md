# 本轮改动概览（2026-12-02 晚 · 文件栏工具栏与右键菜单精简）

## 需求
按 5 点要求优化知识库文件栏：① 顶部工具栏按钮布局与大小均衡、折叠展开图标醒目；② 移除文件栏内在线刷题入口；③ 取消选中文件的蓝色括号（仅保留背景阴影）；④ 取消文件夹右侧「新建文档 / 更多操作」图标，统一走右键；⑤ 文档右键仅保留「复制路径 / 导出.md / 删除」。

## 改动
- `src/features/knowledge/KnowledgePage.tsx`
  - 顶部 5 个工具按钮与折叠按钮统一 30×30、gap 3px；折叠/展开图标加大到 18px 并加 `aria-label`，折叠态 restore 按钮图标同步加大。
  - 移除桌面侧栏 `.fw-side-online-practice` 链接与手机抽屉「在线题库」链接；全局顶部导航「在线刷题」按确认结果保留。
  - 文件夹行与「未分类」行的行内 `fw-row-ops`（新建文档 / 更多操作）从 DOM 移除。
  - 右键菜单按目标分流：文件夹保留 8 项管理入口；文档收敛为「复制路径 / 导出.md / 删除」三项，原文档重命名入口随之移除，清理不再使用的 `openRenameDoc`。
- `src/styles/global.css`
  - 工具栏按钮等大统一；`.fw-side-toggle` 与 `.fw-side-restore` 改为主色浅底 + 蓝图标（hover 反白），restore 按钮加宽到 22×56 提升可见性。
  - 删除 `.fw-side-online-practice` 与 `.fw-row-ops` 样式及响应式引用。
  - 选中行去掉 `inset` 蓝色左边线、蓝字与加粗，仅保留 `--tree-active` 背景高亮。
- `scripts/e2e-sidebar-tree.mjs`：重写断言——菜单项集合、导出.md 文案、行内按钮数 0、无侧栏在线题库链接、按钮 30×30、`boxShadow=none`。
- `project_spec.md`：新增功能说明与历史记录，更新 E2E 覆盖描述。

## 验证结果
- `npm run test:all` 全绿：单测 + TypeScript + 构建通过，E2E **19/19**。
- 单组 E2E 实测：文件夹菜单 8 项、文档菜单 3 项、导出文案「导出.md」、三类行内按钮数均为 0、折叠按钮主色底 30×30、侧栏在线题库链接 0。
- 1440×900 深浅色截图确认：工具栏尺寸均衡、折叠按钮醒目、选中态无蓝边、文件夹行无行内图标。

## 改动文件
- `src/features/knowledge/KnowledgePage.tsx`
- `src/styles/global.css`
- `scripts/e2e-sidebar-tree.mjs`
- `project_spec.md`、`overview.md`

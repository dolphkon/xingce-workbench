# 本轮改动概览（2026-12-01 深夜 · 手机端知识库适配）

## 需求
1. 适配移动手机端，合理调整知识库 UI。
2. 左侧文档管理效果参考截图：分组列表、搜索框、底部账户条。
3. 点击文档后右侧展示全屏。
4. 桌面端与现有编辑/PDF手写功能不受影响。

## 实现要点

### 1. 移动端按断点独立渲染
- 新增 `useIsMobile`（`matchMedia(max-width: 900px)`）切换侧栏结构：桌面继续 Obsidian 文件树，手机改用时间分组抽屉；两套 UI 不会同时进入 DOM。
- 抽屉宽度 `min(84vw, 390px)`，暗色主题跟随全局主题变量，右侧保留文档遮罩预览。
- 未打开 `?doc=` 时默认展开抽屉；打开文档后收起，`.fw-main` 占满视口。

### 2. 左侧文档管理
- 顶部胶囊搜索框「搜索文档内容…」，新增文档 / 新建文件夹快捷按钮。
- 文档按「置顶 / 7 天内 / 2026年M月」分组，按更新时间倒序。
- 行尾书签按钮切换置顶，状态存 `xingce-kb-pinned`，不污染 `doc.tags`。
- 底部账户条显示登录用户或「本地知识库」，「···」提供新建、返回总览、在线题库入口。

### 3. 右侧全屏与安全细节
- 正文左上角保留悬浮列表按钮，不再占用正文高度；大纲在手机端隐藏。
- `.fw-workspace` 抵消页面内边距并按顶栏高度计算视口高度，无横向溢出。
- `.fw-main`、`.fw-doc-title`、`.fw-workspace` 改用主题变量，暗色主题下文档区与抽屉同色系。
- `DocWorkspace` 切换文档时用 `saveNowRef` 立即落盘，避免手机端输入标题后不足 800ms 点列表导致丢失。

## 验证结果
- 新增 `scripts/e2e-mobile-knowledge.mjs` 并接入 runner：暗色 390×844 下验证抽屉默认展开、桌面树不渲染、分组标题、置顶持久化、历史月份、搜索、文档全屏宽度=视口、悬浮菜单按钮、无横向溢出。
- 截图人工核对：暗色抽屉与参考图一致，文档全屏后标题与菜单按钮清晰可见。
- `npm run test:all` 全绿：单测 + TypeScript + 构建通过，E2E **16/16**（PDF 手写、桌面侧栏、编辑器全部回归通过）。

## 改动文件
- `src/features/knowledge/KnowledgePage.tsx`
- `src/features/knowledge/DocWorkspace.tsx`
- `src/styles/global.css`
- `scripts/e2e-mobile-knowledge.mjs`、`scripts/e2e-runner.mjs`
- `project_spec.md`、`overview.md`

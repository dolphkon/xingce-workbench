# 本轮改动概览（2026-12-01 下午 · 编辑器去块控件）

## 需求
按截图优化知识库编辑器：取消红框标记的「基础块」悬浮控件，输入 `/` 仍唤起工具列表；不显示红框内容，且不影响正文输入。

## 实现要点
- **移除红框控件**：`.kb-be-gutter`、`.kb-be-handle`、`.kb-be-add`、`.kb-be-delete` 全部从 DOM 中删除，不再只是 hover 隐藏；任何状态下（hover / 斜杠菜单打开）控件数均为 0。
- **斜杠工具列表保留**：输入 `/` 继续唤起工具列表，菜单标题统一为「工具列表」，不再出现「基础块」字样。继续输入 `/标题` 时菜单实时筛选 H1~H4，Esc 后正文 `/标题` 完整保留，不抢焦点、不丢字。
- **等价能力保留**：排序改由 `Ctrl/Cmd+Alt+↑/↓`，删块改由 `Ctrl/Cmd+Shift+Backspace` + 空块 Backspace，新增块仍用 Enter。全部带 modifier 或不占用打字键位，不影响普通输入。
- **E2E 适配**：原先依赖 `+` 按钮新增块的步骤改为「聚焦末块 → End → Enter」；占位用例新增无控件断言、斜杠输入保留断言、快捷键排序/删块断言。

## 验证结果
- `npm run test:all` 全绿：单测 4+8+8+15+8+6 项、TypeScript 检查 + 构建通过、E2E **11/11**。
- 截图人工核对：正文行左侧无拖拽手柄与加号、右侧无删除叉号；斜杠工具列表正常弹出，正文未被遮挡。

## 主要改动文件
- `src/features/knowledge/BlockEditor.tsx`：移除块控件渲染与拖拽 state，新增 `reorderBlock` 与两个快捷键。
- `src/styles/global.css`：删除 gutter / handle / add / delete 样式及移动端覆盖。
- `scripts/e2e-editor-placeholder.mjs`：新增无控件、斜杠输入保留、快捷键排序/删块断言。
- `scripts/e2e-editor-images-outline.mjs`：`+` 新增块改为 Enter，新增块控件数=0 断言。
- `project_spec.md`：同步功能描述、E2E 覆盖与当前状态。

## 注意
- 图片块自身的删除按钮与缩放手柄属于图片操作，不在本轮移除范围，仍保留。
- 普通 Backspace 在空块上仍删除当前块，与普通文本编辑习惯一致。

# 跨块高亮残留修复

## 问题

跨块拖选后，鼠标已松手、也点过别处，文字仍然保持蓝色高亮。

## 根因

自绘高亮（`CSS.highlights` / 覆盖层）与原生选区是解耦的：为了让输入法、撤销有正确基线，原生选区一直被折叠在焦点端。于是当用户「放弃」这段选区时，**浏览器不会派发任何选区变化通知**，高亮没有任何人负责收回。

## 修复（4 条退出路径 + 1 个防误清）

| 触发动作 | 处理 |
|---|---|
| 点编辑器下方留白 / 文档标题 / 编辑器外 | `mousedown` 捕获阶段判断是否落在 `.kb-be-block` 内，不在就立即收回 |
| 无修饰方向键 / Home / End / PageUp / PageDown | 先把高亮收回，再放行光标移动 |
| 切页签（窗口失焦） | `window blur` 收回，回来不会看到旧高亮 |
| 在块内重新选字 | `selectionchange` 识别「原生选区从折叠变非折叠」，让高亮让位 |
| Esc | 原有行为保留 |

**防误清**：`applyCrossSelection` 自己折叠原生选区会触发 `selectionchange`，兜底逻辑会立刻擦掉刚画好的高亮（表现为 Shift+点击、拖拽全部失效）。新增 `suppressSelectionChangeRef` 计数预登记、回调消费跳过。

**顺带修掉**：覆盖层刚挂到 DOM 时 `getClientRects()` 可能返回 0 尺寸，给 `.kb-cross-overlay` 加 `transform: translateZ(0)` 提独立合成层后稳定。

## 验证

- `npx tsc --noEmit` 通过，`vite build` 成功
- 新增 `scripts/e2e-cross-block-highlight-lifecycle.mjs`：基线拖选必须仍有高亮 + 7 条退出路径全部收回 + 收回后仍能重新拖选
- `npm run test:all` → E2E **21/21** 全绿

## 变更文件

- `src/features/knowledge/BlockEditor.tsx` — 高亮收回逻辑
- `src/styles/global.css` — 覆盖层独立合成层
- `scripts/e2e-cross-block-highlight-lifecycle.mjs`（新增）、`scripts/e2e-runner.mjs`（登记）
- `project_spec.md` — 同步规格与 E2E 组数

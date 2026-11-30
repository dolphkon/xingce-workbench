# 本轮改动概览（2026-11-30 22:30）：手写草稿区隔离

## 问题
截图里进入手写后，草稿区与画布覆盖整张纸：正文（PDF iframe）被透明画布拦截、指针事件被禁用；草稿区出现又改变纸张高度，导致笔迹归一化坐标漂移；画布尺寸随整页变大，加载与重绘开销高；切换文档时手写态与绘制状态可能残留。

## 修复内容

### 1. 画布只挂草稿区
- `DocSketch` 从 `.fr-paper` 层级移入 `.fr-draft-note` 内部，且**仅手写态挂载**。阅读态不再渲染草稿区、画布和工具栏，文档打开即可正常滚动、缩放、点击。
- 移除 `.fr-paper-sketching .fr-frame { pointer-events: none }`，PDF iframe 在手写态仍可交互。
- 草稿区与 PDF 加载解耦：不再等 `frameLoading`，点「手写草稿」立即可写。顶部按钮文案从「在原文档上手写」改为「手写草稿 / 退出手写」。

### 2. 消除切换与重载副作用
- `FileReader` 的重置依赖加入 `sketchKey`：切换文档自动退出手写、复位缩放与加载标记。
- `DocSketch` 在 `sketchKey` 变化时整体复位笔迹/当前笔画/绘制中标记/已绘索引/尺寸，并取消未执行的 rAF，避免上一份文档的绘制帧污染新文档。
- 笔迹按 `sketchKey` 独立存储；刷新后默认不进手写，重新进入时原笔迹正确恢复。

### 3. 性能与视觉
- 画布尺寸只等于草稿区（实测约 1014×258），不再随多页 PDF 整页膨胀。
- 草稿区 `overflow:hidden`，标签置于画布上层且 `pointer-events:none`，不拦截书写。

## 验证
- `npm run build`：通过。
- `npm run test:refine`：全部用例通过。
- `npm run test:e2e`：**8/8 全绿**。
- `e2e-doc-sketch.mjs` 已重写：断言阅读态零画布/零工具栏、画布归属草稿区且尺寸匹配、iframe `pointer-events:auto`、工具栏固定不遮顶栏、切换文档无残留且新文档笔迹为空、重载后进手写笔迹恢复。

## 补充（22:35）：移除基础块中的上传文档入口
- 按用户确认，**只移除斜杠基础块菜单里的「插入文件」项**，菜单回到 15 项。
- 附件弹窗、附件块渲染、在线文档引用与历史文档的查看/删除/追加能力全部保留。
- `e2e-editor-attach.mjs` 改为用种子附件块打开弹窗，并断言斜杠菜单中不再有「插入文件」。

## 变更文件
- `src/features/knowledge/DocSketch.tsx`、`src/features/knowledge/FileViewer.tsx`、`src/features/knowledge/BlockEditor.tsx`
- `src/styles/global.css`
- `scripts/e2e-doc-sketch.mjs`、`scripts/e2e-editor-attach.mjs`
- `project_spec.md`、`.workbuddy/memory/2026-11-30.md`

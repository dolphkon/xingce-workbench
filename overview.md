# 本轮改动概览（2026-11-30 22:50）：修复「手写已修复但仍失效」

## 问题与根因
用户反馈手写功能上一轮修复后仍失效。截图显示能手写，但复现确认：**红色笔迹只出现在底部草稿区，PDF 正文上手写完全无效**。

排查发现上一轮 `a60d67a` 为了解决「草稿笔记遮挡正文/加载慢」，把手写画布从「覆盖整张 `.fr-paper`」收敛为「只挂在 `.fr-draft-note` 内部」，并撤销了 `.fr-paper-sketching .fr-frame { pointer-events: none }`。副作用是：手写态下正文区域被 iframe 吞掉指针事件（实测命中 `IFRAME.fr-frame`），画布又只覆盖草稿区，导致**在 PDF 原文上圈画批注这一核心用途失效**（实测正文画笔落盘 0 笔、草稿区画笔落盘 1 笔）。

## 最小修复方案
只改 2 个源文件 + 1 个 E2E：

1. `src/features/knowledge/FileViewer.tsx`：手写态画布从 `.fr-draft-note` 内部移回 `.fr-paper` 层（`.fr-paper > .ds-layer`），覆盖正文 + 草稿区；草稿区仍在手写态出现并排在正文之后，不遮挡正文。
2. `src/styles/global.css`：恢复 `.fr-paper-sketching .fr-frame { pointer-events: none }`，手写态让画布盖过 iframe 接收指针；阅读态不挂载画布，iframe 仍 `pointer-events: auto` 立即可交互。
3. `scripts/e2e-doc-sketch.mjs`：重写断言覆盖阅读态零画布、手写态正文落盘、草稿区落盘、切换无残留、重载笔迹恢复。

保留上一轮成果：阅读态零画布零工具栏、草稿区与 PDF 加载解耦、切换/重载清理状态、工具栏固定不遮顶栏。

## 验证结果
- `npm run test:refine`：8 + 15 项全过。
- `npm run build`：通过。
- `npm run test:e2e`：**8/8 全绿**。
- `e2e-doc-sketch.mjs` 实测：阅读态 `framePe=auto`、无画布/工具栏；手写态 `framePe=none`、正文命中 `CANVAS`、正文画笔落盘 `0→1`、草稿区画笔落盘 `1→2`、切换文档零残留、重载后笔迹非空。

## 主要使用场景验证
| 场景 | 预期 | 实测 |
| --- | --- | --- |
| 打开 PDF 阅读 | 无遮挡、可滚动点击 | 零画布/零工具栏，iframe 可交互 |
| 点「手写草稿」在正文圈画 | 笔迹落在正文对应位置 | 命中画布，落盘 1 笔 |
| 在底部草稿区书写 | 笔迹落盘 | 落盘 2 笔 |
| 切换到另一份文档 | 无残留、笔迹隔离 | 零画布/零工具栏，新文档笔迹为空 |
| 刷新后重新进入手写 | 原笔迹恢复 | 笔迹非空 |

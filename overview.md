# 跨块剪切与跨块格式化修复报告

## 问题来源

用户反馈：「以上问题还未被修复，且跨区剪切失败，请彻底修复，不能猜测，要实测问题并解决」。

按照"不猜测、先实测"的要求，用 Playwright 写探针脚本逐条复现，确认了 5 处真实缺陷。

## 实测发现的关键事实

**Chrome 在派发 `cut` 事件之前，就已经执行了原生删除。**

实测事件序列为：

```
input（第一块）→ input（第二块）→ cut
```

也就是说 `cut` 回调触发时：
- `window.getSelection().isCollapsed === true`（原生选区已折叠）
- DOM 内容已被清空
- 但 `clipboardData` 里仍有完整文本

旧代码在 `cut` 分支里才去调 `deleteCrossSelection()`，此时已经无事可做 —— 这就是"跨区剪切失败"的根因。

## 修复清单

| # | 缺陷 | 修复方案 |
|---|------|---------|
| 1 | 跨块剪切失败 | `onCopy` 一律**先**取 `text` + `segmentsBefore`，再 `preventDefault` + 写剪贴板；剪切分支按"选区是否还有内容"分两条路，无内容时把光标停回原起点块原偏移 |
| 2 | Cmd+A 焦点离开编辑器后失效 | 引入 `focusInDoc` / `nativeInEditor` 判据并 `preventDefault` 接管为自绘全选 |
| 3 | ⌘/Ctrl + 方向键后高亮残留 | `movesCaret` 去掉 `metaKey/ctrlKey` 排除，导航键一律收回高亮 |
| 4 | 滚动后高亮残留 | 规则改为"选区**完全移出视口**才收回，仍在视口内则保留并重绘" |
| 5 | 跨块选区下加粗/清除格式空跑 | 新增 `execFormatAcross`：按 `rangeSegments` 逐块临时挪原生选区执行 `execCommand`；`clearFormat` 抽出 `clearFormatInBlock` 复用 |
| 6 | 工具栏被 selectionchange 回声置空 | 延后一拍 `setTimeout 0` + handler 里 `if (crossRangeRef.current) return` |

## 语义冲突的调和

两个已有用例对"滚动"的期望相反：

- `e2e-cross-block-no-highlight.mjs`：滚动后覆盖层要高亮**跟随**
- `e2e-cross-block-realops.mjs`：滚动后高亮要**收回**

最终规则同时满足两者：**滚动后选区若完全移出 `scrollHost` 视口才收回，仍在视口内则保留并重绘**。前者滚动后选区仍在视口内，后者用滚轮把前两块推出了视口。

## 新增回归用例

`scripts/e2e-cross-block-realops.mjs` —— 不测孤立动作，按用户真实使用顺序连贯验证：

1. 跨块剪切 + 剪后立即打字
2. 反向拖选剪切
3. Cmd+A → Cmd+X
4. 点标题后再 Cmd+A
5. 拖选复制
6. 11 种退出动作
7. Esc 后重新拖选
8. 连续两轮剪切
9. 25 段长文档滚动

## 验证结果

```
npm run test:all  →  E2E PASS（22/22）
```

包含 test:refine（4+8+8+15+8 项）、test:blocks（6 组断言 + 1~6 级标题往返）、typecheck + vite build、全部 22 组浏览器用例。

## 交付

- 代码 commit：`31f3fc6`（已 push 到 GitHub）
- 已 rsync 同步到发布目录并重新发布
- 线上链接：https://xingce-workbench-ai.app.workbuddy.host/?sharecode=QEQEGZR6PN

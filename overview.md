# Obsidian 题库模块目录按公考做题顺序排列

## 需求

Obsidian 左侧文件树 `01-题库/` 下 6 个模块文件夹原本按拼音排序显示（常识 / 判断推理 / 数量关系 / 言语理解 / 政治理论 / 资料分析），要求改为行测实际做题顺序：政治理论 → 常识判断 → 言语理解 → 数量关系 → 判断推理 → 资料分析，且不影响项目功能。

## 方案与关键决策

Obsidian 原生**只按名称排序**，本机未装任何自定义排序插件（仅 dataview / calendar / hearth），因此采用标准的**数字前缀**方案重命名文件夹：

```
01-题库/
├── 01-政治理论/
├── 02-常识判断/
├── 03-言语理解/
├── 04-数量关系/
├── 05-判断推理/
├── 06-资料分析/
└── attachments/        （无前缀，排末尾）
```

**核心约束：只改文件系统目录名，不改题目 frontmatter 的 `module` 纯名。** 因为 `build.js` 按 `module` 归类题库、同步脚本的 `MODULE_ALIAS` 与种子签名都依赖该纯值——目录名与数据字段必须解耦，否则会破坏幂等同步。

## 改动清单

| 位置 | 改动 |
|------|------|
| vault `01-题库/`（非 git 仓库，mv 可逆） | 6 个文件夹加顺序前缀，540 个 md 完整无缺 |
| `src/lib/obsidianSync.ts` | 拆出 `toVaultDir()`（模块→带前缀目录名，供 `getDirectoryHandle` 与提示文案）；`toVaultModule()` 保持纯名供 frontmatter；`pickVault` 初始化目录改 `02-常识判断`；`syncQuestionToVault` 三处目录引用改 `toVaultDir` |
| vault `README.md` / `99-模板/拆题提示词.md` | 目录树与两处模块目录清单加前缀，并注明 frontmatter module 仍填纯名 |
| `scripts/test-obsidian-dirs.mjs`（新增） | 15 项回归：toVaultDir 六模块映射 + 未知兜底、toVaultModule 纯名、模板 module 无序号、文件系统目录顺序与题数；并入 `test:refine` |
| `scripts/e2e-material-group.mjs` | 修正一处历史断言缺陷：材料缩进设在 `.pe-material-text p`（实测 36px），原断言读容器恒得 `0px`，改读段落元素 |

## 验证

- 重跑 vault `build.js`：540 题、模块分布完全不变，`file` 路径自动带新前缀。
- 跑 `sync-obsidian-bank.mjs`：`changed: false`、`total: 540`、`metaChanged: false`——**主站题库数据零变化**。
- `npm run test:refine`（含新增 15 项）+ `test:blocks` + typecheck + vite build 全绿。
- 全量 E2E **38/38** 通过（题库、编辑器、跨块选区、手写 PDF、移动端、侧栏全部回归）。
- 浏览器实测题库管理页模块 tab 顺序为政治理论→常识→言语理解→数量关系→判断推理→资料分析，零 JS 报错。

## 交付

- 变更已 commit 并 push 到 GitHub，同步到发布目录后重新发布。
- 线上链接：https://xingce-workbench-ai.app.workbuddy.host/?sharecode=QEQEGZR6PN

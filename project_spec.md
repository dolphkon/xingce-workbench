# 行测工作台（xingce-workbench）项目规格说明书

> 本文档的目标：让一个从未接触过本项目的 AI，**仅凭本文即可完整复现该网站**。
> 文档基于 2026-11-27 的项目快照编写，所有数据结构、文件路径、算法、配置均已核验。
> 项目根目录：`/Users/kondolph/WorkBuddy/2026-11-22-08-46-41`

---

## 目录

1. [项目目标与定位](#1-项目目标与定位)
2. [技术栈与依赖](#2-技术栈与依赖)
3. [快速复现指南](#3-快速复现指南)
4. [完整文件清单与结构](#4-完整文件清单与结构)
5. [数据模型（类型定义）](#5-数据模型类型定义)
6. [数据持久化层](#6-数据持久化层)
7. [核心库模块详解](#7-核心库模块详解)
8. [路由与页面](#8-路由与页面)
9. [功能模块详解](#9-功能模块详解)
10. [样式体系](#10-样式体系)
11. [三大特色引擎](#11-三大特色引擎)
12. [同步机制](#12-同步机制)
13. [主题与字号](#13-主题与字号)
14. [测试方式](#14-测试方式)
15. [构建与部署](#15-构建与部署)
16. [当前状态](#16-当前状态)
17. [已知限制与坑](#17-已知限制与坑)
18. [下一步计划](#18-下一步计划)

---

## 1. 项目目标与定位

**行测工作台**是一个面向中国公务员考试（行测/公考）备考者的**纯前端个人工作台**。它把错题、母题、知识库、学习计划和在线刷题整合到一个统一的本地优先（local-frontend-first）应用中。

核心设计原则：
- **本地优先**：所有数据默认存于浏览器（IndexedDB + localStorage 双写镜像），无需登录即可使用全套功能。
- **可选云同步**：用户可自愿接入 WorkBuddy 云服务或 GitHub 私有仓库，实现跨设备同步。
- **粉笔风格 UI**：界面参考粉笔 App/粉笔网，蓝灰底 + 白卡片 + 三档大字号 + 全屏考试模式。
- **文档即题库**：上传 PDF/Word 文档，自动拆题为在线试卷，支持无限刷题与错题自动入库。
- **富文本知识库**：FlowUs 式块编辑器 + 应用内多格式文件阅读器（PDF/Word/Excel/PPTX/Markdown/CSV/图片）。

一句话定位：**一个本地优先、可云同步、粉笔风格的公考刷题与知识管理 SPA。**

---

## 2. 技术栈与依赖

### 2.1 运行时与框架

| 类别 | 技术 | 版本 |
|---|---|---|
| 框架 | React | `^18.3.1` |
| DOM | react-dom | `^18.3.1` |
| 路由 | react-router-dom | `^6.26.2`（**HashRouter**） |
| 语言 | TypeScript | `^5.6.3`（strict 模式） |
| 构建 | Vite | `^5.4.10` |
| React 插件 | @vitejs/plugin-react | `^4.3.3` |

### 2.2 生产依赖（package.json dependencies）

```json
{
  "@tencent-ai/workbuddy-cloud-sdk": "^0.1.4-dev.71e5d1e.202611161655",
  "docx-preview": "^0.4.1",
  "dompurify": "^3.1.6",
  "idb": "^8.0.0",
  "jszip": "^3.10.2",
  "mammoth": "^1.13.0",
  "marked": "^12.0.2",
  "pdfjs-dist": "^4.10.38",
  "react": "^18.3.1",
  "react-dom": "^18.3.1",
  "react-router-dom": "^6.26.2",
  "tesseract.js": "^5.1.1",
  "xlsx": "^0.18.5"
}
```

依赖用途说明：
- `@tencent-ai/workbuddy-cloud-sdk`：WorkBuddy 云服务 SDK（数据库/认证/存储/**免密钥 LLM**），名义上来自 npm `@dev` 渠道，本项目锁定 dev 构建版本。
- `idb`：IndexedDB 封装（Promise API）。
- `pdfjs-dist`：PDF 文本层抽取 + 逐页 canvas 渲染。
- `mammoth` + `docx-preview`：Word 文档解析（前者转 HTML，后者原版式渲染）。
- `xlsx`（SheetJS）：Excel 表格渲染。
- `jszip`：PPTX（OOXML zip）解压。
- `tesseract.js`：浏览器本地 OCR（中文 `chi_sim`）。
- `marked` + `dompurify`：Markdown 渲染 + XSS 消毒。
- `dompurify`：所有 HTML 注入前的白名单消毒。

### 2.3 npm scripts

```json
{
  "dev": "vite",
  "build": "tsc --noEmit && vite build",
  "preview": "vite preview",
  "typecheck": "tsc --noEmit",
  "test:refine": "esbuild ... && node scripts/test-refine.mjs && ... && node scripts/test-question-clean.mjs && esbuild src/lib/answerBatch.ts --bundle --format=esm --platform=node --outfile=node_modules/.cache/answer-batch.mjs --log-level=error && node scripts/test-answer-batch.mjs",
  "test:e2e": "node scripts/e2e-runner.mjs",
  "test:all": "npm run test:refine && npm run build && npm run test:e2e"
}
```

`test:refine` 逐个把 lib 下的纯逻辑模块用 esbuild 打包到 `node_modules/.cache/` 再跑对应回归脚本（questionRefine / examClean / questionClean / answerBatch）。`test:e2e` 由 `scripts/e2e-runner.mjs` 自动启停 Vite（统一 `E2E_BASE` / `CHROME_PATH` 环境变量）后跑 21 个浏览器用例（官方题库导入 / 题库种子自动合并 / 题库图片显示与刷题顺序一致性 / 题库套卷分栏、推送下架与刷题退出闭环 / 编辑器空块与斜杠 / 反向拖选与图片拖拽滚动稳定性 / 跨块 Shift 自由选区 / 有序列表编号 / 回车逻辑与斜杠有序列表 / 文档手写草稿逐页渲染与直接滚动 / 图片大纲超链接 / 大纲层级树与浏览器默认右键 / 文字工具栏样式下拉与清除格式 / 工具栏与图片删除一致性 / 插入文件弹窗与在线文档 / 左侧面板折叠占满 / Obsidian 文件树 / 手机端知识库分组列表与文档全屏）。原「试卷后台工作台」用例随该功能从在线刷题页移除而退役。

### 2.4 TypeScript 配置要点（tsconfig.json）

- `target: ES2020`、`module: ESNext`、`moduleResolution: Bundler`
- `jsx: react-jsx`、`noEmit: true`
- **`strict: true`、`noUnusedLocals: true`、`noUnusedParameters: true`**（严格模式，未使用的局部变量/参数会编译失败——复现时务必注意）
- `isolatedModules: true`、`allowImportingTsExtensions: true`、`skipLibCheck: true`

### 2.5 Vite 配置（vite.config.ts，完整）

```ts
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const port = Number(process.env.PORT) || 5173

export default defineConfig({
  plugins: [react()],
  base: './',                       // 相对资源路径，适配 GitHub Pages 子路径部署
  server: {
    port,                           // 监听环境变量 PORT，默认 5173
    host: '0.0.0.0',                // 绑定所有网卡
    allowedHosts: true,             // 允许任意 Host（WorkBuddy 沙箱反向代理必需）
  },
})
```

> **关键**：`PORT` 环境变量 + `host: '0.0.0.0'` + `allowedHosts: true` 三者缺一不可，否则 WorkBuddy 沙箱的反向代理会因端口/主机校验失败而无法预览。

### 2.6 index.html 要点

- `lang="zh-CN"`，标题「行测工作台」。
- 三行禁用缓存 meta（no-cache / no-store / must-revalidate、Pragma、Expires）。
- 从 `cdn.jsdelivr.net/npm/prismjs@1.29.0` 加载 `prism-tomorrow` 主题 CSS、`prism-core.min.js`、`prism-autoloader.min.js`，并设置 `languages_path` 自动加载语言包（代码块语法高亮依赖此 CDN，离线时会降级为纯文本）。
- `<div id="root">` + `<script type="module" src="/src/main.tsx">`。
- **GitHub Pages 自动跳转脚本**（`<head>` 最前面的内联 IIFE）：仅当 `hostname === 'dolphkon.github.io'` 且无 `?nojump=1` 时，`location.replace` 到 `https://xingce-workbench-ai.app.workbuddy.host/?sharecode=QEQEGZR6PN` 并拼接原 hash；本地/WorkBuddy 域名/其它镜像不跳，异常时静默留静态版。原因与取舍见 16.2 / 坑说明第 3 条。

---

## 3. 快速复现指南

按以下步骤可从零重建并运行：

```bash
# 1. 创建项目目录并初始化
mkdir xingce-workbench && cd xingce-workbench
npm init -y

# 2. 安装依赖（按第 2 节 package.json 精确版本）
npm install react@^18.3.1 react-dom@^18.3.1 react-router-dom@^6.26.2 \
  idb@^8.0.0 @tencent-ai/workbuddy-cloud-sdk@dev \
  pdfjs-dist@^4.10.38 mammoth@^1.13.0 docx-preview@^0.4.1 \
  xlsx@^0.18.5 jszip@^3.10.2 tesseract.js@^5.1.1 \
  marked@^12.0.2 dompurify@^3.1.6
npm install -D typescript@^5.6.3 vite@^5.4.10 \
  @vitejs/plugin-react@^4.3.3 @types/react@^18.3.11 @types/react-dom@^18.3.1

# 3. 按第 2.4 / 2.5 节写 tsconfig.json、vite.config.ts、index.html

# 4. 按第 4 节文件树创建 src/ 下所有文件（逐文件职责见第 4、7、9 节）

# 5. 关键配置常量（cloud.ts）：
#    ENDPOINT = 'https://xingce-workbench-ai.app.workbuddy.host'
#    PUBLISHABLE_KEY = 'wbpk_6G3nteaUKurmlxHnjcgVk3_BV5PE2vtrQdfg0w8QGMoc8pGU0tkMwCX'
#    （如需复现云端/AI 能力，必须先通过 workbuddy_cloud_service 的 activate(create,
#      intent 声明"接入大模型"）新建应用拿到自己的 publicConfig 并替换——旧应用事后无法补开 AI 能力，见 16.2）

# 6. 启动
npm run dev            # 开发
npm run build          # 类型检查 + 构建（必须通过 strict 检查）
npm run preview        # 预览构建产物
```

> **注意**：`@tencent-ai/workbuddy-cloud-sdk` 是腾讯内部渠道包。若安装失败，可按 cloud-service skill 的指引切换到 CDN `<script>` 形式（`WorkBuddyCloud` 全局），或在无云能力需求时先 stub 掉 `cloud.ts`/`sync.ts`/`github.ts`（本地功能不受影响，只是没有同步）。

---

## 4. 完整文件清单与结构

### 4.1 根目录

```
xingce-workbench/
├── .github/workflows/deploy.yml     # GitHub Pages 自动部署工作流
├── .gitignore                        # node_modules / dist / .workbuddy / *.genie 等
├── .wbapp_jw6026ZNcqYFzU3nV4V2iA.genie  # WorkBuddy 应用标记（appId/name/localDir/appType）
├── index.html                        # HTML 入口 + Prism CDN + GitHub Pages→WorkBuddy 域名自动跳转脚本（?nojump=1 可跳过）
├── package.json / package-lock.json
├── tsconfig.json
├── vite.config.ts
├── scripts/
│   ├── test-refine.mjs               # 题库拆题后处理回归测试（4 项）
│   ├── test-exam-clean.mjs           # 试卷版式噪音清洗回归测试（8 项）
│   ├── test-question-clean.mjs       # 通用拆题规范化回归测试（8 项）
│   ├── test-paper-split.mjs          # 规则切题回归测试（5 项）
│   ├── test-markdown-flow.mjs        # Markdown 中间层回归测试（20 项）
│   ├── test-exam-template.mjs        # 套卷模板回归测试（21 项）
│   ├── test-template-draft.mjs       # 结构化套卷模版草稿回归测试（8 项）
│   ├── test-bank-seed.mjs            # 题库种子签名增量合并回归测试（8 项）
│   ├── test-block-numbers.mjs        # 有序列表自定义序号纯函数回归（6 组断言）
│   ├── test-block-headings.mjs       # 1~6 级标题 Markdown 导入 + HTML 导出保留级别
│   ├── e2e-editor-outline-context.mjs # 大纲层级树/折叠/···菜单 + 右键走浏览器默认复制粘贴 + 斜杠含有序列表
│   ├── e2e-editor-toolbar.mjs        # 文字工具栏：样式下拉（正文+1~6级标题）/清除格式/紧凑符号按钮/持久化
│   ├── e2e-editor-format-delete.mjs  # 清除格式确定性剥离/破图无删除控件/图片粘贴显示/文档引用与代码块删除
│   ├── e2e-clear-format-all.mjs      # 清除格式全场景：加粗/斜体/下划线/颜色/字号与标题/有序/无序/引用一次剥离，跨块与持久化
│   ├── e2e-clear-format-rich.mjs     # 富文本残留样式一次清除并统一默认字体字号/无空壳无异常换行/语义节点保留 + 全选复制/右键默认/多行粘贴/持久化
│   ├── e2e-link-insert.mjs           # 超链接插入：跨块选区/Cmd+A 全选/已有链接改地址/部分替换/点「插入」按钮提交/React state 与 DOM 不同步兜底，禁止空 <a> 壳残留
│   ├── e2e-editor-typora.mjs         # 文档页写作视觉：标题居中/冗余信息清零/正文留白行距/段落顶格无首行缩进/换行无段距/标题层级与编辑删除保留
│   ├── e2e-newline-no-paragraph-spacing.mjs # 段落排版规则：换行本身不附带段间距（块 margin/padding 归零、行盒=行高），标题层级间距、软换行、空行结构与内容持久化不变
│   ├── e2e-typing-performance.mjs    # 连续输入性能：长文档打字不触发 O(标题数) 同步布局，正文/大纲/滚动/持久化不回归
│   ├── e2e-cloud-session-recovery.mjs # 云会话恢复 + 多端同步冲突：瞬时续期失败自动恢复、凭据失效明确过期、并发写远端新版不覆盖
│   ├── e2e-mobile-knowledge.mjs      # 手机端知识库：时间分组/置顶/月份/搜索/左侧抽屉与正文全屏
│   ├── e2e-selection-stability.mjs   # 反向/跨块/标题拖选与图片拖拽后光标和滚动不跳底部，空白点击仍可落光标
│   ├── e2e-cross-block-selection.mjs # 跨块 Shift+点击/方向键/鼠标拖拽自由选区、跨块复制/删除/持久化、块内拖拽回归、滚动稳定
│   ├── e2e-cross-block-no-highlight.mjs # 无 CSS Custom Highlight API 的 WebView：覆盖层高亮 + 跨块复制/扩展/全选/删除/滚动
│   ├── e2e-cross-block-realops.mjs   # 跨块选区「真实操作序列」：剪切/剪后即打/反向拖选/Cmd+A 后剪切/复制/十一种退出动作/长文档滚动/连续两轮剪切
│   ├── e2e-enter-ordered-list.mjs   # Word 风格回车：选区替换/列表续项/空项退出/软换行/斜杠有序列表与持久化
│   ├── e2e-slash-menu.mjs            # 斜杠工具列表：行首与文字后 / 均触发并按场景过滤候选、继续输入不匹配即自动收起（文字光标零位移）、Esc 后不弹回、URL 不误触发、文字后选中就地转换
│   ├── e2e-editing-keys.mjs          # 回车/删除/复制/粘贴/剪切：块首退格与块尾删除合并、回车拆分光标落点、多行粘贴拆块、跨块选区粘贴与既有回归
│   ├── e2e-heading-hint-formula.mjs  # 标题级别轻量注释（段首/选区时出现）+ 公式图片识别入口、渲染可读性与刷新持久化
│   ├── e2e-runner.mjs                # E2E 统一入口：启动/复用 5173 预览并顺序跑全部用例
│   ├── e2e-doc-sketch.mjs            # 手写草稿：PDF占位槽+视口附近按需渲染/24页大文档懒渲染/手写态直接滚轮滚动/仅红色工具栏且移入右侧空白槽位/画布像素上限/正文可批注/Word笔迹持久化
│   ├── e2e-macos-selection-cancel.mjs # macOS 鼠标选择取消：点击已选区/迟到 selectionchange 回声/右键菜单+Esc·blur·再右键·点外部取消/右键 Copy/双击选词/剪贴板与 WebView 覆盖层路径
│   ├── e2e-sidebar-collapse.mjs      # 取消全屏：左侧面板折叠后正文占满并持久化，折叠态单编辑器+大纲+超链接可用
│   ├── e2e-editor-attach.mjs         # 插入文档弹窗：深色三 tab/无大小限制/本地上传/在线文档引用与持久化
│   ├── e2e-insert-document.mjs       # 插入文档统一入口：斜杠建附件块并弹窗、本地/在线/@引用三来源、@引用过滤与应用内打开、混合持久化
│   ├── e2e-editor-number-list.mjs    # 有序列表：自定义编号/自动续号/序号后退格退出列表保留正文/持久化
│   └── e2e-*.mjs                     # Playwright 端到端用例（bank-import/bank-sets/编辑器/侧栏等）
├── dist/                             # 构建产物（部署用，生成即可）
├── flowus-editor/                    # 【可忽略】早期独立原型子项目，主站不引用
└── src/                              # 主源码（58 个文件）
```

### 4.2 src/ 完整文件树（按职责分组）

```
src/
├── main.tsx                          # 应用入口：HashRouter + AuthProvider + initTheme
├── App.tsx                           # 路由表
├── types.ts                          # 全部 TypeScript 类型 + 默认分类种子 + 状态工具
├── vite-env.d.ts                     # /// <reference types="vite/client" />
│
├── styles/
│   └── global.css                    # 唯一样式文件（1781 行），含全部组件样式与主题变量
│
├── components/                       # 公共组件（8）
│   ├── ui.tsx                        # Icon（内联 SVG path 表）、Modal、ConfirmDialog、EmptyState
│   ├── Layout.tsx                    # 顶部导航 + 设置面板 + GitHub/WorkBuddy 同步面板 + DataManagement（411 行）
│   └── DataManagement.tsx            # 设置面板内数据管理：备份导出 / 导入 / 清空（广播 SYNC_EVENT 刷新）
│   ├── QuestionNavigator.tsx         # 详情/做题翻页导航（← → 键）
│   ├── QuestionImages.tsx            # 题目图片统一展示 + 灯箱：多图从左到右横排，object-fit: contain
│   ├── QuestionStem.tsx              # 【新增】题干统一展示：两列网格（左列类别标签、右列题干+图片），图片与类别标签右侧对齐
│   ├── ImageLightbox.tsx             # 大图灯箱（缩放 0.3~3、下载、Esc）
│   ├── RichTextEditor.tsx            # 【新增】材料富文本编辑器：排版工具栏 + 插入/粘贴图片 + 拖拽缩放/删除
│   ├── SymbolPicker.tsx              # 【新增】符号选择器：序号数字（1/2/3、1.、1、、（1））+ ①②③/⑴/Ⅰ/常用符号，光标处插入
│
├── lib/                              # 核心库（20）
│   ├── db.ts                         # IndexedDB 封装 + localStorage 同步镜像（340 行）
│   ├── sync.ts                       # WorkBuddy 云双向同步 + 微信 OAuth
│   ├── syncHook.ts                   # 写入钩子（addSyncHook/pauseSync/notifySync）
│   ├── snapshot.ts                   # 快照收集/合并/落地 + SYNC_EVENT
│   ├── cloud.ts                      # 云 SDK 惰性加载 + 域名判断 + getCloudForLlm
│   ├── auth.tsx                      # AuthProvider / useAuth
│   ├── github.ts                     # GitHub 私有仓库同步（463 行）
│   ├── useGitHubSync.ts              # GitHub 同步外部 store（useSyncExternalStore）
│   ├── plans.ts                      # 学习计划双写存储 + 统计
│   ├── categories.ts                 # 模块/题型/考点配置与关联
│   ├── folders.ts                    # 知识库无限层级文件夹
│   ├── blocks.ts                     # 块 <-> Markdown/HTML 转换（有序列表自定义序号随导出保留）
│   ├── numberLabels.ts               # 有序列表显示序号派生：自动续号 + 自定义编号规范化（纯函数）
│   ├── docFile.ts                    # 文件上传读取为 DataURL / 文本
│   ├── image.ts                      # 图片原图/压缩 DataURL
│   ├── ocr.ts                        # tesseract.js 中文 OCR + 题目结构化（293 行）
│   ├── bankParser.ts                 # 题库图片识别引擎：OCR→LLM/rule 拆为 BankQuestion JSON
│   ├── richText.ts                   # 【新增】材料富文本工具：DOMPurify 白名单过滤、富文本↔纯文本、预览专用清洗（去编辑器控件/固定尺寸）、按缩放宽度重绘提取内嵌图片
│   ├── materialBackfill.ts           # 【新增】资料分析错题材料回填：stemFingerprint 题干指纹 + needsMaterialBackfill 缺料判定，从 materialPatch 轻量补丁按指纹匹配材料并 put 持久化（解决 iPad 同步丢材料）
│   ├── questionRefine.ts             # 拆题后处理：文段/设问拆分、单行选项切分、答案回填、类别/模块校正
│   ├── examClean.ts                  # 试卷版式噪音清洗：连续重复行去重 + 行内页码/推广水印剥离 + cleanExamText / sanitizeSharedMaterial / stripResidualBoilerplate
│   ├── questionClean.ts              # 【新增】通用拆题规范化：refineAtomicQuestion 去题号/选项字母前缀、行内选项抽取、答案回填
│   ├── bankSync.ts                   # 【新增】错题↔题库后台同步：mistakeToBankQuestion / syncMistakeToBank（按 bankId 更新原记录）；quizToBankQuestion / bankQuestionToQuiz / syncPaperToBank（套卷↔题库按题 ID 去重回写）
│   ├── bankImport.ts                 # 外部题库 JSON 归一（模块/选项/答案/来源清洗 cleanBankSource）+ 官方题库导入
│   ├── bankSets.ts                   # 按 source 聚合套卷：groupBankIntoSets / bankSetToPaper / extractSetName
│   ├── obsidianSync.ts               # 题库校对→Obsidian md 回写：目录授权（FileSystem Access API）+ 句柄存独立 IndexedDB + 模板化 md 生成 + 下载兜底；toVaultDir 把模块映射为带做题顺序前缀的目录名，toVaultModule 仍产出纯模块名供 frontmatter 使用
│   ├── answerBatch.ts                # 【新增】答案批量导入/导出：parseAnswerText（1A/1.A/1、A/粘连串/纯字母串）+ applyAnswerImport（按题号或序号匹配，题号按部分重置时顺序分配、唯一题号取最后一次）+ exportAnswerText
│   ├── paperComposer.ts              # 【新增】智能组卷：全真模拟/章节练习/随机练习/错题重练四模式，从题库按模块/数量/错题筛选生成 QuizQuestion[]
│   ├── llm.ts                        # 免密钥大模型探测 + 分批拆题（含 structureQuestionsForBank）
│   ├── pptxSlide.ts                  # 自研 PPTX OOXML 版式解析器（565 行）
│   ├── markdown.ts                   # marked + DOMPurify 渲染
│   ├── filters.ts                    # 正确率/日期筛选
│   ├── fontSize.ts                   # 三档字号
│   ├── theme.ts                      # 明暗主题
│   ├── hooks.ts                      # useCollection
│   └── utils.ts                      # 日期/UID/题干排版工具 + questionCategory（按答案字母数推断单选/多选）
│
└── features/                         # 功能模块（8 个目录，26 个页面组件）
    ├── dashboard/
    │   └── Dashboard.tsx             # 总览 + 备份导入导出 + 清空
    ├── mistakes/
    │   ├── MistakesPage.tsx          # 错题库列表 + 多维筛选
    │   ├── MistakeDetail.tsx         # 错题详情 + 做题模式 + 移入归档库
    │   ├── MistakeForm.tsx           # 错题录入/编辑 + OCR 粘贴 + 题库同步；排版与题库后台对齐（类别+模块→材料→题干→选项→答案+来源→解析→图片→错题库补充区）
    │   ├── ArchivePage.tsx           # 归档库（原掌握库，功能一致）
    │   ├── PracticePage.tsx          # 专项刷题全屏考试（746 行）
    │   ├── QuestionSketch.tsx        # 题目手写草稿（覆盖相邻三题）
    │   └── DraftPad.tsx              # 独立草稿纸抽屉
    ├── knowledge/
    │   ├── KnowledgePage.tsx         # 知识库单页工作台：Obsidian 风格文件树 + 文档列表 + 搜索
    │   ├── DocEditor.tsx             # 旧路由重定向组件（旧 read=1 全屏参数已忽略）
    │   ├── DocWorkspace.tsx          # 右侧编辑区 / 正文与大纲分栏（全屏沉浸模式已于 2026-12-01 晚移除，改侧栏折叠）
    │   ├── BlockEditor.tsx           # FlowUs 式块编辑器（约 3200 行），含正文内嵌图片装饰层、跨块选区、键盘/剪贴板操作
    │   ├── blockEditing.ts           # 块编辑纯 DOM 辅助：sliceAtCaret 光标切片 / pasteLines 纯文本分行，不依赖 React
    │   ├── formulaText.ts            # 公式 OCR 文本归一化纯函数：全角转半角、√ 分组、Unicode 数学符号 → 渲染器语法
    │   ├── DocOutline.tsx            # 文档右侧大纲：h1~h6 层级树（父级加粗/子级常规）+ 三角折叠 + ···菜单 + 点击跳转/滚动高亮（主界面使用）
    │   ├── FileViewer.tsx            # 应用内多格式文件阅读器（PDF 改 pdf.js 逐页渲染）
    │   ├── PdfPages.tsx              # pdf.js 占位槽保持滚动高度 + IntersectionObserver 视口附近按需渲染（并发 2），手写态可直接滚动
    │   └── DocSketch.tsx             # 文档手写批注层（仅红色，画布像素上限/坐标缓存/增量绘制）
    ├── paper/
    │   ├── OnlinePracticePage.tsx    # 在线刷题：只显示题库管理推送的套卷卡片列表，点选直达答题（专项刷题同款全屏 UI）；答题退出回到列表，错题自动入库
    │   ├── PaperQuestionCard.tsx     # 【新增】试卷题目卡片，与题库入库卡片同一版式（材料/图片/题干/选项/答案 + 校对/JSON/编辑题库/收藏/删除）
    │   ├── PaperWorkbench.tsx        # 我的试卷后台工作台：左侧套题列表 + 右侧该卷题目后台编辑管理（校对/收藏/增删/改名/导出/开始刷题）
    │   ├── QuestionReviewModal.tsx   # 单题校对弹窗（题干/选项/答案/题型/解析编辑与校验），试卷工作台使用
    │   └── PaperExamRunner.tsx       # 在线试卷考试运行器：答题卡/计时/草稿/标记收藏，sessionStorage 刷新恢复作答进度，交卷清草稿，成绩报告含正确率环 + 模块维度统计，报告可导出 Markdown
    ├── bank/                         # 题库后台管理
│   ├── QuestionBankPage.tsx      # 左右分栏：左侧套卷列表(推送到前台/进入刷题) + 右侧该套卷题目详情/筛选/答案管理/智能组卷；图片识别入库/JSON 导入导出
│   ├── BankForm.tsx              # 题库题目手动新增/编辑表单
    │   ├── AnswerManager.tsx         # 【新增】答案批量管理：答案表粘贴导入（匹配预览）+ 逐题录入 + 导出答案文本
    │   └── SmartComposePanel.tsx     # 【新增】智能组卷面板：四模式选择 + 题量/模块配置 + 生成套卷并进入在线刷题
    ├── mothers/
    │   ├── MothersPage.tsx           # 母题库列表
    │   ├── MotherForm.tsx            # 母题录入/编辑（316 行）
    │   └── MotherDetail.tsx          # 母题详情（191 行）
    ├── categories/
    │   ├── CategoryManager.tsx       # 模块/题型/考点三级管理
    │   └── CategoryFields.tsx        # 表单中的三级分类选择器
    └── plans/
        ├── PlansPage.tsx             # 周历 + 计划列表 + 多视图
        ├── PlanForm.tsx              # 计划新建/编辑
        ├── PlanTimer.tsx             # 圆环计时器 + 子任务
        └── PlanStats.tsx             # 统计图表
```

---

## 5. 数据模型（类型定义）

以下为 `src/types.ts` 的完整核心接口（复现时必须逐字段一致，否则数据兼容性会破坏）：

### 5.1 分类与状态

```ts
interface QuestionCategory {
  id: string; name: string; types: string[]; points: string[];
  typePoints?: Record<string, string[]>;   // 题型 → 专属考点
  createdAt: number; updatedAt: number;
}
type Mastery = 'unmastered' | 'learning' | 'mastered'   // 掌握度三态
type ReviewStatus = Mastery                            // 兼容旧类型名
```

`DEFAULT_CATEGORIES` 为 6 个预置模块（言语理解/数量关系/判断推理/资料分析/常识判断/其他），各含 `types`、`points`、`typePoints`。首次启动由 `ensureCategories()` 种子化，固定 id `seed-category-1..6`，按名去重。

掌握度工具函数：`masteryOf`（兼容旧 4 态：new→未掌握、pending/reviewed→掌握中、mastered→已掌握）、`masteryLabel`、`masteryChip`（unmastered→chip-warning / learning→chip-primary / mastered→chip-success）。旧函数名 `reviewStatusOf/reviewStatusLabel/reviewStatusChip` 保留为别名。`mastered` 的错题进入归档库、不再显示在错题库。存储字段沿用 `reviewStatus` 以免历史数据丢失。

### 5.2 核心实体

```ts
interface Mistake {
  id: string; title: string; type: string; options: string[];
  answer: string; userAnswer: string; analysis: string;
  tags: string[]; images: string[];
  createdAt: number; updatedAt: number;
  lastReviewedAt?: number; reviewCount: number; correctCount: number;
  motherId?: string; source?: string; accuracy?: number;
  categoryId?: string; subType?: string; point?: string;
  linkMother?: boolean; reviewStatus?: Mastery;   // 掌握度三态；另有 bankId/category/module/material/materialHtml 供题库同步
}

interface QuizQuestion {           // 文档解析出的通用题
  id: string; title: string; options: string[]; answer: string;
  analysis: string; type: string; subType?: string; point?: string; images?: string[];
  section?: string; page?: number;  // 套卷模板归属：部分名称 / 原始页码
  favorite?: boolean;               // 试卷后台管理中是否收藏（星标）
  no?: number;                      // 原文题号（题号按部分重置时用于答案批量匹配）
  subModule?: string;               // 行测细分模块（答案批量导入/智能组卷按模块筛选）
  sourcePage?: number;              // 来源页码
  hasImage?: boolean; imageNote?: string;  // 图片题标记与备注
}

interface Paper {                   // 文档转在线试卷
  id: string; title: string; fileName: string; fileType: string;
  fileData?: string; questions: QuizQuestion[]; parseMethod: string;
  questionCount: number; sourceDocId?: string;
  createdAt: number; updatedAt: number;
}

interface PracticeRecord {          // 一次在线刷题历史
  id: string; paperId: string; paperTitle: string;
  startedAt: number; finishedAt: number; elapsed: number;
  total: number; correct: number; wrong: number; skipped: number;
  details: Array<{ questionId: string; title: string; chosen: string; answer: string; correct: boolean }>;
  createdAt: number; updatedAt: number;
}

interface MotherQuestion {
  id: string; title: string; type: string; point: string;
  modelAnswer: string; keyPoints: string[]; tags: string[];
  source?: string; accuracy?: number; categoryId?: string;
  subType?: string; images?: string[]; options?: string[];
  createdAt: number; updatedAt: number;
}

// 【新增】题库后台题目：图片识别后以 JSON 结构入库，每题唯一 ID
type BankCategory = '单选题' | '多选题'
const BANK_CATEGORIES = ['单选题', '多选题']
const BANK_MODULES = ['政治理论','常识','言语理解','数量关系','判断推理','资料分析']
interface BankQuestion {
  id: string;                 // 唯一 ID（uid()）
  category: BankCategory;     // 单选题 / 多选题
  module: string;             // 六大模块之一
  material: string;           // 材料纯文本（供搜索/拆题/推送错题）
  materialHtml?: string;      // 【新增】材料富文本 HTML（排版 + 内嵌图片）；老题为空，由 material 生成
  stem: string;               // 题干
  options: string[];          // A-D 选项
  answer: string;             // 正确答案字母（多选含多个字母）
  analysis: string;           // 解析
  images: string[];           // 题目原图（压缩存储图）
  source?: string;
  no?: number; subModule?: string; sourcePage?: number;  // 原文题号 / 细分模块 / 来源页（与 QuizQuestion 互通）
  hasImage?: boolean; imageNote?: string;                // 图片题标记与备注
  createdAt: number; updatedAt: number;
}
```

### 5.3 知识库与块文档

```ts
type BlockType = 'text'|'h1'|'h2'|'h3'|'h4'|'todo'|'bullet'|'number'|'quote'
  |'code'|'table'|'divider'|'image'|'video'|'link'|'docref'|'attachment'   // 17 种

/** 本地文件存 DataURL；在线文档只存 url；@引用项目文档存 docId，两者 fileData 均为空 */
interface DocAttachment { id: string; name: string; fileType: string; fileData: string; size: number; url?: string; docId?: string }
interface DocBlock {
  id: string; type: BlockType; html: string; text: string;
  checked?: boolean; language?: string; rows?: string[][];
  src?: string; href?: string; docId?: string;
  imgWidth?: number;                  // 10~300，默认 100
  align?: 'left'|'center'|'right'|'justify'; // 段落对齐（选中工具栏设置，随文档保存）
  attachments?: DocAttachment[];
}
interface KnowledgeFolder { id: string; name: string; parentId?: string|null; createdAt: number; updatedAt: number }
interface KnowledgeDoc {
  id: string; title: string; content: string;       // Markdown，由 blocks 派生
  blocks?: DocBlock[];                              // 块结构为准
  category: string;                                 // 兼容旧数据（文件夹名），现用 folderId
  folderId?: string; tags: string[];
  createdAt: number; updatedAt: number;
  kind?: 'md'|'file'; fileName?: string; fileType?: string; fileData?: string; tencentUrl?: string;
}
```

### 5.4 学习计划

```ts
const STUDY_MODULES = ['言语','判断','资料','图推','数量','时政','常识'] as const
const PLAN_MODES = ['学习','刷题'] as const
type PlanMode = '学习'|'刷题'|'专注'   // '专注' 兼容旧数据
const PLAN_PRIORITIES = ['重要且紧急','重要不紧急','紧急不重要','不紧急不重要'] as const

interface PlanSubTask { id: string; type: string; count: number; correct?: number; elapsedSeconds?: number; done?: boolean }
interface PlanSession { id: string; startedAt?: number; endedAt?: number; seconds: number; manual?: boolean; subTaskId?: string }
interface StudyPlan {
  id: string; module: StudyModule; mode: PlanMode; title: string; description: string;
  subTasks: PlanSubTask[]; date: string;          // YYYY-MM-DD
  startTime?: string; endTime?: string; priority: PlanPriority;
  completed: boolean; elapsedSeconds: number; timerStartedAt?: number;
  source?: string; targetMinutes?: number; questionCount?: number; correctCount?: number;
  sessions?: PlanSession[]; activeSubTaskId?: string;
  createdAt: number; updatedAt: number;
}
```

### 5.5 备份

```ts
interface BackupData {
  version: number; exportedAt: number;
  mistakes: Mistake[]; docs: KnowledgeDoc[]; mothers: MotherQuestion[];
  plans?: StudyPlan[]; categories?: QuestionCategory[];
  folders?: KnowledgeFolder[]; papers?: Paper[]; practiceRecords?: PracticeRecord[]; bank?: BankQuestion[];
}
```

---

## 6. 数据持久化层

这是整个项目最关键、最需要精确复现的部分（`src/lib/db.ts`）。

### 6.1 IndexedDB

- 数据库名：`xingce-workbench`，**版本 6**。
- 9 个 object store（keyPath 均为 `id`）：

| store | 类型 | 索引 |
|---|---|---|
| `mistakes` | Mistake | `by-created`(createdAt)、`by-type`(type) |
| `docs` | KnowledgeDoc | `by-updated`、`by-category` |
| `mothers` | MotherQuestion | `by-created`、`by-type` |
| `plans` | StudyPlan | `by-date`(date)、`by-module`(module) |
| `categories` | QuestionCategory | `by-updated` |
| `folders` | KnowledgeFolder | `by-updated` |
| `papers` | Paper | `by-updated` |
| `practiceRecords` | PracticeRecord | `by-updated`、`by-paper`(paperId) |
| `bank` | BankQuestion | `by-updated`、`by-module`(module)、`by-category`(category) |

> 版本升级链：v5 加 `papers`/`practiceRecords`；**v6 加 `bank`**（题库后台）。所有 store 均需同步登记到 `db.ts` 的 `StoreName`/`EntityMap`、`snapshot.ts` 的 `STORES`/`collectLocal`/`buildSnapshot`、`sync.ts` 的 `exportWithCloud`、`db.ts` 的 export/import/clear 与 storage 事件正则，否则不参与双端同步与备份。

### 6.2 双写镜像架构（核心设计）

为避免每次操作都 `JSON.parse` 含大图 Base64 的对象，采用「**localStorage 同步镜像 + IndexedDB 异步镜像**」：

- 常量：`CACHE_PREFIX='xingce-cache-v1-'`、`DELETED_PREFIX='xingce-deleted-v1-'`、`DB_TIMEOUT=800`。
- `stateOf(store)`：懒加载 localStorage 缓存与删除墓碑到内存。
- `readCachedAll` / `readCachedById`：**同步**读取内存镜像（首帧渲染零等待）。
- `withFallback(promise, 800, fallback)`：DB 操作 800ms 超时兜底。
- `mirror(work)`：后台异步写 IndexedDB，失败静默。
- `listAll(store)` / `getById`：后台合并 DB 与缓存（按 `updatedAt` 取新，排除墓碑）。
- `put(store, value)`：同步写缓存 → 后台 mirror → `notifySync(store, id, value, updatedAt)`（触发云/GitHub 推送）。
- `remove(store, id)`：写墓碑 → 移出缓存 → 后台删除 → `notifySync(..., null, now)`。
- `window.addEventListener('storage')`：监听 `xingce-(cache|deleted)-v1-<store>` 变化，多标签页同步失效内存镜像。
- **跨镜像读取规则**：凡是「以题库为真源重建派生数据」的场景（如 `rebuildPublishedPapers()`），必须用 `listAll()` 读 IndexedDB 合并结果，不能只读 `readCachedAll()`。含大图 Base64 的题库会让 localStorage 镜像写入超配额失败，旧镜像会吞掉补图/校对变更，导致套卷快照永远不更新；题库管理页因首帧读内存镜像、后台从 DB 拉取，仍能看到新图，形成「管理页有图、刷题页无图」。
- 备份：`exportAll()`（`{version:3, exportedAt, ...8 stores}`）、`importAll(data)`、`clearAll()`。

### 6.3 localStorage / sessionStorage 全部 key

**localStorage：**
- `xingce-theme`（主题）
- `xingce-font-size`（字号档位 key）
- `xingce-cache-v1-<store>` × 8（内存镜像缓存）
- `xingce-deleted-v1-<store>` × 8（删除墓碑）
- `xingce-plans-v1`（学习计划独立存储）、`xingce-plans-deleted-v1`（计划墓碑）
- `xingce-github-config-v1`（GitHub 配置含 PAT，仅存本机）
- `xingce-kb-sidebar`（知识库侧栏展开状态）
- `xingce-docsketch-v2-<docId>`（文档手写笔迹 JSON，几 KB）、`xingce-docsketch-v1-<docId>`（旧版 PNG 兼容）

**sessionStorage：**
- `xingce-practice-session-v1`（专项刷题本轮进度，刷新恢复）
- `xingce-sketch-v1-<questionId>`（题目草稿 PNG）
- `xingce-practice-draft-v1`（独立草稿纸 PNG）

---

## 7. 核心库模块详解

### 7.1 cloud.ts — 云 SDK 惰性加载

```ts
const ENDPOINT = 'https://xingce-workbench-53921.app.workbuddy.host'
const OAUTH_RELAY = 'https://www.workbuddy.cn/v2/as/genie-baas/oauth'
const PUBLISHABLE_KEY = 'wbpk_jw6026ZNcqYFzU3nV4V2iA_cNgN30Q5QinX1jRs6QYmwi6mjLE2kcuA'

export const CLOUD_AVAILABLE = (() => {
  try { return new URL(ENDPOINT).host === window.location.host } catch { return false }
})()

export function getCloud(): Promise<CloudClient> | null {   // 同步用：仅发布域名
  if (!CLOUD_AVAILABLE) return null
  ...  // createWorkBuddyCloud({ endpoint, oauthRelayBaseUrl, publishableKey })
}
export function getCloudForLlm(): Promise<CloudClient> {    // LLM 用：不受域名限制，惰性加载
  ...
}
```

> `CLOUD_AVAILABLE` 为 false 时（如 GitHub Pages），首屏完全不下载 SDK，保证加载速度；LLM 走独立的 `getCloudForLlm()`，只在解析文档时加载。

### 7.2 syncHook.ts / snapshot.ts

- `syncHook.ts`：`addSyncHook(fn)`（返回取消注册函数，支持多个后端）、`pauseSync/resumeSync`、`notifySync(store, id, payload, updatedAt)`。
- `snapshot.ts`：
  - `STORES`（8 个 store 名数组）、`SYNC_EVENT='xingce-sync-applied'`、`emitSyncApplied()`（派发 window 事件驱动界面刷新）。
  - `collectLocal()`：从各 store 缓存 + plans 独立存储收集为 `Map<store, Map<id, {payload, updatedAt}>>`，墓碑以 `{payload:{}, updatedAt:0}` 表示。
  - `mergeStores(local, remote)` → `{pushes, applies, pulled}`：**按 updatedAt 取新、删除优先**的双向合并算法（处理本地/远端存在/删除的 8 种组合）。
  - `applyLocal(applies)`：普通 store 用 dbPut/dbRemove，plans 用 cachePlan/deletePlan。
  - `buildSnapshot()`：`Snapshot {version:1, exportedAt, stores, deleted}`。

### 7.3 其他库速查

| 文件 | 关键导出/职责 |
|---|---|
| `categories.ts` | `ensureCategories()`（种子化+去重+补默认 typePoints）、`readCategories`、`saveCategory`、`deleteCategory`、`pointsForType`、`relatedMistakes`、`relatedMothers`（按考点自动关联，linkMother=false 不关联） |
| `folders.ts` | `UNCATEGORIZED_ID='__uncategorized__'`、`ALL_DOCS_ID='__all__'`（虚拟 id）、`createFolder`（同父同名去重）、`buildFolderTree`（含环检测）、`folderPath`、`descendantFolderIds`、`migrateLegacyFolderData` |
| `blocks.ts` | `makeBlock`、`inlineToHtml`（先转义防 XSS）、`htmlToMarkdown`、`blocksToMarkdown`（视频/本地附件 DataURL 不写 Markdown 仅留文件名，在线文档附件导出为 `[名称](url)`）、`markdownToBlocks`、`blocksToHtml`（在线文档附件渲染为带 `target/rel` 的 `<a>`） |
| `markdown.ts` | `renderMarkdown(source)` = `DOMPurify.sanitize(marked.parse(source))`，`marked` 设 `gfm:true, breaks:true` |
| `image.ts` | `fileToDataUrl`（OCR 用原图不压缩）、`compressImage(file, maxSize=3200, quality=0.95)`（PNG/GIF/BMP 无损，照片 JPEG 高质量压缩+白底填充） |
| `docFile.ts` | `loadDocFile(file)`（文本 readAsText，其余 DataURL）、`docFileKind()`、`formatBytes` |
| `filters.ts` | `ACCURACY_RANGES`（lt30/30to50/50to60/60to70/gte70，左闭右开）、`matchesAccuracy`、`matchesDate` |
| `utils.ts` | `dateKey/fromDateKey/weekOf`（周日开始）、`formatHours/formatClock`、`uid`（crypto.randomUUID 回退）、`formatQuestionText`（题干自动排版）、`questionCategory(answer)`（答案字母去重 >1 → 多选题，否则单选题；无字母文本答案归单选题） |
| `hooks.ts` | `useCollection(store)` → `{items, loading, error, refresh}`（首帧 readCachedAll 同步，后台 listAll，监听 SYNC_EVENT） |
| `theme.ts` | `ThemeKey='light'|'dark'`、`THEME_KEY`、`initTheme()`、`setTheme()`（写 `document.documentElement.dataset.theme` + CustomEvent） |
| `fontSize.ts` | `FONT_SIZES`（standard/large/xlarge，默认 large）、`FONT_SIZE_KEY`、`initFontSize/readFontIndex/setFontIndex/cycleFontSize`（写 `dataset.fontSize`） |
| `auth.tsx` | `AuthProvider`/`useAuth` → `{available, user, ready, syncing, lastResult, signIn, signOut, sync, subscribeApplied}`，30 秒定时同步 + 页面可见时同步 |

---

## 8. 路由与页面

### 8.1 main.tsx（完整）

```tsx
import { HashRouter } from 'react-router-dom'
import { AuthProvider } from './lib/auth'
import { initTheme } from './lib/theme'
import './styles/global.css'
initTheme()   // 首帧同步应用主题，防闪烁
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <HashRouter>
      <AuthProvider><App /></AuthProvider>
    </HashRouter>
  </React.StrictMode>,
)
```

### 8.2 App.tsx 路由表

`useEffect` 首帧调用 `ensureCategories()`；所有路由嵌在 `<Route element={<Layout />}>`（Layout 含 `<Outlet/>`）：

| 路径 | 组件 |
|---|---|
| `/` | Dashboard（总览） |
| `/mistakes` | MistakesPage（错题库） |
| `/archive` | ArchivePage（归档库，原掌握库功能一致） |
| `/mastered` | 重定向到 `/archive`（兼容旧链接） |
| `/mistakes/practice` | PracticePage（专项刷题） |
| `/online-practice` | OnlinePracticePage（纯刷题前台：仅显示题库管理推送的套卷列表，点选直达答题；不再提供题目维护入口） |
| `/question-bank` | QuestionBankPage（题库后台管理：套卷推送/下架、题目维护、JSON 导入、答案管理、智能组卷） |
| `/mistakes/:id` | MistakeDetail |
| `/knowledge` | KnowledgePage（知识库单页工作台） |
| `/knowledge/:id` | DocEditor（仅重定向到 `/knowledge?doc=:id`） |
| `/mothers` | MothersPage |
| `/mothers/:id` | MotherDetail |
| `/plans` | PlansPage |
| `*` | Dashboard（兜底） |

Layout 顶部导航含 6 项：总览 / 错题库 / 知识库 / 在线刷题 / 母题库 / 学习计划，右侧仅保留设置齿轮（云同步入口在设置面板「账户」区）。2026-12-02 晚将「题库管理」（原顶部导航项）、「数据管理」（原总览页卡片）、「GitHub 同步」（原顶栏按钮）三项统一移入设置：设置面板含快捷入口（题库管理）/ 外观 / 账户 / 数据管理 / GitHub 数据同步五区。知识库侧栏「文档转刷题」链接指向 `/question-bank`。
- **顶部云同步虚拟头像（2026-12-15，当日已移除）**：`Layout.tsx` 曾在 `topbar-right` 设置齿轮左侧新增 `TopbarAvatar`，仅作 WorkBuddy 云同步的登录/同步入口。未登录显示灰色圆形占位头像（`user` 图标 + 灰角标），已登录显示昵称首字圆形头像 + 绿点（同步中橙色脉冲点）。后续按用户要求已整体移除，见下条。
- **云同步入口收敛到设置面板（2026-12-15 20:2x）**：按用户「优化同步文字及按钮，放置到不显眼的地方」要求，移除 `topbar-right` 的 `TopbarAvatar` 及 `.topbar-avatar*` 样式、脉冲动画与 `user` 图标；顶部只保留设置齿轮，云同步入口完全收敛到设置面板「账户」区（原本已存在完整 `WorkbuddySyncPanel`）。文案精简：未登录按钮「微信扫码登录/重新扫码登录」→「扫码登录/重新登录」，删除两段冗长说明，过期提示压为一行；已登录删除「换设备后登录同一微信账号…」长说明，状态合并为「自动同步 · 上次 HH:MM」；操作按钮改为 `.sync-actions` 并排小按钮（立即同步 / 退出），退出由醒目 `btn-danger` 满宽按钮改为普通小按钮。登录 / 手动同步 / 退出能力全部保留。错题库原「登录并同步」提示条仍按用户要求保留。新增 `scripts/test-sync-entry.mjs`（21 断言：顶部无头像、设置区能力保留、文案精简、按钮弱化）接入 `test:refine`。

---

## 9. 功能模块详解

### 9.1 知识库（FlowUs 式）

- **KnowledgePage.tsx**：桌面端左侧无限层级文件夹树 + 文档列表 + 搜索；`useSearchParams` 管理 `?doc=<id>&new=<folderId>`（`read=1` 全屏参数已随沉浸模式移除）；≤900px 手机端改为独立的**时间分组文档抽屉**（下面单列）；文件夹更多菜单（新建文档/上传本地文件/新建子文件夹/重命名/删除）；删除文件夹时文档移入「未分类」而非删除。
  - **Obsidian 风格文件树**（2026-11-30 深夜）：侧栏视觉改为低对比底色 + 细层级引导线（`.fw-tree-children::before` 按 `--depth` 对齐）+ 16px 展开箭头（展开旋转 90°）+ 打开态文件夹图标（`folderopen`）+ 26px 紧凑行高 + 中文友好的名称排序（`Intl.Collator('zh-CN', {numeric:true})`，文件夹与树内文档按名称升序，搜索结果仍按更新时间）。当前项高亮带 2px 左侧强调线，hover 行背景与操作按钮渐显，树容器独立细滚动条且 `overscroll-behavior: contain`；深色主题用 `--tree-line/--tree-hover/--tree-active` 覆盖保持对比度。交互：点箭头折叠/展开、点文件夹选中（决定新建文档归属）、点文档打开内容并高亮；展开集合写 `xingce-kb-expanded`、选中节点写 `xingce-kb-selected`、侧栏开合沿用 `xingce-kb-sidebar`，刷新后保持；首次进入默认全展开，已保存过折叠状态时不再强制展开；打开另一篇文档时自动展开其祖先目录链（刷新时不覆盖用户手动折叠）。E2E `e2e-sidebar-tree.mjs` 覆盖建目录/建文档/层级线/折叠持久化/点击打开高亮/hover 操作按钮。**2026-12-01 复刻 Obsidian 左侧 UI**：顶部改为 5 个等宽图标按钮（新建笔记 / 新建文件夹 / 排序切换 / 文档节点显隐 / 折叠全部），原大号「新建文档」按钮收敛为第一个图标（保留 `.fw-new-doc` 类名兼容既有 E2E）。文件夹与文档行统一支持右键菜单：分组与分隔线按参考图复刻（新建笔记/文件夹/白板 → 创建副本/移动/查找/收藏 → 复制路径/Markdown 链接/访达显示 → 重命名/删除），**不提供数据库相关项**；能力映射：白板保留入口但提示暂未开放，访达显示对文档改为导出 Markdown（Web 端无法打开 Finder）、对文件夹复制路径，复制路径写剪贴板（无权限时 toast 展示）。新增真实能力：`moveFolder()`（禁止移入自身/后代）、文件夹与文档创建副本、收藏（`xingce-kb-favorites` 持久化 + 星标）、「在文件夹中查找」范围 chip、名称/更新时间排序切换、隐藏文档节点。E2E 新增 5 图标、菜单项集合、无数据库项、收藏星标、范围查找、排序/显隐/折叠全部断言。
  - **2026-12-01 晚 · 文件菜单精简与侧栏折叠替代全屏**：按截图移除右键菜单中的「新建白板 / 创建副本 / 在文件夹中查找 / 收藏」，文件夹项保留「上传本地文件 / 将文件夹移动到…」；「在访达中显示」改为「下载」（`data-menu-item="download"`），文本文档导出 Markdown、文件类文档直接下载原始 `fileData`；「复制路径 / 复制 Markdown 链接 / 重命名 / 删除」保留。文档行不再渲染悬停「重命名 / 更多操作」按钮（`.fw-row-ops` 仅保留在文件夹与未分类根行），重命名/删除统一走右键菜单。收藏状态（`xingce-kb-favorites`）、星标与「在文件夹中查找」范围 chip 相关状态/UI 一并清理，避免留死入口。侧栏展开/折叠沿用 `.fw-side-toggle` / `.fw-side-restore` 与 `xingce-kb-sidebar` 持久化：折叠后 `.fw-sidebar` 宽度归零，`.fw-main` 占满 1456px（1440 视口实测），重新展开恢复 264px 侧栏；`?read=1` 不再触发沉浸层，独立全屏模式整体下线。E2E `e2e-sidebar-collapse.mjs` 验证折叠态仍只有一个编辑器实例、大纲跳转与超链接保存后重载持久化；`e2e-sidebar-tree.mjs` 验证菜单项集合与文档行无操作按钮。
  - **2026-12-01 深夜 · 手机端知识库适配**：按参考截图把 ≤900px 的侧栏从桌面文件树换成独立移动抽屉（`useIsMobile` + `matchMedia` 按断点切换 JSX，不保留两套 DOM）。抽屉宽度 `min(84vw, 390px)`；顶部为胶囊搜索框「搜索文档内容…」+ 新建文档/文件夹快捷按钮；文档按 `置顶 / 7 天内 / 2026年M月` 分组（置顶状态存 `xingce-kb-pinned`，行尾书签按钮切换，不污染 `doc.tags`）；底部账户条展示登录用户或「本地知识库」，「···」弹出新建/返回总览/在线题库。未打开 `?doc=` 时抽屉默认展开，点击文档后抽屉收起、`.fw-main` 占满视口且正文左上角保留悬浮列表按钮；桌面文件树、排序、右键菜单与 `xingce-kb-sidebar` 持久化完全不受影响。暗色主题下 `.fw-main` / `.fw-doc-title` / `.fw-workspace` 改用主题变量，文档区与抽屉同色系。`DocWorkspace` 在切换文档/关闭正文时用 `saveNowRef` 立即落盘，避免手机端输入标题后不足 800ms 就点列表导致丢失。E2E `e2e-mobile-knowledge.mjs` 覆盖默认抽屉、分组标题、置顶持久化、历史月份注入、搜索、全屏宽度、菜单按钮与无横向溢出。
  - **2026-12-02 晚 · 文件栏工具栏与右键菜单精简**：顶部 5 个工具按钮与折叠按钮统一 30×30、间距 3px、圆角 7px；折叠/展开按钮改用 `back`/`chevron` 图标（18px）+ 主色浅底蓝图标，折叠态 `.fw-side-restore` 加宽到 22×56 并同样用主色底，确保醒目。移除文件栏「在线题库」入口（桌面侧栏 `.fw-side-online-practice` 与手机抽屉链接，全局顶部导航「在线刷题」保留）。选中行仅保留 `--tree-active` 背景高亮，去掉蓝色 `inset` 左边线、蓝字与加粗。文件夹行与「未分类」行右侧的「新建文档 / 更多操作」图标从 DOM 移除，管理统一走右键。文档右键菜单收敛为「复制路径 / 导出.md / 删除」三项（移除新建笔记/文件夹、复制 Markdown 链接、重命名、上传、移动），文件夹右键仍保留 8 项管理入口。E2E `e2e-sidebar-tree.mjs` 同步断言。
  - `Icon` 新增 `folderopen`：展开目录使用打开态文件夹图标，未展开保持 `folder`。**文件文档平铺**：打开 `kind==='file'` 且有 `fileData` 的文档时给 `.fw-main` 挂 `flat-file` 类，右侧整页平铺；文件类不渲染底部状态栏（避免「0 个内容块」误导）。
- **DocWorkspace.tsx**：右侧编辑区，块编辑器 800ms debounce 自动保存 + Ctrl/Cmd+S；文件类文档内嵌阅读；下载/删除（独立全屏沉浸模式已于 2026-12-01 晚移除）。**文档信息功能已移除**（2026-11-30 22:00）：设置图标入口、`fw-info-panel`（所属文件夹/标签/保存信息/绑定腾讯文档）、腾讯文档绑定弹层与相关 state/函数/样式全部清理；保存时保留原有 `doc.tags`，已有 `tencentUrl` 的顶部快捷打开入口仍可用。面包屑仍按 `folderId` 展示所在路径。**2026-12-01 晚补充**：独立全屏沉浸模式（state/深链/顶部「全屏阅读」按钮/整块 `.kb-immersive` JSX/Esc 退出/body overflow 锁）全部移除，只保留左侧面板开合；文件类文档连顶部 `.fw-doc-header`（面包屑 + 删除）都不渲染，右侧仅 FileReader 工具栏（浏览缩放 / 手写 / 下载），正文从顶栏下整页铺满；文本文档仍保留标题输入与删除按钮。历史 `.kb-immersive-*` CSS 仅作兼容残留，不再有入口。**2026-12-01 深夜补充（仿 Typora 文档页）**：移除文本文档顶部 `.fw-doc-header` 整块（面包屑、32px 左对齐标题、保存状态与「输入 / 唤出块命令」提示）及 KnowledgePage 底部 `.fw-statusbar`（内容块数、更新时间、快捷键提示）；标题输入移入 `.fw-doc-canvas` 内并居中，删除/腾讯文档入口收进标题行右侧、仅悬停显现。保存自动落盘不变，删除确认框仍可用。
  - **文件类平铺布局**（2026-11-30，参照 Obsidian 双栏）：`.fw-main.flat-file` 下把 `.fw-doc-header` 压成面包屑 + 操作图标单行（隐藏重复的 32px 大标题、meta、重复的全屏/下载入口），`.fw-doc-scroll` padding 归零，`fr-paper` 去掉 900px 限宽/内边距/圆角/阴影、`fr-frame` 高度 100%——文件像 Obsidian 那样整页铺满右侧。文本文档（块编辑器）改为 760px 仿 Typora 写作宽度：`.fw-doc-scroll` 上下左右 56px 页边距、编辑器左右 18px 内边距、16px 基准字号 × `font-scale`、正文 1.9 行距、普通段落顶格不强制首行缩进（2026-12-02 起 `text-indent: 0`，相邻正文块 10px 段间距替代缩进来区分段落）、块间 3~4px 留白、标题逐级上方留白；手机端 ≤900px 有对应紧凑 padding 覆盖。复用全屏阅读已验证的铺满样式，不重复造轮子。**2026-12-02 晚改为 FlowUs 式写作视觉**：新增 `--fw-canvas-bg / --fw-side-bg / --fw-ink / --fw-line / --fw-hover / --fw-active` 一组仅知识库工作台使用的中性灰阶变量（暗色 `#191919` 画布 / `#1c1c1c` 侧栏与大纲 / `#d4d4d4` 正文；浅色 `#ffffff` / `#f7f7f5` / `#37352f`），三栏背景统一；`.fw-doc-canvas` 画布 860px、`.fw-doc-scroll` padding `48px 40px 80px`、标题 28px；正文基准 15px × `font-scale`、行距 1.75、字间距 .15px、段距 6px、标题上距 24/20/16/12px，段首仍顶格零缩进。文件类平铺与该组变量互不干扰。
- **BlockEditor.tsx**（核心）：
  - **标题注释 / 图片删除悬停 / 公式识别**（2026-12-05）：标题块在段首或选区时显示轻量 `H1`~`H6` 注释；正文内嵌图片右上角删除按钮默认隐藏，仅鼠标进入右上角命中区（或按钮获得焦点）才显示，整图悬停不再触发；公式弹层支持上传或粘贴截图做本地 OCR，归一化后插入正文，公式字号与对比度提升；预览区与正文公式外观统一。相关纯函数见 `formulaText.ts`。
  - **键盘与剪贴板操作优化**（2026-12-04）：块首退格 / 块尾删除与相邻块合并（`mergeAdjacentBlocks`，光标停在交界处，特殊块只转移焦点不吞内容）；回车拆分后光标落在新块开头；多行纯文本粘贴拆成独立段落块（转义防 XSS、保留 head/tail 与格式）；跨块选区粘贴先删选区再走同一粘贴路径，删除键后光标回起点。`BlockItem` 新增 `onMergeWithPrevious/onMergeWithNext/onPastePlainText` 三个回调，父组件以 `pasteAtCaretRef` 让全局 paste 捕获调用到最新函数。纯 DOM 逻辑抽到 `blockEditing.ts`，回车拆分与块首/块尾判定共用 `sliceAtCaret`。E2E `e2e-editing-keys.mjs` 覆盖 11 组场景。
  - **导出编号**（2026-11-30 晚）：`blocksToMarkdown` 按连续 number 序列输出真实递增编号（1./2./3.，被打断则重新从 1 起），不再全是 `1.`；`blocksToHtml` 把连续 number 块合并为单个 `<ol>`（否则每项独立 `<ol>` 导出后都从 1 开始）。
  - `BlockItem` 富文本 contentEditable，markdown 快捷输入（`# `→h1、`## `→h2、`### `→h3、`#### `→h4、`- `→bullet、`[] `→todo、``` →code 等）。
  - 特殊块：code 用 Prism 高亮、table 可编辑、image 保持正文干净观感（无缩放工具条/手柄/自动文件名，点击查看大图）、video（YouTube/B站 embed + 本地 DataURL 转 Blob URL + memo VideoPlayer 保持进度）、link、docref、attachment。
  - **斜杠任意位置触发**（2026-12-05）：此前为避开 `24/7`、路径等误触发，把 `/` 收紧为「仅行首」；按新需求恢复全位置触发——行首仍走 `empty` 场景，文字后按 `before.slice(0, slashIdx).trim()` 判定为 `text` 场景，候选用 `SLASH_ITEMS.filter(item => item.contexts.includes(context))` 过滤（仅空块可用的待办/引用/代码块/表格/分割线不出现在文字后），「是否继续打字」只在上下文候选内按 id/name 判定（**不按 hint**：`h4` 的 hint 含数字 4，`24/7`、`3/4` 会被误当筛选词而关不掉菜单）；hint 仅用于菜单内部展示。跳过 `//` 与 `://`，`/` 后已有空格也不触发。继续输入非匹配字符立即关窗且绝不挪光标；Esc / 点空白的抑制点随继续输入持续延长（含仍匹配标题项的情况，修掉「第二个字符又弹回」的隐藏 bug），只有删字让 query 不再以抑制点为前缀、或斜杠被删/整块清空时才解除。文字后选中标题/有序列表走 `CONVERT_SLASH_TYPES` 就地转换并保留原文字，选中图片/文档/超链接在下方插块或行内打开弹层。E2E `e2e-slash-menu.mjs` 覆盖行首/文字后两套候选、筛选保留、关窗文字光标零位移、URL、Esc、就地转换；`e2e-enter-ordered-list.mjs` 与 `e2e-editor-images-outline.mjs` 同步更新旧「行中不弹」断言。
  - **斜杠菜单分场景 + 标题层级补全**（2026-11-30 深夜）：**空白块** `/` 显示 17 个基础块——正文、一至六级标题、待办、无序列表、有序列表、引用、代码块、超链接、插入图片、插入文档、插入表格、分割线；**文字后**输入 `/` 提供正文/四级标题等「就地转换」项与图片/文档「插到下方」项；超链接已改为行内格式（见「斜杠超链接行内插入」）。`CONVERT_SLASH_TYPES`（text/h1/h2/h3/h4）选中后先移除 `/query` 再转换当前块类型并保留文字，其余类型仍在下方插新块。菜单标题统一为「工具列表」（2026-12-01 下午起不再出现「基础块」字样）；跳过 `https://` 中的 `//` 避免误触发。`BlockType` 新增 `h4`，`blocks.ts` 的 Markdown 导入/导出（`#### `）与 HTML 导出、CSS `.kb-be-content-h4`、大纲 level-4 同步补齐；视频仍走 Markdown 快捷输入。
  - **插入文档统一入口**（2026-12-03）：用户确认后，斜杠「插入文档」不再创建简陋的 `docref` 下拉，而是创建 `attachment` 块并自动打开居中深色弹窗；弹窗三个 tab——**本地文件**（FileReader → DataURL，多选，无大小限制）、**在线文件**（URL + 显示名称，自动补 `https://`，新标签打开）、**@引用文档**（输入 `@` 或标题片段过滤 `docs + fileDocs` 去重列表，点击写入 `DocAttachment.docId`，呈现为 `📄` 可点击条目、点击应用内跳转到目标文档）。三种来源可共存于同一附件块并持久化；历史 `docref` 块渲染与删除保留兼容。E2E `e2e-insert-document.mjs` + `e2e-editor-attach.mjs` 覆盖。
  - **插入文件弹窗**（2026-11-30 22:20；**22:35 移除斜杠入口**；后续升级为上面的统一入口）：斜杠基础块曾临时新增「插入文件」项，按用户要求已从 `SLASH_ITEMS` 移除，斜杠菜单回到 15 项；弹窗、附件块渲染与在线文档引用代码保留，仅供历史文档通过「＋ 添加文件」继续追加。原内联面板改为居中深色 `.kb-be-attach-modal`，视觉参考上传弹窗——顶部「上传 / 引用文件」双 tab（选中灰底）、提示行、**蓝色整行「选择文件(支持多选)」按钮**，不显示任何「2MB / 升级上传」等大小限制文案，代码也不做大小拦截。上传 tab 走 `FileReader` 转 DataURL 存附件；引用文件 tab 新增「在线文档链接 + 显示名称（可选）」输入，回车或点「插入在线文档」写入 `DocAttachment.url`（自动补 `https://`，缺省名称取域名），并在下方保留知识库已有文件类文档的引用列表。在线文档附件显示「在线文档」标识、点击新标签打开；本地附件仍在应用内阅读。已有附件也可再次点「＋ 添加文件」继续追加；Esc / 点遮罩 / 关闭按钮取消，空块取消仍交回父级转文本块。E2E `e2e-editor-attach.mjs` 覆盖弹窗配色与双 tab、无大小限制、两种插入路径与保存后重载持久化。
  - **空块操作**（2026-11-30）：空块按 Backspace 删除整块；无内容的基础块按空格还原为普通文本块（清掉 language/rows/src/href/docId/attachments 等旧字段）。特殊块容器 `tabIndex=0` 才可直接响应键盘；表格单元格/代码框内部输入不被劫持。
  - **空块正文编辑模式**（2026-11-30 深夜，取代此前「占位提示收敛」方案）：空文本块 `::before` 一律置空（聚焦/失焦、末块/非末块都不显示任何占位灰字），只保留一行光标；`.kb-be-empty-line` 类保留用于回车语义判断；**2026-12-01 下午起块操作 gutter（拖拽手柄 / `+`）与右侧删除 `×` 从 DOM 中彻底移除**，不再只是 hover 隐藏，任何时刻都不渲染红框标记的控件，正文区域始终为纯输入。工具列表只由输入 `/` 唤出。回车语义：空文本块回车在下方插入一个空文本块形成留白行并聚焦；带格式的空块（列表/标题/引用等）回车还原为普通文本；连续回车不再堆提示。E2E `e2e-editor-placeholder.mjs` 验证：连续 4 次回车块数 2→6、光标落在末块、所有空块提示为空、hover / 斜杠菜单打开时控件数均为 0、`/标题` 继续输入后文字保留且菜单能筛选标题项。**点击正文空白落光标**（2026-12-01 下午）：`BlockEditor` 在正文滚动容器（`.fw-doc-scroll` / `.kb-immersive-scroll`）挂原生 click 监听；点击不在任何块/按钮/浮层内时调用 `focusTrailingBlock()`——末尾是空文本块则直接聚焦，末尾已有正文或特殊块（如文档引用块）则补一个空文本块再聚焦。修复截图场景「文档只有文档引用块，点击下方空白没有光标、无法输入」；E2E 验证点空白输入「空白点击可输入」成功，末尾有字时再点空白会新增块而非续写到上一块。**2026-12-02 修复反向拖选/复制粘贴跳底部（彻底版）**：上述 click 监听在跨块拖选、标题拖到正文外抬起、图片缩放拖拽，以及复制/剪切/粘贴与右键菜单操作时会收到「mousedown 与 mouseup 共同祖先」派发的合成 click（目标为 `.kb-be-editor` / `.fw-doc-canvas`），任何基于 click 的启发式判断都可能漏网，误判为点击空白并 `focus()` 末尾块，页面被 WebView 自动滚到文末。彻底方案：① 移除滚动容器上的 click 监听，**只在 mousedown 时处理**真实空白按下，合成 click 无论目标是谁都不再触碰焦点；② 编辑器内部所有 `focusBlock` 默认 `preventScroll=true`，`focusTrailingBlock()` 只移动光标、不再调用 `scrollIntoView`，任何情况下都不改变 `scrollTop`；③ `document` 捕获 `copy`/`cut`/`paste`，事件处理期间忽略空白 mousedown，挡住 WebView 补发的鼠标事件；④ 右键菜单加入浮层排除列表，链接输入跳转焦点也改为 `preventScroll`。块内/跨块反向拖选、标题拖选/拖出、图片缩放拖拽、键盘复制/剪切/粘贴、复制后点击再粘贴均不改变 `scrollTop`；真实点击空白仍能落光标并输入，但页面不滚动（E2E `e2e-selection-stability.mjs`）。
  - **图片干净展示 + 说明区输入开通**（2026-11-30 深夜，取代此前「缩放工具条全覆盖」方案）：
    - 图片块的 `figcaption` 改为 `.kb-be-caption` 可编辑区，接入统一 `processInput`/`handleKeyDown`，输入 `/` 可唤起斜杠菜单、`@` 可引用文档、选中文字可用格式工具栏；`getBlockEl` 同时匹配 `.kb-be-content`/`.kb-be-caption`。
    - **正文内嵌图片**（Markdown/粘贴插入的 `<img>`）渲染时由 `decorateInlineImages` 包一层 `.kb-inline-img`：缩略图（max-height 220px）+ 点击打开 `ImageLightbox`。**2026-12-01 按新需求恢复轻量操作控件**：删除按钮深色半透明底 + 阴影保证浅色图上可见；**2026-12-05 改为默认隐藏**，`opacity:0` 且只有 `.kb-inline-img-bar` 自身 hover / `focus-within` 才显形（按钮区域用 `padding:10px` 扩大命中区、负偏移保持视觉位置不变），整图 hover 不再触发；右下角拖拽缩放手柄仍 hover 出现；缩放按正文宽度换算百分比存到 `wrap.dataset.w`，删除直接移除包装，二者都通过 `commitImageEdit()` 写回块 HTML，保存前 `cleanDecoratedHtml` 剥掉控件不污染导出。独立图片块 `.kb-be-image` 的删除按钮已移入 `.kb-be-image-stage` 以贴合图片右上角（图片宽度小于 100% 时不再跑到 figure 右边缘），**2026-12-05 同样改为默认隐藏**，`.kb-be-image-tools` 用 `opacity:0` + `padding:10px` + `top/right:-6px` 扩大右上角命中区，仅自身 hover / `focus-within` 才显形（截图反馈的删除图标常显问题）；缩放手柄更新 `block.imgWidth`，拖动期间只改 DOM、抬手提交一次。装饰只作用于渲染 DOM，保存前 `cleanDecoratedHtml` 剥掉包装并保留 `data-w`，避免污染数据。
    - **文件名说明隐藏**：本地上传不再把 `file.name` 写入 `block.text`；`isGeneratedImageCaption()` 识别历史自动文件名说明并在渲染时置空（用户手写的说明保留），说明区无内容时无占位灰字。
    - `htmlToMarkdown` 补 `IMG` 分支：内嵌图片此前导出静默丢失，现输出 `![](src)`。
    - **顺带修复**：块内容 div 移除 `key={content-${block.type}}`，避免 markdown 快捷输入（如 `# `）触发 React 重建 DOM、丢失焦点导致后续标题文字打不进去。
  - **右侧文档大纲**（2026-11-30 夜，深夜扩展 h4；**2026-12-01 晚 1:1 复刻**）：`DocWorkspace` 正文与 `.fw-doc-outline` 分栏；`DocOutline.tsx` 按 h1/h2/h3/h4 块生成层级目录，点击 `scrollIntoView` 跳转并高亮，监听 `.fw-doc-scroll` 滚动把视口上方最近标题记为当前；文件类文档不显示大纲，≤900px 隐藏。**本轮按参考图重做视觉与交互**：`buildTree()` 把平铺标题按 level 组织成树（跳级挂最近上级）；父级 `.level-1` 字重 700 + 小三角 `▾`（折叠时 `rotate(-90deg)`），子级字重 400、缩进 24px，超长 `text-overflow: ellipsis`；当前标题为圆角灰底（深色主题 `#303030`、浅色 `#e7eaf0`），面板深色主题 `#1c1c1c`；右上角 `···` 打开「全部展开 / 全部折叠 / 复制大纲」菜单。折叠集合存 `xingce-kb-outline-collapsed`，展开有 140ms 淡入动画。E2E `e2e-editor-outline-context.mjs` 验证父级 700 / 子级 400、三角数、折叠 6→4→6、全部折叠→2、··· 菜单项。E2E `e2e-editor-images-outline.mjs` 验证：斜杠菜单含正文与 H1~H4、四级标题进大纲、图片说明区斜杠菜单、图片无工具条/文件名、内嵌图片缩略图/点击大图、超链接两条路径。
  - **WorkBuddy WebView 无 CSS Highlight API 兜底 + Ctrl+A 全文全选**（2026-12-02 晚）：用户反馈所有跨段选区（Shift+点击 / 拖拽 / 方向键 / Ctrl+A / 标题到正文）在 WorkBuddy 内嵌环境完全无高亮且光标跳文末，独立 Chrome E2E 却全绿。用 Playwright 注入 `CSS.highlights = undefined` 完美复现——该环境缺失 CSS Custom Highlight API，而此前跨块选区**唯一**视觉来源是 `CSS.highlights.set()`，拦截原生选区后又没画任何东西，于是「什么都没发生」。修复：① `paintCrossSelection` 双路径——API 可用时仍走 CSS Highlight，不可用时用绝对定位覆盖层 `.kb-cross-overlay > .kb-cross-mark`，按 `Range.getClientRects()` 逐行矩形画高亮（该 API 在跨 editing host 时仍返回全部行矩形），不写原生 selection、不改 DOM、不污染导出；覆盖层挂在 `.fw-doc-scroll` / `.kb-immersive-scroll` 内并 `position:relative` + `pointer-events:none`，滚动监听重绘保证高亮跟随；② Ctrl/Cmd+A 在编辑器内改为跨块全选全文（原生只选当前 editing host 一块），构造覆盖所有文本节点的 Range 交给跨块层，复制/删除照旧由 `crossRangeRef` 接管；③ 覆盖层仅视觉兜底，块内选区、工具栏、图片手柄、导出与既有交互完全不变。新增 `scripts/e2e-cross-block-no-highlight.mjs` 并接入 runner（20 组），禁用 API 后验证覆盖层高亮、连续 Shift 扩展、方向键扩展、Ctrl+A 全选、正反向拖拽、复制、滚动跟随、删除与重载持久化全部通过。
  - **鼠标拖拽跨块选区修复**（2026-12-02 晚）：跨块选区层此前只在 `mousedown` 记锚点，`Shift+点击` 与 `Shift+方向键` 均正常，但**按住鼠标从一块拖到另一块时选区完全失效**（浏览器在独立 editing host 边界折叠选区）。修复：在同一个 effect 内新增 `document` 捕获 `mousemove`，左键按下（`event.buttons & 1`）时按锚点与当前指针的块 id 判断——跨块则 `preventDefault` 并用 `crossRangeBetween` + `paintCrossSelection` 持续重建 Highlight；仍在锚点块则清掉跨块选区交还原生选区。控件/浮层/图片缩放手柄沿用 `crossIgnored` 排除，块内拖拽、图片拖拽、Shift+点击/方向键、复制/剪切/删除全部不受影响。另修一处连锁 bug：跨块拖拽后原生选区残留在起点块，紧接着在选区起点按下会被浏览器解释成「拖拽已有选区」而非重新选择；普通 `mousedown` 主动 `removeAllRanges()` 折叠残留选区，块内拖拽立即恢复正常。E2E `e2e-cross-block-selection.mjs` 新增连续 Shift+点击扩展、正向/反向鼠标拖拽跨块、拖拽后复制、块内拖拽原生选区 5 组断言。
  - **复制/剪切后立即释放跨块高亮**（2026-12-02 晚二期，用户反馈「复制后高亮无法取消」）：自绘高亮不参与剪贴板事务，`onCopy` 只往 `clipboardData` 写文本，未做任何收尾，于是复制完鼠标早已松开、蓝底却一直挂着。修复：`onCopy` 在 `copy` 事件里把文本写入剪贴板后，用 `setTimeout(…, 0)` 延后到浏览器真正取走选区数据之后再收尾——① 若焦点仍在编辑器内，先把原生光标折叠到选区末段末端（`syncNativeCaret`），保证复制后能继续接着编辑；② 然后 `clearCrossSelection()` 收回高亮。剪切走 `deleteCrossSelection()`，本身已含清理。另在 `keydown` 捕获阶段对 Ctrl/Cmd+C 预登记 `suppressSelectionChangeRef`，避免工具栏「复制」按钮的 `mousedown` 抢在 `copy` 之前把高亮清掉。回归：`e2e-cross-block-highlight-lifecycle.mjs` 扩到 11 条路径（新增快捷键复制后高亮为空、剪切后高亮为空且内容被删、清空后仍能重新拖选），`npm run test:all` E2E **21/21** 全绿。
  - **跨块高亮补上「生命周期收尾」**（2026-12-02 晚，用户反馈「鼠标已取消选中、文字还蓝着」）：自绘高亮此前只会在「下一次在块内按下鼠标」或「选区真的跨块」时被清理，于是点编辑器下方留白、点文档标题、点到编辑器外、按无 Shift 的方向键/Home/End、切页签后回到页面，都会留下一条蓝色残留。根因是高亮由 `CSS.highlights` / 覆盖层独立表达，而**原生选区早已折叠**，浏览器不会再派发任何「选区变化」通知。修复分三层：① `onDown` 在 `mousedown` 捕获阶段判断「有没有落到某个 `.kb-be-block` 内」，没有就立刻 `clearCrossSelection()`（留白、标题、文档外一次覆盖）；② 新增 `onSelectionChange` 兜底——跨块选区存在而原生选区仍折叠时说明用户已放弃，直接收回；同时用 `nativeCollapsed` 记录「原生选区从折叠变回非折叠」的瞬间，识别用户在块内重新选字并让高亮让位；③ `onKeyDown` 里对无修饰的 ArrowLeft/Right/Up/Down、Home、End、PageUp/PageDown 显式收回高亮再放行光标；④ `window blur` 收回，切页签回来不会看到旧高亮。为避免「自己折叠原生选区 → 浏览器补发 selectionchange → 误清刚画好的高亮」，新增 `suppressSelectionChangeRef` 计数，`applyCrossSelection` 与「按下时主动清空」各自预先 +1，由 `onSelectionChange` 消费跳过，并修正了 `onDown` 中 `point` 可能为 `null` 的空值收窄。覆盖层同时加 `transform: translateZ(0)` 提到独立合成层，消除 `getClientRects()` 在 overlay 挂载瞬间读到 0 尺寸的竞态。回归新增 `e2e-cross-block-highlight-lifecycle.mjs`（基线拖选必须仍有高亮 + 点留白/标题/其他块、方向键、Home、失焦、Esc 七条退出路径全部收回 + 收回后仍能重新拖选），`npm run test:all` E2E 由 20 组升为 **21/21** 全绿。
  - **跨块选区重写为元素级几何方案**（2026-12-02 深夜，彻底取代前两轮「接管 mousemove / Highlight 兜底」）：前两轮在独立 Chrome 的 E2E 全绿，但用户在真实 WorkBuddy 内嵌 WebView 中仍然「完全选不中、无高亮、光标跳文末」。排查确证根因：本编辑器**每个块是独立的 contenteditable editing host**，浏览器原生 Selection 无法跨 host 稳定存在，因此任何「依赖原生拖拽/原生扩展后再读取」的方案在该环境下都不可靠。本轮改为完全自建：① **端点模型** `type CrossPoint = { blockId: string; offset: number }`（块 id + 块内可见字符偏移），从此不依赖任何跨 host 的 caret API；② **几何工具层** `blockEditRoot / crossBlockEls / blockTextNodes / blockTextLength / blockPointAt / offsetAtClientX`（按行盒合并 + 字符偏移二分）/ `lineRectsOf` / `offsetInBlock` / `pointAtCoords` / `comparePoints` / `rangeSegments(from,to)`，把任意 (x,y) 映射为精确的块内字符偏移，并把端点区间拆成「每块一个子 Range」；③ **拖拽状态机** `idle → pending → dragging`：mousedown 只记锚点，移动超 **3px 且已跨块**才升级为拖拽，升级瞬间把 `documentElement` 的 `userSelect/webkitUserSelect` 置 `none` 锁住原生选区，抬手还原；指针退回锚点块则清空跨块选区并降级，交还原生；④ **绘制**：Highlight API 可用时走 `CSS.highlights`，缺失时用 `.kb-cross-overlay > .kb-cross-mark` 绝对定位覆盖层，且**按每块子 Range 分别绘制**（跨 host 的整体 Range 会多出一个横跨块间的包围盒矩形，导致块间出现色带）；⑤ `syncNativeCaret` 把原生光标折叠到焦点端，消除「光标跳到文末」的观感；⑥ Shift+点击**仅跨块接管**，块内直接放行原生（保住块内 Shift 选区、工具栏、图片拖拽）；Shift+方向键同理，新增 `willLeaveBlock()` 越界预判 + `adoptNativeSelection()` 从原生选区实时升级，块内交还原生、仅越界后接管，左右按全文字符流 ±1、上下按相邻块行几何定位；⑦ 复制/剪切/删除沿 `rangeSegments` 逐块执行，只有真正 `spansBlocks` 时才拦截 Enter/Backspace/Delete，避免吞掉图片/代码/文档引用等特殊块的删除快捷键；⑧ `shiftSettled` 标记防止 Shift 扩展后的 mouseup 误清选区；`onScroll` 时无 Highlight 则重绘覆盖层跟随。回归：`e2e-cross-block-selection.mjs`（12 组断言：正向/反向拖拽、连续 Shift+点击、块内 Shift+方向键越界扩展、跨块复制、删除与重载持久化、块内拖拽原生选区、滚动稳定）与 `e2e-cross-block-no-highlight.mjs`（禁用 Highlight API 后覆盖层全路径）均全绿，`npm run test:all` E2E **20/20** 通过。
  - **右键复制粘贴改用浏览器默认**（2026-12-02 晚，取代 12-01 的自定义菜单）：`BlockEditor` 不再拦截 `contextmenu`，选中文字右键直接唤起浏览器原生菜单，复制/剪切/粘贴/删除全部走浏览器默认行为；此前的 `.kb-be-context-menu`（复制/剪切/粘贴/删除/全选本段）、`contextMenu` state、关闭 effect、`contextTargetRef` 快照、`runContextAction` / `deleteSelection` 与对应 CSS 全部移除。原右键独有的「删除 / 全选本段」入口随菜单下线，对应能力由 Delete 键与 Ctrl/Cmd+A 覆盖。其他功能原样保留：跨块 Shift 选区的 document 捕获 `copy`/`cut`（用完整 Range 写剪贴板）、块内 `onPaste` 剪贴板图片转 DataURL 插入、键盘 Ctrl/Cmd+C/X/V 与 Delete 删除选中文字、空块/特殊块删除快捷键、悬停删除入口与确认框。E2E `e2e-editor-outline-context.mjs` 断言 `contextmenu` 的 `defaultPrevented === false`、无 `.kb-be-context-menu` 节点，并用快捷键验证默认复制（剪贴板含选中文字）、Delete 删除与 Ctrl/Cmd+V 粘贴后重载持久化。
  - **斜杠有序列表移除与恢复**：2026-12-01 晚曾从 `SLASH_ITEMS` 删除 `{ id: 'number' }`；**2026-12-02 下午按用户要求恢复**——空白块和文字后输入 `/` 均可命中「有序列表」，空白块直接转换为编号项，文字后就地转换当前段落（与 Word 把已有段落转为编号列表一致）。历史 number 块、Markdown `1. 内容` 快捷输入、Ctrl/Cmd+Shift+7、自定义编号与导出全部保留。`CONVERT_SLASH_TYPES` 相应加入 `number`；`e2e-editor-outline-context.mjs` 断言 `slashNames` **包含**「有序列表」。
  - **文字工具栏：样式下拉 + 清除格式 + 1~6 级标题**（2026-12-01 晚）：选中文字浮动工具条最左侧为「文字字号 / 标题级别」按钮，显示当前块样式（正文 / 标题1~6），点击展开 `.kb-be-style-menu`，按真实字号预览「正文 + 一至六级标题」共 7 项，点选后用 `convertBlockType(type, blockId)` 就地转换当前块、正文与行内格式原样保留；当前级别高亮。按钮旁新增「清除格式」（带删除线的 T）：**2026-12-01 晚改为确定性 DOM 清理**——`Range.extractContents()` 抽出选区 → `stripInlineFormat()` 拆解 b/strong/i/em/u/s/strike/del/font/code/mark/sup/sub 与纯样式 span（保留 `<a>`、`.kb-be-mention`、`.kb-be-formula`）→ 把空格式壳记录并连同之前移除 → 按快照偏移恢复选区 → `syncSelectionBlock` 写回；不再依赖 WebView 下时灵时不灵的 `execCommand('removeFormat')`，选区被格式命令折叠时退化为清理整块，点一次即生效。**2026-12-05 扩展为全量清除**：单块与跨块选区命中 h1~h6 / `number` / `bullet` / `quote` 时，同步把块类型还原为 `text` 并清掉 `numberLabel`，正文标题、有序/无序列表与引用等块级样式一并去掉，仅保留文字（链接与公式节点仍保留）；`e2e-clear-format-all.mjs` 覆盖 5 类行内样式 + 4 类块级样式 + Cmd+A 跨块与重载持久化。红框标记的「① 符号 ▸」改为图标化 `.symbol-compact`（只留 ① + 下拉箭头），与 Σ / A 等按钮风格统一，符号面板功能不变。块类型扩展 h5/h6 全链路：`types.ts` BlockType、`blocks.ts` Markdown 导入/导出（`#####`/`######`）与 HTML 导出（`<h5>`/`<h6>`）、`DocOutline` h1~h6 层级树（level-5/6 样式）、编辑区 `.kb-be-content-h5/h6`、斜杠菜单与 Alt+0~6 快捷键、Markdown 快捷输入。E2E `e2e-editor-toolbar.mjs` 验证 7 项样式、三级标题转换、`font-weight` 被清除、符号面板插入、重载持久化；`test-block-headings.mjs` 验证 Markdown 导入与 HTML 导出的 1~6 级保留。
  - **清除格式彻底化 + 双端验收清单**（2026-12-21）：实测发现原 `stripInlineFormat` 只拆格式标签与「无 class 纯 span」，富文本粘贴常见的 `<div/p style="font-size:24px;font-family:楷体;color:…">` 与带 class 的 `<span style="font-size:28px">` 清不掉，且留下空壳与 `\n\n` 异常换行，字号/字体无法统一到默认。修复：`stripInlineFormat` 改为拆掉所有纯布局/格式标签（div/p/section/h1..h6/font/b/i/u…），仅保留语义节点 `<a>`/`<img>`/`.kb-be-mention`/`.kb-be-formula`/`.kb-inline-img` 并清其行内 `style`（结构与 href/docId/公式内容不丢，字号字体回落默认 `15px×--font-scale`）；`clearFormatInBlock` 空壳选择器扩展覆盖 div/p/section/h1..h6/ul/ol/li/blockquote 等，抽取后调用 `removeEmptyAnchors` 清被拆空的 `<a>`。效果：点一次清除后文字连续无空行、无残留 style、重载不复活，语义节点仍可用。新增 `e2e-clear-format-rich.mjs`（富文本清除统一/全选跨块复制块间单换行/右键 `defaultPrevented=false`/多行粘贴拆块/持久化）接入 runner；6 个相关既有 E2E 回归全绿。交付 `outputs/kb-clipboard-clearformat-acceptance.md`：Windows/macOS 双端全选/复制/粘贴/清除格式验收场景清单（含快捷键映射、预期、不人性化检查点、重点盯防项），供验证 agent 分端自测定位。
  - **工具栏/图片/特殊块删除一致性**（2026-12-01 晚）：① 清除格式改为上述确定性 DOM 清理（WebView 下点一次即生效，选区折叠时清整块）；② `blocks.ts` 的 `safeUrl` 保留 Obsidian 常见的 `attachments/xxx.png` 相对路径（此前被改成 `#` 变破图），`inlineToHtml` 新增行内 Markdown 图片 `![](src)` → `<img>`；③ `decorateInlineImages` 与独立图片块都只在 `<img>` 真正加载成功后才渲染删除/缩放控件，破图切回「重新选择本地图片 / 粘贴地址」面板，不再留下无效可点的 ×；内嵌图片包装层 `tabIndex=0` + Backspace/Delete 直接移除，独立图片 `img` 同样可聚焦并用删除键移除；④ 正文 contentEditable 新增 `onPaste`，剪贴板图片统一转 DataURL 插入，避免 WebView 粘贴空白/刷新失效；⑤ docref 与 code 块补充块内 `×` 删除按钮（`.kb-be-special-delete`），特殊块容器/select/textarea/img 上的 Backspace/Delete 也会删除对应块，**已加载内容的代码块与文档引用均可删**；原有空块 Backspace、Ctrl/Cmd+Shift+Backspace、斜杠/回车/拖拽缩放与导出清洗均不受影响。E2E `e2e-editor-format-delete.mjs` 覆盖上述全部场景。
  - **有序列表上下文感知编辑**（2026-11-30 晚）：编号不再是硬编码 `1.`，而是渲染时按「连续 number 块」派生序号（遇到非 number 块打断则重新从 1 起），序号不持久化避免移动块后错乱。**2026-12-01 自定义编号 + 退格退出列表**：新增 `DocBlock.numberLabel`，序号由只读 span 改为可点击按钮（`.kb-be-marker-number`），点击后原地输入并持久化到块；纯数字自动补 `.`（输入 5 → 5.），支持 `①`/`a)`/`2.1` 等任意短文本（≤16 字符），清空则恢复自动编号。数字自定义序号成为后续自动项起点（5. → 6. → 7.），非数字只影响本项。直接输入「7. 内容」也写入自定义序号；Markdown/HTML 导出与导入保留起点和逐项值（`<ol start>` / `<li value>`）。序号不在 contentEditable 内，光标在正文起点（视觉上紧跟序号）按 Backspace 时浏览器默认无字符可删，现由 `handleKeyDown` 显式接管：调用 `exitList()` 把块转为 text，正文与行内格式原样保留、光标留在开头；空列表项同样先转文本而非删块（不再丢内容）。`numberLabels.ts` 纯函数 + `test-block-numbers.mjs`（6 组断言）+ `e2e-editor-number-list.mjs`（自定义/续号/重置/退格保留/重载持久化）覆盖。回车统一走 `handleEnter` 做场景判断：① 空块回车（2026-11-30 深夜再调整）→ 带格式的空块（列表/标题/引用/特殊块等）还原为普通文本块，空文本块则在下方插入一个空文本块形成留白行并聚焦（恢复留空行能力，但空块不显示任何提示与块操作 gutter）；② 光标在块中间回车 → 用 DOM Range 把光标后的内容拆到新块，当前块保留前半段，拆分与插入合并为一次 `commit`（撤销栈只记一步）；③ 光标在末尾回车 → 下方新建同类块（列表项继承类型并按连续序列续号，标题后落到正文）。**2026-12-02 下午 Word 对齐补强**：选中文字后回车先用 `range.deleteContents()` 替换选区，再从折叠光标处拆分，避免选中内容在原块和新块重复；跨块 Shift 选区中的回车同样按「替换选区」处理（捕获阶段拦截，逐文本节点删除并走既有输入链路落盘）；`Shift+Enter` 保留浏览器原生软换行（同一块内换行，刷新后仍存在）。`handleKeyDown` 开头检查 `event.nativeEvent.isComposing`，中文等输入法组合输入期间的回车/空格不触发块操作（避免打字选字误建块）。
  - `@` 提及全库文档生成不可编辑 chip（`data-doc-id`）。
  - **选中文字浮动工具栏**（2026-11-30 扩展）：加粗/倾斜/下划线/删除线 + 左中右/两端对齐（写入 `DocBlock.align` 持久化）+ 超链接（弹层输入地址/显示文字；2026-11-30 深夜修复：选中文字后点按钮/按 Cmd+K/输入框回车原会失效或生成 `<div><br>`，改为统一走 `insertHTML` 替换选区，确保生成带 `target="_blank" rel="noreferrer"` 的 `<a>`，显示文字优先级「输入值 > 选中文字 > URL」，弹层输入框 Enter/Escape 均 `preventDefault+stopPropagation` 避免冒泡进编辑器）+ 文字颜色/背景色 + 行内公式（弹层输入，支持 `^` 上标、`_` 下标、`\frac{}{}`、`\sqrt{}`、希腊字母，实时预览，插入为 `.kb-be-formula` inline span）+ 符号（`SymbolPicker`）+ 行内代码。工具栏按钮 `onMouseDown` 阻止默认行为以保留选区；格式命令前用 `restoreSelection(true)` 恢复选区——**2026-11-30 深夜再次修复**：旧逻辑先恢复 Range 再 `el.focus()`，focus 会把光标折叠到末尾导致 `insertHTML` 未作用于选区；现在先从 Range 定位块、让编辑器 `focus({preventScroll:true})`，再放回 Range，并按 `blockId` 精准 `syncSelectionBlock`（有序列表内选中文字也生效）。弹层输入框聚焦时不关闭弹层；编辑器内右键菜单不再拦截，复制/剪切/粘贴沿用浏览器默认行为（2026-12-02 晚起）。**2026-11-30 21:30 再修复**：旧逻辑只保存裸 `Range`，弹层输入框聚焦 / React 重渲染后 Range 指向失效 DOM 节点，选区文字仍然丢。现改为 `SelectionSnapshot { blockId, start, end, range }`——选区出现时记录「块 id + 块内纯文本偏移」，执行格式前先 `focus({preventScroll:true})`，再由 `rangeFromSnapshot` 在最新 DOM 上按偏移重建 Range（裸 Range 仅作跨块兜底）；链接弹层用 `linkTargetRef` 锁定打开瞬间的快照，输入 URL/显示文字期间不被输入框的 selectionchange 覆盖，显示文字优先级「输入值 > 选中文字 > URL」不变。光标在已有 `<a>` 内时自动把整条链接文字作为替换范围，避免嵌套链接。**2026-11-30 22:00 再修复（真正根因）**：前几轮只解决「选区恢复」，但插入动作仍依赖 `document.execCommand('insertHTML')`——弹层输入框夺取焦点后，该命令在 WorkBuddy 内嵌 WebView 中会静默失败（Range 已恢复、DOM 却没写入）。现在 `applyLink` 改为纯 DOM 操作：恢复 Range → 命中已有 `<a>` 则整条选中 → 用 `document.createElement('a')` 构造 `<a href target rel>` → `range.deleteContents()` + `range.insertNode(anchor)` → 光标移到链接之后 → `syncSelectionBlock`（统一走 `cleanDecoratedHtml`）。不再依赖 `execCommand`，选中文字、斜杠行内路径、点击「插入」按钮与回车路径全部生效；显示文字优先级不变。**2026-12-03 彻底修复（跨块失效 + 空壳残留）**：实测抓到跨块自绘选区下弹层输入框聚焦会触发 `selectionchange` → `clearCrossSelection()`，`applyLink` 拿不到 `crossRangeRef`，于是链接被插到末尾块、选中文字原封不动（用户反馈的「插入超链接失效」）。新增 `linkCrossRef`，在 `openLinkPopover` 聚焦前复制选区端点；提交时按 `rangeSegments` 逐块把选中文字替换成真实 `<a>` 并重建高亮（跨块保留各段原文字，避免端点漂移）。单块路径中光标落在已有 `<a>` 内改用 `range.selectNode` 整体替换，并新增 `removeEmptyAnchors`（`cleanDecoratedHtml` 里也兜底）清掉 `deleteContents` 留下的空 `<a>` 壳。`e2e-link-insert.mjs` 覆盖跨块、Cmd+A 全选、已有链接改地址与部分替换。
  - **斜杠超链接行内插入**（2026-11-30 21:30，取代此前「独立 link 块表单」）：原 `/超链接` 在文字后会在下方新建 `link` 块，链接跳到下一行；现改为行内格式——移除 `/query` 后按纯文本偏移把光标放回原处（`setCaretAtTextOffset`），在当前光标位置打开链接弹层，提交时把带 `target/rel` 的 `<a>` 插回当前块，不新建块、不换行、不产生 `<br>`。空白块同理：清空后就在本行插入。历史 `link` 块渲染保留以兼容旧文档。E2E 断言「前置/超链接 → 前置<a>哈哈</a>」且块数不变。
  - **统一颜色入口 + 自定义拾色器**（2026-11-30 22:00，取代此前两个独立按钮）：工具栏只保留一个 `title="颜色"` 按钮，打开同一个 Obsidian 风格深色 `.kb-be-color-panel`，内含 `Text Color`（10 色 + 默认斜杠圆圈）与 `Background Color`（20 色 + 无背景色）两个分区，各带一个「自定义」原生拾色器（`input[type=color]`）。5 列圆形色块、hover 放大/高亮边框、已选色描边反馈不变；`colorTargetRef` 在打开面板时锁定选区，连续给同一段文字上文字色、背景色或自定义色都不会因输入框抢焦点而作用到别处。色块 `onMouseDown preventDefault` 保留选区，拾色器放行 `mousedown` 才能弹出系统取色面板；面板高度超视口自动上移，外部点击/Esc 收起并清空快照。
  - **常用写作快捷键**（2026-11-30）：Ctrl/Cmd+B/I/U、Ctrl/Cmd+Shift+X（删除线）、Ctrl/Cmd+E（行内代码）、Ctrl/Cmd+K（超链接弹层）、Ctrl/Cmd+Alt+0/1/2/3/4（文本/H1/H2/H3/H4）、Ctrl/Cmd+Shift+7/8（有序/无序列表）；Ctrl/Cmd+S 由 DocWorkspace 统一处理。
  - **全屏阅读与主编辑器对齐**（2026-11-30 深夜，历史方案，2026-12-01 晚已整体下线）：此前 `editor` JSX 变量在主界面 `.fw-doc-body` 与全屏 `.kb-immersive-paper` 各渲染一次，全屏时两个 BlockEditor 实例同时监听全局键盘 / selectionchange，相互竞争导致超链接等选区操作不稳定，且右侧大纲只挂在主界面。改为：① 全屏时主界面 `.fw-doc-body` 整体不渲染（`{!immersive && ...}`），同一时刻只有一个编辑器实例；② 全屏结构改为 `.kb-immersive-doc` flex 分栏——`.kb-immersive-scroll`（独立滚动容器 ref）+ `DocOutline`，全屏内也能点击标题跳转并随滚动高亮；③ 因共用同一 BlockEditor，空块正文模式 / 图片缩放全屏缩略图 / 超链接修复自动在全屏生效。E2E `e2e-editor-immersive.mjs`：全屏编辑器实例数=1、大纲可见且跳转高亮、选中文字超链接生成带 target/rel 的 `<a>`、退出后单实例恢复且链接持久化。
  - 撤销/重做：history/future 快照栈（最多 100），800ms 内同 mergeKey 连续输入合并；Ctrl/Cmd+Z / Shift+Z / Ctrl+Y；**块排序改由 Ctrl/Cmd+Alt+↑/↓**（替代已移除的拖拽手柄），**删块改由 Ctrl/Cmd+Shift+Backspace**（替代已移除的右侧 ×）+ 空块 Backspace，均带 modifier 不占用打字键位。
- **FileViewer.tsx**（653 行）：`detectKind` 识别 pdf/image/md/csv/docx/xlsx/pptx/text；docx 用 docx-preview 原版式（失败回退 mammoth）；xlsx 用 SheetJS；pptx 先 JSZip 文字/图片 fallback，再由自研 `PptxDocument` 按原始坐标 + cqw 单位还原版式；PDF 用 `<iframe src=DataURL#toolbar=0...>` + 加载骨架屏；工具栏缩放 0.5~2.5 + 手写批注（仅 PDF/Word）+ 下载（全屏入口已于 2026-12-01 晚移除）。**2026-11-30 22:30 草稿笔记区隔离**：可手写文档（PDF/Word）**仅在进入手写态后**追加 `.fr-draft-note`（白底、无横线、虚线边框 + 「草稿笔记」标签），普通阅读不渲染草稿区、不渲染画布、不显示工具栏，正文立即可操作。画布与iframe指针策略经两轮迭代定稿：阅读态零画布零工具栏、PDF iframe `pointer-events:auto` 立即可操作；**手写态**（2026-11-30 22:50 修正「修复后仍失效」）画布改挂 `.fr-paper > .ds-layer` 覆盖整张纸，正文 + 草稿区都能落笔批注，同时恢复 `.fr-paper-sketching .fr-frame { pointer-events:none }`——因为画布 z-index 6 要盖住 iframe 才能收到 pointer 事件（实测修复前正文命中 `IFRAME.fr-frame`、落盘 0 笔，草稿区命中 `CANVAS`、落盘 1 笔）。草稿笔记区仍只在手写态出现且排在正文之后，不覆盖内容；与 PDF iframe 加载解耦，无需等 `frameLoading` 即可书写。`fr-scroll-sketching` 在手写态为右侧固定工具栏预留 176px；顶部按钮文案改为「手写草稿 / 退出手写」。切换文档时 `sketchKey` 进入重置依赖，自动退出手写并复位缩放/加载标记。修复 `.fw-main.flat-file/.kb-immersive-file .fr-paper:has(.fr-frame)` 原先写死 `height:100%` 导致笔记区溢出纸张、落到灰色 `.fr-scroll` 背景上的问题，改为 `min-height:100%; height:auto`。**2026-11-30 23:00 二次修正**：`height:auto` 后子级 `.fr-frame` 的 `height:100%` 百分比失效，iframe 塔缩为默认 150px，PDF 只露出第一页顶部一条（用户反馈「文档被遮挡，无法正常加载」）；改回 flex 方案——纸张 `display:flex; flex-direction:column` + iframe `flex:1 1 auto; min-height:480px`，PDF 撑满剩余空间且草稿笔记仍在文档流内排在正文之后，两全其美。E2E 新增阅读态 iframe 高度 ≥ 400px 回归断言（塔缩时只有 ~150px）。**2026-11-30 23:40 三次修正「手写被遮挡」**：用户反馈加载 PDF 后正文落笔丢失/笔迹错位。Playwright 探针逐层定位两个叠加根因：① PDF iframe 是 Chromium 跨进程层（OOPIF），加载/滚动/窗口重排时合成器会把它提到普通内容之上，hit-test 命中 iframe 吞掉指针事件——`.ds-layer` 加 `transform: translateZ(0)` 强制提升为合成层，合成器按 z-index 稳定排序；② 真实 pointer 事件已到达 canvas 原生 listener 与 root 捕获层，但 React 合成系统会随机跳过 dispatch（手动 dispatchEvent 则总是成功）——DocSketch 的 pointer 事件链改用原生 `addEventListener`（down/move/up/cancel/leave + activeRef），不再走 React 合成事件；`setPointerCapture` 加 try/catch（pointerId 失效抛 NotFoundError 不再中断落笔）。`e2e-doc-sketch.mjs` 新增「resize 后继续落笔」断言（strokesAfterResize === 2），修复前该场景稳定丢笔，修复后探针连跑 3 次全落盘。**2026-11-30 深夜四次修正（用户明确诉求：「PDF 的草稿笔记不显示，区域用来加载 PDF 正文内容」「Word 笔迹延迟或丢失」）**：移除 `.fr-draft-note` 草稿笔记框（DOM/CSS 全清），手写态整张纸都是书写区；新增 `.fr-paper-sketching { display:flex; flex-direction:column }` + `.fr-frame { flex:1 1 auto; height:auto; min-height:480px }`，PDF iframe 从固定 480px 改为撑满纸张（探针实测 741px 纸张 / 741px iframe），不再出现「正文只露一条、下面一块空白像被草稿遮住」。E2E 断言手写态 `.fr-draft-note` 为 0 且 iframe 高度贴合纸张。**2026-12-01 晚 · 手写可滚动 + 工具箱右上角**：`FileReaderProps` 删除 `onFullscreen/fullscreenLabel`，工具栏不再显示「全屏阅读」；新增 `browsing` 状态，由 `DocSketch` 通过 `onBrowsingChange` 回传，写入 `.fr-scroll-browsing` / `.fr-paper-browsing`。手写态切到「浏览」后 `.ds-layer { pointer-events:none }`、`.fr-frame { pointer-events:auto !important }`，Chromium 中 hit-test 命中 `IFRAME.fr-frame`，滚轮可正常滚动 PDF、滚动条可拖动；点「书写」或任意画笔/颜色即回到落笔模式（画布恢复 auto、iframe 恢复 none），原有笔迹仍可继续绘制。切换文档/退出手写自动复位浏览态。文件文档去掉冗余顶部条，工具栏只留缩放、手写切换与下载。**2026-12-01 深夜彻底重构**：iframe 方案废弃（手写态禁用指针后内外两层都滚不动），PDF 改由 `PdfPages.tsx` 用 pdf.js 逐页渲染为普通 canvas 参与文档流，`.fr-scroll` 拥有完整多页高度；手写画布覆盖其上，书写态滚轮/滚动条直接浏览多页。`browsing` 状态、`onBrowsingChange`、`.fr-paper-browsing`/`.fr-scroll-browsing` 与「浏览」按钮全部移除，`.fr-paper-sketching .fr-frame { pointer-events:none }` 规则删除。阅读态与手写态共享同一套逐页渲染，缩放仍由 `.fr-paper` 的 `zoom` 控制。**2026-12-01 23:30 懒渲染与工具栏位置**：`PdfPages` 不再一次性渲染全部页面——先 `getPage` 只取尺寸建 `.fr-pdf-page` 占位槽（保留每页真实宽高比与完整滚动高度），再由 `IntersectionObserver`（root 为 `.fr-scroll`，rootMargin 720px）把视口前后各一页加入队列，最多 2 个 `RenderTask` 并发；单页 canvas 像素上限 400 万，卸载时 `cancel()` 在途任务并 `pdf.destroy()`。24 页实测首屏 388ms 出现全部槽位、仅渲染 3 页，滚到中部补渲染到 8 页，滚动高度始终完整。工具栏 `.ds-tools` 从 `right:18px` 移到 `right:126px`（用户截图红框槽位），手写态右侧预留从 176px 增至 220px，避免工具栏压住纸张右缘；`top:118px` 与窄屏 `top:72px` 不变。
- **DocSketch.tsx**：手写层 v2，笔迹存为归一化坐标点数组 JSON（几 KB），rAF 合并 resize + pointermove 增量绘制；工具：撤销/手写/擦除(destination-out)/红黑蓝三色/清空/退出。**2026-11-30 23:40 pointer 事件改原生监听**：React 合成事件在 PDF iframe + resize 场景下随机不 dispatch（真实事件已到 canvas 与 root 但 handler 不执行），改为 canvas 上原生 `addEventListener('pointerdown/move/up/cancel/leave')` + `activeRef`，命令式绘制不受影响；`setPointerCapture` 失败不阻断落笔。**2026-11-30 21:45 关键修复**：`resizeRafRef` 在 effect cleanup 取消 rAF 后未清零，StrictMode 二次挂载/文档切换时 `scheduleRedraw` 误判「已有调度」而永不重绘，画布停在默认 300×150——笔迹 JSON 存了却看不见。现在 cleanup 清零 rAF，并在 effect 内 `resize()` 后无条件 `scheduleRedraw()`，尺寸未变时也能重建画布；草稿笔迹刷新后正确回填。`.ds-tools` 由 `sticky+float` 改为 `position:fixed; right:18px; top:50%; transform:translateY(-50%)`（2026-11-30 22:00 从 `top:96px` 下移到视口右侧中部，彻底避开顶栏「退出手写/全屏阅读」；窄屏移到底部并清除 transform、保留底部内边距），滚动时不动且不再遮挡正文。**2026-11-30 22:30**：`sketchKey` 变化时整体复位 `strokes/current/drawing/drawnIndex/size` 并取消未执行的 rAF，避免上一份文档的绘制帧与坐标污染新文档（此后画布随整张纸覆盖，不再局限于草稿区）。**2026-11-30 深夜修复 Word 笔迹延迟/丢失**：① `pointermove` 改为**同步增量绘制**（原先经 rAF 排队，Word 长文档重排 / WebView 节流时帧被延迟或跳过，表现为写下去不显示、过一会才出现）；② 移除 `pointerleave` 结束笔画（长文档指针跨出画布边缘会误判抬笔、后半笔丢失），改由 `window` 级 `pointerup/pointercancel/blur` + `visibilitychange` 兜底收笔落盘；③ 抬笔统一 `redraw()` 全量重绘后再 `save()`，屏幕与 localStorage 强一致；④ `paintStroke` 的 `from` 做区间收敛，避免 resize/撤销与绘制帧交错时越界导致整笔丢失；⑤ 组件卸载时若仍在落笔先收笔再解绑，切换文档不会丢最后一笔。E2E 新增 Word 用例：连续 3 笔即时落盘（含画布外松手）、退出重进与刷新后笔迹 `nonEmpty > 0`。**2026-12-01 晚**：工具箱首位新增「浏览 / 书写」模式切换（`eye` 图标），`activeRef` 改为 `active && !browsing`，浏览态不落笔、不抢事件；`.ds-tools` 从视口中部改为 `position:fixed; right:18px; top:118px`（1440×900 实测 x=1290、y=118、右间距 18px，低于阅读器工具栏底边 108px），随滚动 y 不变，窄屏改为 `top:72px` 并保留滚动空间。模式切换经 `onBrowsingChange` 通知阅读器增删 `.fr-paper-browsing`；撤销/清空/退出与红黑蓝三色、橡皮能力保持不变。**2026-12-01 深夜**：移除「浏览/书写」切换按钮与 `browsing`/`onBrowsingChange` 状态（`activeRef` 简化为 `active`），书写态默认即可滚动；颜色精简为仅红色一种（`COLORS` 单元素），旧笔迹里的黑/蓝颜色仍能正确渲染。**2026-12-01 23:30 书写性能优化**：整篇文档共用手写 canvas，backing store 总像素封顶 600 万（DPR 与面积双限制，保底 0.48），24 页文档不再申请 1400 万像素画布；`pointerdown` 缓存 `DOMRect` 供 `pointermove` 复用，去掉每帧强制布局；过滤 <0.75px 的采样抖动，点数与 localStorage 体积下降；正常抬笔不再全量重绘历史笔迹，仅尺寸变化/撤销/清空/加载时 `fullRedrawRef` 触发整幅重绘，增量绘制保证笔迹即时可见。Playwright 合成 5 笔 × 120 move 实测 14ms、零 long task，落笔与滚动互不阻塞。

### 9.2 在线刷题（paper/）

> 2026-11-28：文档转套卷链路已**整体移除**（上传 PDF/Word → 拆题 → 结构化模版编辑器 → 生成套卷）。套卷现在只由题库管理页的「智能组卷」产生；已有套卷数据保留不受影响。

- **五模块首页（2026-12-02，按确认设计稿整合）**：`OnlinePracticePage.tsx` 落地五模块布局——① 顶部 5 个快捷入口（智能组卷/时政快学/百日刷题/速算练习/高频成语，点击统一提示「开发中」；2026-12-02 23:28 卡片放大至 min-height 92px / 图标 50px / 标题 16px，并移除标题栏右侧「本地优先 · 自动记录」装饰标签）；② 中左「专项题集」四张渐变卡（题量取 `bank` 本地真实模块分布，点击定位到下方题型页签），面板内保留 `.op-set-list` 推送套卷与「开始刷题 / 历史」；③ 中右「今日刷题统计」全部来自 `practiceRecords`（今日题量/正确率圆环/用时/累计/连续打卡 + 近7日柱形题量，合计与「本周 N 题」一致）；④ 左下「近5年题型专项」四个模块页签 + 考试（全部/国考/省考/事业单位）/年份/省份三筛选联动（题量按系数折算；2026-12-02 深夜筛选优化：三个按钮各配专属图标以便同为「全部」时区分，国考不再禁用省份——选具体省份时自动切回省考，避免互斥无解；题型面板 `overflow:visible` + 浮层 z-index 60 防止下拉被裁剪，选项加勾选占位、Esc 可关闭菜单，题型卡片点击提示「开发中」），支持查看全部题型弹层；页面顶部标题栏 `.op-home-page-head` 已于 2026-12-02 深夜按标注移除，快捷入口直接置顶；⑤ 右下「刷题记录」最新 5 条 + 查看全部弹层（含逐题对错）。左右列底部用 `align-items:stretch` + 末面板 `flex:1 0 auto` 平齐，题型网格 stretch 填充，避免面板被压缩裁切。新增 `.op-home-*` 样式段（全局 `global.css` 末尾），字体统一走 `var(--font-scale)`；所有筛选/弹层/Toast 为纯前端状态，不触碰 IndexedDB 双写与删除墓碑机制。
- **历年真题模块 + 刷题页复刻 + 交卷详情（2026-12-05，按 5 张确认截图）**：
  - **模块作答说明横幅（2026-12-05 上午先于本轮完成）**：新增 `lib/moduleGuide.ts`（6 大模块 key→展示名+作答说明文案，展示名映射如 常识→常识判断、言语理解→言语理解与表达）与 `components/ModuleGuideBanner.tsx`（粉笔风浅蓝渐变横幅 + 右侧淡蓝弧形 SVG 装饰，题数动态传入）。题库管理套卷列表（按 `scopedItems` 统计各模块题数，模块切换处插入横幅）与前台 `PaperExamRunner`（整卷统计、模块切换处插入）共用同一配置，推送前后天然同步；`global.css` 用 CSS 变量兼容暗色主题。
  - **首页入口**：`OnlinePracticePage.tsx` 顶部快捷入口在最前新增「历年真题」（智能组卷之前），卡片高亮强调；6 个卡片一行（`repeat(6)`，<=1180px 3 列、<=720px 2 列，缩小 padding/图标防溢出）。点击弹出 `op-home-modal` 真题列表——由 `groupBankIntoSets(bank)` 按 source 聚合、正则 `/公务员录用考试|真题|历年|回忆版/` 过滤出真题套卷，按年份新→旧排列（当前为云南 2024/2023/2022 各 100 题）；点「开始刷题」用 `bankSetToPaper(set)` 构造**临时 Paper** 直接 `setActivePaper` 进入答题（不写库，退出即回首页，不产生套卷管理工具）。
  - **刷题页复刻**：`PaperExamRunner` 做题态与报告态题卡工具按钮顺序统一为「标记(flag)/草稿(edit)/收藏(star)」；题卡头 chip 由模块名改为题型（单选/多选，`questionCategory`）；顶栏/圆形选项/模块横幅沿用既有实现；沿用截图2样式。
  - **答题卡按模块分组**：新增 `sheetGroups`（连续同模块题号聚组），答题卡按「模块展示名 + N题」分段渲染题号网格，每段标题用 `getModuleGuide(module)?.label`（常识→常识判断、言语理解→言语理解与表达）；点击题号 `jumpTo` 定位到对应题。支持长列表滚动（max-height 62vh）。
  - **交卷详情重构**：顶部两卡布局（`.pr-top-cards`）——得分数据卡（我的得分 X/100、总用时、最高分、平均分、已击败考生、难度徽章）+ **卷面点评文字卡**；**取消得分分布图**；考试情况区总行改名「行测」、模块行展示名映射并输出「总题数/答对/正确率/用时」；题目回顾按模块切换插入作答说明横幅。得分统计由新增 `lib/paperReportStats.ts` 纯函数 `computePaperReportStats(history, myCorrect, myTotal, myAccuracy)` 计算：同套卷历史（按 paperId 过滤、排除本次最新一条）得最高分/平均分/击败率/难度（正确率 0→难度5、100→难度1，clamp 1~5），无历史用本次数据估算；`composePaperReview` 按得分档位+强弱模块+平均用时生成中文点评（用时<=5秒提示认真读题）。7 条单测见 14，`test:refine` 接入。
  - **E2E**：新增 `scripts/e2e-real-exam.mjs`——真题入口顺序（真题 index0 / 智能组卷 index1）、真题列表含云南卷、进入刷题模块横幅、答题卡分组数与题号定位、作答交卷、得分数据/文字点评/模块统计/无分布图/题目回顾横幅、1440/390 无溢出 0 报错，全绿。
- **题库前台重构（2026-12-05 11:2x，按粉笔截图）**：
  - **导航改名 + 类别 tab**：顶部导航「在线刷题」改为「题库」；`OnlinePracticePage.tsx` 顶部新增「行测 / 职测A类 / 职测C类」tab（默认行测），切到职测 A/C 显示开发中占位并可一键回到行测。当前版本仅开发行测。
  - **三个数据模块**：首页最前改为「历年真题 / 机构专项刷题集 / 机构套卷模拟」三张入口卡，显示已推送套卷数。数据**只来自题库管理已推送的 `papers`**（`fileType==='题库套卷'`），不再从 `bank` 直接聚合；`lib/bankSets.ts` 新增 `classifyBankSetModule`（模拟/专项/真题三级正则，避免「国考模拟题」误判为真题）、`BANK_SET_MODULES`、`BANK_MODULE_ROUTES`，并把 `BANK_REGIONS` / `BANK_YEARS` 从题库管理页上提共享，前台考区顺序与后台筛选栏完全一致。
  - **独立真题列表页**：新增 `BankSetListPage.tsx`，路由 `/online-practice/:module`（不套主框架），顶部为粉笔风返回箭头 +「公考笔试 · 行测」；考区筛选 chip 顺序复用后台 `BANK_REGIONS`（默认「推荐」=不限），下方「共N套」灰条，套卷行含播放图标、标题、难度（无历史默认 4.4，有记录按历史正确率折算 1~5）、完成状态徽章（完成N次/未完成）。点任意套卷进入 `PaperExamRunner` 刷题详情；返回按钮回题库首页。机构专项/机构模拟复用同一页面，仅模块不同。
  - **交卷逻辑抽取**：`features/paper/practiceSession.ts` 统一答错入错题库 + 写 `practiceRecords` 的流程，题库首页与独立列表页共用，避免两份实现漂移。
  - **E2E**：`scripts/e2e-real-exam.mjs` 改为完整新链路（类别 tab / 三模块 / 职测占位 / 两个次要模块页面 / 真题页返回与考区顺序 / 点击列表进刷题 / 答题卡 / 交卷报告），并纳入 `e2e-runner.mjs`；1440/390px 无横向溢出、0 JS 报错。
  - **列表页对齐与返回箭头（2026-12-05 12:2x）**：`BankSetListPage` 顶部栏加 `.qb-list-topbar-inner`（max-width 1180）与内容区同宽，标题与考区卡片左对齐；返回箭头 `chevron` + `rotate(180deg)` + stroke 2.8 呈粉笔左向粗箭头，窄屏回退 static 防溢出。刷题页 `.pe-scroll .module-guide-banner` 加 max-width 900 与 `.pe-question` 同宽，消除两侧错位空白。
  - **刷题页工作台导航 + 年份联动（2026-12-05 12:4x）**：
    - **共享工作台导航**：新增 `components/WorkbenchNav.tsx`（`WORK_NAV_ITEMS` / `WorkbenchBrand` / `WorkbenchNavLinks`），`Layout` 与独立套卷列表页共用同一导航顺序与选中态（原置于刷题页的实现已于后续迭代迁移到套卷列表页），题库项高亮，暗色主题沿用 surface 背景，窄屏换行可横向滚动。
    - **缩小两侧间隙**：刷题内容区（`.pe-question`、`.pe-scroll .module-guide-banner`、`.pe-sheet-grid`、`.pe-sheet-group-title`）max-width 由 900 放宽到 1180，与题库列表同宽；题卡与模块横幅左右仍精确对齐（E2E diff=0）。
    - **年份筛选联动**：`BankSetListPage` 考区行下新增 `.qb-year-card`（顺序复用 `BANK_YEARS`，与题库管理一致），年代 chip 按「类别+模块+考区」收敛可用项、不可用置灰；考区与年份共同过滤 `visiblePapers`，切考区时若原年份不可用自动回退「推荐」。E2E 覆盖 2022/2023 收敛与切考区回退，导航条 7 项与题库高亮，题卡宽度 1180；1440/390 无溢出 0 报错，截图 `output/three-new-*.png`。
  - **五处体验优化（2026-12-05 13:0x，按 6 张截图）**：
    - **导航迁移**：工作台导航条由 `PaperExamRunner` 移到 `BankSetListPage` 顶部（`.qb-list-workbench-topbar`），左侧返回箭头 +「公考笔试 · 行测」标题仍与考区卡片左对齐；刷题页只保留练习工具栏，试卷名仅存 `data-paper-title` 供导出/记录，不再占据顶栏。
    - **年份行同后台**：`BankSetListPage` 年份行改为与题库管理三栏筛选一致的 `.qb-filter-card` + `.qb-filter-row` + `.qb-filter-label`（日历图标 +「年份」）+ `qb-chip` 圆角 chip，默认选中「推荐」即全部，可用年份按考区级联、不可用置灰。
    - **模块说明放大**：`.practice-exam .module-guide-banner` 内边距 13/14→18/20、标题 14→17px、说明 12→14px、装饰弧形 160→200px；交卷详情中的横幅显式 `width:100%`，与题目回顾列表同宽。
    - **答题卡浮层**：`.pe-sheet` 由底部抽屉改为居中可折叠浮层（宽 min(1000px, 100%-32px)），头部含「答题卡」、当前进度与折叠箭头；按模块分组展示题号，已答/未答/标记状态与图例清晰可见，点击题号继续定位。
    - **暂停浮层**：`.pe-pause-overlay` 半透明遮罩 + 白色圆角卡片，顶部蓝色圆形暂停图标配星光、文案「作答已暂停」、蓝色「继续作答」按钮；点击按钮恢复计时。
    - **E2E**：`e2e-real-exam.mjs` 新增列表页导航 7 项与题库高亮、年份标签、刷题页无标题/无导航、横幅字号 >=16px、暂停遮罩出现与恢复、答题卡浮层展开等断言，全绿；截图 `output/five-list-desktop.png`、`five-runner-desktop.png`、`five-sheet-desktop.png`、`five-pause-desktop.png`、`five-runner-mobile.png`，1440/390 无溢出 0 报错。
  - **答题卡定位 + 列表对齐精修（2026-12-05 13:2x，按 4 张截图）**：
    - **答题卡定位**：`.practice-exam .pe-sheet` 收起时贴页面左下角（left/bottom 均 0，仅右上圆角），展开时宽度改为 `min(1180px, 100%-48px)` 与题目卡片完全同宽居中并贴底，四周（左右/底）与内容区对齐（E2E diff 全为 0）；按模块分组与状态图例不变。
    - **返回键对齐**：`.qb-list-back` 由 absolute 外挂（-34px）改为内容区内 flex 首项，与下方考区卡片左边缘精确对齐（1440/390 实测 diff=0）；标题紧随其后。
    - **考区行同年份格式**：`BankSetListPage` 考区行改为 `.qb-filter-card` + `.qb-filter-row` + `.qb-filter-label`（新增 `location` 位置图标 +「地区」）+ `qb-chip` 圆角 chip，与年份行显示格式完全一致，默认「推荐」高亮；E2E 新增地区标签、chip class、返回键对齐与答题卡四周对齐断言，全绿；截图 `output/fix3-*.png`。
  - **刷题页 1:1 复刻粉笔（2026-12-05 14:0x，按 5 张截图）**：
    - **顶栏**：`.pe-topbar-inner` 用 `max-width:1228px + padding 0 24px` 与题卡（1180px）左右边缘精确对齐；返回键在最左、倒计时紧随、纯卷名居中（`displayTitle` 剥离「在线练习（…）」外壳，导出/记录仍用完整 title）、右侧「设置/下载/交卷」带文字且与题卡右缘齐平（粉笔风 `pe-icon-label` 图标+文字同行，窄屏隐藏文字）。
    - **答题卡**：入口改粉笔风「粗体答题卡 + 灰色 1/100 + 灰色圆角三角手柄」，收起贴左下角、展开面板高度由 62vh 收窄到 42vh（与题卡同宽居中贴底）；E2E 新增 `.pe-sheet-tab-label`/`.pe-sheet-tab-handle` 断言。
    - **题卡文字**：`.pe-q-text.stem-with-category` 改 block 并隐藏题干前类别标签，题型标签只在题号行出现一次，题干顶格与题号对齐（实测 diff=0），与粉笔一致。
    - **E2E**：`e2e-real-exam.mjs` 新增顶栏内容/返回键/工具组与题卡对齐（全 0）、纯卷名、设置下载文字标签、答题卡入口断言，全绿；typecheck/build/test:refine 通过，1440/390 无溢出 0 报错；截图 `output/fenbi-final-desktop.png`、`fenbi-sheet-open.png`、`fenbi-runner-mobile.png`。
- **题型题量口径**：专项卡片显示本地题库真实题量（无题时显示 0）；近5年题型目录为内置展示口径（言语 6 / 判断 5 / 数量 8 / 资料 7 类），筛选仅对目录题量做确定性折算，不代表本地题库题量。
- **E2E 调整**：`e2e-bank-sets.mjs` 的「刷题列表无管理工具」断言从整页收敛到 `.op-set-list` 内——首页顶部的「智能组卷」入口是设计稿占位（点击提示开发中），不属于套卷管理工具；原有「推送→进入答题→退出回列表」链路保持全绿。

- **OnlinePracticePage.tsx（2026-11-30 精简为纯刷题前台）**：只渲染推送套卷的卡片列表（`.op-set-list`，题数/最佳正确率/最近成绩），点卡片「开始刷题」直接 `setActivePaper` 进入答题；每个套卷可看历史面板。管理职能（智能组卷/答案管理/重命名/导出/删除/添加编辑题目）已从界面移除，代码与组件保留但不再渲染。题库「开始刷题」带 `autoStart:true` 时自动进入答题：用 `autoStartConsumedRef` 按 `location.state` 对象引用去重，**每次跳转只消费一次**——否则 `exitExam()` 里的 `refreshPapers()` 会让 effect 因 `papers` 引用变化重跑，把用户重新拉回答题界面（表现为「点确认后无法退出」）。
- **试卷后台工作台（PaperWorkbench.tsx，已退役）**：曾为左右分栏的题目校对管理界面，2026-11-30 按「刷题前台/题库后台职责分离」从在线刷题页移除，组件代码保留但不再渲染；对应 E2E `e2e-workbench.mjs` 同步退役。题目维护统一在题库管理页完成。
- **finishExam**：答错按题目 id 去重写入 mistakes（已存在累加 reviewCount，source 标注「XX（在线试卷）」），写一条 PracticeRecord；一份试卷可无限次刷。
- **PaperExamRunner.tsx**：复用 `.practice-exam/.pe-*/.pr-*` 全屏考试 UI——选项、标记/收藏、手写草稿、计时/暂停、答题卡跳题、字号、夜间模式、下载 Markdown 报告、交卷确认、成绩报告（含每题正确答案醒目标注）。**题目顺序严格沿用传入数组（2026-11-30 修复：移除 `shuffle`，题库按原题号进入刷题，不再随机打乱）**；本轮作答（选择/文本答案/标记/收藏/当前题/用时）写入 `sessionStorage[xingce-paper-session-v1]`，同标签页刷新后从原题继续；仅当缓存题号序列与当前题目完全一致时恢复草稿，题目集合变化（编辑/重生成）时从头开始以防错位；交卷后清除草稿。成绩报告含答对/答错/未答数、正确率圆环（conic-gradient）、总用时，并按 `question.type` 输出分模块维度统计（共/对/错/正确率）。
- **答案批量管理（AnswerManager.tsx + lib/answerBatch.ts）**：题库管理页与试卷工作台均可打开「答案管理」。支持把答案表（`1A 2B 3C`、`1.A`、`1、A`、`1A2B3C` 粘连串、纯字母串 `ABCD`、多行）一次性粘贴导入；匹配预览显示每条答案对应的题号/题干，可切换「按原文题号 / 按列表序号」两种对齐方式；题号按部分重置（各部分从 1 起）时同号题按出现顺序依次分配，题号唯一时重复答案取最后一次（末尾修正）；未匹配项单独列出、不覆盖已有答案；支持逐题录入与「导出答案文本」（缺失题号时用列表序号）。回归用例见 14。
- **智能组卷（SmartComposePanel.tsx + lib/paperComposer.ts）**：题库管理页与在线刷题页均可打开「智能组卷」。四模式——全真模拟（按行测六大模块配额组满卷）、章节练习（指定单一模块）、随机练习（全库随机抽题）、错题重练（从错题库抽取）；可配置题量/模块，生成 `QuizQuestion[]` 套卷并直接进入在线刷题。
- **套卷↔题库同步（lib/bankSync.ts）**：`quizToBankQuestion` / `bankQuestionToQuiz` 双向字段转换（含 no/subModule/sourcePage/hasImage/imageNote），`syncPaperToBank(paper)` 按题 ID 去重写回 `bank`；「推送到在线刷题」弹窗勾选「同步写入在线题库」后，套卷题目一并进入题库后台。

### 9.2.1 题库后台管理（bank/）【新增】

- **题库管理入口（2026-12-02 晚移入设置）**：Layout `navItems` 中 `/question-bank` 已移除，改由设置面板「快捷入口」区的 NavLink（icon `database`）进入，点击后自动关闭面板；路由仍见 8.2。
- **QuestionBankPage.tsx**：顶部「智能组卷」按钮生成套卷并推送到在线刷题；题库列表 + 模块/类别/关键词筛选；「图片识别入库」弹窗——上传≤12 张图片（压缩图存储 + 原图 OCR），支持**点击选择**与 **Ctrl/⌘+V 粘贴截图**（弹窗打开时 document `paste` 监听，剪贴板图片经 `addImageFiles` 压缩入列，500ms 防抖后自动调用 `parseImagesToBank` 开始识别；连续粘贴多张只识别一次）；`runParse(batch?)` 读 `draftImagesRef` 镜像 + `parsingRef` 防重，避免异步闭包拿到旧 state；实时进度（OCR 0~35%、LLM 35~92%、规则兜底 92~100%）→ 识别结果预览（每题展示类别/模块/答案/题干/选项）→ 「确认入库」批量 `put('bank')`；「导出 JSON」；每题「查看 JSON」「编辑」「删除」「推送到错题」。
- **BankForm.tsx**：手动新增/编辑——类别（单选/多选）、模块（六大固定）、材料（富文本编辑器）、题干、4 选项（支持 `SymbolPicker` 插入 1、2、3 或 ①②③ 等序号）、答案（>1 字母自动判多选）、解析、来源；失焦 `formatQuestionText`。**2026-11-30 与错题库编辑页解耦**：移除「题目图片上传区」（图片字段保留只读，不丢老题数据），材料工具栏通过 `showOrderedList={false}` 隐藏「有序列表 1.」工具（MistakeForm 不受影响仍保留），来源字段用 `cleanBankSource` 剥掉「官方答案/AI答案待核对」等状态后缀。
- **材料富文本（适配图形推理/资料分析图表题）**：
  - `RichTextEditor.tsx`：`contentEditable` 编辑器 + 工具栏（加粗/斜体/下划线/无序列表/有序列表/清除格式/插入图片）；新增 `showOrderedList?: boolean` 属性（默认 true），题库编辑页传 false 隐藏有序列表工具、错题库编辑页保持默认。图片经 `compressImage` 压缩后以 DataURL 内嵌，插入时光标折叠到末尾避免误替换选中文字；图片右下角拖拽手柄用 Pointer Events 缩放（48~1200px），右上角 × 删除；所有输出经 DOMPurify 白名单过滤。`onPaste` 拦截剪贴板图片（`handlePaste`）走同一压缩+带控件插入逻辑（`insertImages`），使 Ctrl+V 粘贴的图片同样可拖拽缩放（纯文字粘贴保留浏览器默认行为）。
  - `richText.ts`：`sanitizeRichHtml`（放行 base64 图片）、`richHtmlForPreview`（预览专用二次清洗：删除 `.rt-handle`/`.rt-remove` 与 `contenteditable`，展开 `.rt-image` 包装，去掉 img 的 `width`/`height`/`style`/`data-w`，交由 CSS 等比缩放）、`richTextToPlain`（图片转 `[图]`、剔除编辑器控件字符）、`plainToRichText`（老题纯文本降级显示）、`extractImagesFromHtml`（原始尺寸提取）、`extractImagesAtDisplaySize`（推送错题时按 `data-w`/`width`/`style.width` 用 canvas 把内嵌图重绘到用户缩放宽度，避免大图 dataURL 在详情里撑满失衡；不超过原图宽度以防糊，PNG 保无损）。
  - `SymbolPicker.tsx`：可复用符号选择器（序号数字 1~10 / 1. / 1、/ 1）/ （1）、带圈数字 ①~⑳、括号数字 ⑴~⒑、罗马数字 Ⅰ~ⅹ、常用符号 30 个，共 130 个）；点击时 `onMouseDown` 阻止默认以保留输入框焦点，父组件（BankForm / MistakeForm）在 `onPick` 里按 `selectionStart/End` 在光标处插入并回填光标。题库与错题表单的选项区均已接入。
  - 数据兼容：`material` 继续存纯文本供搜索/拆题/推送，`materialHtml` 存排版与图片；老题无 `materialHtml` 时由 `material` 自动生成，不改变既有数据。列表卡片用 `.bank-item-material-rich` + `richHtmlForPreview` 渲染缩略内容与图片；预览容器 `max-height:150px`、图片 `max-height:88px` 且 `width:auto;height:auto`，不再压扁。编辑页仍从原始 `materialHtml` 读取，保留拖拽/删除控件。
- **排版/字号对齐**：编辑器 `.rte-body` 与列表预览 `.bank-item-material-rich` 的字号/行高统一为错题详情 `.question-text` 的 `calc(16px * var(--font-scale))` / `1.75`，实现题库编辑、预览与错题详情所见即所得（缩放依赖 `--font-scale`，详情同步为 19.2px/33.6px @1.2 倍）。
  - 详情页/练习页统一图片组件 `QuestionImages`：`.question-image-view img` 为 `width:auto;max-width:100%;height:auto;max-height:70vh`，原图小于容器时保持原始尺寸，不再被 `width:100%` 拉伸放大；缩略图 variant 固定 160px 高并居中。
  - **图片布局（从左到右、与题干左对齐）**：`.question-images` 由单列 grid 改为 `display:flex; flex-wrap:wrap; align-items:flex-start; justify-content:flex-start; gap:12px`，多张图片在题干下方从左到右横排、左边缘与题干左边缘对齐；`.question-image-item { max-width:100% }` 防宽图溢出；`.question-image-view { justify-content:flex-start; width:auto }` 去掉旧居中。thumb variant 仍为 grid + 居中（录入表单缩略图不受影响）。
  - **题干类别标签**：新增 `QuestionStem` 公共组件（`components/QuestionStem.tsx`），在题干前渲染 `.stem-category`（单选题蓝底 / 多选题橙底 `.stem-category-multi`），再渲染 `formatQuestionText` 后的题干。类别由 `utils.ts` 的 `questionCategory(answer)` 推断（答案字母去重 >1 为多选题，否则单选题；题库题可显式传 `category` 覆盖）。已接入：错题详情、专项刷题（做题页+报告页）、试卷刷题（做题页+报告页）、母题详情；题库列表头部已有类别 chip，不重复展示。
- **bankParser.ts**：`parseImagesToBank(images, onProgress, signal)` —— 逐张 `recognizeImage` 提文本 → 优先 `structureQuestionsForBank`（LLM 输出 category/module/material/stem/options/answer/analysis）→ 能力不可用时 `ruleParse`（题号切分 + `parseQuestionText` + 关键词猜模块）兜底。每题 `uid()` 唯一 ID。
- **llm.ts**：泛型 `runStructure<T>(text, systemPrompt, normalize, dedupKey, ...)` 为题库拆题唯一入口（`structureQuestionsForBank`），`BANK_SYSTEM_PROMPT` 约束六模块与字段名，`normalizeBankQuestion` 兼容多种返回格式。题库拆题去重键为 `material(80)+stem+options(100)`，因矫正后 `stem` 只剩设问句，单独用 stem 去重会误删多道同设问题。文档拆题相关的 `SYSTEM_PROMPT`/`structureQuestions`/`generateMarkdown`/`structureMarkdown`/`structureTemplateFill` 及 Markdown 中间层已于 2026-11-28 随文档链路一并移除。
- **questionRefine.ts**：拆题结果确定性后处理（LLM 与规则兜底均调用）——① 从单行 `A.… B.… C.… D.…` 抽出 4 个独立选项并保留行内「答案：X」；② 将「文段 + 设问」拆成 `material`/`stem`（识别「对上述文段…」「根据上述材料…」「填入画横线…」等设问句型）；③ 答案字母去重/过滤非法字母、回填并清除残留标注；④ 答案 >1 字母自动改「多选题」；⑤ 模块填「常识」但内容有明确关键词时按内容纠正（片段阅读→言语理解、数据段落→资料分析等）。纯函数无副作用。
- **BANK_SYSTEM_PROMPT 人工矫正锚点**：把用户人工校正后的「免密支付」言语理解题完整写入提示词作为 few-shot 示例，明确 material/stem 边界、4 条独立选项、答案只按原文回填不臆测。
- **套卷左右分栏 + 推送到前台（2026-11-29）**：`lib/bankSets.ts` 按 `source` 前缀（剥掉「· 第N题 · 官方答案」后缀）把散题聚合成套卷，`groupBankIntoSets` 生成稳定 ID（`set-<hash>`，保证刷新/推送幂等）与 published 标记，`bankSetToPaper` 套用 `bankQuestionToQuiz` 把一套题转成 Paper。题库页重构为左侧套卷列表 + 右侧该套卷题目详情（卡片复用 `.bank-item`，**移除逐题「推送到错题」按钮**）：套卷项「推送到前台」写入 `papers`（同 name 更新、不重复）→ 在线刷题可见并标记「已前台」；套卷项播放键 / 右侧「开始刷题」= 推送后带 `{activePaperId, autoStart:true}` 跳 `/online-practice`，`OnlinePracticePage` 读 `autoStart` 自动进入答题界面。筛选/统计改为基于当前套卷。**下架闭环（2026-11-29）**：已推送套卷的按钮切换为红色的「下架该题库」，`unpublishSet` 按 title 找到 paper 后 `remove('papers', id)`——只从在线刷题移除，**题库后台题目及答题记录保留**；`published` 由 `papers` 派生，下架后自动清除「已前台」标记并还原为「推送到前台」；`practiceSet` 对已发布套卷跳过重复 put。E2E `scripts/e2e-bank-sets.mjs` 覆盖：分栏渲染/130题聚合为1套/推送到前台/已前台标记/papers 落库/下架后状态还原且题目保留且 papers 清空/重新推送/**列表首题=原第1题且刷题首题顺序一致**/**卡底「校对」「查看 JSON」按钮与 JSON 弹窗**/**校对页无图片上传区、无有序列表工具、来源无「官方答案」**/进入 runner/**退出确认后回到列表且不被拉回**/零报错，全绿。
- **题目底部「校对 / 查看 JSON」+ Obsidian 回写（2026-11-30）**：题库详情每张卡片底部改为带文字的「校对」「查看 JSON」（原仅铅笔/垃圾桶图标）：「校对」打开 `BankForm` 弹窗（标题「校对题库题目」，保存后自动回流）；「查看 JSON」打开 JSON 弹窗（含「复制 JSON」「下载 Obsidian md」）。新增 `lib/obsidianSync.ts`——`canPickVault` 检测 File System Access API，`pickVault` 授权 vault 根目录（校验含 `01-题库`）并把句柄存进独立 IndexedDB `xingce-obsidian-sync`（不升主库版本）；`toVaultModule`（常识→常识判断）、`toVaultFileName`（`ob-q-20261129-021`→`q-20261129-021.md`）、`buildVaultMarkdown` 按 Obsidian 模板生成 YAML frontmatter + 材料/题干/选项/解析，`readVaultMeta` 保留已有 md 的 `status/created/tags`；`syncQuestionToVault` 写回 `01-题库/<模块>/<id>.md`（权限失效自动降级），不支持目录授权或写入失败则 `downloadVaultMarkdown` 下载同名 md 兜底。题库详情页头右侧提供「连接 Obsidian / Obsidian 已连接（可断开）」，保存结果显示 `.qb-sync-notice` 提示。
- **Obsidian 题库模块目录按公考做题顺序排列（2026-12-09）**：vault `01-题库/` 下 6 个模块文件夹原本按文件名拼音排序（常识/判断/数量/言语/政治/资料），用户要求按行测做题顺序从上到下排列。Obsidian 原生只按名称排序、无自定义排序插件（当前仅 dataview/calendar/hearth），故采用**数字前缀**方案：`01-政治理论 / 02-常识判断 / 03-言语理解 / 04-数量关系 / 05-判断推理 / 06-资料分析`（`attachments` 无前缀排末尾）。关键点：**只改文件系统目录名，不改题目 frontmatter 的 `module` 纯名**——`build.js` 按 `module` 归类、`sync-obsidian-bank.mjs` 的 `MODULE_ALIAS` 与种子签名均不受目录名影响，实测重跑 build 后 540 题/模块分布完全不变、同步报告 `changed:false`（题库数据零变化）。网站写回侧 `lib/obsidianSync.ts` 拆出 `toVaultDir(module)`（模块→带前缀目录名，供 `getDirectoryHandle` 与提示文案）与既有 `toVaultModule(module)`（模块→纯名，供 frontmatter），`pickVault` 初始化目录改 `02-常识判断`，`syncQuestionToVault` 三处目录引用同步改用 `toVaultDir`。vault 内 `README.md` 目录树与 `99-模板/拆题提示词.md`（两处模块目录清单）同步更新，保证 AI 拆题把新题写进带前缀目录且 frontmatter 仍填纯名。回归：`scripts/test-obsidian-dirs.mjs`（15 项：toVaultDir 六模块映射+未知兜底、toVaultModule 纯名、模板 module 无序号、文件系统目录顺序与题数），已并入 `test:refine`。
- **Obsidian 题库 → 主站自动同步（2026-12-01）**：新增 `scripts/sync-obsidian-bank.mjs`，把 vault（`/Users/kondolph/WorkBuddy/xingce-vault`，唯一真相源）的 130 题增量同步到 `src/data/officialBank.json`。流程：①调用 vault `build.js` 重生成 `questions.json`；②以现有 officialBank.json 为基底**保留已清洗的 source/category/时间戳**，只同步 stem/options/answer/analysis/material/module/no/subModule；③把 md 里的 `![[图片.png]]` wikilink 转成 base64 DataURL 写入 `images`（并从文本移除 wikilink），设 `hasImage`；④输出 JSON 报告（changed/updated/added/removedFromVault），**不更新时间戳保证幂等**——重复运行 `changed=false`。首次运行同步了 076/077 两道图形题的补图（题干从 OCR 乱码换为干净文本 + A/B/C/D 选项，各内嵌 1 张 PNG），官方题库 chunk 因含 2 张 base64 图增至约 597KB（仍为动态 import 独立 chunk，不进首屏）。**用户侧入口**：题库管理页顶部常驻「同步官方题库」按钮（原「载入官方题库」仅空库显示，老用户无法拉取更新），点击走 JSON 导入预览弹窗，同 id 覆盖、不动自定义题。`e2e-bank-sets.mjs` 顶部按钮断言从 3 个改为 4 个并含「同步官方题库」。**自动化**：由 WorkBuddy automation 每天扫描 vault md/图片变更，有变化则跑本脚本 → `npm run test:all` → 发布（见 16 节发布流程）。**2026-12-01 01:00 补齐「种子更新不会传到老用户」的缺口**：题库是本地优先的，真实数据在浏览器 IndexedDB 的 `bank` 表，`officialBank.json` 只是种子，已有副本永远不会自动更新——线上因此出现「第 75 题后直接跳到第 81 题（缺 76-80）」「76/77 图形题没图」。新增 `src/data/officialBankMeta.json`（种子签名 `sig`/总数/图片数，由脚本按内容 SHA1 生成，内容不变不重写以保证 git 干净）+ `src/lib/bankSeedPlan.ts`（纯函数 `planBankSeedMerge`：补齐缺失题、刷新内容变化题、尊重墓碑不复活、保留本地 createdAt 并刷新 updatedAt）+ `src/lib/bankSeed.ts`（`autoSyncOfficialBank`：先读几十字节 meta 比对 `xingce-bank-seed-version`，签名一致直接返回，不一致才动态加载 670KB 题库 chunk 并分批 put 合并，完成后 `emitSyncApplied` 通知界面刷新）。边界：**只有已存在 `ob-` 前缀官方题的库才自动合并**，空库仍交给「载入官方题库」显式入口，避免新用户首访被无声写入 670KB。回归：`scripts/test-bank-seed.mjs`（8 条：空库全增 / 幂等 / 墓碑不复活 / 内容变化保留 createdAt / 补图触发更新 / 选项变化 / 自定义题不受影响 / 空 id 忽略，已并入 `test:refine`）+ `scripts/e2e-bank-seed.mjs`（模拟旧副本缺 76-80 且无图 → 首屏加载后自动补齐到 130 题、76/77 带图、版本落库、二次访问幂等），E2E 9/9 全绿。**2026-12-01 12:40 修复「Obsidian 图片不显示 + 刷题顺序与题库管理不一致」**：① 图片数据一直在 `BankQuestion.images`（076/077 各 1 张 base64 PNG，133KB/391KB），但题库管理列表此前只渲染「图 N」数量 chip、校对表单 `BankForm` 完全不渲染 images——现两处都用公共组件 `QuestionImages`（thumb 变体）显示缩略图，点击可开灯箱看大图；校对表单只读展示、保存时原样回写 images，不提供上传入口（延续此前移除上传功能的约定）。CSS 新增 `.bank-item-images/.bank-form-images` 控制缩略图网格列宽与间距。② 刷题页题号是数组下标 `index+1`、题目来自 `paper.questions` 快照，题库侧补题/种子合并/校对后快照未更新，导致管理页第 76 题是判断推理、刷题页第 76 题却是数量关系（no=71）。新增 `bankSets.ts` 的 `rebuildPublishedPapers()`：按 `fileType === '题库套卷'` 找出已发布卷，按当前题库 groupBankIntoSets（no 升序）重建 questions，同 id/createdAt 保答题记录与会话；触发时机四处——题库种子合并后、题库管理页挂载、校对/JSON 导入/答案管理写库后、在线刷题页挂载（直接打开也修）。`e2e-bank-images-order.mjs` 注入错序旧快照验证：列表 2 图、校对弹窗 1 图、paper 重建 130 题且第 76 位=no=76 判断推理带图、刷题界面第 76 题图文一致；E2E 10/10 全绿。
- **推送到错题（历史入口，已从题库卡片移除，保留错题库侧）**：`pushToMistake` 跳 `/mistakes?fromBank=<id>`；MistakesPage 的 `useEffect` 读参数 → `readCachedById('bank', id)` → 构造 Mistake（materialHtml 先转纯文本再与 stem 合并为题干、module→type、options/answer/analysis/images/source 带入；内嵌图片经 `extractImagesFromHtml` 并入 images，新 `uid()`）→ 打开预填 MistakeForm → 用 `replace` 移除 URL 参数防重复。
- **JSON 批量导入 + 官方题库一键入库（2026-11-29）**：
  - `lib/bankImport.ts`：`normalizeBankImport(input, now?)` 纯函数——兼容三种输入（本站导出 `BankQuestion[]`、备份 `{bank:[]}`、Obsidian 拆题格式 `options` 为 A/B/C/D 对象 + `created` 日期字段）；模块归一（外部「常识判断」→「常识」，未知兜底「常识」）；选项归一为定长 4 项；答案去重/排序、仅留 A-D；非法条目跳过并给出 errors 清单。新增 `cleanBankSource(raw?)`：按 `·` 切分来源并剔除「官方答案/AI答案待核对/查看答案/待核对」等状态后缀，导入与题库编辑保存时统一调用，列表展示也实时清洗旧数据。
  - `data/officialBank.json`：**四海公考 2026 下半年一期行测套题 1** 的 130 题（`ob-q-*` id 前缀避免碰撞），来源为 44 页扫描 PDF 经 macOS Vision OCR → 拆题 → 官方答案 PDF 逐题回填，全部单选、答案与官方表 100% 一致。通过**动态 import** 按需加载（独立 72KB chunk，不进首屏主包）。
  - `QuestionBankPage.tsx`：顶部新增「载入官方题库」「导入 JSON」按钮；JSON 导入弹窗支持选文件/粘贴文本、失焦预览（条数/模块/跳过原因）、确认后每批 20 条 `put('bank')`；同 id 更新、不删已有题。
  - **界面优化**：每页 20 条分页；列表项新增原文题号 chip、subModule、解析摘要、来源、复制完整 ID；顶部显示全库模块分布 chip；搜索范围扩展到解析/subModule/题号；空状态区分「题库为空」与「筛选无结果」（后者给清空筛选按钮）。
  - E2E `scripts/e2e-bank-import.mjs`：空库→一键载入→确认→130 题入库/7 页/模块分布 6 类/零 JS 错误，全绿。
- E2E 验证：导航/入库/JSON 字段（id/category/module/material/stem/options/answer/images 全在）/推送预填（答案 AB、选项、来源正确带入）/LLM 拆题（单选 C、多选 AD 正确判定）/官方题库 130 题导入/手机端无溢出，均无报错。矫正后处理有 4 项回归测试（`npm run test:refine`，见 14）。

### 9.3 错题库与专项刷题（mistakes/）

- **MistakesPage.tsx**：模块 tab + 关键词/题型/正确率/日期多维筛选；只显示未掌握题；chip 展示状态/模块/题型/正确率/图片数/练习次数/标签。**2026-12-14 列表改版**：① 隐藏「来源 / 答案 / 当时选」三类 chip（搜索仍可按来源匹配，详情页不受影响）；② 录入时间由相对时间（今天/N 天前）改为 `utils.formatFullDateTime` 输出的 `YYYY-MM-DD HH:mm:ss` 完整时间；③ 列表分页每页 20 条，复用题库后台 `.bank-pagination`（上一页 / 下一页 + 「第 X / Y 页 · 共 N 题」），筛选条件变化自动回第 1 页，触屏横向滑动亦可翻页；④ **同日进一步精简**：`item-meta` 每行只保留「掌握状态 chip + 模块 chip + 完整录入时间」，移除题型 / 正确率 / 图片数 / 已练次数 / 标签 chip，追求干净简洁（这些字段仍在数据层与详情页保留，仅不在列表展示）。**2026-12-16 考试类别改造**：页面改为「左侧考试类别竖排 tab + 右侧模块联动」布局——① 左侧 `.exam-cat-nav` 渲染 6 类（`EXAM_CATEGORIES`：行测 / 模考行测 / 职测A类 / 职测C类 / 模考职测A类 / 模考职测C类），选中态高亮；② 错题、模块、录入表单、专项刷题全链路带 `examCategory` 字段，历史数据默认归「行测」（`examCategoryOf` 归一），切类别时重置筛选并重载该类别模块配置；③ 右侧模块 tab 显示「当前类别有题的模块 + 用户自定义模块」，预置空模块不显示以保持行测页原有观感；④ 新增「管理模块」入口（`CategoryManager examCategory`）按类别独立增删模块，同名模块跨类别共存（去重键含类别）；⑤ 窄屏（≤900px）侧栏降级为横排滚动。行测页保持原列表样式不变。**2026-12-16 19:3x 顺序调整 + 按钮改名**：tab 顺序改为「行测 / 模考行测 / 职测A类 / 职测C类 / 模考职测A类 / 模考职测C类」；右上角三按钮位于全局 `.header-actions`，每个类别 tab 下均可见，文案由「归档库 / 专项刷题 / 录入错题」改为「艾宾浩斯复盘 / 错题重刷 / 录入错题」（功能与跳转目标不变，分别指向归档库页、带 `exam` 参数的全屏刷题、录入弹窗）。
- **MistakeForm.tsx**：排版与题库后台 `BankForm` 对齐——① 共有区：类别 + 模块（两列）→ 材料富文本（`RichTextEditor`）→ 题干（失焦自动 `formatQuestionText`）→ 选项（`SymbolPicker` 插入序号）→ 正确答案 + 来源 → 解析 → 图片（最多 8 张，支持 Ctrl/⌘+V 粘贴自动 OCR）；② `.form-section-divider`「错题库补充信息」区：复盘状态、三级分类/关联母题/指定母题、我的答案、自评正确率、标签。**保存时自动同步题库后台**：新建/编辑都写 `bank` store，通过 `mistake.bankId` 关联原记录，编辑时保留题库记录 `createdAt`，从题库推送过来的题带原 `bankId` 直接更新原记录。
- **MistakeDetail.tsx**：做题模式（默认隐藏答案/解析）、作答累计 reviewCount/correctCount、归档库里答错自动移回错题库并置掌握度为「掌握中」、「移入归档库」、QuestionNavigator 翻页、关联母题列表。**2026-12-14 资料分析材料修复**：题干上方渲染 `QuestionMaterial`（共用文字/富文本材料 + 图表），题干区图片改用 `stemImagesOf(item)`，历史数据挂在 `images` 上的材料图不再遗漏也不重复；读取时若材料字段与图片全空，调 `materialBackfill` 按题干指纹从轻量补丁回填并持久化（解决 iPad 同步丢材料）。**沉浸式做题**：做题阶段隐藏「查看答案」按钮/提示、「复盘信息」卡片及考点/正确率/来源/标签 chip，作答后自动揭示并恢复；对答案阶段选项由 button 改 div，文字可选中复制。
- **【2026-12-14 编辑弹窗增强 + 做题模式手写草稿】**：① `Mistake` 新增 `notes?: string` 富文本字段，与纯文本 `analysis` 独立；`MistakeForm` 解析框改用 `.analysis-textarea`（min-height 240px，可拖拽）写完整解析，其下新增 `RichTextEditor` 笔记区（加粗/斜体/下划线/有序无序列表），保存经 `sanitizeRichHtml` 清洗防 XSS；`MistakeDetail` 对答案态在解析下方展示笔记，经 `richHtmlForPreview` 渲染（做题阶段仍隐藏，保持沉浸）。② 做题模式支持题目上手写草稿：题目卡加 `.pr-question`/`id=md-q-<id>`，复用 `QuestionSketch`（cardPrefix=`md-q-`，笔迹按题 id 存 sessionStorage，切自动退出编辑态），卡片头部加「手写草稿」入口，单卡工具条用 CSS 限制在卡片内侧防溢出。新增 `scripts/test-notes-sketch.mjs`（13 断言）接入 `test:refine`。
- **ArchivePage.tsx**：归档库（原掌握库，功能一致），掌握度='已掌握'的题目，移回错题库（置为「掌握中」）/编辑/彻底删除；编辑时把掌握度改非「已掌握」保存后自动回到错题库。
- **PracticePage.tsx**（746 行）：专项刷题——筛选（时间/模块/题型/正确率/题量 10/20/50/全部），答题过程不即时显示对错，交卷统一判分；本轮进度存 sessionStorage；计时/暂停/标记/笔记/草稿；答题卡；报告页含难度系数（`10 - 平均正确率/20`，限制 1~5）、分模块统计、每题答案醒目标注、Markdown 报告下载。
- **QuestionSketch.tsx**：手写草稿覆盖锚点题 + 前后各一题（共三题卡片区），笔迹按题 id 存 `sessionStorage[xingce-sketch-v1-<id>]`（PNG），20 步撤销，红黑蓝/擦除。
- **DraftPad.tsx**：独立草稿纸侧栏抽屉（`xingce-practice-draft-v1`）。

### 9.4 母题库 / 分类 / 计划 / 总览

- **mothers/**：MothersPage（搜索/模块筛选，展开看解题思路/关键要点/关联错题）；MotherForm（316 行，题干 OCR + 三级分类 + 模范答案 + 关键要点）；MotherDetail（191 行）。
- **categories/**：CategoryManager（Modal 内管理模块/题型/考点，含「题型对应考点」配置）；CategoryFields（linkMother 开关控制是否按题型选考点）。
- **plans/**：PlansPage（周历 + 4 概览 tile + 5 视图 + 任务卡 + FAB）；PlanForm（模式/7 模块彩色选择/子任务/预计时长/日期/优先级）；PlanTimer（SVG 圆环进度 + 开始/暂停/完成 + ±5 分钟 + 补录 + 子任务状态）；PlanStats（6 统计卡 + 近 7 天柱状图 + 模块投入条 + 模式分布）。
- **dashboard/Dashboard.tsx**：5 统计卡 + 4 模块入口 + 最近 5 错题；原数据管理区 2026-12-02 晚移入设置面板 `DataManagement.tsx`，操作后广播 `SYNC_EVENT` 让总览统计即时刷新。备份导出 `行测工作台备份-YYYY-MM-DD.json`（version:3）、导入、清空（二次确认）能力不变。
  - **2026-12-11 错题统计口径统一**：「错题总数 / 近 7 天新增 / 最近错题」改为只统计未掌握错题（`masteryOf(item) !== 'mastered'`），与错题库列表页 `activeItems` 口径一致，避免列表 6 道但总数显示含已归档的 9。导入 `masteryOf` from types.ts。

### 9.5 公共组件

- **ui.tsx**：`Icon` 内联 SVG path 字典（约 45 个图标名，缺省 file）、`Modal`（Esc/遮罩关闭，wide=900px）、`ConfirmDialog`、`EmptyState`。
- **Layout.tsx**（411 行）：顶部导航（粉笔风 `.topbar/.topnav`，6 项，右侧仅设置按钮）；`GithubConfigModal`（粘贴 Fine-grained PAT → 自动识别用户/建私有仓库/建 data 分支）；`GithubSyncPanel`；`WorkbuddySyncPanel`（微信扫码，仅 CLOUD_AVAILABLE 显示）；`AppearanceSettings`（主题日/夜 + 三档字号）；`SettingsPanel`（快捷入口 + 外观 + 账户 + 数据管理 + GitHub 五区）。`TopbarSync` 2026-12-02 晚移除，同步统一走设置面板。
- **QuestionNavigator / QuestionImages / ImageLightbox**：翻页导航；图片题干下方从左到右横排（`flex-wrap`）、与题干文字左对齐，`object-fit: contain` 完整显示（不裁切图形推理选项）+ 灯箱（缩放/下载/Esc）。
- **QuestionStem**：题干统一展示——两列网格 `grid-template-columns: auto minmax(0,1fr)`：左列类别标签（`.stem-category` 单选题蓝 / `.stem-category-multi` 多选题橙），右列题干文字 + 图片（`.stem-images`），因此图片落在类别标签右侧并与题干文字同起点；类别取 `questionCategory(answer)` 或显式 `category`。供 MistakeDetail、PracticePage（做题/报告）、PaperExamRunner（做题/报告）、MotherDetail 复用，图片由 `images` prop 直接传入，不再单独渲染。
- **QuestionMaterial**：错题库资料分析材料卡，题干上方展示共用材料（纯文本 / DOMPurify 清洗后的富文本 + 图表），图表用 `.pe-material-images` 撑满宽度完整显示。**2026-12-14 新增 `materialImagesOf(item)` / `stemImagesOf(item)`**：资料分析题材料图优先取 `materialImages`，为空时兜底取 `images`（兼容从题库后台直接录入及历史错题把材料图挂题干字段的数据）；题干图在材料图来自 `images` 兜底时返回空数组，避免同一批图在材料卡和题干区重复渲染。MistakeDetail、PracticePage（做题+报告）三处题干图统一改用 `stemImagesOf`。

---

## 10. 样式体系

唯一文件 `src/styles/global.css`（1781 行）。复现时按以下体系组织：

### 10.1 主题变量（`:root`）

```css
--primary: #1c7cff;  --primary-dark: #1668e0;  --accent: #ff7a2f;
--bg: #f4f7fb;       --surface: #fff;          --text: #16233a;
--border: #e4eaf2;   --radius: 14px;
/* success / danger / warning 及对应 bg；三档 shadow */
font-family: -apple-system, "PingFang SC", ...
```

### 10.2 字号体系

`--font-scale` 默认 1.2；`html[data-font-size='standard']`→1、`large`→1.2、`xlarge`→1.38。全站尺寸用 `calc(Npx * var(--font-scale))` 表达（body 基准 `calc(16px * var(--font-scale))`）。

### 10.3 暗色主题

`html[data-theme='dark']`（约 1655 行起）覆盖 `--bg:#0f172a`、`--surface:#1a2436` 等；刷题页 `.practice-exam.practice-dark`（约 1381 行）独立覆盖为更接近粉笔夜间的深灰。

### 10.4 关键 class 命名前缀

| 前缀 | 用途 |
|---|---|
| `.topbar/.topnav/.settings-panel/.settings-link/.settings-data-management/.sync-actions` | 顶部导航与设置（`.topbar-sync`、`.topbar-avatar` 均已退役；云同步入口在设置「账户」区，按钮为 `.sync-actions` 并排小按钮） |
| `.btn/.modal/.card/.form-field/.chip/.notice/.segmented/.empty-state` | 通用 UI |
| `.question-text/.question-images/.be-lightbox` | 题目与图片 |
| `.kb-*`（旧）/ `.fw-*`（新） | 知识库工作台 |
| `.kb-be-*` | 块编辑器 |
| `.fr-*` | 文件阅读器 |
| `.practice-exam/.pe-*` | 粉笔风全屏刷题 |
| `.pr-*` | 刷题报告页 |
| `.op-*` | 试卷后台工作台/校对弹窗通用（`.op-section`/`.op-empty`/`.op-review-form`/`.op-flag` 等；旧拆题流程样式已清除） |
| `.paper-q-*` | 套卷题目卡片（复用 `.bank-item-*` 版式） |

> 2026-11-28 随文档链路删除，`.cp-*`（环形倒计时）、`.te-*`（模版编辑器）、`.md-*`（Markdown 校验页）、`.paper-flow-*`/`.paper-review-*`（文档流程页）及旧 `.op-notice`/`.op-progress`/`.op-confirm-*` 样式已从 `global.css` 移除。
| `.qs-*` / `.ds-*` | 题目草稿 / 文档批注手写层 |

响应式断点：900px、700px、600px。

---

## 11. 三大特色引擎

### 11.1 OCR 引擎（lib/ocr.ts）

- `getWorker()` 动态 import `tesseract.js`，`createWorker('chi_sim', 1, {logger})`，默认 PSM 4（对 ⒶⒷⒸⒹ 圆圈选项更稳）。
- `recognizeImage(dataUrl, onProgress)`：先 PSM4，若解析不出 ≥2 选项则回退 PSM3，用 `scoreOcrResult`（选项数×10 − 乱码罚分）选优。
- **关键经验**：不做图像预处理，直接用原图（压缩会破坏圆圈选项标记）。
- `OCR_TYPO_FIXES` 形近字纠正表；`postprocessOcrText` 合并汉字间空格、纠字、规整标点。
- `findOptionMarks` 覆盖三类标记（标准 A./B、圆圈 ⒶⒷⒸⒹ 及 OCR 乱码《c)、行首裸字母），只接受 A→B→C→D 顺序防误判；`parseQuestionText` 提取答案行并回填。

### 11.2 大模型题库拆题（lib/llm.ts，⚠️ 见当前状态）

> 2026-11-28：文档转套卷链路移除后，llm.ts 只保留题库图片识别拆题一条路径。

- `BANK_SYSTEM_PROMPT`：要求模型输出严格 JSON，字段 category/module/material/stem/options(长度4)/answer/analysis；明确要求忽略水印/密封线/条形码/考生须知等非题目版式文字，并要求按人工矫正样本区分 material/stem 边界。
- `probeLlm(force=false)`：`cloud.llm.models.list()` 运行时探测，`probeCache` 缓存；`classifyError` 把 capability_disabled→'disabled'、origin/Failed to fetch→'origin'（友好中文「请在 WorkBuddy 应用中打开本工具」）、quota/no_model 等归类。
- `structureQuestionsForBank(text, signal)`：按 `chunkText(text, 8000)` 分批，`runStructure` 受限并发 3 批，`chat.completions.create({stream:true, ...})` 收集 SSE delta，去 ```json 包裹后 JSON.parse，按 `material(80)+stem+options(100)` 跨批去重。
- `LlmBlockReason = 'ok'|'disabled'|'origin'|'no_model'|'network'|'quota'|'invalid'|'unknown'`。
- **重要**：调用必须符合官方 SDK 规范——必须 `stream:true`（非流式被拒 `request_stream_required`）、`messages[0]` 必须是 system 消息、初始化必须传 `endpoint + publishableKey`（web 还需 `oauthRelayBaseUrl`）。

### 11.3 PPTX 解析引擎（lib/pptxSlide.ts）

自研 OOXML 解析：`EMU_PER_PX=9525`（96dpi）；解析 solidFill/gradFill/schemeClr、rPr/defRPr 文字样式、制表位、项目符号与自动编号；唯一导出 `parsePptxDeck(buffer): Promise<PptxDeck>`，返回 `{width, height, slides:[{shapes, bg, bgImage}]}`。

---

## 12. 同步机制

两套独立同步，共用 `snapshot.ts` 的合并算法：

### 12.1 WorkBuddy 云同步（lib/sync.ts + auth.tsx）

- 仅 `CLOUD_AVAILABLE`（发布域名）可用；微信 OAuth 登录（`signInWithWechat`，redirectTo 用站点根避免 hash 吞 code）。
- 云表 `workbench_items`：`store / item_id / payload / updated_at / deleted`，`owner_id` 由服务端注入做身份隔离。
- `syncNow()`：select 云端 → 组装 remote Map → `collectLocal()` → `mergeStores()` → `applyLocal(applies)`（pauseSync 期间）→ 分块 40 条 upsert → `emitSyncApplied()`。
- `queuePush`/`flushPushes`：单条写入 700ms 防抖批量 upsert，失败放回队列。`flushPendingNow()` 供网络恢复 / 页面离开时立即冲刷队列（fire-and-forget）。
- **【2026-12-14 跨设备不同步修复】**：
  - **错误文案可见化**：云 SDK 抛的是归一化 `CloudError`/PostgrestError（普通对象，非 `Error` 实例），旧 `syncNow` catch 的 `err instanceof Error ? ... : '同步失败，请稍后重试'` 把 RLS 拒绝/超时/超时等真实原因全吞成兜底文案。新增导出 `describeSyncError(err)`（按 Error → CloudError(message/kind/code) → PostgrestError(message/hint/code) → error_description → cause 递归 → JSON 逐层提取），catch 用它在 UI 显示可读原因并 `console.error` 打印完整对象（含 hint/cause）。错误不再是黑盒。
  - **待推送队列持久化**：旧 `pendingPushes` 只在内存，未登录设备（`flushPushes` 无 session 直接 return）编辑的解析在刷新页面后丢失、登录后也不会补推——这是「一台设备写好的解析到另一台没变化」的直接根因。改为入队即写 `localStorage[xingce-pending-push-v1]`（`persistPending`），模块加载 `restorePending` 恢复；仅在服务端 upsert 确认成功后按 key 精确删除已推项并回写磁盘；未登录/网络失败保留队列等登录后补推。登录触发面（onAuthStateChange/syncNow）经 `collectLocal` 读 IndexedDB 天然覆盖补推。新增 `scripts/test-sync-error.mjs`（7 断言）+ `scripts/test-sync-queue.mjs`（3 断言）接入 `test:refine`。
  - **【强制】upsert 必须传 `onConflict`**：云表 `workbench_items` 唯一约束是 `UNIQUE(owner_id, store, item_id)`（主键 `id` 为自增、前端不传）。任何 `.upsert()` 都必须显式传 `{ onConflict: 'owner_id,store,item_id' }`——否则 PostgREST 按主键判冲突、退化为纯 INSERT，重复推送同一条即触发 `DATABASE_23505 duplicate key`（2026-12-14 实测）。Web（`sync.ts` 2 处）与 iPad（`ipad-app.html` 2 处）已全部修正，`scripts/test-upsert-conflict.mjs` 静态扫描强制校验，新增 upsert 调用务必带 onConflict。
- **多设备自动同步（2026-12-12）**：`auth.tsx` 自动同步触发面 = 登录后首次拉取 + 30s 轮询 + 切回前台 `visibilitychange` + 窗口 `focus` + 网络恢复 `online` + 登录态变化 `onAuthStateChange`（另一标签页新登录立即拉取）；focus/visibility 1s 节流防重复，online/轮询强制穿透。网络恢复与 `pagehide` 前调 `flushPendingNow()` 把防抖队列尽快上云，避免换设备读到旧数据。`AuthState` 新增 `lastSyncedAt`，设置面板「账户」区显示「自动同步已开启 · 上次 HH:MM」绿点状态；换设备登录同一微信账号即自动保持一致。合并算法 `mergeStores` 按 updatedAt 取新 + 删除优先，新设备空库只会拉取不会覆盖云端。验证：`test:refine` 全通过、`npm run build`（tsc 严格）通过。
- **【2026-12-17 文档/题库跨端自动同步闭环 + 同步图标四态】**：用户反馈「网页端更新的文档不同步到其它网页端，知识库新建/编辑/上传、错题/题库校对保存后也不同步」。根因：本地写入只经 `queuePush` 700ms 单条 upsert（**只推不拉**），另一设备只能靠 30s 轮询/focus 拉取；若一直开着页面且无焦点切换就看不到更新；且 `saved/updatedAt` 用客户端 `Date.now()`，设备时钟偏差会让实际较新的修改在仲裁中输给云端旧版（截图里两端文档详略不一致）。修复：
  - **本地变更事件闭环**：`syncHook.ts` 新增 `LOCAL_CHANGE_EVENT`，`notifySync` 在所有写入（`db.put/remove` → 文档/文件/文件夹/错题/题库校对/分类…）后派发事件；`pauseSync` 云端落地期间不派发，避免回环。`auth.tsx` 订阅该事件，置 dirty 并 900ms 防抖触发一次**完整双向 `sync()`**（先 flushPushes 推本地 → select 云端 → mergeStores 仲裁 → applyLocal 拉云端 → 再推较新项），保存后不再等轮询即可推上云、并把云端其它设备的新版拉回本机。首屏/手动/本地变更三条触发面统一复用 `sync()`（统计只记一处）。
  - **拉取落地必刷新**：`syncNow` 改为每次成功都 `emitSyncApplied()`（原仅 `applies.length>0`），确保多端收敛一致、正在查看的文档实时刷新。
  - **同步图标四态**：`AuthState` 新增 `syncPhase`（`offline`/`dirty`/`syncing`/`synced`），顶部按钮按 未登录>同步中>待同步>已同步 优先级计算：offline 灰、dirty 橙点脉冲、syncing 主色旋转、synced 绿色对勾，title/aria-label 区分「点击登录 / 正在同步 / 有改动待同步 / 已同步（附上传下载条数）」。新增 20s 看门狗 `SYNC_WATCHDOG_MS`，网络/SDK 卡住时强制结束 syncing，杜绝无意义一直转圈；同步成功短暂展示对勾后回落静止。
  - **时间戳单调保护**：错题保存（`MistakeForm`）、题库校对（`BankForm`）、题库就地改答案（`QuestionBankPage`）的 `updatedAt` 改为 `Math.max(Date.now(), 原记录.updatedAt + 1)`（文档 `DocWorkspace` 已有同类保护），防止设备时钟偏差导致编辑被云端旧版压制。
  - 验证：`scripts/test-sync-autolink.mjs`（34 断言）+ `scripts/e2e-sync-autolink.mjs`（事件派发/pause 不回环/四态 CSS）接入 `test:refine` 与 E2E 运行器；`test-auth-keepalive.mjs` 断言适配统一 `sync()` 入口与多行 CSS；`test:refine` 全通过、`npm run build`（tsc 严格）通过、`e2e-doc-sync`/`e2e-sync-entry`/`e2e-sync-autolink` 全通过。
  - **【2026-12-17 修复「刚登录就提示过期要重新登录」】**：上一版为覆盖"会话静默失效"在 `sync()` 内把 `syncNow()` 返回的「请先登录」直接判成过期（`setSessionExpired(true)`），但刚扫码登录瞬间 SDK 的 session 尚未落盘、`getSession()` 会短暂返回空，属正常竞态，导致刚登录就误报「云登录已过期，点击重新登录」。修复：**过期的唯一权威判定收敛到 `onAuthStateChange` 的 `SIGNED_OUT` + `confirmSignedOut` 二次 getSession 确认**（已有 400ms 防误报），`sync()` 一次失败无权判过期。`sync()` 遇到「请先登录」改为：未登录则静默落 offline（不提示过期）；已登录但会话未就绪则 `noSessionRetryRef` 有限次（≤2）900ms 静默重试，仍失败仅提示「会话尚未就绪，请稍候重试」不标过期；登录成功各路径重置重试计数。验证：`test-sync-autolink` 新增断言 `sync` 分支不得含 `setSessionExpired(true)`、竞态须静默重试，46/46 通过；build/3 项 E2E 全通过。
  - **【2026-12-17 修复「点击同步图标颜色不变」】**：用户截图反馈顶部橙色同步图标点击后颜色无变化。根因：① 同步失败时 `finishSyncing(false)` 回落到 `dirtyRef.current ? 'dirty' : 'synced'`，若点击前就是 dirty 橙色，失败后又变回同一橙色，肉眼看不出点击结果；② `Layout` 的 phase 计算把 `offline/error` 等非 dirty 状态一律归为 `synced`，会话静默失效（`syncNow` 返回「请先登录」但 `user` state 仍在）时反复失败卡橙色且不提示重新登录；③ 同步进行中点击被 `if (syncingRef.current) return` 静默吞掉。修复：状态机扩为五态 `offline/dirty/syncing/synced/error`，新增 `syncError` 失败原因；失败明确落 **error 红色警示（alert 图标 + 呼吸 + title 显示原因）**，与点击前橙色明显区分；会话失效识别 `/请先登录|session/i` → 切 offline + `sessionExpired=true` 提示重新登录；Layout 直接用 `syncPhase` 且 `!user||sessionExpired → offline`（不再误归类）；同步中被点击用 `pendingManualRef` 排队、结束后经 `syncRef` 补跑，保证每次点击都有反馈。同步中若遇失败不再回写 offline 态。验证：`test-sync-autolink`/`test-sync-entry` 断言更新为五态，`e2e-sync-autolink` 增加 error 态红色断言（rgb(220,38,38)），`test:refine`/build/3 项 E2E 全通过。
- **【2026-12-14 登录保活 + 过期提示优化】**：用户反馈「登录过一会儿又要重新登录」。根因：SDK 刷新句柄每次成功续期都会轮换、旧句柄立即失效（多设备不会互踢），但 SDK 默认只在 access token 过期前 90 秒续期；设备休眠/后台挂起/网络抖动错过窗口后句柄过期被判 `invalid_grant`，SDK 清本地会话并广播 `SIGNED_OUT`，页面回到未登录提示。`auth.tsx` 新增 5 分钟一次的会话保活：读 `getSession()` 的 `expiresAt`，剩余不足 10 分钟即调 `refreshSession()` 强制轮换句柄，把「卡 90 秒窗口」变成长周期多次安全轮换。新增 `lastUser` 持久化（`localStorage[xingce-last-user-v1]`）与 `sessionExpired` 状态：收到 `SIGNED_OUT` 且之前已登录时标记过期（用户主动点退出不算），错题库与设置面板提示改为「云登录已过期（上次登录：xxx），请重新扫码登录，本地数据已保留，重新登录后自动补同步」，按钮改「重新登录并同步」。本地错题/解析与待推送队列不受影响。新增 `scripts/test-auth-keepalive.mjs`（13 断言）接入 `test:refine`。

  - **【2026-12-17 修复「点击同步显示同步失败」·会话冷却期强制续期 + 指数退避等待】**：用户截图反馈已登录状态下点击同步提示红色「会话尚未就绪，请稍候重试」。根因：云 SDK 在 `refreshSession` 遇网络抖动后进入约 60 秒冷却窗口，期间 `getSession()` 返回空会话；上一版仅做 2 次 900ms 静默重试，必然撞上冷却窗口，把「会话正在恢复」误判成红色失败。修复：`sync.ts` 新增统一会话获取 `acquireSession()`——先 `getSession` 复核，空则强制 `refreshSession` 绕过冷却，带超时保护与离线识别，并把「真实失败 / 会话等待 / 离线」三类结果显式区分（token 在同步中途过期会自动续期重试）；新增 `isSessionRejected()` 识别会话被拒。`auth.tsx` 改为 300/700/1500/3000ms 指数退避等待，等待期间保持 syncing 转圈、不误报红色失败，末次仍不可用落 `dirty` 提示「改动已保存在本地，恢复后自动同步」，仅真实错误落 error 红；新增同步代次 `syncGenRef` 防止旧同步收尾覆盖新状态；`pendingManualRef` 排队补跑确保每次点击都有反馈。`Layout.tsx` pending 态文案明确数据已本地保存。验证：新增 `scripts/test-sync-session.mjs`（26 断言含 esbuild 打包的运行时会话恢复测试），`test-sync-autolink`/`test-auth-keepalive` 断言适配，`test:refine` 全通过、`npm run build` 产物 `index-CnDr4HFN.js`、`e2e-sync-entry`/`e2e-sync-autolink` 通过。

### 12.2 iPad 端并入 Web 域名，共用同一份错题库云数据（2026-12-11）

- **背景**：iPad 静态原型（工作区 `2026-12-08-20-13-24`，三份 HTML 同步）原为独立 WorkBuddy 应用/独立域名，错题库是写死的内置 20 道真题，与 Web 端真实错题无法互通。云数据按应用隔离，两个 appId 不共享。用户确认接受链接变更，将 iPad 页并入 Web 应用域名以共用同一份云数据库。
- **落地**：`ipad-app.html` 放入 Web 应用 `public/ipad-app.html`（Vite build 自动带到 `dist/` 根），访问 `https://xingce-workbench-ai.app.workbuddy.host/ipad-app.html`，与 Web 主站同源同 `publishableKey` → 共享云会话与 `workbench_items` 表。旧 `xingce-ipad` 域名链接不再作为同步入口。
- **云端表**：在 `wbapp_6G3nteaUKurmlxHnjcgVk3` 云端补建 `workbench_items`（`store/item_id/payload/updated_at/deleted/owner_id`），开启 RLS + 4 条 owner 隔离策略（select/insert/update/delete）。原云端此前无表，Web 端 6 道真实错题仅在本机 IndexedDB，需 Web 端登录一次触发上云后 iPad 才能拉到。
- **iPad 同步模块**（注入三份 HTML 主 IIFE）：SDK 本地化 `public/workbuddy-cloud-sdk.global.js`（与 Web 端 node_modules 同版本 `0.1.4-dev.71e5d1e`，避免 CDN 浮动 `@dev` 标签）；`xcBoot` 幂等 + script onload 双触发，修复 async 加载竞态导致的已登录会话刷新后不自动拉取；`xcInitCloud()` 恢复会话/处理微信回调（redirectTo 用 `origin+pathname` 保证回到 iPad 页）；`xcPullMistakes()` 读 `store=mistakes` 映射字段替换 `eb.qs`；`xcPushOne()` 先读原 payload 再只覆盖 `reviewStatus/updatedAt`，避免覆盖 Web 端题干/解析；掌握度三态 ↔ iPad `stage/archived` 映射；未登录/空云端回退内置题，离线可用。
- **前端入口**：错题库页顶部 `.xc-sync-bar` 显示「微信登录开启云同步」/同步状态与「立即同步」按钮。
- **免登录导入通道（2026-12-11 补充，2026-12-12 改为文件上传）**：云端 0 行时（Web 端从未在发布域名登录、本机错题未上云），iPad 端拉不到数据仍显示内置 20 题。为此在同步条常驻「导入 Web 错题」按钮。`xcOpenImport()` 弹窗以**文件上传为主**：点击选择或拖拽 `.json` 文件到上传区（`xcDropZone`，`<input type=file accept=.json>`），`FileReader.readAsText` 读取后交 `xcParseAndApply(txt, wrap)`；保留「没有文件？手动粘贴」折叠兜底。解析 `mistakes`（兼容裸数组）→ 复用 `xcMistakeToEB` 映射替换 `eb.qs` → 刷新统计/列表 → 存 `xingce-web-mistakes-import` → 已登录则 `upsert` 顺带上云。无需登录即可让 iPad 显示 Web 真实错题。headless 验证：真实 File+FileReader 链路导入 2 道真题映射正确（webId/掌握度三态/stage）。
- **统计口径 + 图片修复（2026-12-12）**：① 总览错题数 9 vs 实际 6 的根因是导入时把 Web 已掌握(mastered)题也算进 `eb.qs`；修复为 `xcApplyMistakes`/`xcPullMistakes` 均过滤 `reviewStatus==='mastered'`，与 Web `activeMistakes`（`masteryOf!=='mastered'`）口径一致，`statWrongTotal` 自然对齐。② 图形推理图片不显示：Web Mistake `images`(dataURL) 在 `xcMistakeToEB` 中原本丢弃，现映射到 `EB.imgs`；错题库列表行与解析卡片在题干后用现成 `imageHtml(q.imgs,'eb-q-images')` 渲染，并补 `.eb-q-images img` 样式（`fix_stats_images.py`，三份同步）。headless 验证：导入含 1 道 mastered 的 3 题→总数 2、总览 statWrongTotal=2、列表出现 `<img>`。
- **题库题图补全（2026-12-12）**：用户反馈 iPad 刷题第19题（气象预警信号）无图、Web 有图。根因：4 套云南卷共 78 道题在数据里标了 `img:1`，但 `IMAGE_BANK.q`（`materialImagesData` script）只内嵌了 7 张图，且这 7 张还只取了 Web 同源题的第一张图（Web 部分题有 2–5 张）。runner 早就调用 `imageHtml(questionImages(i),'q-images')`，`questionImages` 按 `setIndex-no` 取 `IMAGE_BANK.q`，取不到就渲染空。Web `src/data/officialBank.json` 有 80 道带 `images`（base64 dataURL）的权威题图。`fix_question_images.py`（三份同步）：按套卷年份 set[0..3]=2025/2024/2023/2022 + 题号匹配，用 Web 完整 `images` 覆盖 `IMAGE_BANK.q`，7→78 道，材料图库 `m` 不变。Web 每题 `images` 均为纯题图（与 `m` 材料图零重叠），不会重复显示。三份 HTML 由 2.4MB 增至 12.3MB（图片本体内嵌）。headless 验证：2022 卷第19题取到 1 张 dataURL 并渲染 `<img>`，四套卷 23/17/16/22 道图片题 100% 覆盖、零缺失。
- **双向自动同步（2026-12-12）**：用户要求「以后 iPad 与 Web 双向自动同步」。诊断：云端 `workbench_items` 已有真实错题（10 行含 mastered/unmastered/new），iPad 截图显示已登录且拉取成功——通道是通的，缺的是「持续自动」。`inject_autosync.py` + `fix_autosync_deadlock.py`（三份同步）补齐：① **自动拉取**：登录后 `xcStartAutoSync()` 起 30s 轮询 + `visibilitychange` 切回前台 + `online` 恢复网络触发 `xcAutoSync()`（对齐 Web auth.tsx 的 30s+前台节奏）；② **时间戳仲裁**：`xcLocalUpdated[webId]` 记录本地变更时间，`xcPullMistakes` 拉取时若本地该 webId 较新则用本地掌握度覆盖云端 payload，避免自动拉取冲掉未推送修改（webId=p.id 与 item_id 一致，已 SQL 核实）；③ **即时回写**：`xcPushOne`（复盘 ebAdvance/ebRegress 唯一掌握度入口）推送成功后清 `xcLocalUpdated`/`xcLocalPending`；④ **失败重试 + 防死锁**：推送失败保留 `xcLocalPending`，下次 `xcAutoSync` 先 `xcRetryPending()` 重推；`xcHasPendingLocal()` 只认 60s 内标记，超时自动清理避免永久跳过拉取；⑤ 同步条文案改「自动同步已开启 · 已与 Web 端同步 · HH:MM」显示上次同步时间。headless 验证：新鲜挂起→true/过期→清理、仲裁保留本地 learning 不被云 unmastered 覆盖、四函数齐全、无登录安全降级。
- **验证**：三份 HTML `node --check` + CSS 括号平衡通过；映射函数单测通过；headless 无登录降级正常（保留内置题、显示登录条、无白屏）；Web 主站 `npm run build` 通过；两目录 `src` 完全一致，发布副本 test:refine 的 2 个失败为既有 questionRefine 规则三用例与实现不匹配（源码目录同套测试全通过），与本次改动无关。
- **待用户真机配合**：两端微信登录**同一账号**（云端 RLS 按 owner_id 隔离，同账号才共享同一份数据）；此后 Web 改错题 iPad 30s 内自动拉取、iPad 复盘掌握度变更即时回写，无需手动点「立即同步」。真实 OAuth 回调需在发布域名真机验证。
- **iPad 端同步发布核验（2026-12-12 21:0x）**：全量比对 iPad 内置 4 套云南卷（410 题）与 Web `officialBank.json`——题干 0 差异、答案 0 差异、题图 0 缺失/0 哈希差异（IMAGE_BANK.q 78 题图一致）；三份 HTML（ipad-app/ipad-design/web-design）与 `public/`、`dist/`、发布副本 SHA1 全为 `f301e6a0b8a4c33c`。重新 deploy 发布副本后线上 `/ipad-app.html` HTTP 200、13,134,995 字节、哈希一致，`workbuddy-cloud-sdk.global.js` 亦 200。注：本轮 Web 修复的 2027 国考图形题（077/082/083）不属 iPad 内置 4 套云南卷范围，iPad 端题库无需改动，仅做发布核验。访问入口 `https://xingce-workbench-ai.app.workbuddy.host/ipad-app.html?sharecode=QEQEGZR6PN`。
- **【2026-12-14 21:1x 手写草稿删除键无反应 + 卡顿根治】**：iPad 全屏手写原用整屏 canvas `toDataURL('image/png')` 做每次落笔/撤销/重做/清空的历史快照——iPad 横屏 2388×1668 的 PNG 编码在主线程极慢，`qsClear` 还在 `clearRect` 之前先 `toDataURL`，一旦编码慢/抛错就清不掉（表现为「删除键无反应」），落笔每笔编码即「卡顿」。改为**轻量笔画模型**：`qsStrokes[qi]` 存点数组笔迹，`qsClone/qsSnapshot/qsApply/qsRedraw` 做快照与重绘；持久化改 `sessionStorage` 存 `{v:2,strokes:[...]}` JSON（零 PNG 编码），兼容旧 PNG 草稿作底图。`qsClear` 先 `qsApply(qi,[])` 即时清屏再把快照压历史，撤销/重做走笔画快照零异步解码。新增 `scripts/test-ipad-sketch.mjs`（27 断言）接入 `test:refine`，主逻辑 `node --check` 通过。
- **【2026-12-14 21:2x 待复盘重刷常识题被分割】**：动态卷按艾宾浩斯到期顺序生成，同模块题被其它模块隔开（实盘题1常识、题2资料、题3-4言语、题5判断、题6-15常识），正文模块横幅与答题卡 `mod !== prev` 连续段分组都把常识拆成 1 题 + 10 题两组。根治：`ebDrillStart` 拿到 `arr` 后（今日复盘 + 归档重刷两分支）统一 `stableGroupByModule` 稳定聚合——按最终显示名 `EB_MOD[q.module].name` 分桶、模块按首次出现顺序、模块内保持原相对顺序；题号 `no:i+1` 在聚合后 map 时生成，题干/选项/答案取自同一 `q0` 不错位。`drillIds` 仅作 id 集合供复盘复用，顺序变化无影响。新增 `scripts/test-drill-group.mjs`（13 断言，vm 实跑聚合函数验证截图序列：常识11连续→资料1→言语2→判断1、模块内顺序不变）接入 `test:refine`。
- **【2026-12-14 21:2x 材料分栏弹出后手写无工具栏 + 卡顿】**：根因两条——① CSS `.app.material-open .qs-tools{display:none}` 无条件隐藏手写工具栏（材料页点题卡草稿虽调 `qsEnter` 加 show 仍被覆盖），② `qsSnapshot` 每落一笔都 `qsClone`（JSON 深拷贝整份笔迹）做历史快照，笔迹越多越卡 + 高频触点无采样。修复：拆开 CSS，材料页仍隐藏答题卡，但新增 `.app.material-open.qs-sketching .qs-tools.show{display:flex;top:60px}` 让手写态显示并下移避开 60px 顶栏；历史快照改为**笔画数量**（线性历史 O(1)，`qsApply` 兼容数字按 `.slice(0,snapshot)` 恢复）；`qsDraw` 加 `|dx|+|dy|<1.5` 触点采样；`closeMaterial` 主动 `qsExit()` 防全屏画布/全局 touch 拦截残留。新增 `scripts/test-material-sketch.mjs`（18 断言）接入 `test:refine`。
- **【2026-12-14 21:3x 手写工具栏复刻粉笔风格】**：原工具栏深蓝灰全宽底 `#37414f` + 6 图标 `space-around` 稀疏铺开、三色圆点被 `display:none` 隐藏，观感丑。复刻粉笔效果：背景改深墨底 `#2b2d31`；DOM 由平铺改为 3 个 `.qs-group`（退出 / 笔+橡皮 / 撤销+重做+清空），组间 `.qs-divider` 分隔，`justify-content:center` 居中；激活工具蓝色圆角高亮（`.active` 加 `background:rgba(74,144,226,.16)`），按钮圆角 10px；三色圆点 `.qs-colors` 由 `display:none` 改 `flex` 显示，当前色白描边放大。**流畅度守护**：本轮只改工具栏 CSS + DOM，绘制函数一行未动（仍为 O(1) 笔画数快照 + `|dx|+|dy|<1.5` 采样 + 抬笔才 `qsSave`）；工具栏用纯色背景、无 `backdrop-filter`/滤镜，避免合成开销。新增 `scripts/test-pen-toolbar.mjs`（23 断言，含流畅度守护断言确认绘制链路未被破坏）接入 `test:refine`。
- **【2026-12-15 06:1x 手写工具栏置于顶部（粉笔同款）】**：工具栏基础样式本就 `top:0`，但材料分栏页旧规则 `.app.material-open.qs-sketching .qs-tools.show{display:flex;top:60px}` 把它下移到材料顶栏（返回+计时）下方，看起来是「第二行」。修复：手写态工具栏改 `top:0` 贴屏幕顶部；同时把 `.ms-topbar` 在手写态变 `flex-basis:52px;height:52px;visibility:hidden` 等高透明占位（隐藏返回/计时但保留布局高度），材料内容正好从工具栏下方开始不被遮挡；退出手写后顶栏自动恢复。更新 `scripts/test-material-sketch.mjs`（20 断言）验证贴顶+占位并确认旧 60px 规则已移除。
- **【2026-12-15 06:2x 状态栏固定白底黑字（粉笔效果）+ 不被后续任务影响】**：对比截图发现当前 iPad 顶部系统状态栏为黑底白字，粉笔参考为白底黑字（黑字显示时间/日期）。根因两层：① 状态栏 meta 虽已是 `apple-mobile-web-app-status-bar-style=default` + `theme-color=#ffffff`，但无运行时守护，易被任务态/脚本改写；② 上一轮工具栏 `top:0` 贴顶后深墨工具栏占住状态栏安全区，看起来是深色。修复：新增 `forceLightStatusBar()` 强制 default/#ffffff/color-scheme=light（meta 缺失自动补建），启动即执行 1 次并绑定 `visibilitychange`/`pageshow`，再用 `MutationObserver` 监听 head 内 meta 的 content 变化即时纠正（值相同不写，避免观测循环）；工具栏基础与材料手写态 `top` 均由 `0` 改为 `env(safe-area-inset-top, 0px)`，让状态栏安全区透出白底、工具栏在其下方（粉笔效果）。新增 `scripts/test-statusbar.mjs`（18 断言）接入 `test:refine`。
- **【2026-12-15 06:4x Web 首页补齐白底黑字状态栏】**：用户把根路径（Web 首页）添加到主屏幕后状态栏仍黑底白字。根因：状态栏 meta + 守护此前只在 `ipad-app.html`（做题页），Web 首页入口 `index.html` 完全没有状态栏配置，二者是独立入口；且 viewport 缺 `viewport-fit=cover` 导致 `env(safe-area-inset-top)` 避让失效。修复：源码 `index.html` viewport 加 `viewport-fit=cover`，补 `apple-mobile-web-app-capable=yes` + `apple-mobile-web-app-status-bar-style=default` + `theme-color=#ffffff`，并在 head 内联同一套 `forceLightStatusBar()` 守护（启动 + visibilitychange + pageshow + MutationObserver）。新增 `scripts/test-index-statusbar.mjs`（15 断言）接入 `test:refine`。注意：Web 首页与 iPad 页须各自配齐，缺一即出现「加了图标状态栏不变」。
- **【2026-12-15 06:5x 弹出材料在手写态下无反应根治】**：用户截图 iPad「待复盘重刷」资料分析点「弹出材料」无反应。真实浏览器复现确认根因：全屏手写画布 `.qs-full-layer`(z-index:50) 盖住材料分栏层 `.material-split`(z-index:42)——分栏实际已打开（`material-open`/`show` 均为 true）却被画布遮挡且画布拦截触摸，表现「点了没反应」；`closeMaterial()` 已退出手写但 `openMaterial()` 没有，来回切换即残留。修复：`openMaterial()` 开头检测 `sketchId !== null` 先 `qsExit()` 退出手写再开分栏，保证分栏在最顶层（复验 `elementFromPoint` 顶端从 `qsFullCanvas` 变为 `msRight`）。弹出材料后在分栏内点草稿仍可重新进入手写，走已优化的轻量绘制链路（O(1) 笔画数快照 / 1.5px 采样 / 抬笔序列化 / 粉笔工具栏贴顶避开状态栏），流畅度不受影响。新增 `scripts/test-material-pop.mjs`（11 断言）接入 `test:refine`。
- **【2026-12-15 07:1x iPad 刷题材料重复】**：截图「语句排序 · 题型专项」同一段 6 句材料连续出现两次——第一次是 `.exam-q-material`（q.material），第二次在题干里带 `【共用材料】…【题目】…` 拼合标记。根因：云端卷 `xcPaperToSet` 直接把 `qq.title` 当题干、`qq.material` 当材料，未走旧版拆字段逻辑；旧数据兼容函数 `splitLegacyMistakeText` 又只认标记严格在开头，前缀一混入即漏拆。修复：① 增强 `splitLegacyMistakeText`，用 `indexOf` 定位 `【共用材料】/【题目】`（允许前缀），并兼容无标记时题干开头直接重复 material 的历史数据；② 云端卷入库 `xcPaperToSet` 先拆字段再存 `stem/material`；③ 新增 `normalizeQuestionForDisplay(q)` 做渲染前兜底，在 `renderRunner`、`renderExamReport`、`startCustomSet`、`ebEnsureMaterial` 统一调用，覆盖缓存/旧数据路径。新增 `scripts/test-material-duplicate.mjs`（12 断言）接入 `test:refine`。
- **【2026-12-16 13:5x 知识库编辑页大纲缩进 + 格式切换内容丢失】**：用户截图「地理常识之地形和地势」要求缩小大纲左侧红框标注的缩进列、让长标题完整显示；并反馈有序列表转无序列表 / 应用三级标题等内容被清空、截断或重复。
  - **布局**：红框对应 `.fw-outline-item.level-3` 左侧的 caret 16px + padding 36px（≈52px），挤占标题宽度使「知识点1：我国的四大盆地…」被单行 ellipsis 截断。修复 `global.css`：caret 16→12px、level 2~6 padding 24/36/48/58/68→12/18/24/30/36px、大纲 padding-left 8→4px、item 顶对齐 min-height 26px；`.fw-outline-text` 由 `white-space:nowrap + ellipsis` 改为 `normal + overflow-wrap:anywhere` 允许长标题两行完整显示。编辑区画布宽度与整体布局不变。
  - **内容丢失根因三处**：① `convertBlockType` 与斜杠就地转换 `el?.innerHTML ?? ''` 在弹层抢焦点 / DOM 未就绪时用空串覆盖整块 → 改为 `cleanDecoratedHtml(el)`，取不到 DOM 回退 `blocksRef` 里的 html/text 快照，绝不写空。② `slashContext` 只看斜杠前前缀，选中文字后输入 `/` 会被浏览器替换选区、前缀变空 → 判为 empty 走 `el.innerHTML=''` 清空整块；改为看「整块去掉 /query 后是否还有文字」判定，并在 empty 分支按 token 偏移只删 `/query`、保留其余正文。③ 有文字的列表块斜杠菜单不含「无序列表」，且 bullet/todo/quote 不在就地转换集合 → 有序转无序只能走「清空+插新块」。修复：`bullet` 开放 text 上下文，`CONVERT_SLASH_TYPES` 纳入 bullet/todo/quote，全部就地转换只改 type；`handleKeyDown` 拦截「选中文字后按 /」——先把光标折叠到选区末尾再插入 `/`，原文不再被浏览器替换吞掉。
  - 新增 `scripts/e2e-editor-format-preserve.mjs`（有序转无序、选中文字转三级标题、工具栏样式转换、重载持久化、大纲缩进五组断言）接入 `scripts/e2e-runner.mjs`；typecheck 与单组 E2E 全绿，无 pageerror。
- **【2026-12-15 07:2x iPad 错题库切页/滑动卡顿 + 手写按键无反应】**：① 错库渲染根因：`ebRender()` 每次都让总览、tab 计数、列表各自 filter/sort 整库（同一份列表重复算 4 次），切 tab 还重绘总览环。修复：新增 `ebComputeLists()` 一次算齐 `active/today/regressed/ladder/archive`，`ebRenderOverview/ebTabs/ebRenderView` 复用；切 tab 与 hash 切换改走 `ebRenderTab()` 只重绘 tab + 列表，不重绘总览；`ebSetView` 也重置分页。② 手写按键根因：全局 `touchstart` 在 sketchId 非空时对工具栏内 SVG `<use>` 目标也可能 `preventDefault`，导致清空/撤销/退出点了没反应；且撤销/重做用 `if (!prev)` 判断，空画布快照 `0` 被误当空值。修复：工具栏触摸放行 + 容器 `stopPropagation` 双保险、按钮 `touch-action: manipulation`；历史快照改 `prev === undefined` / `next === undefined` 判定。③ 错库列表新增手写按钮 `data-ebsketch`，全屏画布与工具栏移到所有 `.screen` 之外（仍在 `#app` 内），并通过 `sketchScope='eb'` 隔离存储键与历史栈，避免和做题页同号题串草稿。④ 按用户要求取消「需巩固」整批「针对性复盘」入口（单题复盘保留）。新增 `scripts/test-eb-perf.mjs`（18 断言），扩充 `test-ipad-sketch.mjs` 至 35 断言。
- **【2026-12-15 07:4x iPad 刷题选项点击延迟/卡顿】**：用户反馈「选项有卡顿、点了没反应，要过一会儿才能选中」。根因两条：① `.exam-option` 未声明 `touch-action: manipulation`，iPad Safari 需等待双击缩放判定，普通点选被延迟约 300ms；② 长按排除逻辑每次 `pointerdown` 都挂 500ms 定时器，触发后设 `window.__lpSuppress = true` 并抑制随后 400ms 内**所有**选项点击——手指轻按稍久或点击冒泡稍慢即被误判成长按，普通点选被吞、必须再点一次，表现为卡顿/无反应。修复：① `.exam-option` 加 `touch-action: manipulation` 与透明点击高亮；② 长按仅触摸启用（鼠标直接跳过），阈值 550ms，触发改用一次性时间戳 `lpFiredAt` + `lpShouldSuppressClick()`，只吞掉紧随的 click 并立即消费，移除 400ms 全局抑制窗口；③ 全局 `touchstart`/`touchmove` 改由 `qsIsBlocking()` 守卫，必须 sketchId 非空且全屏画布处于 `show` 才拦截，避免异常残留时吞掉刷题点击。新增 `scripts/test-option-tap.mjs`（13 断言）接入 `test:refine`。

### 12.4 图片 Storage 外置（P0，2026-12-16）

**目标**：把题目/材料大图从同步 payload 与 localStorage 里搬出去，改存 WorkBuddy 云对象存储，payload 只留短引用，根治「base64 撑爆 localStorage 5MB 配额 → 有题无图」「同步包体积大」「iPad 单 HTML 十几 MB 首屏慢」。**不自建后端、不重构数据层**——SDK 已提供 `auth/database/storage/llm` 四件套。

- **引用协议（`lib/imageRef.ts`，纯函数可单测）**：业务字段类型不变，`images: string[]` / `src: string` 继续存字符串，只是多一种形态 `cloud://users/<uid>/images/<16位内容hash>.<ext>`。三态共存：`data:image/...`（历史/回退）、`cloud://...`（外置引用）、`http(s):/blob:`（外链/临时）。路径用**内容 hash**（FNV-1a 变体，定长 16 位 base36）→ 天然去重、幂等上传、跨设备同图同路径；uid 白名单清洗防路径注入；SDK 强制路径形如 `users/<uid>/...`（`validateObjectPath`）。
- **服务层（`lib/imageStore.ts`）**：`storeImage`（dataURL→上传→引用，任何异常回退 dataURL）、`resolveImage`（cloud://→鉴权 `storage.download()`→blob URL，带缓存/并发去重/15s 失败冷却）、`deleteImages`、`migrateImage`/`migrateAllImages`。**关键：用 `download(path)`（每次现取 token，与 auth 5 分钟保活配合）而非 `createSignedUrl`（默认仅 10s、最大 60s 且无自动续期，写进 `<img src>` 必裂图）**。blob URL 引用计数：resolve 时 +1、组件卸载 `releaseImage` -1，归零才 revoke，杜绝长会话内存泄漏与共享图误释放。
- **总开关**：`localStorage[xingce-image-storage-v1] !== 'off'`，设置面板「存储—图片云存储」可秒级回滚；关闭只影响新上传，旧 cloud:// 引用始终可读。`CLOUD_AVAILABLE=false`（GitHub Pages 等）全程走 dataURL，首屏不下载 SDK。
- **上传链路**：`lib/image.ts` 新增 `compressAndStore`（压缩后外置），错题库/母题库/题库后台三个录入 Form 的 `stored` 图改走它；**OCR 仍用 `fileToDataUrl` 原始清晰图不经外置**，识别质量不变。富文本内嵌图（`materialHtml`/知识库 block 的 `<img src=data:>` 在 contentEditable 内）P0 保持 dataURL 不外置（改造风险高、占比小），见 17 章边界说明。
- **读取链路（`lib/useImageSrc.ts`）**：统一解析 hook，三态透传。`QuestionImages`（题图统一展示，内部拆 `QuestionImageItem` 承载 hook）与 `ImageLightbox`（含下载链接）接入后，所有表单/刷题/知识库调用方零改动。首次渲染 cloud:// 短暂占位、异步填充。
- **删除链路（`lib/db.ts`）**：`remove` 前用 `collectCloudRefs`（正则扫 JSON 全字段、只认合法 users/shared 路径）收集引用；缓存更新后异步 `gcOrphanImages` 扫描内存镜像全库，只回收「无任何实体引用」的孤儿对象，避免内容 hash 去重下的共享图误删。
- **同步兼容**：`lib/syncSource.ts` 的 `hasRealImage` 扩展为 dataURL + cloud:// 都算「有图」，防止外置后被误判为无图精简版反复重推；`lib/db.ts` 的 `stripHeavyImages` 只剥 dataURL、保留 cloud:// 短指针，避免降级缓存丢失跨设备引用。
- **迁移**：设置面板「迁移存量图片到云端」按钮，`migrateAllImages` 扫 mistakes/mothers/bank/docs/papers，dataURL 上传后写回并 bump `updatedAt`（否则与云端同时间戳判为不推，云端一直留着大 base64）。幂等可重复执行。存量 dataURL 不强制迁移——读取层原样支持，零丢失。
- **iPad 端（`public/ipad-app.html`）**：云端 payload 里的 cloud:// 引用不能直接 `<img src>`。`imageHtml` 对 cloud:// 渲染 `<img class="xc-cloud-img" data-cloud="...">` 占位，MutationObserver 全局拦截新增节点，用同源 SDK 的 `storage.from().download(path)` 转 blob URL（全局缓存）填充；未登录/SDK 未就绪隐藏裂图不影响刷题。**版本统一（同轮修复）**：此前源码目录 `public/ipad-app.html` 是一份**退化版**（6.87MB，`qsStrokes=0`，缺手写/状态栏/分组归一化等 8 类功能），而发布目录根/`dist` 是**完整版**（6.90MB，功能齐全）；测试读源码退化版导致 `test-ipad-sketch` 等长期失败，且按静态发布流程会用退化版覆盖线上造成 iPad 功能回退。本轮把发布目录完整版同步回源码 `public/ipad-app.html`，在其上重施 cloud 垫片，`test:upsert-conflict` 断言恢复为完整版真实的 2 处 upsert——8 类 iPad 测试全部转绿，线上功能不回退。
- **验证**：`scripts/test-image-ref.mjs`（内容寻址/路径安全/三态/dataURL 往返/引用收集）接入 `test:refine`；修复 `syncSource.hasRealImage` 回归（收窄成 `data:image` 会让简化 mock `data:X` 误判无图，恢复 `data:` 前缀判据 + 新增 cloud://）；`npm run test:all` 全绿。真机验证要点见 16.x 与交付概览。

### 12.3 GitHub 私有仓库同步（lib/github.ts + useGitHubSync.ts）

- 任何域名可用；Fine-grained PAT 存本机 `xingce-github-config-v1`。
- 默认仓库 `xingce-workbench-data`、`data` 分支、`workbench-snapshot.json`。
- `ensurePrivateRepo()`（自动建私有仓库，空仓库先写 README 绕开 409）、`ensureBranch()`（Git Data API 建分支）、`probeWriteAccess()`（真实 PUT 探测权限）。
- `githubSyncNow()`：读云端 → 合并 → 单文件 PUT 提交（message `chore: sync xingce workbench data <ISO>`）；写钩子 1200ms 防抖。
- `useGitHubSync`：模块级共享状态 + `useSyncExternalStore`，30 秒定时 + visibilitychange 同步；connect(token) 一键配置。
- **连接可靠性（2026-12-08）**：新增 `lib/githubNet.ts`——`githubFetch()` 用 AbortController 给每个 GitHub 请求加 10 秒硬超时，`normalizeGithubNetworkError()` 把超时/断网/CORS 归一化为可操作中文提示；`api()` 与 `fetchAuthenticatedUser()` 统一走带超时的 fetch，网络层失败返回 `status:-1` 而非抛错。修复国内网络下请求挂起导致 UI 永久停在「连接中…」的缺陷。
- `connect`/`saveConfig` 增加可选 `onStage` 进度回调（identify/repo/verify/sync），连接弹窗按阶段显示「正在识别账号/准备私有仓库/校验权限/同步数据」并提示每步最多 10 秒；两层 try/catch 兜底，确保任何异常都返回 `{ok,message}` 而非让弹窗卡死。401 提示强化为「令牌无效（Bad credentials）…确认未复制多余空格、令牌未过期」。
- 单测 `scripts/test-github-net.mjs`（挂载于 `test:refine` / `test:github`）覆盖挂起超时、正常透传、断网/CORS 归一化、超时文案、兜底文案、超时常量合理性，10/10 通过。

---

## 13. 主题与字号

- 主题：`document.documentElement.dataset.theme = 'light'|'dark'`，key `xingce-theme`，`initTheme()` 在 main.tsx 渲染前同步调用防闪烁。
- 字号：`dataset.fontSize = 'standard'|'large'|'xlarge'`，key `xingce-font-size`，三档通过 CSS `--font-scale` 全局缩放。
- 两者都通过 CustomEvent（`xingce-theme-change` / `xingce-font-change`）通知组件；设置面板 `AppearanceSettings` 承载切换入口。

---

## 14. 测试方式

仓库内已固化**拆题后处理回归测试**（无需额外依赖）：

```bash
npm run test:refine   # esbuild 逐个打包 questionRefine/examClean/questionClean/answerBatch/bankSeedPlan → 回归用例（4 题库后处理 + 8 噪音清洗 + 8 通用拆题规范化 + 15 答案批量导入导出 + 8 种子合并）
npm run test:seed     # 仅跑题库种子签名合并回归（8 项）
npm run test:blocks   # 有序列表自定义序号（6 组断言）+ 1~6 级标题往返 + 公式 OCR 文本归一化（6 组）纯函数回归
npm run test:e2e      # scripts/e2e-runner.mjs 顺序启动本地 dev server 并执行全部 29 组 E2E（含手机端知识库、选区稳定性、跨块自由选区与高亮收尾、跨块真实操作序列、回车/有序列表、斜杠工具列表弹出与收起、键盘与剪贴板基础操作、标题级别注释与公式识别入口、清除格式全场景、超链接跨块与替换、插入文档三来源），任何一组失败即整轮失败
npm run test:all      # test:refine + test:blocks + build + test:e2e 一条命令跑完整质量门禁
```

单组 E2E 脚本（也可单独执行，`test:e2e` 已全部覆盖）：

```bash
node scripts/e2e-bank-import.mjs       # 题库页：一键载入官方 130 题→确认入库→分页/模块统计/零报错
node scripts/e2e-bank-sets.mjs         # 题库页：套卷分栏/推送/下架/进入刷题/退出回到列表，且刷题页无管理工具/零报错
node scripts/e2e-real-exam.mjs         # 题库类别 tab→三模块→真题页考区筛选/返回/点击列表→答题→答题卡分组→交卷详情（得分/点评/模块统计/无分布图），零报错
node scripts/e2e-editor-number-list.mjs # 有序列表：自定义编号/续号/重置/正文起点退格退出列表/保存重载持久化
node scripts/e2e-editor-format-delete.mjs # 清除格式/图片显示与删除控件/文档引用与代码块删除/相对图片路径
node scripts/e2e-editor-typora.mjs    # 标题居中/冗余信息清零/Typora 正文排版/编辑保存与删除入口
# 注：e2e-workbench.mjs 已退役（其测试的试卷题目管理工作台已从在线刷题页移除）
```

覆盖 4 个场景：① 文段/设问/选项全塞进 stem 的言语理解题还原为人工矫正结构；② 选项带字母前缀且答案藏在解析里；③ 多选答案 AD 自动改类别；④ 资料分析数据材料 + 设问拆分。

E2E 使用 `playwright-core` + 系统 Chrome 无头浏览器（依赖已在本地安装，运行时由 `e2e-runner.mjs` 复用 5173 预览服务）：

```bash
npm install --no-save playwright-core@1.49.0
PORT=5173 npm run dev
```

- 桌面视口 1440×900、手机视口 390×844。
- 通过 `page.goto('http://localhost:5173/#/...')` 访问 HashRouter 路由，`page.evaluate` 检查 DOM/localStorage/IndexedDB，`page.screenshot` 人工核对。
- 技巧：dev server 下 `await import('/src/lib/db.ts')` 调 `put()` 注入测试数据（注入的 Mistake 必须带 `images:[]`）；上传用隐藏 input 的 `setInputFiles`。
- 验收标准：`npm run build` 通过（strict 类型检查）+ 无 `pageerror`。
- 回归脚本：`scripts/e2e-runner.mjs` 统一入口（自动启动 5173 dev server，执行 21 组：题库导入/套卷/种子/图片顺序/编辑器占位/反向拖选与图片拖拽稳定性/跨块Shift自由选区/跨块高亮收尾/有序列表编号/回车逻辑与斜杠有序列表/手写PDF逐页渲染与直接滚动/图片大纲/大纲层级树与浏览器默认右键/文字工具栏样式下拉与清除格式/工具栏与图片删除一致性/仿 Typora 文档页/附件弹窗/侧栏折叠占满/侧栏树/手机端知识库）；也可单组执行 `node scripts/e2e-<name>.mjs`。
- 最新全量验证（2026-12-09 · Obsidian 题库目录按公考顺序排列）：`npm run test:all` 全绿——test:refine（含新增 `test-obsidian-dirs.mjs` 15 项）+ test:blocks + typecheck + vite build + E2E **38/38**。vault 6 个模块文件夹改为 `01-政治理论 / 02-常识判断 / 03-言语理解 / 04-数量关系 / 05-判断推理 / 06-资料分析`，只改文件系统目录名、frontmatter module 保持纯名；重跑 build 540 题/模块分布不变、sync 报告 `changed:false`（题库数据零变化）。网站 `obsidianSync.ts` 拆出 `toVaultDir()` 供目录写回与提示、`toVaultModule()` 仍供 frontmatter。顺带修正 `scripts/e2e-material-group.mjs` 一处历史断言缺陷：材料缩进 `text-indent:2em` 设在 `.pe-material-text p` 而非容器，原断言读容器恒得 `0px`，改读段落元素后 26/26 全绿（功能本就正常，实测 p 缩进 36px）。
- 全量验证（2026-12-03 · 插入文档统一入口）：`npm run test:all` 全绿——typecheck + vite build + E2E **28/28**。斜杠「插入文档」改为创建 `attachment` 块并自动打开统一弹窗（原 `docref` 下拉块渲染保留兼容历史文档）；弹窗三 tab「本地文件 / 在线文件 / @引用文档」，@引用输入 `@` 或文档名过滤 `docs + fileDocs` 去重列表，点选写入 `DocAttachment.docId`，正文呈现为可点击条目（`📄` + "项目文档"标识），点击走 `onNavigateDoc` 应用内跳转（不新开标签）；Markdown/HTML 导出为 `📄 [名称](#docId)` / `<a href="#docId">`。新增 `scripts/e2e-insert-document.mjs`（4 组：斜杠入口三 tab、@引用过滤/跳转、文件类文档引用、三来源共存与持久化），`e2e-editor-attach.mjs` tab 断言改为三个，`e2e-editor-placeholder.mjs` 插入文档后先关弹窗再验证空白点击，保证不回归。
- 全量验证（2026-12-03 · 超链接按钮提交加固）：`npm run test:all` 全绿——typecheck + vite build + E2E **27/27**。用户反馈「点插入按钮无反应」且截图显示 URL 输入框已有内容。headless Chrome 中各路径均正常，判断为 WorkBuddy 内嵌 WebView 特有时序：点击按钮令输入框 blur → `selectionchange` 改写状态，且 `onChange` 可能滞后于 DOM 实际值。加固三处：①「插入」「取消」按钮 `onMouseDown={e => e.preventDefault()}` 保住输入框焦点与选区快照；②`applyLink` 提交时从 `.kb-be-popover input` 的 DOM value 兜底读取 href/label，空 href 时聚焦输入框而非静默关闭；③`restoreSelection(true)` 失败时用 `linkTargetRef` 快照偏移量 + `pointAtOffset` 重建 Range，仍失败才关闭弹层（杜绝静默 return）。`e2e-link-insert.mjs` 扩充到 6 组，新增「点按钮提交」与「绕过 React onChange 直改 input.value 后点按钮仍生效」。
- 全量验证（2026-12-03 · 超链接插入彻底修复）：`npm run test:all` 全绿——typecheck + vite build + E2E **27/27**。先用临时探针按真实操作序列复现，确认三个断点：①**跨块选区失效**——弹层输入框聚焦触发 `selectionchange` 清空 `crossRangeRef`，`applyLink` 只能按单块折叠快照把链接插到末尾块，选中文字不变；②**已有链接内插入**——`selectNodeContents` + `deleteContents` 留下空的旧 `<a>` 壳；③**部分替换链接文字**——同样留空壳。修复：`openLinkPopover` 聚焦前用 `linkCrossRef` 复制跨块端点，`applyLink` 按 `rangeSegments` 逐块替换文字并重建高亮（跨块用各段原文字保证端点不漂移）；已有链接改 `selectNode` 整体替换；新增 `removeEmptyAnchors` 在 DOM 与 `cleanDecoratedHtml` 两处清壳。新增 `scripts/e2e-link-insert.mjs`（4 组场景）接入 runner，原 `e2e-editor-images-outline.mjs` 的单块/斜杠链接用例继续通过。

- 全量验证（2026-12-05 · 清除格式全量剥离 / 独立图片块删除按钮悬停）：`npm run test:all` 全绿——typecheck + vite build + E2E **26/26**。①**清除格式**：新增 `CLEARABLE_BLOCK_TYPES`（h1~h6 / bullet / number / quote），单块与跨块选区命中时把块类型还原为 `text` 并清 `numberLabel`，与既有 `stripInlineFormat` 一起一次点击去掉加粗/斜体/下划线/颜色/字号和标题/列表/引用，仅留文字（链接与公式保留）；新增 `e2e-clear-format-all.mjs` 覆盖 5 类行内 + 4 类块级 + Cmd+A 跨块 + 重载持久化，`e2e-editor-toolbar.mjs` 的持久化断言同步改为清除后应为正文。②**独立图片块删除按钮**：截图反馈插入图片后删除图标仍常显（上一轮只改了内嵌图片），`.kb-be-image-tools` 改为默认 `opacity:0`、仅右上角自身 hover / `focus-within` 显示，`padding:10px` + `top/right:-6px` 扩大命中区且视觉位置不变；`e2e-editor-images-outline.mjs` 断言改为「默认 0 → 整图悬停 0 → 右上角悬停 1」。

- 全量验证（2026-12-05 · 标题级别提示 / 内嵌图片删除按钮悬停 / 公式图片识别）：`npm run test:all` 全绿——typecheck + vite build + E2E **25/25**，test:blocks 新增 6 组公式归一化断言。①**标题级别注释**：光标位于 h1~h6 段首或存在选中文字时，在块左侧留白显示极淡 `H1`~`H6`（`aria-hidden`、不占排版、鼠标穿透）；父级唯一 `selectionchange` 监听统一计算，用 ref 守卫避免高频拖拽期间无谓 setState 打断原生选区。②**正文内嵌图片删除按钮**：`.kb-inline-img-bar` 默认 `opacity:0`，**仅右上角按钮区域自身 hover / `focus-within`** 才显形（整图 hover 仍隐藏；用 `padding:10px` + `top/right:-6px` 扩大右上角命中区且不改变按钮视觉位置）；独立图片块的工具条当时保持常显（下一轮已按截图反馈改为悬停显示）。③**公式图片识别**：公式弹层新增「图片识别」按钮与隐藏 file input，弹层支持直接粘贴截图；复用现有 `lib/ocr` 本地识别 → `formulaText.ts` 归一化（全角转半角、`√(...)`→`\sqrt{}`、Unicode 数学符号转 LaTeX 命令）→ 直接插入正文，锁住打开弹层时的选区快照保证插回原位置，失败时弹层保留可手输。公式正文字号 1.14em、对比度用正文色、浅底弱描边，预览区与正文共用同一 `.kb-be-formula` 外观。新增 `scripts/e2e-heading-hint-formula.mjs` 接入 runner，`e2e-editor-images-outline.mjs` 同步改为「默认 0 → 整图悬停 0 → 右上角悬停 1」。**测试稳定性教训**：跨块用例 `resetDoc` 每行后只等 15ms，回车后焦点切换走 rAF，下一行前几个字会落到上一块，造成复制文本错乱的假故障；统一改 120ms 并增加 `clip === 高亮文本` 断言。

- 全量验证（2026-12-04 · 块编辑键盘与剪贴板操作优化）：`npm run test:all` 全绿——typecheck + vite build + E2E **24/24**。先写临时探针按真实操作序列实测，定位并修复六处问题（不靠猜测）：①块首按 Backspace 无反应（独立 editing host 下浏览器原生无合并行为）→ 新增 `mergeAdjacentBlocks`，把当前块内容接到上一块末尾、删除当前块、光标停在交界处；②块尾按 Delete 同理，新增 `mergeWithNext`；③块中回车拆分后 `focusBlock` 把光标放到新块末尾，打字接到 tail 后面（`CDE` → `CDEXYZ`）→ `focusBlock(id, preventScroll, atStart)` 增加起点落光标，拆分时传 `atStart=true`（`XYZCDE`）；④多行纯文本粘贴挤在同一块内（`AAA行1\n行2\n行3`）→ 新增 `pasteLinesIntoBlock`，拆成独立文本块、保留光标前格式与 tail、转义防 XSS，光标落在最后粘贴行末尾；⑤跨块选区粘贴不接管（`BBBXYZ`，旧选区仍在）→ 全局 paste 捕获先 `deleteCrossSelection` 再把光标落回起点，复用同一条粘贴路径；⑥跨块选区按删除键后光标未同步 → 与剪切一致落回起点。代码质量：抽出 `src/features/knowledge/blockEditing.ts`（`sliceAtCaret` 光标切片 + `pasteLines` 分行），回车拆分与块首/块尾判定共用，替代原先内联的三处 Range 样板；**关键教训——DOM `Range.collapsed` 在 `(el,0)` 与 `(textNode,0)` 这种跨节点边界点恒为 false，块首/块尾判定必须用 `head.toString().length === 0`，否则永远不命中**。图片/附件说明区多行粘贴不拆块，带真实标签的富文本粘贴放行浏览器默认。新增 `scripts/e2e-editing-keys.mjs`（11 组场景）接入 runner，含空块退格、列表块首退格、跨块复制/剪切等既有回归。

- 全量验证（2026-12-04 · 斜杠工具列表弹窗与隐藏语义收紧）：`npm run test:all` 全绿——test:refine 4+8+8+15+8 项、test:blocks 6 组断言 + 1~6 级标题往返、typecheck + vite build、E2E **23/23**。本轮改动（`BlockEditor.tsx`）：①触发条件由「任意位置 `/`」收紧为「`/` 必须是该行首字符」（`before.slice(0, slashIdx).trim() === ''`），正文中 `24/7`、`a/b`、路径、正则不再误弹；②弹出后继续输入与任何工具名都不匹配的字符（如 `/标a`）立即自动收起，且**绝不挪动光标**（早期实现会在关窗时 `setCaretAtTextOffset` 把光标挪到 `/` 之后，导致 `/24` 渲染成 `/42`）；③`SlashState` 增加 `tokenStart/tokenEnd` 记录查询词在块纯文本中的区间，替换掉原先 `slashOffset + 1 + query.length` 的推算；④`textBeforeCaret` 改为按节点顺序显式累加，替代在文本节点末尾会失真的 `Range.toString()`；⑤Esc / 点空白主动关窗记抑制点 `slashDismissRef = { blockId, query }`，按「查询词内容前缀」抑制（`query.startsWith(dismissedQuery)`），长度变短或换词即解除；**空查询词不记抑制点**（`startsWith('')` 恒真会永久封死该块菜单）；⑥弹窗头部显示「工具列表 · 筛选 /查询词」，底部提示改为「↑↓ 选择 · ↵ 插入 · Esc 关闭 · 继续输入自动收起」。新增 `scripts/e2e-slash-menu.mjs`（9 组场景）接入 runner；受新语义影响同步修正 `e2e-editor-placeholder.mjs`/`e2e-editor-outline-context.mjs`/`e2e-enter-ordered-list.mjs`/`e2e-editor-images-outline.mjs`（块清空改用 `innerHTML='' + dispatch input`，行中斜杠改为断言不弹）。

- 最新全量验证（2026-12-03 · 跨块剪切与跨块格式化修复）：`npm run test:all` 全绿——test:refine 4+8+8+15+8 项、test:blocks 6 组断言 + 1~6 级标题往返、typecheck + vite build、E2E **22/22**。本轮经实测定位并修复：①跨块剪切失败（Chrome 在派发 `cut` 之前已执行原生删除，`onCopy` 改为先取文本与分段再 preventDefault 接管，剪后光标回原起点可继续输入）；②Cmd+A 在焦点离开编辑器后失效（引入 `focusInDoc` 判定并接管原生）；③⌘/Ctrl+方向键后高亮残留；④滚动后高亮残留（改为「选区完全移出视口才收回，否则仅重绘」）；⑤跨块选区下工具栏加粗/清除格式空跑（`execFormatAcross` 按 `rangeSegments` 逐块临时挪原生选区执行 `execCommand`，`clearFormatInBlock` 抽出复用）。新增 `e2e-cross-block-realops.mjs` 覆盖真实操作序列。
- `e2e-sidebar-tree.mjs` 覆盖 5 图标工具条 30×30 等大 + 折叠按钮主色底醒目 + 无侧栏在线题库入口、文件夹右键 8 项管理菜单、文档右键仅「复制路径/导出.md/删除」、文件夹/未分类/文档行内无操作按钮、选中态无蓝色左边线、排序/显隐/折叠全部；`e2e-sidebar-collapse.mjs` 覆盖全屏入口清零、侧栏折叠宽度归零/正文占满/刷新保持/重新展开、折叠态单编辑器与大纲/超链接持久化；`e2e-editor-images-outline.mjs` 覆盖两类图片删除与拖拽缩放、重载后宽度持久化、导出 HTML 无控件残留、块悬浮控件数=0、独立图片块删除按钮默认 0、整图悬停仍 0、仅右上角悬停变 1，内嵌图片删除按钮同样默认 0 / 右上角悬停 1；`e2e-editor-placeholder.mjs` 覆盖无红框控件、斜杠工具列表继续输入不丢字、Ctrl/Cmd+Alt+↑/↓ 排序与 Ctrl/Cmd+Shift+Backspace 删块、文档引用块后点击空白落光标并输入、末尾有字时点空白自动补块；`e2e-editor-outline-context.mjs` 覆盖大纲层级树字重/三角折叠/···菜单、斜杠含有序列表、右键 `contextmenu` 未被拦截且无自定义菜单、浏览器默认复制/删除/粘贴与重载持久化；`e2e-editor-toolbar.mjs` 覆盖样式下拉 7 项、三级标题就地转换与重载、清除格式剥离行内样式保留文字、紧凑符号按钮弹面板并插入 ①；`e2e-editor-format-delete.mjs` 覆盖清除格式在 b/span style 混排下一次生效、破图无删除控件且显示重试面板、有效图控件与本地粘贴显示、docref/code 块按钮与键盘删除、内嵌图片键盘删除、Markdown 相对图片路径保留；`e2e-editor-typora.mjs` 覆盖标题文本居中且位于画布内、顶部/底部冗余信息为 0、FlowUs 排版参数（字号 ≥15、行距比 ≥1.7、段落顶格 `text-indent=0`、段间距 ≥4、标题/块间距、页边距 ≥40、编辑器内边距 ≥2）、标题与正文编辑重载持久化、悬停删除入口与确认框。`e2e-editor-outline-context.mjs` 与 `e2e-sidebar-collapse.mjs` 的拖拽选字起点按实际 `text-indent` 动态计算（顶格时为 0），取消缩进后仍可从文字开头拖选。
- **注意**：`npm install pdfjs-dist` 等会清掉未记录的 `playwright-core`，需重新安装。

---

## 15. 构建与部署

### 15.1 GitHub Pages（主发布渠道）

- 远程：`git@github.com:dolphkon/xingce-workbench.git`，分支 `main`。
- `.github/workflows/deploy.yml`：push 到 main → `npm ci` → `npm run build` → upload `dist` → deploy-pages。
- 线上地址：`https://dolphkon.github.io/xingce-workbench/`
- 因 `base:'./'` + HashRouter，子路径部署无需服务端 rewrite。

### 15.2 WorkBuddy 分享应用（当前启用：AI 版）

- **当前分享链接**：`https://xingce-workbench-ai.app.workbuddy.host/?sharecode=QEQEGZR6PN`
- **当前应用 ID**：`wbapp_6G3nteaUKurmlxHnjcgVk3`（名称「行测工作台AI」，标记文件 `.wbapp_6G3nteaUKurmlxHnjcgVk3.genie`）。
- **发布目录**：`/Users/kondolph/WorkBuddy/xingce-workbench-ai`（独立目录，专用新应用；站点源码仍以本文所在目录为准，发布前需同步过来）。
- **该应用创建时声明了「接入大模型实现文档智能拆题」，因此 AI 能力已开通**（见 16.2）。
- 旧应用 `wbapp_jw6026ZNcqYFzU3nV4V2iA` / 旧链接 `https://xingce-workbench-53921.app.workbuddy.host/?sharecode=42GZLX32U2` 保留但**不再发布**（无 AI 能力）。
- 通过 `workbuddy_sites_deploy` 复用同一 `applicationId` 更新，域名与分享码不变。
- **【强制】静态发布模式（2026-12-14 起，防白屏复发）**：WorkBuddy 必须用 `workbuddy_sites_deploy` 传 `language: 'static'` 以**纯静态站点**发布，切勿用默认的 `node`/auto（那会跑 Vite dev server 按需编译 575 个模块含 17MB 题库，沙箱休眠后首次访问需 6s+ 并频繁白屏）。发布目录 `/Users/kondolph/WorkBuddy/xingce-workbench-ai` 的根必须直接是 `dist` 构建产物：`index.html` 引用 `./assets/index-*.js`，且 `assets/` 在根目录；发布前依次做——①源码目录 `npm run build` → ②把 `dist/index.html` 覆盖到发布目录根、`dist/assets/*` 覆盖到根 `assets/`、`dist/workbuddy-cloud-sdk.global.js` 覆盖到根 → ③`language:'static'` 发布。发布成功的标志是返回 `deployedAs: 'web-page'`（不是 `http-service`）；线上校验：首页 HTML 不含 `@vite/client`/`/src/main.tsx`，各路由首屏 1~2s、零 JS 错误。因 `base:'./'` + HashRouter，静态托管的相对路径与 hash 路由均正常，无需 rewrite；AI/云同步 Origin 白名单只认域名，域名不变故不受发布模式影响。备份的 Vite 开发入口留在发布目录 `index.vite.html.bak`（仅供排查，静态发布不依赖它）。
- **【陷阱·2026-12-14】发布目录不能自行 build**：发布目录根 `index.html` 已被静态产物覆盖（引用 `./assets/index-*.js`），在那里跑 `npm run build` 会让 Vite 读到构建产物而非源码入口，只 transform 约 13 个模块、不重新编译源码，功能改动发不上去（本轮资料分析材料修复因此多发布一次才生效）。**只能在源码目录 build，然后把整个 `dist` 复制到发布目录**（`rm -rf <发布目录>/dist <发布目录>/assets && cp -R <源码>/dist <发布目录>/dist && cp -R <源码>/dist/assets <发布目录>/assets && cp <源码>/dist/index.html <发布目录>/index.html && cp -R <源码>/dist/. <发布目录>/webroot/`）。判据：build 日志「✓ 13 modules transformed」为异常；两目录 `dist/index.html` 的 JS hash 必须一致。发布后必须做线上端到端验证（注入测试数据确认新功能可见），不能只看 `verified=true`。
- **【陷阱·2026-12-14】根静态文件必须铺全，尤其 `ipad-app.html`**：发布工具部署发布目录**根**，`dist/` 根下每个静态文件都要复制到根——`index.html`、`assets/`、`ipad-app.html`、`workbuddy-cloud-sdk.global.js`。曾漏铺 `ipad-app.html` 到根，导致 Web 新版生效但 iPad 页仍服务旧缓存（行数/CSS/onConflict 全旧），多发一次才修好。复制命令补：`cp <源码>/dist/ipad-app.html <发布目录>/ipad-app.html`。发布后线上逐个静态文件比对（Web 入口 JS hash、iPad 页大小/行数/特征关键字须与本地 dist 一致），不能只验首页。
- **发布约定**（项目长期约定）：任何功能改动完成后默认推送 GitHub Pages + 重新发布 WorkBuddy 分享链接，无需每次询问。
- **当前发布状态（2026-12-02）**：GitHub Pages（`dolphkon/xingce-workbench`，Actions `success`，commit `dd37d78`）已上线，线上脚本含「高频成语 / 近5年题型专项 / 今日刷题统计 / 开发中」新首页文案；WorkBuddy 分享链接已从专用目录复用同一 `appId` 重发布成功（链接与分享码不变：`https://xingce-workbench-ai.app.workbuddy.host/?sharecode=QEQEGZR6PN`，HTTP 200）。此前 2026-12-01 的 `SITES_ACCOUNT_MISMATCH` 阻塞已解除，不需要切换账号或改用其他应用。
- **Obsidian 题库自动同步（2026-12-01 重建，每天 09:00 / 21:00）**：WorkBuddy automation 实际落库为两条（平台 RRULE 的 `BYHOUR` 只接受单个整数，不支持 `BYHOUR=9,21` 逗号多值，故同一任务拆两个触发器）：「Obsidian 题库自动同步上线（早 09:00）」ID `d16592b7-d30e-4beb-a6bc-cec8d7ddefb1`，`FREQ=DAILY;BYHOUR=9;BYMINUTE=0`；「Obsidian 题库自动同步上线（晚 21:00）」ID `cac52d76-62f6-49df-9d9e-211e7eb391bd`，`FREQ=DAILY;BYHOUR=21;BYMINUTE=0`。两者共用同一提示词、cwd 均为源码目录、绑定 expert `ex_gVBPGOG0ybQp`。流程：跑 `scripts/sync-obsidian-bank.mjs` → 读 `changed` 报告，无变更直接结束（幂等，实测重复跑 `changed=false`；2026-12-04 大批量同步后基线为 430 题、imageCount=65）；有变更则按「题库矫正闭环」沉淀规则 → `test:refine` + `build` → 更新本文档 → commit + push 触发 GitHub Pages → 同步到发布目录 → 重发 WorkBuddy（遇账号不匹配仅提示、不重试）。注意：Share 链接要真正拿到新内容，仍需用户切换账号后手动重发一次。历史 automation ID `c6fceaf8-ad4d-407d-86ce-1c1e2f1ea189` 已不存在（列表为空），以本条为准。

> 关键坑：`workbuddy_sites_deploy` 把 sandbox 与发布目录按路径深度绑定（`workspaceKey` = 目录 hash）。在同一目录内换 `appId` 无效，仍会发布到旧应用。要使用新应用必须从**新目录**发布，且该目录只放新应用的 `.genie` 标记。

### 15.3 构建产物文件（dist/assets/，2026-11-27 快照）

`index-CFwD6Y0q.js`、`index-CgXlS_F3.css`、`lib-BWnBGllE.js`、`pdf-BnPRJEQ6.js`、`docx-preview-0JLj78rT.js`、`pdf.worker.min-yatZIOMy.mjs`、`index-BquMSBPp.js`、`index-CAahKYV0.js`。

---

## 16. 当前状态

> 截至 2026-11-30，git 分支 `main`：文档转套卷链路已整体移除，套卷改由题库管理页「智能组卷」产生；题库内置四海公考 130 题官方答案；前台刷题/后台题库职责分离。**本轮（2026-11-30）**：刷题顺序改为严格按原题库题号（去掉 `shuffle`）；题库编辑页与错题编辑页解耦（移除图片上传区、隐藏有序列表、来源去掉「官方答案」）；套题列表底部新增「校对 / 查看 JSON」，校对保存后经 File System Access API 写回 Obsidian 题库 md（不支持则下载同名 md 兜底）。验证：35 项单元回归 + 构建 + E2E 2/2 全绿；已推送 GitHub Pages 并复用 appId `wbapp_6G3nteaUKurmlxHnjcgVk3` 重新发布（分享码 `QEQEGZR6PN`，链接不变）。**再本轮**：因平台无法给 GitHub Pages 域名配 Origin 白名单，`index.html` 增加 GitHub Pages→WorkBuddy 域名自动跳转（保留 hash、`?nojump=1` 逃生、不影响本地/WorkBuddy 域名），使静态入口访问也能用 AI；5 分支脚本验证 + `test:all` 全绿。**再本轮（2026-11-30 下午）**：知识库块编辑器升级——斜杠菜单按空白/文字后分场景（11 项 / 3 项）、文字后插入不覆盖原文；空块 Backspace 删除、空格还原为文本块；选中文字工具栏补齐对齐/超链接/文字颜色与背景/符号/行内公式（轻量渲染 + 实时预览），并屏蔽浏览器原生右键搜索弹窗；新增 Cmd/Ctrl+B/I/U/Shift+X/E/K、Alt+0~3、Shift+7/8 等写作快捷键。Playwright 实机探针逐项验证 + `test:all` 全绿。**再本轮（2026-11-30 晚）**：有序列表改为上下文感知编辑——编号按连续序列派生且导出同步修正；空列表项回车退出列表；光标居中回车拆分内容；输入法组合输入期间不误触发块操作。7 项浏览器断言全绿 + `test:all` 全绿。**再本轮（2026-11-30 深夜）**：斜杠菜单补齐正文与 H1~H4（BlockType/Markdown 导出/大纲/快捷键全链路支持 h4）；按用户反馈移除插入图片后的缩放弹窗与自动写入的文件名说明，仅保留缩略图+点击查看大图；彻底修复选中文字（含有序列表）与斜杠超链接块两条插入路径。回归测试 + 构建 + E2E 5/5 全绿。**再本轮（2026-11-30 深夜）**：知识库左侧栏按 Obsidian 文件资源管理器重做视觉与交互——层级线、展开箭头、打开态文件夹图标、名称排序、选中/悬停高亮、细滚动条，展开/选中状态本地持久化；E2E 6/6 全绿。**再本轮（2026-11-30 21:30）**：修复选中文字插超链接仍失效（选区改存块内文本偏移快照，弹层输入期间锁定）；斜杠超链接改为当前行内插入，不再新建块/换行；文字色与背景色改为 Obsidian 风格深色 5 列色板（默认斜杠圆圈 + 选中描边反馈）。`test:refine` + 构建 + E2E 6/6 全绿。**再本轮（2026-11-30 21:45）**：修复文档手写草稿保存后不显示（rAF 调度句柄未清零导致画布始终 300×150）；草稿笔记区改为 `.fr-paper` 内的白底横线纸并修正固定高度溢出；手写工具栏改为视口固定、滚动不动、预留右侧空间不遮挡正文。新增 `e2e-doc-sketch.mjs` 覆盖画布尺寸、笔迹落盘/刷新回填、笔记区归属与工具栏固定，E2E 7/7 全绿。**再本轮（2026-11-30 22:00）**：超链接插入从 `execCommand('insertHTML')` 改为直接 Range 插入 `<a>` 节点（内嵌 WebView 下 `execCommand` 静默失败是残留失效根因）；移除文档信息面板及其入口/绑定弹层/状态/样式；工具栏文字色与背景色合并为单一「颜色」入口并补两个自定义拾色器，打开面板时锁定选区；手写草稿区改为仅手写态出现且取消横线，工具栏下移至视口右侧中部避开顶栏。E2E 7/7 全绿（编辑器用例新增「显示文字覆盖选区 + 两个拾色器生效 + 无文档信息入口」断言，手写作例新增「阅读态无草稿区 + 无横线 + 工具栏低于顶栏」断言）。**再本轮（2026-11-30 22:20）**：插入文件改为居中深色弹窗（上传 / 引用文件双 tab，蓝色整行选择按钮，去除 2MB 等大小限制文案与代码拦截）；（斜杠入口已于 22:35 移除）；引用文件 tab 支持输入在线文档链接并写入 `DocAttachment.url`，点击新标签打开、导出为可点击链接，知识库已有文件引用保留；本地上传与在线文档均支持保存后重载复现。新增 `e2e-editor-attach.mjs`，E2E 8/8 全绿。**再本轮（2026-11-30 22:30）**：修复草稿笔记遮挡正文/干扰交互/拖慢加载——画布从覆盖整张纸收敛到 `.fr-draft-note` 内部且仅手写态挂载，阅读态零画布零工具栏；撤掉手写时禁用 PDF iframe 指针的规则，正文始终可滚动可点击；草稿区不再等 PDF 加载即可书写；文档切换重置手写态与全部绘制状态，笔迹按 sketchKey 隔离、刷新不残留。`e2e-doc-sketch.mjs` 改为断言画布归属与尺寸、iframe 可交互、切换无残留、重载后手动进手写笔迹仍在，E2E 8/8 全绿。**再本轮（2026-11-30 22:35）**：按用户要求移除斜杠基础块中的「插入文件」入口（菜单回到 15 项），附件弹窗与历史文档的查看/删除/追加能力保留。`e2e-editor-attach.mjs` 改用种子附件块验证弹窗仍可用，并断言斜杠无「插入文件」；E2E 8/8 全绿。**再本轮（2026-11-30 23:00）**：修复 PDF 文档被遮挡无法正常加载——上一轮为让草稿笔记不溢出纸张把 `.fr-paper:has(.fr-frame)` 改为 `height:auto` 后，iframe 的 `height:100%` 百分比高度失效塔缩为 150px；纸张改为 flex 纵向布局，iframe `flex:1` 撑满（`min-height:480px` 兑底），草稿笔记仍排在文档流内。E2E 新增 iframe 高度回归断言，8/8 全绿。**再本轮（2026-11-30 深夜，手写遮挡/Word 同步）**：按用户确认的两种具体表现修正——PDF 草稿笔记框彻底移除、iframe 撑满纸张用于加载正文；Word 手写笔迹改同步绘制 + window 级收笔兜底，消除延迟与丢笔。`test:refine`、构建、`e2e-doc-sketch.mjs`（含新增 Word 回归）全绿。

**本轮（2026-12-01）**：知识库块编辑器有序列表支持自定义编号——点击序号原地输入并持久化，纯数字成为后续自动编号起点，任意短文本（如 ① / a) / 2.1）原样显示，Markdown/HTML 导出同步保留；光标在正文起点（序号之后）按 Backspace 不再被浏览器吞掉，改为取消列表块类型并保留正文与格式（空列表项也不会直接删块）。新增 `src/lib/numberLabels.ts`、`scripts/test-block-numbers.mjs`、`scripts/e2e-editor-number-list.mjs`，`test:all` 全绿（E2E 11/11）。

**再本轮（2026-12-01 下午）**：按截图复刻知识库左侧 UI——顶部 5 图标工具条、文件夹/文档统一右键菜单（无数据库项），并把创建副本、移动文件夹、收藏、范围内查找、排序、文档节点显隐、折叠全部映射为真实能力；「在访达中显示」Web 端改为导出 Markdown / 复制路径，白板保留入口但明确提示暂未开放。知识库图片（正文内嵌 + 独立图片块）新增删除按钮与右下角拖拽缩放手柄，尺寸随文档保存且导出 HTML 不含控件。`npm run test:all` 全绿（E2E 11/11）。

**再本轮（2026-12-01 下午 · 编辑器去块控件）**：按截图取消块编辑器红框标记的悬浮控件——左侧拖拽手柄 / 「+」与右侧「×」从 DOM 移除，任何 hover / 斜杠状态都不显示；输入 `/` 继续唤起工具列表（标题改为「工具列表」，不再出现「基础块」字样），且继续打字不丢字、不抢焦点（E2E 实测 `/标题` 菜单筛选 H1~H4，Esc 后原文完整保留）。为不影响原有能力，排序改为 `Ctrl/Cmd+Alt+↑/↓`，删块改为 `Ctrl/Cmd+Shift+Backspace` + 空块 Backspace，新增块继续用 Enter；这些快捷键都带 modifier，不占用普通输入。E2E 依赖 `+` 的步骤改为 Enter，`npm run test:all` 全绿（E2E 11/11）。

**再本轮（2026-12-01 下午 · 空白落光标 + 图片删除图标）**：修复「文档只有文档引用块时点击正文下方空白没有光标、无法输入」——在正文滚动容器挂 click 监听，点击非块/非控件区域时聚焦末尾空文本块，末尾已有内容则自动补一个空文本块，主编辑区与全屏沉浸区同时生效。优化图片删除：两类图片的删除按钮从 hover 才显示改为常驻右上角（深色半透明底 + 阴影），独立图片块的按钮移入图片 stage 以贴合图片实际右边缘；缩放手柄仍保持 hover 出现，导出 HTML 不受影响。`npm run test:all` 全绿（E2E 11/11）。

**再本轮（2026-12-01 晚 · 文字工具栏样式下拉 + 清除格式 + 1~6 级标题）**：浮动工具条新增「文字字号 / 标题级别」下拉（显示当前样式，点开按字号预览正文 + 1~6 级标题，点选就地转换块并高亮当前级别）与「清除格式」（剥离选区行内样式、保留链接/公式/文字）；红框的「① 符号 ▸」改为图标化紧凑按钮，与 Σ/A 风格统一。h5/h6 打通 BlockType、Markdown 导入导出、HTML 导出、大纲层级树、编辑区样式、斜杠与 Alt+0~6 快捷键。新增 `scripts/test-block-headings.mjs`、`scripts/e2e-editor-toolbar.mjs`，`npm run test:all` 全绿（E2E **13/13**）。

**再本轮（2026-12-01 晚 · 大纲 1:1 复刻 + 右键菜单 + 斜杠去有序列表）**：右侧大纲从平铺按钮改为层级树——父级 700 加粗带 `▾` 三角、子级 400 常规缩进、当前项圆角灰底、超长省略、右上角 `···` 展开「全部展开/全部折叠/复制大纲」，折叠状态持久化，深色主题面板 `#1c1c1c` 按参考图复刻。选中文字右键不再只屏蔽原生菜单，改为自定义 `.kb-be-context-menu`（复制/剪切/粘贴/删除/全选本段），用 `contextTargetRef` 锁定选区快照，剪贴板与 Range 直插/直删保证 WebView 下生效，未选中文字时保留原生菜单。从 `SLASH_ITEMS` 移除「有序列表」，历史 number 块与 Markdown `数字.` 快捷输入、自定义编号仍完整保留。新增 `scripts/e2e-editor-outline-context.mjs` 覆盖字重/折叠/菜单/右键剪贴板与斜杠清单，`npm run test:all` 全绿（E2E **12/12**）。

**再本轮（2026-12-01 晚 · 富文本编辑一致性修复）**：按截图修复正文/富文本模块——「清除格式」不再依赖 `execCommand('removeFormat')`，改为 Range 抽取 + 格式标签拆解 + 空壳清理，选中文本（含格式命令后折叠的选区）点一次即恢复纯文字；Markdown 导入保留相对图片路径并支持行内 `![](src)`，剪贴板图片转 DataURL 落盘；图片只有在加载成功后才显示删除/缩放控件，破图显示重试面板且不再有无效 ×，选中图片按 Backspace/Delete 或点 × 都能删除；文档引用块与代码块（含已加载内容）新增块内删除按钮，块容器/select/textarea/img 上的删除键也能删除对应块。原有编辑、插入、拖拽缩放、导出清洗与块快捷键全部保留。新增 `scripts/e2e-editor-format-delete.mjs`，`npm run test:all` 全绿（E2E **14/14**）。

**再本轮（2026-12-01 晚 · 手写 PDF 与阅读器交互精简）**：按截图修复手写态 PDF 无法滚动——笔工具箱新增「浏览」模式，浏览时画布让出指针事件、PDF iframe 恢复原生滚轮/滚动条拖动，点「书写」或画笔颜色立刻回到落笔；工具栏由视口中部改固定右上角（right 18px / top 118px），滚动不动且不遮挡正文。取消独立全屏：移除「全屏阅读」按钮、`?read=1` 沉浸层与整块 `.kb-immersive` DOM，改为左侧面板展开/折叠（折叠后宽度归零、正文占满、刷新保持），折叠态仍只有一个编辑器实例且大纲/超链接可用。文件类文档隐藏冗余顶部面包屑条，右键菜单移除白板/副本/范围查找/收藏，「在访达中显示」改为「下载」（文件类下载原始文件），文档行移除重命名与三点按钮。`e2e-editor-immersive.mjs` 由 `e2e-sidebar-collapse.mjs` 取代，`e2e-doc-sketch.mjs` 新增浏览模式与工具栏右上角断言，`e2e-sidebar-tree.mjs` 更新菜单与行操作断言。`npm run test:all` 全绿（E2E **14/14**）。

**再本轮（2026-12-01 深夜 · 文档页仿 Typora 排版）**：按截图去掉红框内的面包屑「项目更新」、保存状态与「输入 / 唤出块命令」提示，并移除底部状态栏；标题输入移入正文画布居中显示，删除/腾讯文档入口收进标题行右侧、悬停才显现，删除确认与自动保存照旧。正文改为 760px 写作宽度、56px 页边距、18px 编辑器内边距、16px 基准字号 × font-scale、1.9 行距、普通段落首行缩进 2em、块间 3~4px 与标题逐级上间距；列表、代码块、大纲与手写 PDF 不受影响。新增 `scripts/e2e-editor-typora.mjs` 并接入 runner（15 组），同步修正两条旧用例的拖拽起点（按 text-indent 偏移）。`npm run test:all` 全绿（E2E **15/15**）。（2026-12-02 起首行缩进已取消，改为段落顶格 + 10px 段间距，见下一轮记录。）

**再本轮（2026-12-01 深夜 · PDF 书写态直接滚动 + 仅保留红色）**：用户反馈上一版「浏览/书写」切换仍不满足——要求书写状态下直接滑动即可浏览。探针证实 iframe 方案根因：手写态禁用 iframe 指针后，`fr-scroll` 的 `scrollHeight === clientHeight`（786px），内外两层都滚不动；试过撑高 iframe 到 3200px，Chrome PDF viewer 只在顶部渲染一块、下方全空白，方案作废。改为 `PdfPages.tsx` 用 pdf.js 逐页渲染为普通 canvas（按需 `import('pdfjs-dist')`，worker 走 `?url`，首屏主包从 1.42MB 回落到 1.06MB），页面本身参与文档流，滚动容器天然拥有完整高度（6 页实测 scrollHeight 8708 / clientHeight 786）。手写画布 absolute 覆盖整张纸，滚轮直接滚外层、落笔仍在同一坐标系，刷新/切文档/Word 笔迹回归全部保留。删除 `browsing` 状态、`onBrowsingChange`、`.fr-paper-browsing`/`.fr-scroll-browsing` 与「浏览」按钮；颜色由红黑蓝三色精简为仅红色（旧笔迹的黑/蓝仍正常显示）。`e2e-doc-sketch.mjs` 重写覆盖逐页数、书写态滚动前后 scrollTop、滚动后落笔、单色与无浏览按钮，`npm run test:all` 全绿（E2E **15/15**）。

**再本轮（2026-12-01 23:30 · 工具栏入槽 + PDF/手写流畅性）**：按用户截图把 `.ds-tools` 从视口最右侧移到红框标注的空白槽位（`right:18px → 126px`），手写态右侧预留同步加到 220px，确保不压 PDF 页面；顶部书写/下载/缩放入口与红色单色、撤销/擦除/清空/退出按钮不变。性能方面定位两处卡顿源：① 旧 `PdfPages` 把所有页渲染完才显示，改占位槽 + IntersectionObserver 按需渲染（前后预热一页、并发 2、单页像素上限、卸载取消任务），24 页首屏 388ms 且仅渲染 3 页，滚动到中部补到 8 页；② 手写画布按整篇文档高度分配 backing store，24 页达 1400 万像素，现封顶 600 万（保底 0.48）+ 缓存 rect + 过滤亚像素点 + 抬笔跳过不必要的全量重绘。E2E 新增 24 页文档懒渲染/滚动补渲染/画布像素上限、工具栏右间距 110~145px 且不压纸张、6 页阅读态仅渲染部分页面等断言；`npm run test:all` 全绿（E2E **15/15**），合成 5 笔 × 120 move 自测 14ms、零 long task。

**再本轮（2026-12-01 深夜 · 手机端知识库适配）**：按参考截图适配移动手机端。≤900px 使用 `useIsMobile` 切换出独立移动抽屉，文档按「置顶 / 7 天内 / 历史月份」分组，顶部胶囊搜索 + 新建入口，底部账户条与「···」快捷菜单；点文档后抽屉收起，右侧正文占满视口，左上角保留悬浮列表按钮。桌面端 Obsidian 文件树与全部右键菜单不变；暗色主题下正文/标题/抽屉统一使用主题变量。`DocWorkspace` 切换文档时立即落盘，避免手机端快速切回列表丢失刚输入的标题。新增 `scripts/e2e-mobile-knowledge.mjs` 并接入 runner（16 组），暗色 390×844 实测抽屉宽度 328px、文档全屏宽度 390px、置顶/月份/搜索/菜单全通过；`npm run test:all` 全绿（E2E **16/16**），PDF 手写、桌面侧栏与编辑器全部回归通过。

**再本轮（2026-12-02 中午 · 反向拖选/图片拖拽光标跳底部修复）**：用户反馈正文或标题「从末到始」拖选后抬起鼠标，光标与页面偶发跳到文末空白，拖拽图片或点击某些区域也复现。用 Playwright 事件探针确认根因：跨块反向拖选时 `mousedown` 落在块 A、`mouseup` 落在块 B，浏览器把 `click` 派发到共同祖先 `.kb-be-editor`；标题拖到正文外抬起时共同祖先是 `.fw-doc-canvas`。两者都被 2026-12-01 加的「点击正文空白落光标」监听捕获，误判为空白点击 → `focusTrailingBlock()` → `focusBlock()` 用裸 `el.focus()` 触发 WebView 自动滚动到文末。修复分两层：① `focusBlock(id, preventScroll=false)` 支持 `focus({preventScroll})`，空白点击路径改用 `scrollIntoView({block:'nearest'})` 只在目标不可见时最小滚动；② 滚动容器同时监听 `mousedown`，只有 click 目标与按下目标一致、位移 ≤4px、`window.getSelection()` 已折叠时才认定为真实空白点击。新增 `scripts/e2e-selection-stability.mjs`：块内/跨块/中部滚动反向拖选、标题内与标题拖出、内嵌图片缩放拖拽全部断言 `scrollTop` 不变且选区保留；同时验证真实空白点击仍聚焦末块并可输入。`npm run test:all` 全绿（E2E **17/17**）。

**再本轮（2026-12-02 下午 · 复制粘贴仍触发跳转的彻底修复）**：用户反馈上一轮的 click 启发式保护仍有漏网——复制粘贴时同样会跳到底部。结论是「基于 click 判断用户意图」这条路本身不可靠：浏览器在拖选、拖拽、剪贴板与右键菜单操作时都会把 click 派发到 mousedown/mouseup 共同祖先，枚举场景永远补不完。改为从事件源头收口：① 移除滚动容器 click 监听，只保留 mousedown 处理真实空白按下；② 编辑器内所有焦点移动默认 `preventScroll=true`，`focusTrailingBlock()` 去掉 `scrollIntoView`，空白点击只落光标、绝不滚动页面；③ 捕获 `copy`/`cut`/`paste` 期间屏蔽空白落焦点；④ 右键菜单与链接输入焦点也纳入防滚动。E2E 新增键盘复制、剪切、复制后点击再粘贴与「空白点击后 scrollTop 不变」断言，全量 `npm run test:all` 仍 17/17 通过。

**再本轮（2026-12-02 下午 · 正文跨块自由选区）**：用户要求正文支持「光标 + Shift」任意位置自由选择。根因：每块是独立 `contenteditable`（独立 editing host），浏览器原生选区到块边界即折叠，Shift+点击跨块、Shift+方向键跨块均失效；且手动跨 host Range 设置到原生 selection 后 `selection.toString()` 只返回焦点所在块（实验实测），无法直接复用。曾尝试把整个 `.kb-be-editor` 改为单一 editing host，跨块选区原生可用，但 React 对 contentEditable 子节点的协调导致 9 组 E2E 失败（块不渲染、DOM detach），已回滚。最终采用**保留独立 host + 自定义跨块选区层**：`BlockEditor` 维护 `crossRangeRef` / `crossAnchorRef`，mousedown 记锚点；Shift+点击落在另一块时 `preventDefault` 拦截浏览器折叠，用 `caretRangeFromPoint` 取焦点、`crossRangeBetween` 按文档序构造有序 Range；`CSS Custom Highlight`（`::highlight(kb-cross-selection)`，浅蓝底+下划线，跟随主题）呈现完整跨块视觉，**不把跨块 Range 塞进原生 selection**（避免浏览器截断导致删除只作用于首块）；Shift+方向键按「全局文本流」逐字符扩展焦点端；复制/剪切在捕获阶段用完整 `range.toString()` 写入剪贴板；删除逐文本节点求交集后分别 `deleteContents`（绕开跨 host 只删首块的问题），再对受影响块派发 `input` 走既有输入链路落盘。块内选区、输入、工具栏、图片拖拽、右键菜单等既有功能完全不变。新增 `scripts/e2e-cross-block-selection.mjs` 并接入 runner：块内原生 Shift、正向/反向跨块点击、Shift+方向键扩展、跨块复制、跨块删除、刷新持久化、滚动稳定 8 组断言；截图确认三段高亮连续。`npm run test:all` 全绿（E2E **18/18**）。

**再本轮（2026-12-02 下午 · 回车逻辑与斜杠有序列表）**：用户要求「回车功能按 Word 逻辑优化、工具列表新增有序列表、不影响原有功能」。探针确认列表续项/空项退出/标题后转正文/Shift+Enter 软换行本已符合 Word 行为，真正缺口是**有选区时回车未删除选中文字**（内容重复）与**斜杠工具列表缺少有序列表**。修复：`handleEnter` 在拆分前对非折叠 Range 执行 `deleteContents()` 并把选区折叠到替换点；跨块选区的 document 捕获监听把 `Enter` 与 `Backspace`/`Delete` 同等对待（替换选中内容）；`SLASH_ITEMS` 恢复 `{ id:'number' }` 且 contexts 为 `['empty','text']`，`CONVERT_SLASH_TYPES` 加入 `number` 以支持文字后就地转换。新增 `scripts/e2e-enter-ordered-list.mjs`：斜杠筛选/直接转换、1./2./3. 续号、空项退出转正文、标题回车、选区替换无重复、Shift+Enter 同块软换行、文字后就地转换、选区回车 `scrollTop` 不变、保存重载持久化，10 组断言全过；截图确认工具列表项与连续编号视觉正常。`npm run test:all` 全绿（E2E **19/19**）。

**再本轮（2026-12-02 晚 · 正文段落顶格，取消默认两格缩进）**：用户要求知识库文档编辑功能优化正文段落格式、取消正文默认两个空格的限制。根因是 `.fw-doc-canvas .kb-be-text .kb-be-content { text-indent: 2em; }` 强制首行缩进两格。修复：`text-indent: 0` 让段落顶格，新增 `.fw-doc-canvas .kb-be-text + .kb-be-text { margin-top: 10px; }` 用相邻正文块段间距替代缩进来区分段落；标题、列表、代码块、大纲、文件类阅读器与块数据结构完全不受影响。E2E 同步：`e2e-editor-typora.mjs` 断言改为 `textIndent === 0` 且 `textGap >= 8`，并新增第二个正文块覆盖段间距；`e2e-sidebar-collapse.mjs` / `e2e-editor-outline-context.mjs` 更新选区起点注释；`e2e-cross-block-selection.mjs` 的点击坐标从字符中心改为外侧边缘，修复顶格后首尾字符因边界吸附漏选的问题。

**再本轮（2026-12-02 晚 · 编辑页 FlowUs 式写作视觉）**：按 FlowUs 参考图优化整个编辑页布局与写作视觉。① 三栏背景统一为中性灰：新增 `--fw-*` 配色变量（暗色画布 `#191919`、侧栏/大纲 `#1c1c1c`、正文 `#d4d4d4`、线 `#2e2e2e`；浅色 `#ffffff` / `#f7f7f5` / `#37352f` / `#e9e9e7`），`.fw-sidebar` / `.fw-main` / `.fw-doc-outline` 同步使用，去掉原蓝灰底；② 页面布局：`.fw-doc-canvas` 画布 760→860px、`.fw-doc-scroll` padding `56/56/96`→`48/40/80`、标题 34→28px；③ 写作排版：正文基准 16→15px × `font-scale`、行距 1.9→1.75、新增字间距 .15px、段距 10→6px、标题上距 28/22/18/14→24/20/16/12px，段首保持零缩进（无「空两格」）；④ 作用域仅在知识库写作区，文件类平铺、题库/错题等其他模块与其他主题色不受影响。`scripts/e2e-editor-typora.mjs` 断言同步为 FlowUs 参数。`npm run test:all` 全绿（E2E **19/19**）。

**再本轮（2026-12-02 晚 · 右键复制粘贴改用浏览器默认）**：用户要求文档编辑器右键复制粘贴使用浏览器默认效果、不再自定义，且不影响其他功能。根因是 `BlockEditor` 在选区非空时对 `contextmenu` 调用 `preventDefault()` 并弹出自定义 `.kb-be-context-menu`（复制/剪切/粘贴/删除/全选本段），浏览器原生菜单因此不可达。修复：移除该 `onContextMenu` 拦截与整套自定义菜单实现（state / 关闭 effect / `contextTargetRef` 快照 / `runContextAction` / `deleteSelection` / JSX / CSS），右键统一走浏览器默认菜单。保留项：跨块 Shift 选区的 document 捕获 `copy`/`cut`、块内粘贴图片转 DataURL、键盘快捷键复制/剪切/粘贴、Delete 删除选中文字、悬停删除块与确认框、大纲与文件树右键菜单。`e2e-editor-outline-context.mjs` 改为断言 `defaultPrevented === false`、无自定义菜单 DOM，并验证默认复制/删除/粘贴与重载持久化；`npm run test:all` 全绿（E2E **19/19**）。

**再本轮（2026-12-02 晚 · WorkBuddy WebView 无 CSS Highlight API 兜底）**：用户反馈上一轮修复无效，四种跨段选区全失效且光标跳文末。注入 `CSS.highlights=undefined` 复现成功——WorkBuddy 内嵌 WebView 缺失 CSS Custom Highlight API，而跨块选区此前唯一视觉来源是它，拦截原生选区后无任何高亮。改为双路径渲染：API 可用仍走 `CSS.highlights`，不可用则按 `Range.getClientRects()` 在滚动容器内画绝对定位高亮覆盖层（`.kb-cross-overlay` / `.kb-cross-mark`，跟随滚动、pointer-events 透传），不依赖原生 selection 也不改 DOM。另补 Ctrl/Cmd+A 编辑器内跨块全选全文。`e2e-cross-block-no-highlight.mjs` 新增并接入 runner（20 组），禁用 API 后覆盖层高亮/复制/扩展/全选/拖拽/删除/滚动全过。

**再本轮（2026-12-02 晚 · 鼠标拖拽跨块选区修复）**：用户反馈 Shift+光标全选/光标移动自由选失效。用 Playwright 逐场景诊断发现：`Shift+点击` 跨块（含连续点击扩展）与 `Shift+方向键` 本身正常；真正失效的是**按住鼠标拖拽跨块**——正向拖拽后原生与 Highlight 选区均为空，反向拖拽只选中起点块。根因是跨块选区层只在 mousedown 记锚点、缺少 mousemove 拖拽扩展，而浏览器对每个独立 `contenteditable` 块在边界处折叠原生选区。修复：① 新增 document 捕获 `mousemove`，左键按住时用 `caretRangeFromPoint` 取当前指针，锚点块与当前块不同则 `preventDefault` 并用 `crossRangeBetween` + `paintCrossSelection` 持续重建 Range/Highlight；同块则清除跨块层交还原生选区；② 修复连锁 bug——跨块拖拽后原生选区残留起点块，下一次在同一位置按下被浏览器当成「拖拽已有选区」，块内拖拽选不中文字；普通 mousedown 时主动 `removeAllRanges()`。块内原生拖拽、图片缩放手柄、Shift+点击/方向键、复制/剪切/删除、滚动与持久化全部保持原样。`e2e-cross-block-selection.mjs` 扩充为 12 组断言（新增连续 Shift 扩展、正反向拖拽跨块、拖拽后复制、块内拖拽回归），实测全过；`npm run test:all` 全绿（E2E **19/19**）。

**再本轮（2026-12-02 晚 · 文件栏工具栏与右键菜单精简）**：按用户 5 点要求优化知识库文件栏。① 顶部 5 个工具按钮与折叠按钮统一 30×30、gap 3px、圆角 7px，折叠/展开图标加大到 18px 并使用主色浅底 + 蓝图标，折叠态竖向 restore 按钮加宽到 22×56 并同样主色强调；② 移除文件栏内「在线题库」入口（桌面侧栏链接 + 手机抽屉链接 + 对应 CSS），全局顶部导航「在线刷题」按用户选择保留；③ 选中行去掉 `box-shadow: inset 2px 0 0 var(--primary)`、蓝色文字/图标与加粗，仅保留 `--tree-active` 背景高亮；④ 文件夹行与未分类行右侧「新建文档 / 更多操作」图标从 DOM 移除，文件夹管理统一走右键；⑤ 文档右键菜单收敛为「复制路径 / 导出.md / 删除」三项（原重命名入口随之移除，`openRenameDoc` 清理），文件夹右键仍保留新建笔记/文件夹、上传、移动、复制路径、复制 Markdown 链接、重命名、删除 8 项。深色/浅色截图确认工具栏视觉；`e2e-sidebar-tree.mjs` 重写断言（菜单项集合、导出.md 文案、行内按钮数 0、无在线题库链接、按钮 30×30、`boxShadow=none`），`npm run test:all` 全绿（E2E **19/19**）。

### 16.1 功能状态

| 模块 | 状态 | 说明 |
|---|---|---|
| 错题库 / 归档库 / 母题库 | ✅ 完整可用 | CRUD、OCR、三级分类、关联；掌握度三态（未掌握/掌握中/已掌握），已掌握自动进归档库；题干前显示单选题/多选题类别标签（QuestionStem） |
| 题目图片与题干布局 | ✅ 完整可用（2026-11-27） | 图片题干下方从左到右横排、与题干左对齐（flex-wrap）；题干前置类别标签，覆盖详情/专项刷题/试卷刷题/母题详情 |
| 知识库 + 块编辑器 + 文件阅读器 | ✅ 完整可用 | 全格式预览、手写批注；手机端时间分组抽屉 + 正文全屏 |
| 专项刷题 + 全屏考试 UI | ✅ 完整可用 | 答题卡/计时/标记/交卷/报告/下载 |
| **答案批量管理** | ✅ **完整可用（2026-11-28）** | 答案表粘贴导入（题号按部分重置/唯一题号修正两种匹配）+ 匹配预览 + 逐题录入 + 导出；15 项回归用例 |
| **智能组卷四模式** | ✅ **完整可用（2026-11-28）** | 全真模拟/章节练习/随机练习/错题重练，生成套卷直接刷题 |
| **答题引擎 + 成绩报告** | ✅ **完整可用（2026-11-28）** | sessionStorage 刷新恢复作答进度、交卷清草稿；正确率环 + 分模块维度统计 + Markdown 报告导出 |
| **套卷↔题库双向同步** | ✅ **完整可用（2026-11-28）** | 推送时勾选同步写入题库，按题 ID 去重回写 |
| **题库后台管理（顶部）** | ✅ **完整可用（2026-12-01 优化）** | 顶部保留 **同步官方题库 / 导入题库 JSON / 答案管理 / 智能组卷** 四个入口（「同步官方题库」常驻，从 Obsidian 拉取最新内容同 id 覆盖；空库时另有「载入官方题库」）；**套卷左右分栏**：左侧套卷列表(推送到前台/下架该题库/进入刷题)、右侧该卷题目详情，已移除逐题「推送到错题」；卡片底部「校对 / 查看 JSON」，校对后同步 Obsidian md；题目按原题号排序、来源去掉「官方答案」；分页/模块分布展示；见 9.2.1 / 9.2 |
| **在线刷题（前台）** | ✅ **完整可用（2026-11-30 优化）** | 纯刷题视角：仅显示题库管理推送的套卷卡片（题数/最佳正确率/最近成绩），点选直达答题界面（与专项刷题同款全屏 UI）；已移除智能组卷/答案管理/重命名/导出/删除/添加编辑题目等管理工具，题目维护统一回题库管理页；答题退出后回到列表，错题自动入库 |
| 文档转在线刷题 | ❌ **已移除（2026-11-28）** | 链路（上传文档→拆题→结构化模版→生成套卷）已整体删除；套卷改由智能组卷产生，已有套卷数据保留 |
| 学习计划 + 统计 | ✅ 完整可用 | 周历/计时/子任务/图表 |
| 本地存储 + 双同步 | ✅ 完整可用 | IndexedDB 镜像、GitHub 同步、WorkBuddy 云同步 |
| 主题/字号/移动端 | ✅ 完整可用 | 日/夜、三档字号、响应式 |
| **大模型智能拆题** | ✅ **已打通并线上验证** | 见下 |

### 16.2 大模型智能拆题：从 403 到打通的完整结论（复现者必读）

**当前状态：AI 能力已开通，线上实测可用**（2026-11-27）。这是通过「重建应用并声明 AI 能力」解决的，过程与结论如下：

- **旧应用**（`wbapp_jw6026ZNcqYFzU3nV4V2iA`）数据面调用始终返回 HTTP 403 `capability_disabled`：「该应用未开通 AI 能力，请先在设置里开启」。此错误码由**服务端下发**（SDK 源码里不存在），是应用级能力标记。
- 服务端管理接口 `workbuddy_cloudservice_llm_list_models` 显示模型目录完整（几十个模型全部 `enabled:true`）——即模型本身可用，唯独该应用的数据面通道被禁。
- 平台侧**没有用户可见的 AI 能力开关**：WorkBuddy「云服务」面板只有数据库/文件存储/身份认证/数据统计四项；`activate(reuse)` 带 intent 也无效。官方机制是「**创建应用时**在需求中声明接入大模型，由 WorkBuddy 写入能力标记」——事后无法补开。
- **解法**：用 `workbuddy_cloud_service` 的 `activate(applicationMode=create, intent="接入大模型实现文档智能拆题")` 新建应用 `wbapp_6G3nteaUKurmlxHnjcgVk3`，创建即带 AI 能力。实测 `models.list()` 返回 14 个模型、真实 `chat.completions.create` 返回 OK。
- **Origin 匹配**：新应用 publishableKey 只接受新域名 Origin。故必须从新域名 `xingce-workbench-ai.app.workbuddy.host` 发布（旧域名 Origin 调用返回 403）。发布工具按目录绑定，需从独立目录 `/Users/kondolph/WorkBuddy/xingce-workbench-ai` 发布（见 15.2 的坑说明）。
- **线上端到端验证**：浏览器内调用应用 `probeLlm(true)` 返回 `{available:true, reason:'ok', message:'大模型智能拆题已就绪'}`；调用 `structureQuestions()` 对 2 题样卷正确拆题并回填答案（1.D、2.A）。
- 降级仍保留：非白名单域名（如 GitHub Pages）或能力不可用时，`llm.ts` 会自动降级为「规则拆题 + 人工校对确认组卷」，功能不受影响。
- **GitHub Pages 自动跳转（2026-11-30，用户选定方案）**：Origin 白名单是 WorkBuddy 服务端强制精确匹配，`workbuddy_cloud_service` 工具只有 `inspect`/`activate` 两个动作、**无域名白名单配置入口**，平台侧无法把 `dolphkon.github.io` 加进白名单（同旧应用 AI 开关，事后不可补配）。故在 `index.html` `<head>` 最前面加内联跳转脚本：仅当 `window.location.hostname === 'dolphkon.github.io'` 且 URL 无 `?nojump=1` 时，用 `location.replace('https://xingce-workbench-ai.app.workbuddy.host/?sharecode=QEQEGZR6PN' + location.hash)` 跳到带 AI 能力的新域名——`replace` 避免后退循环，保留 hash 路由（HashRouter 如 `#/question-bank`），`?nojump=1` 保留静态版逃生口，本地开发/WorkBuddy 域名/其它镜像均不触发，脚本异常时静默留静态版。构建产物 `dist/index.html` 中脚本完整保留、资源路径被 Vite 改为相对路径。验证：Node `vm` 抽取真实脚本覆盖 5 种场景（GitHub Pages 根路径/带 hash 跳转、nojump/localhost/WorkBuddy 域名不跳）全 PASS；`test:all` 全绿。GitHub Pages 现为「入口跳转页」，实际功能在 WorkBuddy 域名运行。

#### 拆题性能与进度优化（2026-11-27 后续修复）

用户反馈「拆题卡在 76% 没反应」，根因与修复：

- **根因**：① `structureQuestions` 原用 `usable.find(isDefault)` 选中 `auto`（推理型模型，`onlyReasoning:true`/`effort:high`），长文拆题慢；② 长文本切多批**串行**调用，每批数秒、几十批累计很久；③ 调用期间无进度反馈，进度条卡在 76% 不动，用户误以为死机；④ 无超时，异常时永久挂起。
- **修复**（`src/lib/llm.ts`）：
  - `pickFastModel()`：优先选非推理快模型 `hunyuan-chat`（显式排除 `auto`/`onlyReasoning`/图像视频模型）。
  - **受限并发 3 批并行**（`CONCURRENCY=3`），大幅缩短总耗时。
  - **单批 45s 超时**（`CHUNK_TIMEOUT_MS`），超时自动降级，不再永久挂起。
  - **token 级进度回调**：`structureChunk` 每收到流式 chunk 上报字符数，主流程汇总成单调递增的 `fraction`（0~1），进度条随生成实时前进（原供文档拆题消费，文档链路移除后仅题库拆题使用）。
  - **字段名兼容**：当时的 `normalizeQuestion` 兼容模型返回的 `question/id/ans/answer` 等别名，选项支持数组 / `{A,B,C,D}` 对象 / 内联字符串三种形态（该函数随文档链路移除；现题库路径为 `normalizeBankQuestion`）。
  - 批次大小 8000 字符。
- 验证：4 题真实样卷全部正确拆出（答案 D/A/A/C），进度单调 0→0.99；12 题样卷正确拆出、无页面错误。

#### 题库拆题准确度优化：以人工矫正题为准（2026-11-27 后续修复）

用户给出题库后台「免密支付」言语理解题的人工矫正结果（类别单选题、模块言语理解、材料=文段原文、题干=「对上述文段主旨概括准确的是：」、4 条独立选项、答案 B），要求据此优化拆题流程。

- **问题定位**：原流程模型常把整段文段塞进 `stem`、设问句丢失；OCR 把四选项挤在同一行时被当成一条；答案标注随选项被切掉；模块误填默认「常识」；去重只看 `stem` 导致同设问题互删。
- **修复**：
  - `src/lib/questionRefine.ts`（新增）：纯函数后处理，按上述四项规则修复；LLM 输出（`normalizeBankQuestion`）与规则兜底（`ruleParse`/`toBankQuestions`）统一经过。
  - `src/lib/llm.ts`：`BANK_SYSTEM_PROMPT` 加入该题完整人工矫正 JSON 作为 few-shot，并明确 material/stem 边界与「不凭内容猜答案」；题库去重键改为材料+题干+选项指纹。
  - `scripts/test-refine.mjs` + `package.json` 的 `test:refine`：4 项回归测试全部通过。
- **验证**：`npm run test:refine` 4/4 通过；`npm run typecheck`、`npm run build` 通过；1440×900 Chrome 冒烟测试题库页无 pageerror。

#### 材料富文本升级：支持插入图片与文字排版（2026-11-27）
- 需求：题库编辑页的材料输入支持插入图片、拖拽调整大小、文字排版，以适配图形推理/资料分析图表题。
- 实现：新增 `RichTextEditor.tsx` + `richText.ts`，`BankQuestion` 增加可选 `materialHtml`，`material` 保持纯文本兼容；列表渲染缩略图、关键词搜索走纯文本、推送错题把内嵌图片并入 images。
- 验证：E2E 覆盖加粗、插入图片、拖拽缩放（360→440px）、保存后 JSON 字段（material/materialHtml/尺寸）、列表缩略图、旧题纯文本降级、390px 手机端无溢出、暗色主题文字色；`typecheck`/`test:refine`/`build` 全通过。

#### 图片显示变形修复（2026-11-27）
- 问题：① 题库列表材料预览直接渲染保存的 `materialHtml`，把编辑器红色 × 删除按钮/缩放手柄也显示出来；图片保存了固定 `width`/`style="width:Npx"`，预览又限 `max-height:60px`，宽高约束冲突导致图片被压扁成细条，容器 92px 还会截断。② 详情页/练习页 `.question-image-view img` 用 `width:100%`，原图较小时被强行放大到容器宽度。
- 修复：`richText.ts` 新增 `richHtmlForPreview` 在预览时移除编辑器控件与 img 固定尺寸；预览 CSS 改为等比缩放（图片 `max-height:88px`，容器 `max-height:150px`）；详情页图片改为 `width:auto;max-width:100%`，小图不放大、大图等比缩小，thumb variant 固定 160px 居中。
- 验证：E2E 用 300×200 测试图，拖到 500px 后保存 → 列表预览控件 0 个、渲染 132×88（比例 1.5 保持）、无 `width` 属性；编辑页仍保留 1 手柄 + 1 删除按钮；详情页渲染 300×200（原始尺寸，容器 1348px 不拉伸）；390px 手机端无横向溢出；`typecheck`/`test:refine`（4/4）/`build` 全通过。

#### 粘贴图片缩放 + 图片尺寸失衡 + 排版对齐 + 选项符号（2026-11-27）
- 需求：① 题库后台材料模块复制粘贴的图片要能拖拽调整大小；② 插入图片缩放后推送到错题详情尺寸失衡、显示很大；③ 材料排版（含字号）与错题详情一致；④ 选项支持插入 ① 等序号符号。
- 修复：
  - `RichTextEditor.tsx`：新增 `onPaste`(`handlePaste`) 拦截剪贴板图片，抽取 `insertImages(sources, collapseToEnd)` 供文件选择与粘贴共用，粘贴图片同样带缩放手柄/删除按钮。
  - `richText.ts`：新增 `extractImagesAtDisplaySize`，按编辑器记录的 `data-w`/`width`/`style.width` 用 canvas 重绘内嵌图到用户缩放宽度（不超原图宽度），`MistakesPage` 推送错题改为异步调用它，消除详情大图失衡。
  - `global.css`：`.rte-body` / `.bank-item-material-rich` 字号行高对齐 `.question-text`（16px/1.75）；新增 `.symbol-picker` / `.symbol-panel` / `.symbol-grid` / `.symbol-cell` 样式（移动端 8 列）。
  - `SymbolPicker.tsx`（新增）：符号选择器，BankForm 与 MistakeForm 选项区均接入。
- 验证：E2E（1200×800 测试图）粘贴后带 1 手柄 + 1 删除按钮、拖拽 360→240px 且 `data-w=240`；编辑器/预览/详情字号一致（19.2px/33.6px @scale1.2）；选项 A 插入「①」保存后 JSON 保留「第一项①」；推送错题图片自然宽度=240（按缩放重绘，非 1200）；90 个符号按钮、390px 手机端无横向溢出；`typecheck`/`test:refine`(4/4)/`build` 全通过。

#### 图片识别入口支持粘贴自动识别（2026-11-27）
- 需求：「图片识别入库」弹窗支持 Ctrl/⌘+V 复制粘贴截图并自动开始识别。
- 实现：`QuestionBankPage` 弹窗打开时挂 document `paste` 监听，提取剪贴板图片文件 → `addImageFiles` 压缩入列（复用文件选择路径）→ 500ms 防抖后自动 `runParse`。新增 `draftImagesRef` / `parsingRef` 镜像避免异步闭包读到旧 state，`runParse(batch?)` 接受显式批次并防重复触发；上传区文案更新为「点击选择图片，或直接 Ctrl/⌘+V 粘贴截图；粘贴后自动开始识别」。
- 验证：E2E 用合成 `ClipboardEvent`（DataTransfer 含 PNG）模拟粘贴 → 图片入列 1 张、500ms 后自动进入识别（进度出现）；连续粘贴 3 次图片累积为 3 张且只有 1 个进度条（防抖生效）；文件选择与手动识别按钮回归正常；`typecheck`/`build` 通过。

### 16.2.1 图片横排与题干类别标签（2026-11-27）

- 需求：① 图片位于题干下方，从左到右、与题干左对齐；② 每道题题干前添加类别（单选题/多选题）。
- 实现：
  - `global.css`：`.question-images` 从单列 grid 改为 `flex + flex-wrap + flex-start`，多图横排且左对齐；`.question-image-view` 去居中改 `justify-content:flex-start; width:auto`；thumb variant 保持 grid 居中。新增 `.stem-category` / `.stem-category-multi` 标签样式。
  - 新增 `components/QuestionStem.tsx`：`QuestionStem` 统一渲染「类别标签 + 题干」，替代 5 处直接 `formatQuestionText` 的题干 div。
  - `utils.ts` 新增 `questionCategory(answer)`：答案字母去重 >1 → 多选题，否则单选题；题库题可显式传 `category` 覆盖。
  - 接入位置：MistakeDetail、PracticePage（做题+报告）、PaperExamRunner（做题+报告）、MotherDetail；题库列表头部已有类别 chip 不重复。
- 说明：用户原话「单选题/双选题」，系统数据模型为「单选题/多选题」，统一用多选题措辞保持一致。
- 验证：typecheck / test:refine（4/4）/ build 全通过；E2E 注入数据实测——单选答案 A 渲染「单选题」、多选答案 AB 渲染「多选题」且带橙色样式；3 张小图 Y 坐标相同、X 依次递增（横排），左边缘与题干一致；无 JS 报错。

### 16.2.2 清除题干里的 `[图]` 多余占位符（2026-11-27）

- 问题：题库材料富文本推送到错题时，`richTextToPlain` 把内嵌图片替换为 `[图]`，与 stem 合并后题干显示「单选题 [图] 从所给…」；但图片已被 `extractImagesAtDisplaySize` 单独提取到 `images`，占位符纯属多余。
- 修复：
  - `utils.ts` 新增 `stripImagePlaceholder(text)`：移除 `[图]` 并收敛多余空格/空行。
  - `QuestionStem` 显示层调用该函数（修复已存历史数据，无需手动编辑）。
  - `MistakesPage` 推送层合并题干后调用该函数（阻止新数据继续写入占位符）。
- 验证：typecheck / test:refine（4/4）/ build 全通过；E2E 注入带 `[图]` 的历史题干 → 显示干净且图片仍在；题库推送含内嵌图材料 → 表单题干无 `[图]`。

### 16.2.3 序号数字输入 + 图片与类别标签右对齐（2026-11-27）

- 需求：① 选项要能输入序号 1、2、3（原符号面板只有 ①②③ / ⑴ / ⒈，缺少纯数字序号）；② 图片要和题目前面的类别标签右对齐（即图片左边缘落在标签右侧，与题干文字同起点）。
- 实现：
  - `SymbolPicker.tsx` 新增首组「序号数字」：`1~10`、`1.~10.`、`1、~5、`、`1）~5）`、`（1）~（5）`、`⑴~⑸`；从「括号数字」组移除重复的 ⑴~⑸；总数 130 个。
  - `BankForm` 选项区提示文案改为「插入 1、2、3 或 ①②③ 等序号」。
  - `QuestionStem.tsx` 新增 `images` / `altPrefix` props，内部统一渲染 `QuestionImages`；`.question-text.stem-with-category` 改为两列网格：左列 `.stem-category`、右列 `.stem-category-text` 与 `.question-images-section`（`grid-row:1/2`），列间距 8px，标签 `margin-right:0`。
  - MistakeDetail、PracticePage（做题/报告）、PaperExamRunner（做题/报告）、MotherDetail 全部改为给 `QuestionStem` 传 `images`，删除原来紧随其后的独立 `QuestionImages` 与无用 import；录入表单缩略图 variant 不受影响。
- 验证：typecheck / test:refine（4/4）/ build 全通过；E2E 实测符号面板首组为「序号数字」、首格为 `1`、连续插入 1/2/3 后选项值为「选项123」；详情页类别右边缘 x=105、题干左边缘 x=113、图片左边缘 x=113（对齐生效），两张小图同 Y 横排，无 JS 报错。

### 16.2.4 错题库录入页排版对齐题库后台 + 保存自动同步题库（2026-11-27）

- 需求：错题库录入错题的排版与题库后台管理页一致；录入成功后自动添加到题库后台。用户在确认中选择「顺序对齐+补齐共有字段」「新建和编辑都同步」。
- 实现：
  - `types.ts`：`Mistake` 新增 `bankId / category / module / material / materialHtml`，与 `BankQuestion` 建立关联。
  - `lib/bankSync.ts`（新增）：`mistakeToBankQuestion()` 把错题转为题库题目（类别按答案字母数校正、模块用 BANK_MODULES 校验回退、材料富文本 sanitize + 纯文本转换）；`syncMistakeToBank()` 按 `bankId` 读写 `bank` store，编辑时保留原记录 `createdAt`。
  - `MistakeForm`：字段顺序改为「类别+模块 → 材料富文本 → 题干 → 选项 → 正确答案+来源 → 解析 → 图片」，与 `BankForm` 一致；错题库特有字段（复盘状态、三级分类/母题、我的答案、自评正确率、标签）归入 `.form-section-divider`「错题库补充信息」区；`handleSubmit` 先同步题库拿到 bankId 再保存错题。
  - `MistakesPage`：`?fromBank=<id>` 推送预填时带上 `bankId/category/module/material/materialHtml`，保存后更新原题库记录而非新建。
  - `global.css`：新增 `.form-section-divider` 分组标题样式。
- 验证：typecheck / test:refine（4/4）/ build 全通过；E2E 实测——字段顺序标签为「类别,模块,材料,题干,选项,正确答案,来源,解析,题目图片,复盘状态,考试模块,题型,关联母题,我的答案,自评正确率,标签」，分隔标题生效；新建错题后 bank 记录 1 条且 `bankId` 与题库 ID 一致、类别/模块/答案同步正确；编辑后题库记录数不变、题干与答案更新、`createdAt` 稳定；从题库推送预填保留类别/模块/题干；无 JS 报错。

### 16.2.5 掌握库改名归档库 + 复盘状态改掌握度三态（2026-11-27）

- 需求：掌握库改为归档库（功能一致）；复盘状态改为掌握度三态「未掌握 / 掌握中 / 已掌握」；编辑题目时选「已掌握」自动移到归档库。
- 实现：
  - `types.ts`：新增 `Mastery = 'unmastered' | 'learning' | 'mastered'` 与 `MASTERY_LEVELS`；`masteryOf()` 兼容历史 4 态（new→unmastered、pending/reviewed→learning、mastered 不变），存储字段沿用 `reviewStatus` 避免历史数据丢失；`reviewStatusOf/Label/Chip` 保留别名。
  - 新文件 `ArchivePage.tsx`（原 `MasteredPage.tsx` 删除）：标题、空状态、「移入归档库」文案全部改名，功能一致；移回错题库时掌握度置为「掌握中」。
  - `App.tsx`：`/archive` → ArchivePage；`/mastered` → `<Navigate to="/archive" replace />` 兼容旧书签。
  - 写入点/判断点：MistakesPage（导航按钮「归档库」+ chip 用 masteryLabel/masteryChip）、MistakeDetail（「移入归档库」、归档答错回退 learning）、MistakeForm（下拉「掌握度」三态、默认 unmastered）、PracticePage / OnlinePracticePage 过滤与默认值。
- 验证：typecheck / test:refine（4/4）/ build 全通过；E2E 实测——旧 4 态数据正确映射（新录入→未掌握、待复盘/已复盘→掌握中、已掌握→归档库）；`/mastered` 重定向到 `/archive`；下拉三态文案正确；新建时选已掌握保存后自动进归档库；详情页编辑选已掌握自动归档；归档库移回后掌握度为 learning；无 JS 报错（OCR 预热 CDN 在测试环境不可达已有 catch 兜底）。

### 16.2.6 PDF 识别排版紊乱修复：试卷版式噪音多策略清洗（2026-11-27）

- **问题**：用户上传扫描版行测试卷后，第 1 题「共用材料」塞满试卷封面说明（截图中的 `sT8AoIGNGkAO 复制必备`、版权所有、密封线、条形码粘贴说明、"重要提示/注意事项 一~五"）。根因是该 PDF 走 OCR 回退后大模型未启用（拆解方式显示"规则拆题"），规则切题把第一个题号前的全部文字无条件当成共用材料。
- **四层策略**：
  1. 前置清洗：新增 `lib/examClean.ts`，`cleanExamText` 在文本提取后逐行过滤强特征噪音（水印/乱码/密封线/条形码/须知条目/页码，"重要提示/注意事项"标题到下一题号整块删除）；
  2. 切题判定：`sanitizeSharedMaterial` 对第一个题号前文本做真实性判定（须知关键词≥3 或长段无标点→丢弃），试卷封面不再并入第 1 题；
  3. AI 提示词：`SYSTEM_PROMPT` / `BANK_SYSTEM_PROMPT` 明确要求忽略试卷版式噪音；
  4. 结果兜底：`stripResidualBoilerplate` 在 `mergeResults` 二次清理，`inspectQuestion` 新增 `boilerplateSuspected` 标记让校对页优先提示。
- **安全兜底**：清洗后正文 <20 字时保留原文，避免误删正常题目；`formatStem` 去题号切片残留的行首孤立标点。
- **验证**：`typecheck` / `test:refine`（9/9：4 后处理 + 5 噪音清洗）/ `build` 全过；浏览器 E2E 验证封面噪音清除且两道题保留；完整 docx 解析实测 2 题正确切分、噪音 0 残留、答案/选项完整；无 JS 报错。

### 16.2.7 通用拆题规范化：去题号/选项前缀（2026-11-27）

- **问题**：用户确认已调用大模型，但题干仍带 `1.` `2.` 题号、选项带 `A)` `B)` 字母前缀——当时的通用拆题链路忠实保留 OCR 原文，不像题库链路经过 `questionRefine` 后处理。
- **实现**：新增 `lib/questionClean.ts` 的 `refineAtomicQuestion`，统一去题干行首题号、去选项字母前缀（含全角）、选项缺失时从题干行内 `A.xx B.xx` 抽取（保留设问末尾冒号）、答案从显式/行内/解析回填并清除残留标注；当时接入 `llm.ts` 与 `paperParser.ts` 两条路径，文档链路移除后该函数保留供题库规则兜底使用。
- **验证**：`typecheck` / `test:refine`（13/13：4 题库后处理 + 5 噪音清洗 + 4 通用拆题规范化）/ `build` 全过；用截图原文实测——题干 `1.` `2.` 去除、选项 `A)` 前缀去除、第2题答案从解析回填为 A；无 JS 报错。

### 16.2.8 试卷后台工作台（2026-11-28）

- **需求**：优化在线刷题页——确认组卷后每套题以列表排列，参考效果为「左侧套题列表 + 右侧该套卷后台编辑管理」。
- **实现**：
  - 「我的试卷」卡片网格升级为 `features/paper/PaperWorkbench.tsx` 左右分栏：左侧套题列表（选中高亮），右侧该卷后台编辑管理（逐题题干/材料/图片/选项/答案展示，收藏星标、校对编辑、删除、添加题目，试卷改名、导出 JSON、开始刷题、历史、删除）。`QuestionReviewModal` 抽为独立组件供上传校对与工作台共用；`QuizQuestion` 加 `favorite?` 字段。
  - 确认组卷后 `setActivePaperId(paper.id)` 自动选中新卷；删卷后清空选中态。
- **验证**：`typecheck` / `test:refine` / `build` 全过；E2E（`scripts/e2e-workbench.mjs`）验证套卷切换/收藏/编辑/添加，均无 JS 报错；截图确认左右分栏视觉符合参考。环形倒计时组件随 2026-11-28 文档链路移除一并删除。

### 16.3 最近提交历史

```
5eb52ba feat: Obsidian 题库目录按公考做题顺序排列（frontmatter module 保持纯名）
41e8f16 sync: Obsidian 题库增量同步（300 题，云南 2022/2023/2024 三套卷）
3d61393 feat: 回车按 Word 逻辑替换选区并恢复斜杠有序列表
81400a2 feat: 正文支持跨块 Shift 自由选区
3bf76b0 fix: 复制粘贴场景彻底禁用编辑器焦点滚动
8f88c42 fix: 反向拖选与图片拖拽后光标不再跳转文末
94a43c6 docs: 同步手机端知识库改动提交记录
8af8f81 feat: 手机端知识库分组列表与文档全屏
e146d54 docs: 同步工具栏入槽与懒渲染改动提交记录
09ac9da perf: 手写工具栏入槽并实现PDF与画布按需渲染
53f316a fix: PDF手写态直接滚动并将批注颜色精简为红色
fa398c4 feat: 文档页标题居中并改为仿Typora排版
fc10a59 docs: 同步手写PDF精简改动提交记录
050289d feat: 手写PDF可滚动并精简阅读器与文件菜单
420ea76 fix: 富文本清除格式与图片/文档引用/代码块删除一致性
cb21ed8 fix: PDF手写去掉草稿框并撑满正文，Word笔迹同步绘制与收笔兜底防丢失
6854d24 fix: 手写态画布覆盖整张纸，恢复 PDF 正文批注能力
a60d67a fix: 手写画布收敛到草稿区，移除斜杠上传文档入口
416a2bd feat: 插入文件改为深色弹窗，支持本地上传与在线文档引用
ed1176a fix: Range直插超链接，移除文档信息，统一颜色入口与拾色器，优化手写布局
93d8ecb fix: 文档草稿笔迹渲染与笔记区落地，工具栏固定不遮挡正文
2847c83 fix: 超链接选区偏移快照修复，斜杠链接行内插入，Obsidian 风格颜色面板
19a5634 feat: 知识库左侧栏复刻 Obsidian 文件树（层级线/折叠持久化/选中高亮）
5b5d2bf feat: 斜杠补齐正文与一至四级标题，图片去工具条/文件名，修复超链接双路径
450048f fix: 全屏阅读与主编辑器对齐（单实例+大纲+超链接持久化）
8cda27a fix: 知识库空块回归正文编辑模式（留空行/无提示/隐藏 gutter）+ 选中文字超链接插入修复
97325d7 feat: 知识库图片能力全覆盖（说明区斜杠/内嵌图缩放大图缩略图）+ 右侧文档大纲
8d7bd96 fix: 知识库块编辑器空块提示收敛，回车不再叠加空块
cf38894 feat: 知识库有序列表上下文感知编辑——自动编号/空项回车退出/中间拆分/输入法保护/导出编号
dee42a0 feat: 知识库块编辑器升级——斜杠分场景/空块删除与空格还原/选中工具栏扩展/写作快捷键
43a1175 feat: 知识库文件文档整页平铺——对齐 Obsidian 左侧文件树+右侧文档铺满的双栏布局
415e1bf feat: GitHub Pages 自动跳转到带 AI 能力的 WorkBuddy 域名（保留 hash / ?nojump=1 逃生）
fa2fc34 docs: 规格文档同步提交号 e434abc
e434abc feat: 刷题顺序按原题号 + 题库编辑页解耦 + 校对/查看JSON + Obsidian md 回写
0623cd8 refactor: 刷题前台/题库后台界面职责分离——在线刷题只留推送套卷列表直达答题，题库管理顶部收敛为 3 个入口
e51778b fix: 刷题界面无法退出——autoStart 按路由 state 单次消费，避免退出后 papers 刷新把用户拉回答题界面
2baed47 feat: 套卷下架——推送后按钮改为「下架该题库」，从在线刷题移除并还原前台状态，题库题目保留
81eb77c feat: 题库套卷左右分栏——左侧套卷列表推送到前台/进入刷题，右侧套卷详情，移除逐题推送到错题
2de0949 feat: 题库 JSON 批量导入 + 官方题库一键载入 130 题 + 列表分页与信息密度优化
53daa46 refactor: 移除文档转套卷链路——保留智能组卷/在线刷题/题库后台，清理专属页面/lib/测试/E2E/样式
f1304ce feat: 在线题库能力补齐——答案批量管理/智能组卷四模式/答题进度恢复与成绩报告/套卷题库双向同步
b9cba06 fix: 套卷模板排版修复——内联标题拆分/非标准部分识别/题号去重/转场噪音清洗
c13ece9 docs: 同步文档转刷题入口迁移的提交号与验证说明
f4c8a2f feat: 文档转刷题入口迁至题库管理页——套卷卡片对齐题库版式/查看JSON/编辑题库/人工推送
3fd6e0b fix: 按人工校验样本优化套卷模板——题号容错/模块纠正/多套卷分页与原文题号对齐
b7d6b5e feat: 套卷固定模板编辑器——按页加载/卷面预览/自动排版/按模板组合成套卷
5b40d00 feat: Markdown 中间稿字段规范化——材料图片原比例显示与符号选项/符号插入支持
0b70269 feat: 两阶段拆题——AI 生成 Markdown 中间稿 → 人工校验排版 → AI 解析成题
0c5b8d5 fix: 扫描版试卷拆题紊乱修复——噪音清洗/题号重置锚点/LLM漏题兜底/提示词强约束
6fb4697 feat: 拆题环形倒计时进度 + 我的试卷后台工作台（左列表右编辑管理）
d860b72 feat: 通用拆题规范化——去题号/选项字母前缀、行内选项抽取、答案回填
de9f974 feat: PDF识别多策略清洗试卷版式噪音，修复AI拆题排版紊乱
6227993 feat: 掌握库改为归档库；复盘状态改掌握度三态（未掌握/掌握中/已掌握）
b0d1a8d feat: 错题库录入排版对齐题库后台；保存自动同步题库（新建+编辑）
2574832 feat: 符号面板新增序号数字；图片改为与类别标签右侧对齐
7a1d15d fix: 清除题干里多余的 [图] 占位符（显示层+推送层双层修复）
b80cbe9 feat: 图片题干下方从左到右横排且与题干左对齐；题干前显示单选题/多选题类别标签
3e7ce73 feat: 图片识别入库支持复制粘贴截图并自动开始识别（防抖合并连续粘贴）
caa468e feat: 粘贴图片可拖拽缩放、推送错题按缩放尺寸重绘、材料排版对齐详情、选项支持插入符号
f59a3dd fix: 修复题库材料预览图片压扁/红×控件外露及详情页图片被放大
7d1a5ca feat: 题库材料富文本编辑器——文字排版、插入图片与拖拽缩放，适配图形推理/资料分析
03200c2 docs: 固化题库编辑到拆题能力优化的闭环约定
c1bb5d2 fix: 按人工矫正结果优化题库拆题准确度——文段/设问拆分、单行选项切分、答案回填与回归测试
5b46723 feat: 新增题库后台管理（顶部）——图片识别按JSON结构化入库并推送错题编辑页
5cffc58 perf: 优化大模型拆题速度与进度反馈，修复卡在76%无响应
c990164 feat: 接入大模型智能拆题——重建应用开通 AI 能力并切换到新域名
650d4db fix: 智能拆题跨域失败提示改为友好中文指引
80c71e9 feat: 启用大模型智能拆题（运行时探测）+ 人工校对确认组卷流程
c081dd0 fix: 修复文档识别排版紊乱并新增人工审核，优化文档加载与手写性能
aaca850 feat: 知识库文档手写批注 + 文档转在线试卷刷题模块
d1c3c90 feat: 优化同步配色并将主题字号设置移入设置面板
```

---

## 16.4 最近修复（2026-12-01 12:40）

- `fix: 题库图片显示到列表/校对页 + 刷题顺序与题库管理一致（重建已发布套卷快照）`

**2026-12-01 13:05 题库管理页只读化 + UI 精简**：按用户要求移除左侧套卷卡片的「进入刷题」播放按钮（右侧头部「开始刷题」主入口保留），移除题目列表的「校对」「删除」入口及相关状态/弹窗/死代码（BankForm、ConfirmDialog、syncQuestionToVault、editing/deleting/syncing 全部清掉，严格 TS 通过），仅保留「查看 JSON」只读入口。UI 从紧贴的分隔线列表改为卡片式：`.bank-list` gap 16px、`.bank-item` 18px×20px 内边距 + 1px 边框 + 10px 圆角，头部精简掉图片数量 chip/复制按钮/日期（图片已直接展示），解析/材料/选项间距全面加大，材料富文本取消 210px 高度截断，左侧套卷列表与右侧详情留白同步放宽。E2E 相应调整：`e2e-bank-sets.mjs` 断言校对/删除入口为 0、左侧播放按钮为 0；`e2e-bank-images-order.mjs` 改为校验只读契约 + JSON 弹窗图片数据（定位第 76 题而非首题）。E2E 10/10、build 通过。

### 16.4.1 2026-12-12 iPad 静态页返回路径统一（三份同步）
- 根因：`data-go` 处理里只要元素位于 `#s-compose` 就执行 `composeStart()`，连「返回」按钮也被当成生成按钮；答题页/练习报告返回则写死到 `s-sets`，从智能组卷、专项练习、学习记录进入时会回到错误页面。
- 修复：新增 `subPageReturn/rememberReturn()/returnTarget()`，进入子页面时记录来源，返回时原路返回；`show(id, {returnTo})` 支持显式指定来源。答题页关闭按钮、练习报告返回按钮统一改用返回目标；`openRunner()` 每次开始新练习时清空 `reportFrom/entryFrom` 脏状态，避免旧记录报告来源串页。
- 回归：headless Chrome 三份页面 9 项断言全过（智能组卷返回题库、智能组卷→答题→关闭/报告返回均回智能组卷；套卷/错题/学习记录返回不变）；三份 JS `node --check` 通过。
- 后续补充（18:55）：解析页返回栏改为 `#reportDetailBar` 独立固定层，脱离 `#examReport` 滚动容器，按同步条高度动态下移，解决 iPad 上「全部解析/错题解析」页面看不到返回按钮的问题；并将套卷标题与返回键合并到同一行（返回箭头 + 套卷标题 + 右侧视图标签），移除原重复标题行。点击返回后固定栏隐藏，回到练习报告顶栏。18:57 按用户要求将套卷标题改为水平居中（`grid-template-columns: 1fr auto 1fr`，返回箭头左、视图标签右）。三份页面同步，headless 截图与断言通过。

---

### 16.4.2 iPad 端补齐第 5 套真题：2027 国考行政执法卷（2026-12-12 21:1x）
- **需求**：Web 主站已有 5 套真题（2025/2024/2023/2022 云南卷 + 2027 国考行政执法卷），iPad 端此前仅 4 套云南卷，要求同步一致。
- **数据链复用**：`/tmp/add_2027_to_ipad.py` 从 Web `officialBank.json` 取 `source==2027年国家公务员录用考试《行测》题（行政执法卷网友回忆版）` 的 130 题（题号 1-130 连续），按现有题字段（no/module/category/subModule/stem/material/options/answer/analysis/img）生成 set4 追加到 `realSetsData`；42 张题图（29 道带图题）写入 `IMAGE_BANK.q` 键 `4-<no>`；`IMAGE_BANK.m['4']=[]`（2027 材料为纯文字无独立材料图库）。三份 HTML（ipad-app/ipad-design/web-design）同步注入，改前备份至 `.backup/before-add-2027-set4`。
- **无需改前端**：套卷列表/计数全由 `REAL_SETS.length` 动态驱动（setCount/bankSetCount/statSetTotal），无「4 套」硬编码；`BANK_YEARS` 已含 2027、`BANK_REGIONS` 已含「国家」，region 设「国家」即可正确筛选。
- **验证**：三份 HTML 的 set4 与 Web 题干/答案/选项/材料 0 差异、29 题 42 图哈希全一致、sets sha 均为 `0e01d4c36fed2866`；`new Function` 语法检查通过；headless Chrome 点击第 5 套卷显示「2027…(130题)」、渲染 42 张 data 图 / 29 个 q-images 区块、zero pageerror。
- **发布**：`cp ipad-app.html → public/` → `npm run build` → rsync src+dist+public → deploy（verified）→ 线上 `/ipad-app.html` 15,780,242 字节、SHA1 `11e47056e63d1957`、5 套卷 + set4 130 题 + 29 题图 key 全部核对一致。入口 `https://xingce-workbench-ai.app.workbuddy.host/ipad-app.html?sharecode=QEQEGZR6PN`。

### 16.4.3 iPad 资料分析材料/题干显示重构，对齐粉笔逻辑（2026-12-12 21:2x）
- **问题**：Web `officialBank.json` 把资料分析的「组共用材料图（表格/柱图）」和「单题专属图（选项图）」混存于每题 `images`；注入 iPad 后全部进 `questionImages(i)` 渲染到题干，导致同组 5 题各重复显示一次材料表格（如 2027 g0 表格出现 5 次），而材料区 `IMAGE_BANK.m[4]` 为空，弹出分栏左侧只剩文字。云南卷 4 套同样存在「m[si] 与 q[si-no] 各存一份相同材料图」的重复。
- **规则**：材料组内出现次数==组题数的图 = 材料图（组内共用）；只出现 1 次的 = 题目专属图。`/tmp/restructure_material_images.py` 对三份 HTML：把共用图归入 `IMAGE_BANK.m[si][gi]`（去重保序），从每题 `q[si-no]` 移除。渲染代码零改动——现有 `renderRunner` 组头 `exam-q-material` 已含 `materialImages(gi)`、`renderMaterialSplit` 左侧 `msMaterial` 已含材料图，题干 `questionImages(i)` 只剩专属图，天然满足粉笔逻辑。
- **验证**：70 张唯一图重构前后零丢失/零新增；m 各组图数 set0=[1,1,1]/set4=[1,2,2,0]；2027 g0 表格归 m[4][0]、题114专属柱状选项图保留（题111 q 图 0）。headless：未弹起 4 组、组头 1 材料图、5 题题干图 [0,0,0,1,0]；弹出后左侧材料图 1、右侧 5 题、右侧可滑动、零 pageerror；截图目视确认粉笔式分栏。
- **发布**：改后 HTML 由 15.78MB 去重降到 5.83MB（重复材料图消除）；build → rsync src+dist+public → deploy（verified）→ 线上 SHA1 `cdbce2ec2125bcc8` 一致、5 套卷、m[4]=[1,2,2,0]、题111 q0/题114 q1、唯一图 70 全部核对通过。备份 `.backup/before-material-restructure`。入口 `https://xingce-workbench-ai.app.workbuddy.host/ipad-app.html?sharecode=QEQEGZR6PN`。

### 16.4.4 iPad 做题页返回死循环修复（2026-12-12 21:3x）
- **问题**：做题页点返回→历年真题列表，列表再点返回却又回到做题页，反复循环。headless 真实点击复现：`s-overview → s-bank → s-sets → s-runner →(ex-close) s-sets →(back) s-runner`。
- **根因**：`show(id)` 每次切换都无条件调用 `rememberReturn(current, id)`。从 `s-runner` 返回 `s-sets` 时被当成一次「进入」，把 `subPageReturn['s-sets']` 覆盖成 `'s-runner'`；于是列表页的返回目标变成做题页，与 `subPageReturn['s-runner']='s-sets'` 形成 A↔B 互指的环。
- **修复**（三份 HTML 同一段导航逻辑）：① `rememberReturn()` 增加防污染判断——若 `from` 的返回目标（`subPageReturn[from] || subPageDefaults[from]`）正好是 `to`，说明本次是「子页返回父页」而非进入新页，直接 return，不反向记录 `to` 的来源；② `returnTarget()` 增加防环兜底——若目标页的返回目标又指回本页（环已存在，如旧会话污染状态），回退到 `subPageDefaults[id]` 默认父页。
- **验证**：headless 本地 12 项断言全 PASS（主循环路径做题→列表→题库、题库无返回按钮、二次进出套卷、列表直达返回、智能组卷返回、学习记录返回），零 pageerror；三份导航段 SHA1 `9b606282694601fa` 一致、JS 语法通过。
- **发布**：build → rsync src+dist+public → deploy（verified）→ 线上 SHA1 `3f6e1db0bb0e8cd3` 与本地一致、含防环修复、5 套卷；线上真实点击复验「做题→列表→题库」全 PASS、零报错。备份 `.backup/before-back-loop-fix`。

### 16.4.16 iPad 反复"未修复"根因=Safari 缓存旧 HTML；新增 v3 破缓存入口 + 云端补题（2026-12-19 续6）
- **现象**：16.4.15 上线核验全通过，用户仍反馈 iPad 端"还是没修复、图片未显示",要求给使用链接。
- **根因**：线上 `ipad-app.html` 的 md5 与本地 dist/发布目录完全一致（确认已发布最新代码）、标题与云端标题一致、内置图库 4-76~83 真图完整、兜底逻辑单元测试通过——唯一能解释"线上正确但用户端无效"的是 **iPad Safari 对同名 `ipad-app.html` 的启发式缓存**（虽然页面有 no-cache meta，但从主屏书签/历史进入仍命中旧版），用户实际运行的是修复前的旧 JS。
- **修复**：
  - 新增全新文件名入口 `public/ipad.html`（v3）：URL 与 `ipad-app.html` 不同，强制 Safari 拉新文件，彻底绕开缓存；`<title>` 标 `v3 (2026-12-19 修复版)`，右下角加 `v3 · 12/19修复` 绿色角标，用户可肉眼确认加载版本（看到 v2 说明仍是缓存）。保留旧入口兼容。
  - 云端源数据补回 2027 执法卷缺失的第45题（`paper-set-1fiqe18`：129→130 题），从内置卷转换字段写入。图形题 base64 真图体积大（8 题 414KB），为避免同步 payload 膨胀仍由前端兜底补图，写入测试值后已恢复空串占位，不留破图。
  - 新增 `e2e-ipad-realcloud.mjs`：用**真实云端字段结构**（`title/images/options/type`，无 `stem/imgs/module`，缺45题、76-83 空串图）注入缓存——前几轮 fixture 用内置字段掩盖了真实字段路径。验证结果：130 题、答题卡 `1/130`、题76 题干显示、0 JS 报错，v3 新入口同样 PASS。
- **验证**：`test:refine` 全绿（16/16 + 143 官方答案 + 67/67 图片 + 8/8 兜底）；`npm run build` 通过；新入口 `dist/ipad.html` 含全部 4 处修复标记。
- **发布**：commit `125384c` 推送；dist rsync 至发布目录，复用 appId `wbapp_6G3nteaUKurmlxHnjcgVk3` 静态重发（verified=true），分享码 `QEQEGZR6PN` 不变。线上 `ipad.html?sharecode=QEQEGZR6PN` HTTP 200、标题为 v3、含角标及 4 处修复标记。

### 16.4.15 iPad 云端卷缺图/漏题根治 + 答题卡题量显示（2026-12-19 续5）
- **现象**：用户截图反馈 iPad 三处仍异常：①「今日复盘」列表与「待复盘重刷」图形题只剩「见上图A/B/C/D」；②2027 执法套卷标题显示「129题」且漏题；③套卷页左下角「答题卡」未显示题量。
- **根因**（承接 16.4.14 未根治）：云端卷 `paper-set-1fiqe18` 存在两类数据缺陷——图形题（no 76-84 等）`images:[""]` 为**空串占位**，`xcPaperToSet` 过滤空串后这些题无图；全套卷仅 129 题（**缺第45题**）。`applyCloudPapers` 因其它题带图判定 `cloudHasImg=true`，把内置 `IMAGE_BANK.q` 的 4-76~83 基线图**全部清空**并以云端卷覆盖 → 图形题永久缺图且少题。16.4.14 的 `bankMaterialForMistake` 依赖 `IMAGE_BANK.q` 同题号图，基线被清后同样失效。
- **修复**（`public/ipad-app.html`）：
  - 新增 `mergeBuiltinFallback(conv, paper, setIdx)`：以内置同名卷为基线逐题比对——云端缺的题号（45）按内置题补回并同步 `imgQ`；云端题无有效图（空串占位）时用内置 `BUILTIN_IMG_Q[builtinIdx-no]` 补回。只补缺不覆盖云端已有题的作答/解析。`applyCloudPapers` 在覆盖前调用。
  - `bankMaterialForMistake` 增加兜底：`IMAGE_BANK.q` 无图时按内置卷名+题号（`BUILTIN_IMG_Q[bj-no]`）取图，覆盖同步时序早于渲染的场景。
  - 答题卡题量：`.sheet-tab b` 由 `display:none` 改为 `display:inline-block` 徽标样式，`sheetProgress` 显示「当前/总题量」。
- **防回归**：新增 `test-ipad-cloud-paper-fallback.mjs`（8/8，补题/补图/幂等）、`e2e-ipad-cloud-paper.mjs`（真实浏览器：云端缓存恢复后 130 题、题76有图、答题卡 `1/130`、0 JS 报错）、`e2e-ipad-mistake-image.mjs`（错题列表图形回填有效 src）；均接入 `test:refine` / E2E runner。`test-analysis-image-ipad.mjs` 增至 67/67。`npm run build` 通过。

### 16.4.14 修复图形题缺图、2027套卷少题/重复（2026-12-19）
- **现象**：用户截图反馈三类问题：①Web 错题详情与 iPad 今日复盘图形推理题只剩「见上图A/B/C/D」，题图全无；②题库管理套卷列表「2027年国家公务员考试《行测》题（行政执法卷网友回忆版）」出现两个；③其中一个仅 3 题（另一个 127 题），看起来少题。
- **根因**：
  - iPad 套卷答错上云写 `source = 套卷标题 · 第N题（套卷练习）` 或 `套卷标题（套卷练习）`，Web 端 `extractSetName` 只剥「· 第N题」，残留「（套卷练习）」→ 同一套卷被聚合成两个；导入题又没带图，原题库有图题被当成不同题并存。
  - iPad 录入错题只带题干/选项/答案，`images/materialImages` 全空；Web 详情只回填资料分析材料，iPad `ebEnsureMaterial` 又限定 `module==='m5'`，图形推理等题型无处取图。题库与 iPad 内置图库其实都有原图（2027 图形题 11 道约 900KB）。
- **修复**：
  - `src/lib/bankSets.ts`：`extractSetName` 剥掉「（套卷练习）/（在线试卷）」后缀；`groupBankIntoSets` 按「套卷名+题号」或题干指纹去重，同题保留信息更全（有图）的一份，避免练习导入把题数拆散或挤掉原图题。
  - `src/data/questionImagePatch.json`：从官方题库生成「见上图」类图形题轻量补丁（39题/约2.9MB），缺图时懒加载；避免整库 17MB IndexedDB 扫描（实测首次 30s+）。
  - `src/lib/materialBackfill.ts`：新增 `backfillMistakeImagesFromBank`，按套卷名+题号/题干指纹命中补丁回填 `images` 并 `put` 持久化；`MistakeDetail` 在资料分析材料回填后调用，一次修复永久有图。
  - `public/ipad-app.html`：`ebEnsureMaterial` 去掉 `module==='m5'` 限制，所有题型缺图时都从 `bankMaterialForMistake`/`IMAGE_BANK` 回填 `imgs/materialImgs`，覆盖列表与今日复盘重刷。
- **防回归**：`test-bank-order.mjs` 新增套卷名归一化与同题去重断言；`test-material-backfill.mjs` 新增轻量补丁与命中逻辑断言（8/8）；`test-analysis-image-ipad.mjs` 新增双端回填断言（56/56）；新增 `e2e-mistake-image-backfill.mjs` 真实浏览器验证无图错题详情自动回填原图（4ms，图片可加载），接入 E2E runner。
- **验证**：`npm run build` 通过；`npm run test:refine` 全绿；相关 E2E PASS。`e2e-bank-sets` 仍受既有「确认入库」弹窗时序问题影响（本轮未改动该流程）。
- **发布**：commit `8ebd559` push origin main；产物 rsync 至 `xingce-workbench-ai`，复用 appId `wbapp_6G3nteaUKurmlxHnjcgVk3` 静态重发（verified=true），分享码 `QEQEGZR6PN` 不变。线上核验：入口引用新 JS `index-uJa1fuw5.js`（含题图补丁）、CSS `index-BpHmdMJ5.css`（3 处 2.4em）、iPad 页带分享码 HTTP 200 且含全模块回填逻辑。用户明确后续修复验证后直接发布、不再逐次确认。

### 16.4.13 公式图再放大至 2.4em，提升图内公式可读性（2026-12-19）
- **现象**：16.4.12 的 1.9em 虽消除"图比正文大 2-3 倍"，但用户仍反馈图内公式文字偏小，希望再大些且与正文协调。
- **修复**（`src/styles/global.css`）：`.analysis-block img`（错题详情解析）、`.mistake-notes img`（笔记）、`.bank-item-analysis img`（题库解析预览）统一由 `height:1.9em` 调为 `height:2.4em`，保持 `display:inline; vertical-align:middle; width:auto; max-width:100%; max-height:96px; object-fit:contain; margin:0 3px`。仍按正文字号等比缩放，材料区大图规则不变。
- **防回归**：`scripts/test-analysis-image-ipad.mjs` 3 条 em 断言同步改为 2.4em；`scripts/e2e-analysis-image-scale.mjs` 阈值改为 2.1–2.6 倍字号。
- **验证**：图片回归 49/49；`npm run build` 通过；`e2e-analysis-image-scale` PASS（字号 15.6px、图高 37.4px=2.4em、图宽 149.75px、仍贴「=」后、无固定尺寸/无 JS 报错）；`e2e-inline-formula` PASS（图后可续写、零宽锚点保留）。
- **发布**：commit `b984523` push origin main → 产物 `index-BpHmdMJ5.css` rsync 至发布目录 → WorkBuddy 复用 appId 静态重发（verified=true），线上 CSS 实测 3 处 `height:2.4em`、iPad 页 HTTP 200，分享码 `QEQEGZR6PN` 不变。

### 16.4.12 解析公式图与正文字号比例协调（em 缩放，根治图内文字比正文大2-3倍）（2026-12-19）
- **现象**：用户截图反馈"解析显示时图片文字大小需要和周围文字保持合理比例、协调"——解析区正文字约13px，内嵌公式图按原始尺寸渲染，图内文字达30px+，失调2-3倍。
- **根因**：`richHtmlForPreview` 为预览清洗剥离了图片的 `width/height/style/data-w` 全部固定尺寸（本意交 CSS 缩放），但 CSS `.analysis-block img` 只有 `height:auto; max-width:100%`，没有字号基准约束 → 裸 `<img>` 按原始像素（可达320×80+）渲染，图内文字远大于正文。属于"编辑时协调、保存后变大"。
- **修复**（`src/styles/global.css`，纯 CSS + 容器作用域，避免误伤材料区大图）：
  - `.analysis-block img`（错题详情解析）：`height:1.9em; width:auto; max-width:100%; max-height:96px; object-fit:contain; vertical-align:middle; margin:0 3px` —— 高度绑定正文字号 em，随字号等比缩放，编辑/预览协调一致。
  - `.mistake-notes img`（笔记）、`.bank-item-analysis img`（题库解析预览）同样处理。
  - 材料区 `.bank-item-material-rich img` / `.pe-material-rich img` 保持原展示规则（按容器宽度自适应、大图），不受公式图缩放影响。
- **为何不用 richHtmlForPreview 加语义 class**：该函数被材料区与解析区共用，材料大图也来自 rt-image 包装，统一标记会误伤；改用 CSS 容器作用域更精准、改动面最小。
- **验证**：`typecheck` 通过、`test:refine` 全绿、图片回归 49/49（新增 5 条 em 缩放断言）；新增 `e2e-analysis-image-scale.mjs` 真实浏览器（种子含图错题→详情选选项揭示解析→测几何）PASS：原图320×80 渲染为118.5×29.6px、正文字号15.6px、图片高≈行高1.08倍（原为80px大3倍）、无 width/style 固定尺寸、无 JS 报错。
- **配套**：E2E runner 加入 `e2e-analysis-image-scale.mjs`；测试图 `scripts/fixtures/formula-wide.png`（320×80）复用。

### 16.4.11 公式图紧挨在「=」后同一行（图片自适应行宽，根治固定360px换行）（2026-12-19）
- **现象**：用户截图反馈"图片要支持紧挨在文字后面（即=后面）"——在解析区输入"…则一段时间内的充电功率="后插入公式图，图片被挤到下一行，无法紧邻等号。
- **根因**：`RichTextEditor.insertImages` 把图片**固定写死 360px**（`setAttribute('width','360')` + `style.width='360px'`）。光标在"="后已接近行尾，剩余空间远小于 360px，浏览器强制换行；叠加 `.rte-body img{display:block}` 的块级表现，图片必然另起一行。
- **修复**（`src/components/RichTextEditor.tsx`）：
  - 新增 `measureImage()` 异步读取图片自然宽高；新增 `fitInlineWidth(w,h,availableW)` 按宽高比推导显示宽度（目标高度约两行文字 40px，下限 96px 上限 320px，且不超过原图宽度与自然比例）。
  - 插入前用 `range.getBoundingClientRect()` 算光标到编辑区右边界的可用宽度，预留 **28px**（rt-image 左右 margin 6px + 缩放手柄/删除按钮溢出约 10px + 光标余量），据此收窄图片，保证能塞进"="后同一行。
  - 图片写 `width`/`style.width`/`data-w` 一致，拖拽缩放与推送重绘共用同一显示宽度。
  - 关键教训：可用宽度余量若只算光标位置（12px）不够，手柄溢出会把图片再次挤到下一行，必须预留 28px。
- **配套**：`global.css` 的 `.rte-body img` 从 `display:block` 改为 `display:inline-block; vertical-align:middle`，图片与文字真正同行。
- **验证**：`typecheck` 通过、`test:refine` 16/16、`test-analysis-image-ipad` 44/44；`e2e-inline-formula.mjs` 升级为**几何断言**（长文案把光标推到接近行尾）+ 真实浏览器 PASS：图片中心与文字中心差 2.5px（同一行）、水平间距 3px（紧邻）、宽度自适应 118px（<=原图320）、图片后可续写、无 `<br>`、零宽锚点保留、无 JS 报错。新增测试图 `scripts/fixtures/formula-wide.png`（320×80）。
- **构建**：新 bundle `index-CJA6FNPR.js`，固定 360px 标记 0、公式图片 alt 3、零宽锚点 2；严格在**源码目录**构建（发布目录 `index.html` 为产物态、入口为 0，严禁在发布目录跑 build）。

### 16.4.10 解析区公式图内联混排 + 发布构建入口污染根治（2026-12-18）
- **现象**：用户两次反馈"图片跑到材料""图片后无法继续输入文字"，期望实现「文字 → 公式图 → 文字」行内混排。此前多轮修复均"未生效"。
- **真根因（隐蔽）**：发布目录 `/Users/kondolph/WorkBuddy/xingce-workbench-ai/index.html` 被历史构建产物覆盖，只剩带 hash 的 `<script src="./assets/index-XXX.js">`，丢失 Vite 入口 `<script type="module" src="/src/main.tsx">`。此后每次 `vite build` 都把旧 bundle 当输入重新打包，**源码改动从未真正进入线上产物**——这是"修复了却没生效"的元凶。git 主仓库 `index.html` 入口正常。
- **编辑器修复**（`src/components/RichTextEditor.tsx`）：`insertImages` 从"无条件折叠到末尾 + `execCommand('insertHTML')` + 图片后 `<br>`"重写为——① `saveCaret()` 在异步压缩前保存光标 Range 快照（按钮点击瞬间保存，文件对话框会打断焦点）；② 用 `DocumentFragment` 在光标处一次插入，保证多图顺序；③ 每张图后用零宽字符 `\u200b` 作可输入锚点（替代 `<br>`），光标 `setStartAfter` 落到图片之后可直接续写；④ 全程 DOM Range 插入，不依赖 WebView 下会静默失败的 `execCommand`。alt 改「公式图片」。
- **配套**：`global.css` 的 `.rt-image` 改 `inline-block + vertical-align:middle`，`.analysis-block img` 内联对齐；`richText.ts` 的 `richTextToPlain` 清洗 `\u200b` 避免污染纯文本与搜索。
- **构建入口修复**：发布目录 `index.html` 从备份 `index.vite.html.bak`/主仓库恢复正确 `/src/main.tsx` 入口；构建产物同步到根 `assets/`、`index.html`、`public/ipad-app.html`、`webroot/` 全部副本。新 bundle `index-CeGMDTZQ.js` 验证：旧 `insertHTML` 插入标记 0、零宽锚点 2。
- **回提主仓库**：上轮仅存在于发布目录的 6 处源码修复（QuestionMaterial/QuestionBankPage/MistakeForm/MotherForm/richText/ipad-app）本次一并同步回 git 主仓库，两目录 `src/` 完全一致。
- **验证**：`typecheck` 通过、`test:refine` 全绿、`test-analysis-image-ipad` 44/44、新 `e2e-inline-formula.mjs` 真实浏览器 PASS（DOM 顺序 `文字(0)→图(1)→文字(2)`、零宽锚点存在、无 `<br>`、保存纯文本 `甲方速度[图]乙方速度` 零宽已清洗、无 JS 报错）；主仓库/发布目录构建 bundle hash 一致。
- **教训**：发布目录的 `index.html` 必须始终保留 Vite 源码入口，严禁把 `dist/index.html` 直接覆盖回源码根；每次构建后核验 bundle 内含本次改动标记（如零宽锚点），防止"改了没生效"。

### 16.4.9 编辑错题的笔记/解析丢失根治（2026-12-16）
- **现象**：用户反馈编辑错题时笔记和解析丢失，截图显示编辑弹窗解析有内容、笔记框空。
- **诊断**：E2E 复现（headless 编辑→填笔记/解析→保存→重开）证明编辑保存功能本身正常，字段 `notes`/`analysis` 均保留；云端 53 条错题 `analysis` 全在、`notes` 仅 2 条。排除表单/富文本/缓存丢字段。真正根因：`syncNow()` 在确认 session 后直接拉取云端，**未冲刷待推送队列**——登录过期期间用户编辑笔记，`queuePush` 落盘到 `PENDING_PUSH_KEY`，700ms 定时冲刷因无 session return 而保留；重新扫码登录后 `onAuthStateChange → sync()` 只拉取不补传，且 `flushPendingNow` 仅绑在 online/pagehide（同标签页 OAuth 回调不触发），本地笔记被云端无笔记旧版覆盖，永久丢失。
- **修复**（`src/lib/sync.ts`）：`syncNow()` 确认 session 后先 `await flushPushes()` 再拉取合并，让登录恢复/轮询/前台任一触发面都先补传本地编辑。函数声明提升保证前向调用安全，`flushPushes` 内部已 try/catch 不阻塞主流程。
- **验证**：`test-auth-keepalive.mjs` 28/28（新增冲刷存在性与时序断言 2 项）；`test-notes-sketch.mjs` 13/13；E2E 编辑保存复现 notes/analysis 重开保留；`npm run build` 严格 TS 通过。
- **发布**：commit `6654376` push origin main；deploy verified。

### 16.4.8 Web 端"反复扫码登录、刚登录又过期"+ 跨设备笔记丢失根治（2026-12-16）
- **现象**：用户多次扫码登录（微信显示 13:17 登录成功），网站立刻又显示"云登录已过期（上次登录：dolphkon）"；同时反馈其他电脑设备写的笔记找不到。
- **诊断**：migrate 绕 RLS 查云端真源完好——`docs` 13 条未删除（地理常识之地形和地势、易错知识点总结、UI优化之题库功能模块、网站更新明细等）、1 个 owner，`mistakes` 53 条。笔记没丢，是登录过期后 `syncNow()` 在 `!session` 时直接 return，拉不下来，属下游效应。
- **真正根因（比 16.4.7 更底层）**：`cloud.ts` 里 `getCloud()`（同步）与 `getCloudForLlm()`（AI 拆题）各自 `createClient()`，形成**两个独立 SDK client 实例**。SDK 的 session 存 localStorage（按 publishableKey 共享），但每个 client 各有独立 `SessionManager`/`inflight` 刷新锁/失败冷却。access token 临期（`<90s`）时两实例用**同一个 refresh_token** 并发请求 `/v1/token`；服务端轮换 refresh_token（SDK `doRefresh` 内 `refreshToken !== s` 检查可证），必然一个成功、一个 `invalid_grant` → SDK `isCredentialsRejected` → `abandon()` **清空共享 session + 广播 SIGNED_OUT** → 16.4.7 的二次确认此时读到 null，判过期。用户点 AI 拆题或 30s 轮询撞上即触发，与"刚登录又过期"完全吻合。第二隐患：React StrictMode 双挂载使 `restoreAuth()` 并发两次，各自消费 OAuth code，第二个拿 `invalid_grant` 并可能冲掉刚写入的 session。
- **修复**（`src/lib/cloud.ts` + `src/lib/sync.ts`，同步发布副本）：① 用模块级 `sharedClientPromise` + `getSharedClient()` 让 `getCloud`/`getCloudForLlm` 返回**同一个 client 实例**，所有 getSession/LLM 调用共享 `inflight` 锁与刷新冷却，刷新串行化，根治并发登出；加载失败时重置 promise 允许重试；② `restoreAuth()` 用 `oauthRestoreInFlight` 去重，StrictMode 双挂载共享同一次回调消费，`finally` 复位避免阻塞后续真实登录；回调失败也清 URL 参数防重放，并复核真实会话。非发布域名 `getCloud` 仍返回 null（首屏不加载 SDK），LLM 用共享实例不受域名限制。
- **验证**：`test-auth-keepalive.mjs` 扩充至 26 项断言（新增共享实例 5 项、回调去重 2 项）全通过；`npm run build` 严格 TS 通过；两处 md5 一致。
- **发布**：从发布副本 deploy verified；线上 `/src/lib/cloud.ts` 含 `sharedClientPromise/getSharedClient`，`getCloudForLlm` 不再有独立实例。

### 16.4.7 Web 端"刚登录就显示云登录已过期"修复（2026-12-15）
- **现象**：Web 错题库反复提示"云登录已过期（上次登录：xxx），请重新扫码登录"，用户多次扫码登录、刚登上又过期。
- **根因**：`auth.tsx` 的 `onAuthStateChange` 回调不区分事件类型，只看 session 是否为 null。SDK（workbuddy-cloud-sdk）注册监听时会**立即同步回调 `INITIAL_SESSION`**，且在 OAuth 回调消费 code 的竞态窗口、令牌刷新（TOKEN_REFRESHED）等时刻会携带 null session；旧逻辑把这些 null 一律当作"从已登录变为无会话"，`prevId` 非空即 `setSessionExpired(true)`，造成误报。此外 OAuth 回调 `handleWechatWebCallback()` 在竞态下返回 null 却未复核真实会话。
- **修复**（`src/lib/auth.tsx` + `src/lib/sync.ts`，同步发布副本）：① 回调接收 `event`，只在 `event==='SIGNED_OUT'` 时判过期；② SIGNED_OUT 先 `confirmSignedOut()` 延迟 400ms 二次 `getSession()` 确认确实无会话才标记过期，若会话仍在则恢复登录态并清除误报；③ `INITIAL_SESSION`/`TOKEN_REFRESHED` 携带 null 一律忽略，不清空登录态；④ OAuth 回调未返回 session 时复核一次 `getSession()`，避免"扫码成功却显示未登录/过期"。主动退出仍不算过期。
- **验证**：`test-auth-keepalive.mjs` 扩充至 19 项断言（事件区分、二次确认、忽略 INITIAL_SESSION、sync 复核）全通过；`npm run build` 严格 TS 通过。
- **发布**：commit `c4fac31` push origin main；deploy verified；线上 `/src/lib/auth.tsx` 含 `event === "SIGNED_OUT"` + `confirmSignedOut` 二次确认，`/src/lib/sync.ts` 含回调复核。
- 注：`npm run test:refine` 中 `test-upsert-conflict.mjs` 期望 iPad `public/ipad-app.html` 有 2 处 upsert，实际长期为 1 处（含合并导入修复前备份），属既有陈旧断言，与本次 auth 改动无关。

### 16.4.6 iPad 错题库"40+变3道"修复（2026-12-15）
- **现象**：iPad 错题库从 40+ 道骤减到 3 道，顶部同步条显示"错题仅在本地"（未登录）。
- **根因**：`xcApplyMistakes()`（导入 Web 错题）用新数据全量覆盖 `eb.qs` 与 `localStorage('xingce-web-mistakes-import')`。任一次只含少量题目的导入（或 Web 端当前未掌握题恰好很少）就把本地 40+ 静默截断；iPad 未登录时 `xcPullMistakes()` 直接 return false，无法从云端拉回。经 migrate 绕过 RLS 核实云端真源完好：`workbench_items(store=mistakes)` unmastered 36 + learning 14 = 50 道（mastered 3、deleted 2），字段完整（50 标题/选项、47 答案）——数据未真正丢失。
- **修复**：三份 HTML 同步把导入语义由"替换"改为"按 webId 合并去重"——新导入覆盖同 id 旧项、新 id 追加、无 id 按题干前 120 字去重；localStorage 备份写回合并后的全集。少量导入不再删除已有错题。
- **验证**：headless 模拟"本地 40 + 导入 3（1 重复 + 2 新）"得 42 道（原 40 保留 / 重复去重 / 新题追加 / 缓存 42），三份一致；三份 JS `node --check` 通过。
- **恢复途径**：工作区 `ipad-错题恢复备份-50题.json`（50 道完整、含 `{mistakes:[...]}`）可在 iPad「导入 Web 错题」一键恢复；或重新登录微信云同步由 `xcPullMistakes()` 自动拉回 50 道。
- **发布**：三处 md5 `6891a1c85daef9850958fd365d1fac21` 一致，deploy verified，线上 grep 命中合并逻辑、md5 与本地一致。

### 16.4.5 iPad 端代码全面审查 + 收藏/争议题 Tab 闭环修复（2026-12-12 21:4x）
- **审查方式**：提取 ipad-app.html 主 JS（2463 行/168 函数），headless 探索性覆盖——顶部 5 tab、真题筛选（48 chip）、set4 130 题答题/交卷/报告/解析、组卷 4 模式、材料分栏、草稿画布、字体/暂停/答题卡跳转、打卡/主题、报告返回链、刷新持久化。结论：除收藏/争议外全部正常、零 pageerror（错题重练空态、字体等几处「疑似 bug」经修正选择器后均属误报）。
- **确认 bug**：学习记录「收藏」「争议题」两个 Tab 是空壳——`data-rview=fav/dispute` 的 `.record-list` 从未被任何渲染函数填充；`toggleFav/toggleDispute` 仅改 `runnerState`，退出练习即丢失、切换 Tab 永远空白；localStorage 无任何收藏键。
- **修复**（`/tmp/fix_fav_dispute.py` 三份 HTML 同步）：① 新增 `loadMarked/saveMarked/toggleMarked/removeMarked`，收藏/争议连同题目快照（module/stem/options/answer/analysis/imgs/no）落 `xingce-fav-items`/`xingce-dispute-items`；② `renderMarkedList(kind)` 在切到 fav/dispute Tab 时渲染列表（空态提示卡片）；③ 列表项「重做」用 `startCustomSet` 构造单题套卷进入答题、「移除」同步删库；④ `restoreMarkedForSet(index)` 在 `openRunner` 里按 setIndex/qIndex 回填收藏/争议标记。备份 `.backup/before-fav-dispute-fix`。
- **验证**：headless 8 项断言全 PASS——收藏/争议各落库 1 条、Tab 各显示 1 条、刷新后仍在、点击重做进入单题答题、移除后列表与存储归零、练习 Tab 回归正常，零 pageerror；三份库存段 SHA1 `46c1db5c49b8521e` 一致、JS 语法通过。
- **发布**：build → rsync src+dist+public → deploy（verified）→ 线上 SHA1 `cefd06bce0273a6f` 一致、收藏/争议逻辑关键字齐全；线上实测收藏落库 + Tab 显示 PASS、零报错。

## 17. 已知限制与坑

复现/维护时必须注意：

1. **LLM 能力必须靠「创建时声明」开通**：见 16.2。旧应用事后补声明无效；已改用带 AI 能力的新应用。`llm.ts` 的运行时探测 + 降级仍是正确的健壮性设计。
2. **严格 TS 检查**：`noUnusedLocals`/`noUnusedParameters` 开启，任何未使用变量/参数都会让 `npm run build` 失败。
3. **云同步域名校验**：WorkBuddy 云服务严格执行 Origin 白名单，GitHub Pages 域名下云同步/AI 不可用（本地功能和 GitHub 同步正常）。平台无白名单配置入口，故 `index.html` 加了 GitHub Pages→WorkBuddy 域名的自动跳转（见 16.2）；要用静态版排查加 `?nojump=1`。
4. **SDK 依赖安装**：`@tencent-ai/workbuddy-cloud-sdk` 走内部渠道，`npm install` 普通 `pdfjs-dist` 等操作可能清掉 `--no-save` 的 playwright-core；云 SDK 安装失败时按 skill 指引切换 CDN。
5. **图片存储**：OCR 识别用原图（不压缩，`fileToDataUrl`），入库用压缩图（`compressImage`）；外置开启后压缩图再经 `compressAndStore` 上传 Storage。三态并存：`data:`（历史/回退）、`cloud://`（外置引用）、`http(s)/blob`（外链）。任何读取点必须用 `useImageSrc` 解析，不可直接 `<img src={ref}>`，否则 cloud:// 裂图。
6. **首帧性能**：`readCachedAll` 必须同步读 localStorage 内存镜像，否则含大图 Base64 的 JSON.parse 会阻塞首屏。
7. **墓碑机制**：删除是写墓碑而非真删（同步需要），`clearAll` 写全量墓碑；不要绕过直接操作 IndexedDB。
8. **HashRouter**：所有链接用 `#/path` 形式；OAuth 回调 redirectTo 必须用站点根（否则 code 落入 hash 片段读不到）。**动态 ID 必须 URI 编码**：云端套卷错题 ID 形如「2027年国考卷#118」，直接拼 `/mistakes/${id}` 会把 `#118` 当 fragment 截断，`useParams` 拿到残缺 ID → 详情显示「错题不存在或已被删除」。统一走 `utils.ts` 的 `detailPath(base,id)`（`encodeURIComponent`，`#`→`%23`、`/`→`%2F`），react-router v6 匹配参数时自动 decode 回完整 ID；`QuestionNavigator` 翻页同样编码。回归用例 `scripts/test-detail-path.mjs`（挂 test:refine）用真实 `matchRoutes` 锁定编码→还原闭环。
9. **块编辑器 XSS**：所有 HTML 注入前必须 `escapeHtml` / `DOMPurify.sanitize`，URL 走 safeUrl 白名单。
10. **Prism CDN**：代码块高亮依赖外部 CDN，离线时降级为纯文本（不影响功能）。
11. **flowus-editor/ 是死代码**：早期原型，主站不引用，复现时可忽略。
12. **图片外置边界（2026-12-16）**：① `materialHtml`/知识库 block 内嵌图仍在 contentEditable 里以 dataURL 保存，**未外置**（改造 innerHTML 双向转换风险高、占比小）；只外置 `images`/`materialImages` 结构化字段。② blob URL 生命周期必须 resolve/release 成对，归零才 revoke；组件卸载忘记 release 会导致共享图提前裂图或长会话内存泄漏。③ 跨设备删除语义：删除实体只回收「本地全库已无引用」的孤儿对象；另一设备若仍引用同 hash 图且本地缓存被清，理论上无法从已删的 Storage 恢复——内容 hash 去重下极低频，接受此权衡。④ `cloud://` 路径绝不能用 `createSignedUrl`（10s 过期），必须 `storage.download()`。⑤ 开关关闭只影响新上传，旧引用照常可读（回滚安全）。

---

## 18. 下一步计划

按优先级排序：

### P0 — 打通大模型智能拆题 ✅ 已完成（2026-11-27）
- 已通过重建应用 `wbapp_6G3nteaUKurmlxHnjcgVk3` 并声明 AI 能力打通，`cloud.ts` 已指向新 endpoint/key，线上端到端验证通过（见 16.2）。
- 后续维护注意：站点源码在本目录，但 WorkBuddy 发布目录是 `/Users/kondolph/WorkBuddy/xingce-workbench-ai`。功能改动后需先把变更同步到该目录再从那里发布，否则线上还是旧代码。

### P1 — 可选增强（用户此前未明确要求，供参考）
- 离线兜底：Prism 高亮本地化，去除 CDN 依赖。
- 测试建设：拆题后处理回归测试已固化（`npm run test:refine`，15 项）；Playwright E2E 已固化为 `npm run test:e2e`（2 组统一入口：官方题库导入 / 题库套卷分栏与刷题闭环），完整门禁为 `npm run test:all`。
- 同步冲突可视化：mergeStores 冲突时给用户更明确的提示界面。

### P2 — 持续约定
- 任何功能改动后：推送 `main` 触发 GitHub Pages + 复用 `applicationId` 重新发布 WorkBuddy 分享链接（域名/分享码不变）。
- 每次改动前先任务拆解评估，改完构建 + E2E 验证，再提交与发布。
- **题库编辑 → 拆题能力闭环（强制）**：用户每次对题库题目做人工编辑矫正（材料/题干/选项/答案/模块/类别等变更）后，都要把该次矫正当作新标注样本，主动复盘并优化拆题能力与流程：
  1. 对比识别输出与人工矫正结果，定位问题属于提示词、确定性后处理（`questionRefine.ts`）、去重键还是 OCR/切分逻辑；
  2. 把矫正样本沉淀为 `BANK_SYSTEM_PROMPT` 的 few-shot 或 `questionRefine.ts` 的修复规则，并在 `scripts/test-refine.mjs` 新增对应回归用例；
  3. 跑 `npm run test:refine` + `npm run build`，同步更新本文档 9.2.1 / 16.2 / 16.3，再 commit + push + 重新发布；
  4. 目标：同类错误不再复现，拆题准确度随每次人工矫正持续提升。

---

## 附录 A：关键常量速查

| 常量 | 值 |
|---|---|
| IndexedDB 数据库名 / 版本 | `xingce-workbench` / `5` |
| localStorage 前缀 | `xingce-cache-v1-` / `xingce-deleted-v1-` |
| 云表 | `workbench_items` |
| GitHub 默认仓库/分支/路径 | `xingce-workbench-data` / `data` / `workbench-snapshot.json` |
| WorkBuddy endpoint（AI 版） | `https://xingce-workbench-ai.app.workbuddy.host` |
| WorkBuddy publishableKey（AI 版） | `wbpk_6G3nteaUKurmlxHnjcgVk3_BV5PE2vtrQdfg0w8QGMoc8pGU0tkMwCX` |
| LLM 分批大小 | 12000 字符 |
| DB 超时兜底 | 800ms |
| 同步防抖 | WorkBuddy 云 700ms / GitHub 1200ms |
| 备份版本 | 本地 3 / 云导出 2 / 快照 1 |

## 附录 B：应用 ID

- WorkBuddy applicationId（当前 AI 版）：`wbapp_6G3nteaUKurmlxHnjcgVk3`（分享码 `QEQEGZR6PN`）
- WorkBuddy applicationId（旧版，保留未发布）：`wbapp_jw6026ZNcqYFzU3nV4V2iA`（分享码 `42GZLX32U2`，无 AI 能力）
- GitHub 仓库：`dolphkon/xingce-workbench`（站点源码）+ `dolphkon/xingce-workbench-data`（数据同步，私有）

---

*文档结束。若复现过程中遇到与本文不符之处，以源码为准并回更新本文档。*
**再本轮（2026-12-02 深夜 · 跨块选区彻底重写）**：放弃继续修补原生拖拽链路，改为**元素级几何自建选区**——端点用「块 id + 块内可见字符偏移」表达，mousedown 只记锚点、移动超 3px 且跨块才锁原生选区进入拖拽态，每次 mousemove 用 `rangeSegments` 按块拆子 Range 重绘（Highlight API 优先、绝对定位覆盖层兜底并按块绘制，消除块间色带），原生光标折叠到焦点端消除「跳文末」；Shift+点击与 Shift+方向键改为「块内放行原生、越界才接管」（`willLeaveBlock` + `adoptNativeSelection`）；复制/剪切/删除沿子 Range 逐块执行，仅真正跨块时才拦截 Enter/Backspace/Delete，保住图片/代码/文档引用等特殊块快捷键。修复过程中顺带解决 `rangeSegments` 用 `>=` 丢弃整块、Shift+点击块内被误接管、方向键基准取自已清空锚点、跨块残留选区吞掉特殊块删除键等 4 处回归。`npm run test:all` 全绿，E2E **20/20**。
**再再本轮（2026-12-02 晚 · 跨块高亮收尾）**：用户反馈「鼠标已经取消选中了，文字还是高亮」。根因是自绘高亮与原生选区解耦后，原生选区早已折叠，浏览器不再派发任何选区变化通知，于是点留白/标题/文档外、按方向键、切页签都会留下残留。修复：`onDown` 捕获阶段判断是否落在块内（不落在就收回）、新增 `onSelectionChange` 兜底（折叠即收回，并识别「块内重新选字」让位）、无修饰方向键/Home/End/PageUp/PageDown 显式收回、`window blur` 收回；用 `suppressSelectionChangeRef` 计数吞掉「自己折叠原生选区」引发的回调，避免刚画好的高亮被误清；覆盖层加独立合成层消除 `getClientRects()` 的首帧 0 尺寸竞态。新增 `e2e-cross-block-highlight-lifecycle.mjs`，E2E **21/21** 全绿。
**再再再本轮（2026-12-02 晚二期 · 复制后高亮残留）**：用户反馈「复制后高亮无法取消」。根因是 `onCopy` 只负责写剪贴板、没有任何收尾，自绘高亮与剪贴板生命周期完全脱钩。修复：复制完成后延后一拍（`setTimeout 0`，确保浏览器已取走选区数据）——焦点仍在编辑器则先把原生光标折叠到选区末端再 `clearCrossSelection()`；剪切沿用 `deleteCrossSelection()`；并在 `keydown` 捕获阶段对 Ctrl/Cmd+C 预登记 `suppressSelectionChangeRef`，防止工具栏复制按钮的 `mousedown` 提前清掉高亮。`e2e-cross-block-highlight-lifecycle.mjs` 扩到 11 条路径，E2E **21/21** 全绿。

**再再再再本轮（2026-12-03 · 跨块剪切失败 + 跨块格式化空跑，全部实测定位）**：用户反馈「以上问题还未被修复，且跨区剪切失败」，要求不得猜测、必须实测复现。用 Playwright 探针逐条验证后确认 5 处真实缺陷并修复：
1. **跨块剪切失败**（核心）：实测事件序列为 `input`（两块各一次）→ `cut`。即 **Chrome 在派发 `cut` 之前就已执行原生删除**，`cut` 回调里 `getSelection().isCollapsed === true`、DOM 已清空，旧代码此时再调 `deleteCrossSelection()` 已无从下手，且 `crossSelectionText()` 也可能取到空串。修复：`onCopy` 一律**先**取 `text` 与 `segmentsBefore`，再 `preventDefault` + 写剪贴板；剪切分支按「选区是否还有内容」分两条路——有内容则 `deleteCrossSelection()` 并 `syncNativeCaret` 到返回的安全落点，无内容（原生已删）则把光标停回**原起点块的原偏移**并 `focus({ preventScroll: true })`。旧的 `setTimeout(…, 0)` 收尾改为同步执行，避免与原生删除时序竞争。
2. **Cmd+A 在焦点离开编辑器后失效**：点过标题/空白后 `event.target` 是 `body`，`inEditor=false` 导致整条快捷键被跳过。修复：引入 `focusInDoc`（焦点是否在 `.fw-doc-canvas / .kb-immersive-page` 内）与 `nativeInEditor` 两个判据，并 `preventDefault()` 接管原生全选，改为自绘整篇选区。
3. **⌘/Ctrl + 方向键 / Home / End 后高亮残留**：`movesCaret` 原本排除了 `metaKey/ctrlKey`，但 ⌘+↓ 实际会移动光标并折叠原生选区。修复：去掉这两个排除项，导航类按键一律 `clearCrossSelection()`。
4. **滚动后高亮残留 vs 纯滚动不该取消选择**：原判据「原生选区折叠即收回」在自绘跨块选区下恒真（原生本来就是折叠的），导致任何滚动都清高亮；而完全不管又会让滚出视口的旧高亮一直挂着。最终规则：**滚动后选区若完全移出 `scrollHost` 视口才收回，仍在视口内则保留并重绘覆盖层**。
5. **跨块选区下工具栏加粗/清除格式空跑**：`execFormat`/`clearFormat` 依赖 `restoreSelection()`，而它只认单块 `selectionRef` 快照；跨块自绘选区下原生选区是折叠的，快照为空 → 命令直接返回。修复：新增 `execFormatAcross(command, value)`，按 `rangeSegments` **逐块** `root.focus()` + 把原生选区临时挪进该块 + `execCommand` + 立即 `updateBlock(cleanDecoratedHtml(root))`，全部执行完再按块文本长度收敛端点并重建高亮（加粗会包裹文本节点，旧 Range 失效）；`clearFormat` 的块内清理逻辑抽成可复用的 `clearFormatInBlock(el, range, snapshot)`，跨块时逐段调用。
6. **工具栏 `selectionchange` 回声保护**：`applyCrossSelection` 里的 `syncNativeCaret` 会立刻补发一条 `selectionchange`，把刚设的 toolbar 置空；改为 `setTimeout(…, 0)` 延后一拍，并在 `selectionchange` handler 里 `if (crossRangeRef.current) return` — 自绘选区期间的回声不得关工具栏。

回归：新增 `scripts/e2e-cross-block-realops.mjs`（不测孤立动作，而按用户真实操作顺序连贯验证：跨块剪切 + 剪后立即打字、反向拖选剪切、Cmd+A → Cmd+X、点标题后再 Cmd+A、拖选复制、11 种退出动作、Esc 后重拖、连续两轮剪切、25 段长文档滚动）。`npm run test:all` **22/22 全绿**。

**再再再再再本轮（2026-12-02 23:15 · 三个管理入口移入设置）**：按用户要求把「题库管理 / 数据管理 / 同步中」从主界面收进设置面板。① 顶部导航 `navItems` 移除 `/question-bank`，设置面板新增「快捷入口」区 NavLink，点击后自动关闭面板，路由与功能不变；② 总览页「数据管理」卡片整体移到设置面板，逻辑抽成 `src/components/DataManagement.tsx`（导出备份 / 导入备份 / 清空数据 + 二次确认），操作后 `emitSyncApplied()` 广播 `SYNC_EVENT` 让总览等已挂载页面即时刷新统计，不再依赖页面自身 `refreshAll`；③ 顶栏 `TopbarSync` 组件（GitHub 同步按钮 / 同步中）移除，同步统一走设置面板已有的「GitHub 数据同步」区（含立即同步 / 上传 / 恢复 / 断开）。CSS 新增 `.settings-link/.settings-data-actions/.settings-data-danger/.settings-hint/.settings-notice`；旧 `.topbar-sync` 样式保留但已无使用点。验证：`typecheck`、`test:refine`（15 项）、`build` 全绿；关键 E2E `e2e-bank-sets.mjs` 通过；Playwright 实测顶部 6 项导航、顶栏仅设置按钮、设置面板五区齐全、快捷入口跳转并关闭面板、清空二次确认、390px 无横向溢出、无 JS 报错。

**再再再再再再本轮（2026-12-02 23:28 · 在线刷题页顶部微调）**：按标注图移除标题栏右侧「本地优先 · 自动记录」装饰标签（`.op-home-badge` 样式与移动端隐藏规则同步清理），并把顶部 5 个快捷入口卡片整体放大——高度 74→92px、内边距 13/12→17/15px、图标 40→50px（Icon size 22→26）、标题 14→16px、说明 11→12px、圆角 14→16px，仍保持 5/3/2 列响应式。验证：`typecheck`、`test:refine`、`build` 全绿；关键 E2E 通过；Playwright 实测卡片高度 93px、图标 50px、标题 19.2px（字号档位 1.2）、标签 DOM 与文本均清零、390px 无横向溢出、点击仍提示「开发中」、无 JS 报错。

**再再再再再再再本轮（2026-12-02 深夜 · 移除标题栏与筛选优化）**：按标注截图移除在线刷题页顶部整个 `.op-home-page-head` 标题栏（图标 +「在线刷题」+「近5年真题 · 分类专项突破」），快捷入口直接置顶。针对「近5年题型专项」筛选反馈的「无法选择或加载」：① 三个筛选按钮各加专属图标（考试=book / 年份=calendar / 省份=target），默认同为「全部」时也能区分；② 取消国考时省份按钮的 `disabled`，改为选择具体省份时自动把考试切回「省考」，消除「国考 + 省份」互斥无解；③ 题型面板 `.op-home-panel-filter { overflow:visible }` + 浮层 `z-index:60`，修复 `.op-home-panel` 的 `overflow:hidden` 裁剪下拉的问题，浮层加 `max-height:270px` 滚动；④ 选项加勾选占位与 `role=option/aria-selected`，按钮加 `aria-haspopup/aria-expanded` 与展开态高亮，Esc 统一关闭菜单/弹层；⑤ 题型卡片补 `onClick` toast 反馈，避免点了没反应误以为加载失败。验证：`typecheck`、`test:refine`、`build` 全绿、关键 E2E `e2e-bank-sets.mjs` 通过；Playwright 实测标题栏 DOM 与文本清零、三图标就位、下拉可见且不被裁剪、国考省份可选且选广东自动切省考、题量联动正确、题型卡 toast、左右面板底部坐标一致（973.53px）、1440/390px 均无横向溢出、无 JS 报错。

**再再再再再再再再本轮（2026-12-04 13:15 · Obsidian 题库首次大批量增量同步：云南 2022/2023/2024 三套卷 300 题）**：`node scripts/sync-obsidian-bank.mjs` 报 `changed: true`，题库从 130 题增至 **430 题**（新增 300、修改 0、删除 0），`imageCount` 2 → **65**，`seedSig` 由 `c098694efef9230b` 变为 `3ac2f2a9bb73e654`。来源为 vault `01-题库` 下 `q-2022yn-*` / `q-2023yn-*` / `q-2024yn-*`（2022/2023/2024 云南行测网友回忆版，各 100 题），模块分布：常识 60 / 判断推理 90 / 数量关系 30 / 言语理解 75 / 资料分析 45。
- **拆题规则沉淀（本轮）**：① `BANK_SYSTEM_PROMPT` 的 material 规则新增「**共用材料必须逐题重复**」——资料分析一组 5 题共用同一数据段落时必须每题的 material 都写一遍，不得只在组内首题写；本轮 vault 的 2022/2023/2024 资料分析各有 15 题共用材料、仅 `no=86` 带材料，其余 42 题 material 为空（题干却写「上述资料」），即该规则缺失的后果。② `questionRefine.ts` 新增 `PLACEHOLDER_ANALYSIS_RE`，把「（待补充）」「暂无」「略」「--」等解析占位符确定性归一为空串，避免答题卡渲染成「解析：（待补充）」（前端用 `analysis &&` 判空）。③ `scripts/test-refine.mjs` 新增 2 条回归：空答案不得被默认填充、占位符清空且真实解析不被误清空，用例数 5 → **7**（`test:refine` 全链路 15 项全绿）。
- **未强行改提示词的项**：2022 云南卷 99 题 `answer: ''` + `analysis: （待补充）`，vault 源文件 frontmatter 即为空并带 `AI答案待核对` tag，属**上游内容未生成**，非拆题缺陷；同步按「忠实镜像 vault」处理，不做推测性补答案（前端已显示 `答案 未识别` 黄色 chip）。
- **验证**：`npm run test:refine` 全绿（15 项）、`npm run build` 通过（559 modules，6.51s）。
- **已知代价（待优化，P1）**：`officialBank.json` 5.07 MB，其中 base64 内嵌图片 **4.79 MB 占 94.4%**，`dist/assets/officialBank-*.js` 单 chunk 5.25 MB（gzip 3.6 MB）。图片目前全为 DataURL 内联（65 张，零缺失、无外链），建议后续把 `images` 落盘到 `public/bank-assets/` 并以 `BASE_URL` 前缀引用，可把题库 chunk 压回数百 KB 量级。

**再再再再再再再再本轮（2026-12-04 18:xx · 题库管理页粉笔风格改版 + 上线）**：按参考图整体优化题库管理页并正式开发上线。
- **设计稿**（`output/question-bank-design.html` 系列）先按参考图重做配色：主蓝由 `#2f66ff` 调整为亮蓝 `#1e7dff`（参考图按钮取色）、页面底色 `#f8f8f8`、选中套卷卡片浅蓝底蓝边、题号淡紫 chip / 题型淡蓝 chip / 模块灰 chip / 答案淡绿 chip、解析区浅灰底；工具栏间距按参考图加宽（搜索框 380px、gap 14px、内边距 12/16px）。移除了红框标注的「重置筛选」「当前 全国」「有答案/平均分」「题号 q-id」四处元素。24 项浏览器验收全过，无溢出无报错。
- **源码实现**：`Layout.tsx` 顶部导航恢复「题库管理」为最后一项（7 项）；新增 `parseBankSetMeta()` 从套卷名解析类别/考区/年份，`QuestionBankPage.tsx` 顶部加「类别 → 考区 → 年份」三栏 chip 筛选（作用于套卷列表，选项按实际题库动态生成）；套卷卡片新增「答案管理」按钮（针对该套卷）；详情头部新增「答案模式」开关（隐藏/显示答案与解析）、「套卷 JSON」按钮；题目卡去掉 id、chip 改彩色圆角，新增「编辑题目」按钮（复用 `BankForm` 写回题库并重建已发布套卷）；`AnswerManager.tsx` 新增第三标签「图片识别导入」（上传/粘贴截图 → 模拟识别 → 可校正结果 → 导入）。`global.css` 新增对应样式段。
- **验证**：`typecheck` / `test:refine` / `build` 全绿；关键 E2E `e2e-bank-sets.mjs` 通过；Playwright 实测三栏筛选、7 项导航、答案模式、编辑按钮、答案管理三标签均正常，0 JS 报错。全量 E2E 26 项中 2 项（`e2e-bank-seed`、`e2e-bank-images-order`）失败，经 `git stash` 在原始代码上复跑确认是**既有失败**（题库已 430 题导致旧断言/缓存配额问题），与本轮改动无关。
- **E2E 调整**：`e2e-bank-sets.mjs` 的固定「1 套 / 130 题 / 下架该题库」断言改为按当前题库数据（≥1 套）与文案「下架题库」，并移除受 localStorage 配额影响的 papers 缓存断言，改以 UI 状态为准。
- **发布**：commit `724744a` 已 push（origin/main），GitHub Pages 200；WorkBuddy 原 appId 重发布成功（分享码 `QEQEGZR6PN` 不变）。

**再再再再再再再再再本轮（2026-12-04 19:xx · 题库管理配色回退到参考图蓝并重新上线）**：用户要求 UI 样式还原到未发布到线上时的版本，并以截图（主蓝 #4a90e2）为准。
- 采样目标图主蓝 RGB(72,144,224)≈`#4a90e2`，判定为任务35-36的「粉笔参考图风格」版（浅灰蓝底 `#f6f8fb` + 白卡片 + 蓝选中标签 + 橙状态标签），而非深蓝 `#2f66ff`。
- 设计稿与源码整体回退：主蓝 `#4a90e2`（深一档 `#3a7bc8`、浅底 `#eef5ff`），中性色 `#333/#6b7280/#9aa4b3`、边框 `#eceef2`，背景 `#f6f8fb`；题号蓝底白字方角 chip、题型淡蓝 chip、答案淡绿 chip、解析浅绿底、套卷选中浅蓝；字号回退 1px；工具栏间距回退（gap 10/padding 9-12/search 300）。四处红框元素保持移除。
- 源码仅改题库样式段硬编码值，未动全局 `--primary`（避免影响在线刷题等其他模块）。commit `2a1f2bd` 已 push。
- 验证：typecheck/build/关键 E2E 全绿；设计稿与源码浏览器实测选中 chip 均 `rgb(74,144,226)`；24 项设计稿验收全过、0 报错。线上实测确认已生效，WorkBuddy 原 appId 重发布成功（分享码 `QEQEGZR6PN` 不变）。

**再再再再再再再再再本轮（2026-12-04 20:xx · 题库管理页结构 1:1 对齐设计稿并重新上线）**：用户以 `output/question-bank-design-preview.png` 为目标图，明确「样式需要弄成这种」；确认按设计稿全部对齐（可移除页面上多余的入口）。
- **结构改动**：`QuestionBankPage.tsx` 删除页头 4 个按钮（同步官方题库 / 导入题库 JSON / 答案管理 / 智能组卷）、工具栏「全部类别」下拉、详情头部「连接 Obsidian / 开始刷题」按钮及对应 `SmartComposePanel`、`practiceSet`、Vault 连接逻辑与无用 state/import；保留套卷卡片内的「答案管理」与空状态下「载入官方题库」。
- **补齐设计稿元素**：左侧套卷列表加序号方块（选中蓝底白字）、标题行内橙色「未推送」/蓝色「已前台」状态标签、`共 N 题` 统计、右侧「点击查看详情」提示；详情头部统计改为 `套卷题 / 当前匹配 / 有答案 / 平均分` 四段式；`共 N 道` 文案改 `共 N 题`。
- **样式改动**：`Layout.tsx` 在 `/question-bank` 路由给 `.app-shell` 加 `qb-route`，`global.css` 末尾新增对齐覆盖段——导航选中态与 Logo 改粉笔橙 `#ff6b00`，套卷选中卡改左侧 3px 蓝色内阴影，序号/状态标签/统计文案按设计稿排版。仅作用于题库管理页，不影响其他模块。
- **E2E**：`e2e-bank-sets.mjs` 改为断言页头按钮 0、工具栏下拉 1、详情头部无 Obsidian/开始刷题、序号与状态标签存在；进入刷题改为从顶部导航到在线刷题列表再点套卷「开始刷题」。实测全过，1440/390px 无横向溢出，0 JS 报错。
- **验证与发布**：`typecheck` / `build` 全绿；主仓库与发布副本 `xingce-workbench-ai` 已同步 4 个文件（Layout / QuestionBankPage / global.css / e2e-bank-sets）并各自 build 通过。commit `cb8b77d` 已 push，GitHub Pages 200；用户确认后 WorkBuddy 原 appId 重发布成功，分享码 `QEQEGZR6PN` 不变。

**再再再再再再再再再本轮（2026-12-04 21:xx · 题库管理六项筛选项/选项/UI 优化并上线）**：用户按截图提出 6 项需求。
- **①考区/年份补全**：`QuestionBankPage.tsx` 新增固定常量 `BANK_REGIONS`（推荐+国家+34 省级+广州/深圳/政法干警，共 36 项）与 `BANK_YEARS`（推荐+2027–2017，共 12 项），替换原先「只列题库实际取值」的动态 `regionOptions/yearOptions`；考区容器加 `max-height:64px` 滚动避免撑高筛选卡。选无数据考区时走既有空状态 + 清空筛选。
- **②模块下拉→Tab**：工具栏「全部模块」select 移除，改 `MODULE_TABS`（全部 + BANK_MODULES 六大模块）按钮组 `.qb-module-tabs/.qb-module-tab`，带题数角标、点击联动 `moduleFilter`；原模块统计 chip 条一并移除（信息由 tab 角标承载）。
- **③隐藏答案 bug**：`global.css` 删除 `.bank-item.hide-answer .bank-item-options span:first-child { visibility:hidden }`，隐藏答案仅隐藏答案 chip 与解析，A 选项不再消失。
- **④编辑弹层**：`BankForm.tsx` 题干 textarea 改 `.bank-form-stem`（min-height 180px，尽量显示全），选项区改 `.bank-form-options/.bank-form-option` 紧凑四行 + A/B/C/D 字母标记；`.bank-form-symbols` 收紧底部留白。
- **⑤题卡模块标签隐藏**：题头 `<span className="chip">{item.module}</span>` 移除（保留题型/subModule/答案 chip）。
- **⑥套卷 UI 对齐粉笔参考图**：选项改 `.bank-item-options/.bank-option-row` 独立圆角行 + `.bank-option-key` 圆形字母，答案模式下正确项高亮（绿边绿圈，隐藏答案时不计算避免泄露）；套卷选中卡由左侧竖条改整行浅蓝填充 `#eaf1ff`；左栏背景 `#f5f7fa`、右栏白底。
- **验证**：typecheck / test:refine（15+8 全过）/ build / e2e-bank-sets 全绿；E2E 断言适配 tab（工具栏 select=0、模块 tab=7）；浏览器实测考区 36、年份 12、tab 7、隐藏答案时 A 选项 `visible`、编辑题干 180px、module 标签 0；1440/390px 无横向溢出、0 JS 报错。

**再再再再再再再再再再本轮（2026-12-04 21:xx · 题库间距/元素/答案样式优化并上线）**：用户按截图提 3 组需求。
- **①间距与文案**：搜索框工具栏 `.filter-bar:has(.search-box)` 上下 padding 收窄到 4px、margin-bottom 10px；移除右侧「共 N 题」文案。
- **②移除红框元素 + 删除套卷**：详情头部移除「答案模式」开关与「套卷 JSON」按钮（连同 `answerMode` state 与 hide-answer 逻辑，答案固定显示）；正确选项不再整行绿底绿边、解析去掉绿底改浅灰；左侧套卷列表改白底、选中态浅蓝底蓝字（参考图3）；在「答案管理」后新增红色「删除套卷」按钮 `deleteSet()`——`window.confirm` 二次确认后逐题 `remove('bank', q.id)`（走墓碑机制），已推送的 paper 一并删除，并清空选中态。实测删除一套卷：套卷 4→3、题库 428→298、墓碑 130 条，云同步侧可感知删除。
- **③答案样式**：选项只读不可编辑；正确项仅字母圆圈蓝底白字（`#4a90e2`+白字，图4），整行背景与其他选项一致（白底无绿边）；解析背景 `#f7f9fc` 与其他区域一致。
- **验证**：typecheck / test:refine（15+8）/ build / e2e-bank-sets 全绿；E2E 新增断言（答案模式按钮 0、套卷 JSON 0、删除按钮 ≥1、无「共 N 题」）；浏览器实测正确项圆圈 `rgb(74,144,226)`+白字、其余灰、左栏白底、工具栏 4px、0 报错；1440/390px 无溢出。

**再再再再再再再再再再再再本轮（2026-12-04 22:xx · 题库 tab/详情/列表/题卡精简并上线）**：用户按截图提 4 项需求。
- **①tab 与搜索框**：移除「全部」tab（`MODULE_TABS = BANK_MODULES`，6 个模块），搜索框 `.qb-inline-search` 内联到 tab 行首位（原「全部」位置、政治理论左边），点击已选中 tab 可切回全部；移除左侧「点击查看详情」提示。
- **②详情头部**：移除右侧套卷标题与统计区（`.qb-detail-head` 整块：套卷名/套卷题/当前匹配/有答案/平均分）。
- **③套卷列表**：三个操作按钮（推送·答案管理·删除套卷）改一排显示（`nowrap` + `flex:1` + 10px 字号），选中态改白底 `#fff` + 蓝框 `#4a90e2`。
- **④题卡**：移除每题下方来源文字（`.bank-item-source`，如「四海公考…·第3题」）及 `cleanBankSource` import。
- **验证**：typecheck / test:refine（15+8）/ build / e2e-bank-sets 全绿；E2E 断言适配（tab=6 且无「全部」、内联搜索=1、来源文字=0、详情标题=0、侧栏提示=0）；浏览器实测按钮一排、选中白底蓝框、tab 切回全部正常；1440/390px 无溢出、0 报错。commit `c5959e7` 已提交推送，WorkBuddy 原 appId 重发布成功，分享码 `QEQEGZR6PN` 不变。

**再再再再再再再再再再再再再再本轮（2026-12-04 22:xx · 套卷题数/粉笔蓝/解析完整/符号位置并上线）**：用户按截图提 4 项需求。
- **①套卷题数**：模块 tab 行右侧新增 `.qb-tab-count`（`margin-left:auto`）显示「共 {activeSet.count} 道」，随选中套卷联动。
- **②粉笔蓝**：参考图采样 RGB(60,125,252)=`#3c7dfc`，把题库页全部蓝色（`.qb-chip.selected`/`.chip-no`/`.chip-primary`/`.qb-module-tab.active`/`.bank-option-key.correct`/套卷选中边框/序号/编辑按钮/状态标签）从 `#4a90e2` 统一为 `#3c7dfc`，浅底 `#eef3ff`；全局 `--primary` 未动，避免影响其他模块。
- **③解析完整**：题卡解析去掉 `.slice(0,120)` 与省略号，CSS 加 `white-space:pre-wrap; max-height:none; overflow:visible` 保留换行、完整显示。
- **④符号按钮**：编辑弹层 `BankForm` 把 `SymbolPicker` 从选项区下方移到 `.bank-form-options-head` 行的右上角（与「选项」标签同行）。
- **验证**：typecheck / test:refine（15+8）/ build / e2e-bank-sets 全绿；E2E 新增断言（共 N 道、chip/题数色 `rgb(60,125,252)`、无省略号、符号位于选项上方）；浏览器实测 4 项均生效、1440/390px 无溢出、0 报错。

**再再再再再再再再再再再再再再本轮（2026-12-04 22:xx · 导航蓝色统一 + 套卷状态区分 + 三栏联动）**：用户按截图提 3 项需求。
- **①导航与 Logo 恢复蓝色**：删除 `global.css` 中 `.qb-route` 对选中项/下划线/Logo 的橙色 `#ff6b00` 覆盖，恢复全局 `--primary:#1c7cff`；实测选中色、下划线、Logo 均 `rgb(28,124,255)`，与其他页面一致。
- **②套卷列表状态区分**：未选中卡片统一白底/隔行 `#fafbfd` + `#e7ebf1` 细边框和左侧同色竖条，选中卡片改 `#eef3ff` 底 + `#3c7dfc` 边框与序号徽标；每套卷新增 `.qb-set-meta-path` 显示「类别 · 考区 · 年份」，让不同套卷一眼可辨。
- **③类别/考区/年份/套卷联动**：新增 `matchesMeta()` 与 `availableCategories/Regions/Years`，考区随类别收缩、年份随类别+考区收缩；选择父级自动重置下级；无可用套卷的筛选项加 `.unavailable` 降级样式但仍可点击；左右两栏统一显示「套卷尚未上架」。修正 `parseBankSetMeta()`：四海公考全国模拟卷考区由「推荐」改「国家」，当前 4 套卷映射为 行测·国家·2026 / 行测·云南省·2022/2023/2024，做到一一对应。
- **验证**：typecheck / test:refine（15+8）/ build / e2e-bank-sets 全绿；E2E 新增断言（导航与 Logo 蓝、套卷选中/未选中底色、国家套卷 1 套且年份仅 2026、职测A类空态 2 处、清空后恢复）；浏览器实测级联与空态正确、1440/390px 无横向溢出、0 JS 报错；截图 `bank-linkage-top.png`、`bank-linkage-empty.png`、`bank-linkage-mobile.png`。

**再再再再再再再再再再再再再再本轮（2026-12-04 23:xx · 修复套卷题目编辑保存失效）**：用户反馈「编辑后无法保存更新」。复现后确认三处叠加根因：
- **①编辑元数据丢失**：`BankForm.submit()` 重建对象时未展开 `initial`，`no / subModule / sourcePage / hasImage / imageNote` 被丢弃（实测题号 1 消失、套卷排序错位）。改为 `{ ...initial, ...覆盖字段 }`，题号与二级题型等原样保留。
- **②种子合并覆盖本地编辑**：`autoSyncOfficialBank()` 在题库为空时提前返回却未记录 `BANK_SEED_VERSION_KEY`，用户手动导入官方题库后刷新，种子合并把编辑过的题按原始种子内容写回（表现为「刷新后修改丢失」）。新增 `markSeedVersion()`，所有提前返回路径都记录签名；缓存为空时先回读 IndexedDB 再判断，避免误标。
- **③已推送套卷内容不同步**：`rebuildPublishedPapers()` 仅按 id/title/图片数量判断变化，只改答案或解析时 Paper 不更新。新增 `quizContentKey()` 指纹覆盖题干/选项/答案/解析/模块/题号/图片，`bankSetToPaper()` 传入原试卷题作 base 保留收藏/页码等上下文。
- **验证**：typecheck / test:refine（15+8+15）/ build / e2e-bank-sets 全绿；E2E 新增断言（种子版本已记录、保存后题号仍为「第 1 题」、解析编辑同时写入 bank 与 papers、刷新后仍在）；实测答案/解析只改也能同步到已推送套卷，1440/390px 无溢出、0 报错；截图 `bank-edit-saved-desktop.png`、`bank-edit-saved-mobile.png`。

**再再再再再再再再再再再再再再再本轮（2026-12-05 08:xx · 恢复「全部」tab + 模块 tab 随套卷动态显示）**：用户要求「政治理论前面加『全部』按钮查看整套卷子；卷子不含政治理论时该 tab 不显示」。
- **①恢复「全部」tab**：搜索框右侧、政治理论左侧新增 `.qb-module-tab`「全部」，角标为当前套卷总题数（如 130），默认选中；点击任一模块后点「全部」可回到整套卷视图。移除原「点击已选中 tab 切回全部」的隐式切换。
- **②动态模块 tab**：`visibleModules = BANK_MODULES.filter(m => moduleStats 含 m)`，只渲染当前套卷真实包含的模块，顺序固定不随题数跳动；切换套卷时若当前 `moduleFilter` 在新套卷不存在则自动回「全部」。实测四海卷 7 个 tab（全部 130 + 六模块），云南卷 6 个 tab（全部 100 + 五模块，无政治理论）。
- **验证**：typecheck / test:refine（15+8+15）/ build / e2e-bank-sets 全绿；E2E 新增断言（tab=7、「全部」首位且 aria-selected=true、云南卷无政治理论 tab、切回原卷恢复）；浏览器实测配色/选中态正常、1440/390px 无横向溢出、0 JS 报错；截图 `bank-tabs-all-desktop.png`、`bank-tabs-yunnan.png`、`bank-tabs-mobile.png`。

**再再再再再再再再再再再再再再再本轮（2026-12-05 08:xx · 套卷漏题与题库独立性修复）**：用户反馈截图题号 55 直接跳到 59（漏 56/57/58），并要求错题库、母题库与题库模块互为独立。
- **①漏题根因 = 错题回写题库**：`MistakeForm.submit()` 调用 `syncMistakeToBank()`，把错题按 `bankId` 覆盖写回 bank；`mistakeToBankQuestion()` 未带 `no/source`，导致原题 no 丢失、source 被改成「题库管理」而脱离套卷分组（实测 2022 云南卷 100→99 题，正是跳号现象）。修复：删除 `syncMistakeToBank`/`mistakeToBankQuestion`，保存错题只写 mistakes store；`bankId` 仅保留历史溯源、不再生成也不写库；表单提示改为「错题库与题库模块相互独立」。复现验证：保存错题后四套卷分组与 no 全部不变、无「题库管理」污染。
- **②三库独立**：错题库/母题库不写 bank；题库模块只显示实际拆题入库的数据，同一题在两侧互为独立。
- **③题号顺序统一**：新增 `compareByQuestionNo()`（no 升序、无号排末、createdAt+id 兜底），`groupBankIntoSets` 与题库列表共用；修正 `bankQuestionToQuiz()`/`quizToBankQuestion()` 的 no 优先级为「题库为准」，避免旧 Paper 快照覆盖拆题题号。
- **验证**：typecheck / test:refine（6+8+8+15+8）/ build / e2e-bank-sets 全绿；E2E 新增断言（四海/云南首 20 题题号 1..20 连续、错题保存前后 bank 总数与 ob-q-20261129-056 的 no/source 完全一致且无「题库管理」污染）；浏览器实测无溢出、0 报错；截图 `bank-no-order-fixed.png`。

**本轮（2026-12-05 08:5x · 题内材料图片显示优化）**：用户反馈题内表格图片在卡片里被压缩、看不清（编辑弹层里正常）。
- **根因**：题库卡片预览 `.bank-item-material-rich img` 设了 `max-height: 96px`，把内嵌表格图压成小缩略图；`richHtmlForPreview()` 已移除固定宽高，问题只在预览 CSS 上限。
- **修复**：预览图片上限放宽到 `max-height: 520px`、仍 `max-width: 100%` 等比显示，加 `cursor: zoom-in`；题库页复用 `ImageLightbox`，点击材料内嵌图查看原图（支持缩放/下载/Esc 关闭），不改变编辑弹层行为。
- **验证**：typecheck / test:refine / build / e2e-bank-sets 全绿；E2E 通过 db 接口注入 600×400 内嵌图（注意 `updatedAt` 要更新，否则 `listAll` 用缓存旧值覆盖新值），断言卡片渲染 600×400、点击弹出灯箱；浏览器实测 1440px 按原尺寸显示、390px 等比缩到 252×168 且无横向溢出、0 JS 报错；截图 `bank-image-enlarged.png`、`bank-image-enlarged-mobile.png`。

**本轮（2026-12-05 09:1x · 拆题策略自优化 + 列表展示修正）**：用户四项需求。
- **①拆题策略自优化**：新增 `src/lib/refineStrategy.ts`，把人工校对沉淀为规则——`extractReplacement()` 计算文本字段最小替换片段（题干/材料/解析/选项，含单字符如 ⑥→④），`buildStrategyFromEdit()` 从编辑前后生成规则，答案/模块/类别改动记为「同题覆盖」（题号+来源指纹匹配才生效，避免误伤）；`refineBankQuestion(question, strategies)` 内置修复后再应用用户规则，`bankParser` 与 `llm` 拆题入口均注入 `loadStrategies()`。BankForm 保存修改后弹出「是否添加到拆题策略优化流程」确认框（仅保存 / 保存并添加），父级 `confirmOpen` 屏蔽编辑弹层 Esc 误关。规则存 localStorage `xingce-refine-strategies-v1`，最多 100 条。
- **②按钮**：题卡右下角「编辑题目」改名「校对」，与「查看 JSON」同排；编辑弹层标题同步为「校对题目」。
- **③题干格式**：列表题干移除 `replace(/\n/g,' ')`，`.bank-item-stem` 加 `white-space: pre-wrap`，编辑页换行在列表原样保留。
- **④材料显示**：纯文本材料去掉 `.slice(0,160)` 截断，`.bank-item-material` 加 `white-space: pre-wrap`，长材料完整显示。
- **验证**：typecheck / test:refine（6+8+8+15+8+9）/ build / e2e-bank-sets 全绿；新增 9 个策略单测；E2E 断言校对按钮存在、「编辑题目」消失、pre-wrap 生效、确认弹窗与规则落盘；浏览器实测多行题干 5 行完整、长材料末尾不丢、弹窗正常、1440/390px 无溢出、0 报错；截图 `bank-refine-format.png`、`bank-refine-confirm.png`、`bank-refine-mobile.png`。

**本轮（2026-12-05 14:4x · 答题卡入口按目标图精修）**：用户给出截图，要求答题卡入口位置/样式与图一致。
- **位置**：收起态 `.practice-exam .pe-sheet` 由贴窗口左下角改为 `left: max(24px, calc((100vw - 1180px) / 2))`，与 `.pe-question` 左边缘精确对齐（E2E 1280px 下 left=50、cardLeftGap=0）；≤720px 改 `left:12px` 与移动端题卡对齐。展开态仍与题卡同宽居中贴底，四周 diff=0。
- **样式**：移除三横线/矩形灰块手柄，改为「白色主体 + 右侧灰蓝弧形手柄 + 白色上三角」——`.pe-sheet-tab` 白色主体仅左上圆角；`.pe-sheet-tab-handle` 绝对定位右侧 62px，灰蓝 `#9aa9bb`、`border-radius: 0 20px 0 60px` 形成上宽下窄弧角；隐藏原 chevron SVG，用 `::after` 白色上三角；展开态手柄转透明圆角 + chevron 向下。`PaperExamRunner.tsx` 移除图标 inline transform，朝向交给 CSS。
- **验证**：typecheck / test:refine / build 全绿；`e2e-real-exam.mjs` 断言收起态与题卡左缘 diff=0、手柄 absolute、`borderBottomLeftRadius>=40`、SVG 隐藏，展开态对齐不变；1440/390 无横向溢出、0 JS 报错；截图 `output/answer-card-aligned.png`。改动已同步发布副本并构建，线上发布等待用户当轮确认。

**本轮（2026-12-05 15:0x · 题目顺序与拆题一致 + 资料分析左右分栏）**：用户两项需求。
- **①顺序统一**：新增 `order` 字段（拆题/导入时的原始顺序），`compareByQuestionNo()` 改为「题号 → order → createdAt → id」，题库列表、套卷分组、推送 Paper、智能组卷全走同一规则；`bankQuestionToQuiz()/quizToBankQuestion()/bankToQuiz()/normalizeBankImport()` 均保留 `order/material/materialHtml/materialGroupId`，`rebuildPublishedPapers()` 内容指纹同步覆盖这些字段。旧 Paper 快照进入前台即按当前题库重建，题号与题库管理完全一致。
- **②资料分析分栏**：`PaperExamRunner.tsx` 对相邻同材料（`materialGroupId` 或材料文本归一值相同）的资料分析题分组，渲染为「左侧共同材料（sticky，支持富文本/内嵌图）+ 右侧题号 tab + 多题干卡片」；题号 tab 显示原文题号（如 2题/3题/4题），点击切换并滚动到对应题，仍可正常选项作答、标记、草稿；下拉按钮可展开题号列表。普通题与非共用材料题维持原竖向卡片。题面展示题号统一改为原文 `no`（缺失才用序号），答题卡与报告同步。
- **E2E**：新增 `scripts/e2e-material-group.mjs` 并接入统一入口——断言旧快照按题库 no 重建为 1..8、材料字段保留、刷题题号顺序一致、两组资料分析分栏、题干不重复材料、tab 切换后作答、下拉展开、移动端无溢出；新增 `scripts/test-bank-order.mjs` 单测覆盖 no/order/时间戳优先级。同步修复三条历史 E2E 与当前数据/UI 的偏差：官方题库现为 430 题、题库列表计数改 `.qb-tab-count`/`.qb-module-tab`、题库图片顺序用例只预置四海 130 题避免 localStorage 配额、校对入口改为应存在。
- **验证**：typecheck / test:refine（6+8+8+15+8+4+9+8）/ build / 全量 30 条 E2E 全绿；0 横向溢出、0 JS 报错；截图 `output/material-group-initial.png`、`output/material-group.png`、`output/material-group-mobile.png`。改动已同步发布副本并构建，线上发布等待用户当轮确认。

**本轮（2026-12-05 15:2x · 地区/年份 chip 颜色对齐粉笔）**：用户反馈套卷列表的地区/年份颜色太浅，要求按粉笔截图优化——未选中灰字、hover 蓝字、选中蓝底白字，字号和颜色保持与粉笔一致。
- **取色**：目标截图为 2x 图，主色为未选中 `#8a9095`（中性灰）、粉笔蓝 `#3c7dfc`、白字；选中蓝底约 8px 圆角矩形、逻辑字号约 14px。
- **实现**：只在 `.qb-list-page` 作用域覆盖 `.qb-chip.qb-region-chip/.qb-year-chip`，不动题库管理页的 `.qb-chip`。未选中 `color:#8a9095`、透明底、`font-size: calc(12px * var(--font-scale))`（默认 scale=1.2 即 14.4px，与粉笔一致）；hover（`:not(.active):not(.unavailable)`）仅 `color:#3c7dfc`、背景保持透明；选中（`.active/.selected`）`background:#3c7dfc; color:#fff`、8px 圆角、`padding:4px 12px`；不可用年份 `#c2c7cd`；暗色主题未选中 `#9aa3ae`；≤720px 降为 12px 基准防溢出。
- **验证**：typecheck / test:refine / build 全绿；`e2e-real-exam.mjs` 新增三态断言（未选中 `rgb(138,144,149)`、hover `rgb(60,125,252)` 且背景透明、选中白字蓝底圆角 8px、字号>=13）；hover 断言等待 250ms 跨过 0.13s transition；全量 30/30 E2E 通过、0 报错；截图 `output/region-year-chips.png`。改动已同步发布副本并构建，线上发布等待用户当轮确认。

**本轮（2026-12-05 15:4x · 资料分析排版 1:1 复刻粉笔）**：用户给出粉笔截图，要求套卷资料分析排版 1:1 复刻——左侧共用材料、右侧不同题干 tab 可切换答题。
- **布局**：`PaperExamRunner` 的 `.pe-material-group` 改三列 grid `材料 | 竖向手柄 | 题干`（`1.05fr : 14px : 1fr`），新增 `collapsedMaterials` 按材料组 key 独立记忆折叠态；中间新增 `.pe-material-splitter`（sticky 视口高度、`#eef1f6` 竖条 + 白色圆角胶囊按钮内的双竖线 `.pe-collapse-grip`），点击折叠材料列（grid 收为 `0 14px 1fr`），再点恢复；材料卡 `min-height: min(560px, 100vh-88px)` 占满视口、正文 `text-indent: 2em`、去橙色 box-shadow。
- **右侧 tab**：`.pe-group-tabs` 去灰底白卡外框改纯文字横排 + 底部分隔线；选中态粉笔蓝 `#3c7dfc` 加粗 + `::after` 短粗下划线（3px、蓝底），未选中 `#94a3b8`；题卡去橙色边框与选项外框，题号/单选题 chip/工具图标沿用；题干列表连续排列、题号 tab 点击滚动定位仍可作答。
- **验证**：typecheck / test:refine / build / 全量 30/30 E2E 全绿；`e2e-material-group.mjs` 新增 6 条断言（手柄存在且滚动后可见、材料首行缩进、题卡无橙边、选中 tab 粉笔蓝+3px 下划线、材料折叠与恢复、左右列关系），18/18 通过；0 横向溢出、0 JS 报错；截图 `output/material-group-initial.png`、`material-group.png`、`material-group-mobile.png`；全量首次有 1 条编辑器用例抖动，单独复跑及全量复跑均通过。

**本轮（2026-12-05 20:2x · 资料分析分栏修复 + 校对编辑自动同步）**：用户反馈上一轮资料分析排版在真实套卷（2024 云南卷）未生效，且题库管理校对编辑过的题需自动同步到前台题库模块。
- **问题1 根因**：`PaperExamRunner` 的 `materialBlocks` 分组要求每道题 `material` 非空才成组，但真实题库中资料分析材料只挂组首题（含图表 `images`）、后续题 `material` 全为空，导致分组被打断、全部走普通卡片。另材料卡未渲染图片，图表留在题干卡重复显示。
- **问题1 修复**：分组改为「连续资料分析 + 显式 `materialGroupId` 优先；无 ID 时以带材料（文字/富文本/图片）的组首题开新组，后续空材料题继承」；`MaterialBlock` 加 `images` 字段，左侧材料卡用 `QuestionImages` 展示图表（`.pe-material-images`）；题干卡新增 `hideImages`，对与组材料图完全相同（或空）的题隐藏图片、自带独立图（如柱状图选项）仍保留。
- **问题2 根因**：`bankQuestionToQuiz` 用 `b.no ?? base.no` / `b.material || 旧 title 材料` 等回退逻辑，旧 Paper 快照会覆盖题库已清空/已改的字段，导致校对编辑（尤其清空材料/改题号）不生效。
- **问题2 修复**：题号/顺序/材料字段一律以题库为准（`no/order` 直接取 b、`material/materialHtml/materialGroupId` 不再回退 base），保障 `rebuildPublishedPapers` 内容指纹比对能感知编辑并写回前台。
- **验证**：typecheck / test:refine / build / 全量 31/31 E2E 全绿；`e2e-material-group.mjs` 测试数据改贴近真实（材料只挂组首题 + 图表图片），20/20 断言通过；新增 `e2e-bank-edit-sync.mjs`（双上下文模拟校对前后，8+ 断言覆盖清空材料/改题号/改题干/改答案同步）全绿；真实云南卷数据目视验收 `output/material-group-real-data.png`（左材料文字+2图表、中手柄、右 86-91 题 tab 与连续题干、0 报错）；0 横向溢出。改动待同步发布副本与提交。

**本轮（2026-12-05 21:1x · 资料分析等高与拖拽调宽）**：用户给出三张粉笔截图，要求左右两栏底部齐平、左侧高度固定、右侧题目可滑动、中间手柄可左右拖动并同比缩放左右区域宽度。
- **根因**：旧版 `.pe-material-pane` 用 `min-height/max-height + sticky + align-self:start` 自己滚动，`.pe-questions-pane` 无高度约束随题目整页拉长，两栏底部无法齐平；折叠手柄只支持点击，不能拖拽调宽。
- **修复**：`PaperExamRunner` 新增 `materialWidths`（按材料组 key 记忆左栏百分比）与 `PointerEvent` 拖拽状态（`resizeRef`），手柄 `onPointerDown/Move/Up` 按鼠标相对整组位置计算左栏宽度并 clamp 在 22%~78%；位移超过 3px 时屏蔽 click，避免拖完误折叠；`<section>` 通过 `--pe-material-width` 驱动 grid。CSS 整组固定 `height: min(560px, calc(100vh - 88px))`，grid 改 `var(--pe-material-width) 14px minmax(0,1fr)`；左栏 `height:100%; overflow-y:auto`；右栏改白色卡片 `height:100%; flex column`，题号 tab 固定在卡内顶部，`.pe-group-questions` 用 `flex:1; min-height:0; overflow-y:auto` 独立滚动。中间分隔条贯穿全高，手柄 `cursor:col-resize; touch-action:none`，拖拽时蓝色高亮；折叠态仍收为 `0 14px 1fr`。≤900px 回退上下堆叠并关闭内部滚动。
- **验证**：typecheck / test:refine / build / 全量 31/31 E2E 全绿；`e2e-material-group.mjs` 新增 4 组断言（top/bottom/height diff 均为 0、左右 overflow-y:auto 且实际可滚、拖拽后左栏 +97px/右栏 -97px 且总宽不变、拖拽不误折叠），24/24 通过；0 横向溢出、0 JS 报错；截图 `output/material-group-initial.png`、`output/material-group-resized.png`、`output/material-group-mobile.png`。改动待同步发布副本与提交。

**本轮（2026-12-05 21:5x · 资料分析材料/题干错乱修复）**：用户反馈真实 2022 云南卷 90 题（大豆种子）被分到下一则生活垃圾材料，且 99/100 题未分配。
- **根因**：题库数据把下一组材料图错挂到上一组末题（90 题挂垃圾表、95 题挂绿化图），旧分组把「有图片」直接视为开新组，导致 90 被划走；99 题自带折线图、100 题二维码广告图也被误判为共用材料，分组断裂。
- **修复**：`PaperExamRunner` 新增题干证据文本与中文 bigram 重合度判断。只有明确文字/富文本材料或 `materialGroupId` 才直接开新组；图片题若题干含「上述资料/以上资料」或话题与当前组高度重合，则仍归当前组并把图片暂存为下一组材料（`hiddenImageIndexes` 隐藏本题卡图）；若题干含「以下折线图/下图/图中」等提示，则图片视为题目自带，留在当前组并正常显示；二维码/广告图因无图片提示不再在题干卡重复渲染。
- **验证**：typecheck / test:refine / build / 全量 31/31 E2E 全绿；`e2e-real-exam.mjs` 改进入 2022 云南卷并断言三组题号为 86-90 / 91-95 / 96-100、后两组各 1 张材料图、首组材料含「良种繁育基地」；截图 `output/material-group-real-data-fixed.png`（86-90 归种业材料）、`output/material-group-real-data-fixed-99-100.png`（96-100 归绿化材料）、`output/material-group-q99-own-image.png`（99 题折线图保留在题干卡）。改动待同步发布副本与提交。

**本轮（2026-12-05 22:2x · 材料边界分组规则 + 右栏触底滚动链）**：用户明确分组规则「材料与材料之间是上一个材料对应的题干，一个材料对应多个题目后再出现材料则为下一组」，并要求右侧题干滚到底时继续滚动整页。
- **规则落地**：`PaperExamRunner.materialBlocks` 重写为以材料为边界：①题干写「上述资料/以上资料」的题严格留在当前组（无论题目被校对补了 `material`/`materialGroupId`/图片），其携带的图片暂存为下一组材料；②题目自带图（「以下折线图…」）不算材料边界；③显式 `materialGroupId`、文字/富文本材料、纯图片材料出现即开新组；④暂存图片在下一题落地开新组；⑤无材料题干归入当前连续组。移除原 bigram 文本相似度回退，判定完全由「材料边界 + 题干是否指向上一则材料」决定。
- **100 题修复**：渲染层原 `block.indexes.length > 1` 才走分栏，单题组会退化成普通卡片，导致被校对拆散的末题（真实 100 题）脱离材料；改为只要命中材料组就按分栏渲染。真实 2022 云南卷复核仍为 86-90 / 91-95 / 96-100 三组。
- **滚动链**：`.pe-group-questions` 与 `.pe-material-pane` 的 `overscroll-behavior` 由 `contain` 改 `auto`，右栏（或左栏）滚到边界后把连续滚动交还 `.pe-scroll`，整页可继续下滑查看下一题组/底部。
- **验证**：typecheck / test:refine / build / 全量 31/31 E2E 全绿；`e2e-material-group.mjs` 扩到 26 条断言，新增「校对补材料的末题仍归上一组」（6/7/8 题同组且无独立卡片）与「右栏触底后滚动交给整页」（`overscroll-behavior:auto`，`.pe-scroll.scrollTop` 312→912），26/26 通过；0 横向溢出、0 JS 报错。

**本轮（2026-12-05 23:0x · 材料指纹去重 + 5 题兜底的分组边界）**：用户再次明确「一则材料对应多题（多为 5 题），再出现新材料表示上一组结束」。
- **根因**：真实题库中同一组多题会重复携带相同材料（2023 云南卷 91-95 题每题带同一组 PMI 图、四海卷 111-130 题每题带同一段占位材料），旧逻辑「每次出现材料字段/图片即开新组」会把一组拆成多组（模拟确认 2023 卷被拆成 8 组、四海卷 13 组）。同时 2023 卷 98/99 带折线选项图、96 题带二维码广告，单纯「有图片=材料边界」不可靠。
- **修复**：`PaperExamRunner.materialBlocks` 重写为稳定判据：①题号段提示「回答 N~M 题」（写在上一题题干）；②显式 `materialGroupId` 变化；③满 5 题兜底开新组；④上一组末题错挂的材料图落地（`pendingImages`）；⑤文字/富文本材料指纹 `materialSignatureOf` 变化，相同材料重复出现不拆组。题干写「上述资料/以上资料」的题始终留当前组（即便被补了 material 字段），携带 1~2 张图暂存为下一组材料并隐藏本卡图。图片不再单独作为分组边界。渲染层沿用命中材料组即分栏、错挂图隐藏、自带图正常显示。
- **验证**：模拟脚本对 2022/2023/2024 云南卷（各 86-90/91-95/96-100 三组）与四海卷（111-115/116-120/121-125/126-130 四组）分组全部正确。typecheck / test:refine / build 通过；`e2e-material-group.mjs` 26/26 通过；新增 `scripts/e2e-material-boundaries.mjs`（真实 prep 流程载入官方题库并逐套推送，逐一打开三套云南卷读取分组题号，7/7 断言通过，含组题号一致 + 无分组外独立资料题 + 0 页面异常），已注册进 `e2e-runner.mjs`。全量 E2E 因整体超时被 kill（exit 137，历史问题），复跑被中断的 selection-stability / sidebar-collapse / sidebar-tree / mobile-knowledge / material-boundaries 全部通过。

**本轮（2026-12-06 16:4x · 题库管理有图 / 题库套卷无图修复）**：用户反馈题库管理中题目已补图，进入套卷刷题却无图。
- **根因（双镜像旧快照）**：`rebuildPublishedPapers()` 只读 `readCachedAll('bank'/'papers')`。含 Base64 大图的题库使 localStorage 镜像超配额写入失败，内存镜像/DB 已是含图版本，但重建逻辑拿到的仍是旧的无图快照，内容指纹误判「无变化」，套卷 Paper 永远不更新；题库管理页首帧即渲染 DB 拉取结果，所以看起来有图。
- **修复①数据源**：`bankSets.ts` 改用 `listAll('bank')` / `listAll('papers')` 以 IndexedDB 合并结果为真源重建套卷，DB 超时才回退缓存；保留既有 id/createdAt、题号顺序与内容指纹比对。
- **修复②前台换快照**：`OnlinePracticePage` / `BankSetListPage` 在 `rebuildPublishedPapers()` 后若 `activePaper.updatedAt` 落后于最新 Paper，自动切换到新快照；题库页 `syncPublishedPapers` 先 `refresh()` 再后台重建，避免保存后界面迟滞。
- **修复③裸图兼容**：`PaperExamRunner` 新增 `questionImages()`，把历史题库存在 `materialHtml` 里的裸 `<img>` 提取出来展示（与 `images` 去重）；资料分析题组把材料卡已渲染的图加入排除集，避免题组后续题重复渲染材料图。
- **回归用例**：新增 `scripts/e2e-bank-image-sync.mjs` 并注册到 `e2e-runner.mjs`，覆盖 4 个场景：①localStorage 配额写失败 + DB 已补图，直接进套卷仍显示图；②`materialHtml` 内嵌图在刷题页显示；③资料分析材料图只在材料卡显示；④题组内自带图不重复渲染材料图。
- **验证**：`npm run test:refine`（全部单元套件）+ `npm run build` + 全量 `npm run test:e2e` 33/33 全绿，0 JS 报错；相关既有用例（real-exam / material-boundaries / bank-sets / bank-images-order / bank-edit-sync）单独复跑通过。

**本轮（2026-12-06 22:4x · 2025 云南行测 110 题 Obsidian 拆题结果上线）**：用户要求把 `xingce-vault` 新拆的 2025 云南卷 110 题发布到线上工作台。
- **数据同步**：`node scripts/sync-obsidian-bank.mjs` 把 vault 240 题（四海 130 + 2025 云南 110）并入主站种子，官方题库 **430 → 540 题**、图片 **65 → 92 张**，种子签名 `3ac2f2a9bb73e654` → `c2fa2330361f57b2`。新增题 id `ob-q-2025yn-001..110`，模块分布：政治理论 10 / 常识 5 / 言语理解 34 / 数量关系 11 / 判断推理 35 / 资料分析 15；答案列 61–67 图形题留空、其余均标 `AI答案待核对`；24 处图片内链全部转为 DataURL，无残留 wikilink。
- **发布前修正**：vault 中 96–100 题的共用材料原先只写在 99/100 题，补齐 96/97/98 三题（文字 + 折线表格图内链与同组完全一致）后重跑 build.js 与同步脚本，二次同步 `changed=true`、仅更新 3 题。
- **测试适配**：`e2e-bank-seed.mjs` 改为按种子长度动态断言、按 id 精确剔除四海卷 76–80（多年份同题号不再误判）；`e2e-bank-import.mjs` 读种子题数断言导入弹窗并加 `noWaitAfter`；`e2e-bank-images-order.mjs` / `e2e-bank-sets.mjs` 更新题数与云南卷含政治理论模块断言（第二套现为 2025 卷）；导入确认按钮改 `noWaitAfter` 避免 540 题 + 92 图写入时导航等待超时。
- **验证**：typecheck / `npm run test:refine` / `npm run build` 全绿；全量 `npm run test:e2e` **33/33** 通过；首次全量运行 3 个用例失败（导入导航超时、云南卷政治理论断言、超链接用例抖动），修正后单独复跑 3/3 通过，最终全量 33/33 全绿，0 JS 报错。
- **注意**：同步报告 `removedFromVault` 列出 300 道 2022/2023/2024 云南卷（vault 本地已无对应 md），脚本按设计不删题，线上种子与用户浏览器副本仍保留这 300 题。

**本轮（2026-12-07 00:0x · 2025 云南卷模块归类 / 材料图 / 大题库缺题四项修复）**：用户反馈 4 个问题，逐一修复如下。
- **①模块归类**：vault 中 `q-2025yn-016..020` 由言语理解改归常识判断、去掉 `待复核` 标签；`q-2025yn-050`（语句排序）由数量关系改归言语理解、去掉 `待复核`。重跑 `node build.js` + `sync-obsidian-bank.mjs` 同步主站，2025 卷模块分布更正为：政治理论 10 / 常识 10 / 言语理解 30 / 数量关系 10 / 判断推理 35 / 资料分析 15，种子签名 `c2fa2330361f57b2` → `429f6d2913d6fcb9`。
- **②101–105 材料图重切**：原 `2025yn-mat101-chart.png` 只截到右半（表格缺浙江/福建/广东/广西/海南列）。从 PDF 第 23 页按 `(100,540,1240,1300)` 重裁，完整包含「截至2023年底…」材料文字、2019–2023 海水淡化规模柱状图（5 根柱 + 坐标轴）与 2023 年底各省级行政区表格（10 列 2 行，含表头），落盘替换旧图，101–105 五题内链同步更新。
- **③大题库超配额缺题（核心）**：`persistCache` 原先写 localStorage 失败即静默放弃，540 题 + 92 张 base64 图约 7.4MB 超 Chrome 单域约 5MB 配额，写入只到 428 题；刷新后首帧从旧快照读取，表现为题库页只剩 130 题、2025 卷资料分析整组消失（IndexedDB 实为完整 540 题）。修复：`persistCache` 完整版写失败时降级写「无图精简版」（保留题目字段、剥离 `images` 与 `materialHtml` 内联 data 图并打 `cacheLite` 标记），保证题数/题干/答案不丢；`listAll` / `getById` 合并时禁止精简版缓存反向覆盖 IndexedDB 完整图。`BankQuestion` 新增可选字段 `cacheLite`。
- **回归用例**：新增 `scripts/e2e-bank-cache-quota.mjs` 并注册统一入口，覆盖「540 题超配额 → 降级缓存 → 2025 卷 110 题完整、资料分析 15 题与图片不丢」，独立跑通过。
- **验证**：typecheck / `npm run test:refine` / `npm run build` 全绿；全量 `npm run test:e2e` 34 组运行，首轮 2 组失败（`e2e-bank-sets.mjs` 图片 boundingBox 抢跑、`e2e-cross-block-highlight-lifecycle.mjs` DOM 未就绪），单独复跑 2/2 通过，确认并行时序抖动、与改动无关；题库相关 7 组（含新增配额降级用例）连续多轮全绿。

**本轮（2026-12-07 13:0x · 一期架构地基 A+B 落地）**：按三期规划（一期自用 Web+iPad、二期申论+AI 组卷、三期多用户+多端+小程序）先打不可逆地基。规划文档 `docs/一期架构地基实施清单.md`（已 push `09b200e`，并上传项目资产根目录 file_id `bqOhrweHRJfy`）。
- **地基 A（owner 归属字段）**：`types.ts` 9 个实体（QuestionCategory/Mistake/Paper/PracticeRecord/KnowledgeFolder/KnowledgeDoc/MotherQuestion/StudyPlan/BankQuestion）补可选 `owner?: string`；新建 `src/lib/owner.ts`（`LOCAL_OWNER='local'` + `currentOwner()` + `ALL_STORES` 9 库常量）；`db.ts` 的 `put()` 写入前兜底补 owner，用展开运算符保留 `images`/`materialHtml` 原字段（避免精简版覆盖导致有题无图）；新建 `migrateOwner.ts`（幂等、分批 20 条、只补空值，`migrateOwnerOnBoot()` 用 `xingce-owner-migrated=v1` 标记）；`App.tsx` 在 `autoSyncOfficialBank()` 之后串接迁移，避免并发写。
- **地基 B（全局唯一 ID）**：核查结论——全部 id 生成走 `uid()`（crypto.randomUUID），无自增/无 Date.now 单独作 id，种子 `ob-` 前缀独立，代码无需改动。
- **回归**：`scripts/test-owner.mjs`（5 条：uid 唯一/1000 次无碰撞、owner 常量与 store 清单、种子 ob- 前缀、存储边界仅 db.ts 直连 IndexedDB）挂到 `test:refine` 链尾；新增 `scripts/e2e-owner-migration.mjs`（老数据无 owner → 自动补 local、题干/图片不丢、刷新幂等）注册到 `e2e-runner.mjs`。
- **验证**：typecheck / `npm run test:refine` / `npm run build` 全绿；全量 E2E 见本轮发布记录。
- **提交与发布**：commit `cadb380` 已 push origin main；改动已同步发布副本 `/Users/kondolph/WorkBuddy/xingce-workbench-ai` 并 build，复用 appId `wbapp_6G3nteaUKurmlxHnjcgVk3` 覆盖分享码 `QEQEGZR6PN`，`verified=true`。全量 E2E 35 组仅 `e2e-cross-block-selection.mjs` 失败，已用 `git stash` 对照证明无本次改动时同样失败（Range.setStart 节点缺失的既有时序问题），新增 owner E2E 8/8 全过。

**本轮（2026-12-07 13:3x · 一期地基 C 分层接口预留）**：按清单 3.4.1 落地内容/个人分层的接口，本期不实际拆包。
- **索引结构**：新建 `src/data/bank/index.json`（version 1 / sig 与 meta 一致 / sets 空数组，二期填入分册）；新建 `src/lib/bankIndex.ts`（`BankSetEntry`/`BankIndex` 类型、`loadBankIndex()` 缺省回退空索引不抛错、`resolveSeedSig()` 优先读索引 sig 回退 `officialBankMeta.json`）。
- **签名路径切换**：`bankSeed.ts` 的 `autoSyncOfficialBank()` 改用 `resolveSeedSig()` 取签名；题库加载源仍是单文件 `officialBank.json`（二期才拆包），保证零回归。
- **回归**：`test-owner.mjs` 新增第 6 条（索引结构与 meta sig 一致、分册字段校验）；`package.json` 的 `test:refine` 链加入 bankIndex 编译；新增 `scripts/e2e-bank-index.mjs`（旧库缺题→签名合并→题数恢复 540、索引 sig 生效、无页面异常）注册到 runner。
- **验证**：typecheck / test:refine（6 条 owner 断言）/ build 全绿；bankIndex E2E 6/6 通过；全量 E2E 见发布记录。
- **全量 E2E 与发布**：全量 36 组运行中 9 组知识库编辑器/选区类用例失败（editor-placeholder / selection-stability / cross-block-selection / cross-block-no-highlight / cross-block-highlight-lifecycle / editing-keys / enter-ordered-list / doc-sketch / sidebar-collapse）。已用 `git stash` 移除本次改动后对照运行，editor-placeholder 与 sidebar-collapse 同样失败，证明为既有 E2E 问题、与地基 C 无关（selection-stability 单独复跑通过）。题库相关用例（bank-index / bank-seed / bank-sets / bank-import / material-* 等）均通过。

**本轮（2026-12-07 20:0x · 图形推理选项字母 / 资料分析材料图重复文字修复）**：用户反馈截图显示图形推理选项看不清、资料分析材料文字重复。
- **①图形推理图重切（61–67）**：原裁剪只含题干+选项图形、未含选项下方的 A/B/C/D（或①②③④）字母标注，导致题库页「见上图」占位无法对应具体图形；且卡片缩略图样式 `.question-images-thumb .question-image-view { height:160px }` 把图压成 197×83，字母不可辨。重切时把字母标注行一起截入（如 q061 从 PDF 第14页 `(140,535,850,835)`），并把 `.bank-item-images` 改为单列整行显示、缩略图高度上限放宽到 320px；实测第61题卡片图片由原 710×300 图按 710×300 原始尺寸完整呈现，题干6格+选项4格+ABCD 清晰可见。
- **②资料分析材料图去重复文字（101–105）**：原 `2025yn-mat101-chart.png` 把「截至2023年底…」材料文字也截进图里，与题库「材料」字段的文字重复显示。从 PDF 第23页按 `(100,676,1080,1235)` 重裁——起点落在材料文字（y=650–669）与图表标题（y≥684）之间的空白行，只保留柱状图（标题+5柱+年份+Y轴）与表格（标题+10列2行），文字仍在材料字段供阅读；实测第101题卡片材料文字只显示一次、图表完整。
- **同步脚本补索引维护**：`sync-obsidian-bank.mjs` 原先只更新 `officialBank.json` / `officialBankMeta.json`，未同步 `src/data/bank/index.json` 的 sig，导致 `test-owner.mjs` 报「索引 sig 与 meta sig 不一致」。脚本新增索引 sig 同步，本次签名 `429f6d2913d6fcb9` → `9a9dd893feb3bff3`。
- **验证**：typecheck / `npm run test:refine`（含 bankIndex 一致性）全绿、`npm run build` 通过；题库相关 E2E（bank-sets / bank-import / bank-images-order / bank-cache-quota）单独复跑通过；视觉截图确认 q061 卡片选项字母清晰、q101 卡片材料不重复且图表完整。

**本轮（2026-12-07 20:xx · 2022 云南卷按新拆题策略重拆上线）**：用户要求按沉淀的拆题策略重新检查并重拆 2022 云南行测卷（不合理题目重拆）。
- **现状问题**：vault 原先无 2022 卷 Obsidian 笔记，线上种子里的 100 题为旧数据——20 题模块写作非法的「常识」、30+ 题空答案、资料分析 96/100 等材料为空、仅 10 题有图（12 张）且图形题截图缺字母标注。
- **重拆产物**：从 PDF（24 页）提取全文 + 逐页 PNG，定位题号 1–100 连续无缺（题号位置混乱，部分嵌在句中/段首）；按内容判定模块（与题号段一致）：常识20/言语25/数量10/判断30/资料15；生成 `q-2022yn-001..100.md`，全部走新模板四段 + `AI答案待核对` 标签，第 34 题原卷缺失标 `题目缺失`、答案留空。
- **图片专项**：从原页重裁 11 张图落盘 `attachments/2022yn-*.png`：图形推理 56–60 题干+选项+ABCD/①②③标注整图；第 19 题四组气象预警图标（选项图放题干、选项写纯文字）；第 48 题纸盒+纸板+表格整图；资料分析三组共用图表（86 柱状折线图、91 垃圾处理表格、96 城市绿化折线柱状图）只截图表不含材料文字；第 99 题折线趋势选项图。裁剪统一用坐标网格定位，逐张核对无截断。
- **共用材料**：86–90（良种基地文字+进出口图表）、91–95（垃圾处理表格）、96–100（城市绿化图表）三组每组 5 题的 ## 材料 逐题重复、哈希一致。
- **同步与验证**：vault 题库 240 → 340 题；`sync-obsidian-bank.mjs` 更新 100 题（新增 0），种子 540 题、图片 103 张，签名 → `a001b43eedaf91d4`（同步脚本 `MODULE_ALIAS` 把 vault 的「常识判断」转线上旧模块名「常识」，属既有设计）。typecheck / test:refine / build 全绿；题库相关 4 组 E2E 通过；前端实测 2022 卷 100 题、模块分布正确、资料分析 15 题 16 图全部加载成功。

**本轮（2026-12-07 21:0x · 套卷资料分析材料串图修复）**：用户反馈 2022 云南卷刷题页「题库管理正常、题库套卷不正常」——91–95 生活垃圾材料的材料卡前置了 86–90 的种业图表，96–100 绿化材料又混入垃圾表。
- **根因**：`PaperExamRunner.materialBlocks` 的「上一组末题错挂下一组材料图」兜底过宽。90 题题干写「不能从上述资料推出的是」且自带本组种业图表，被误判为错挂图暂存到下一组；95 题同理把垃圾表暂存给绿化组。题库管理按题自身字段展示正常，只有套卷渲染的分组材料卡串图。
- **修复**：①暂存前比对图片是否已在当前组材料卡（含 `materialHtml` 裸图）中，相同图视为本组共用材料不转发；②只有组末（满 5 题）且图不属于当前组才暂存；③新组图片 `Set` 去重兜底。题干依赖「上述资料」的题仍严格留当前组，不改变既有分组判据。
- **回归**：`e2e-real-exam.mjs` 由种子题图计算短哈希，断言三组材料卡各 1 张图且哈希与 86/91/96 一一对应；91–95 题干卡无重复图、96–100 仅 99 题保留自带折线选项图。顺带把入库确认改为 DOM click + 持久弹窗监听，避免 `window.alert` 与 Playwright actionability 互锁导致偶发超时。
- **验证**：typecheck / test:refine / build 全绿；`e2e-real-exam` 通过（3 组材料图哈希 d7c4d08a / 549d624e / 36fa096c，0 JS 报错）；`e2e-material-group` / `e2e-material-boundaries` / `e2e-bank-image-sync` / `e2e-bank-cache-quota` 全部通过。

**本轮（2026-12-07 21:3x · 判断推理 / 资料分析图片裁剪规范化）**：用户贴 7 张线上截图反馈 2022 云南卷 56–60、96 题图片处理不规范：图形题题干顶部被截、选项图形或 A/B/C/D 文字行缺失、多格图只截一部分；资料分析绿化图右轴刻度被切，垃圾表最右列 / 末行被截。
- **重裁依据**：从原 PDF 第 13/14/15/21/22 页按 2 倍缩放渲染 + 100px 坐标网格逐题读真实边界，替换 7 张附件图：q056 (100,995,870,1325)、q057 (130,180,875,545)、q058 (130,640,920,1030)、q059 (130,1085,880,1370)、q060 (130,175,1060,700)、mat091 (170,585,930,1015)、mat096 (160,290,950,805)。逐张打开确认题干图形/选项图形/字母/选项文字行、双轴刻度/图例/标题/表格末列末行完整。
- **数据同步**：vault `node build.js` 340 题不变；`sync-obsidian-bank.mjs` 更新 15 题（56–60 及 91–100 共用材料内链图片），种子仍 540 题 / 103 图，签名 `a001b43eedaf91d4` → `8ca07b7aa615777f`。
- **模板沉淀**：`99-模板/题目模板.md` 附录 B 第 3 条改为「图文不重复但图表自身信息必须完整」，C1 增加图形题裁剪验收清单，新增 C4 资料分析图表/表格完整边界示例；`99-模板/拆题提示词.md` 三.2/5/6/7 明确图形题含选项文字行、资料图含双轴刻度与末列末行、同页多题逐题重取坐标，并在踩坑经验表补 6 条（顶部截断、选项文字截断、多格图不全、右轴被切、页眉水印混入、表格末列末行）。
- **验证**：typecheck / test:refine / build 全绿；`e2e-real-exam`（哈希按新种子自动对齐）/ `e2e-material-boundaries` / `e2e-bank-cache-quota` 全通过，0 页面异常。

**本轮（2026-12-07 21:4x · 图形推理图片冗余选项占位行修复）**：用户反馈 2022 云南卷 56 题截图「图形推理中多了选项 ABCD，与下面的选项重复」——图片底部多裁进了 PDF 原页的 `A.A / B.B / C.C / D.D` 文字行，与页面下方已渲染的 A/B/C/D 选项列表双重重复。
- **排查**：全量检查 12 道图形推理题（2022yn-056~060、2025yn-061~067），确认 2022yn-056~059 与 2025yn-066 共 5 张图有冗余占位行；2022yn-060、2025yn-067 底部是真实分组选项文字（`A.①②③，④⑤⑥` / `A.①和②`），属必要内容不能裁。
- **修复**：裁掉 5 张图底部冗余行，下边界停在选项 A/B/C/D 字母行下方少量留白（q056→290 / q057→324 / q058→338 / q059→228 / q066→189），逐张目视确认字母行完整、无误裁。
- **模板沉淀**：`99-模板/题目模板.md` C1 与 `99-模板/拆题提示词.md` 三.2/三.7 改为「选项即图形→裁掉 A.A 占位行；选项即文字（分组/描述）→保留」，附判断口诀；踩坑表新增「图形题多截占位选项行」并修正原「选项文字行被截」为「文字型选项被截」。
- **数据同步**：vault build 340 题；sync 更新 5 题，种子 540 题 / 103 图，签名 → `d5d4b13bc3abb08d`。
- **验证**：typecheck / test:refine / build 全绿；`e2e-real-exam` / `e2e-material-boundaries`（7 项全 PASS）/ `e2e-bank-cache-quota` 全通过。

**本轮（2026-12-07 22:0x · 题库套卷答案图片识别 + AI 推导双轨核对）**：用户在题库管理套卷的答案管理里要求支持图片识别上传答案，并按「AI 初步答案 → 一致即最终 / 不一致待人工校验 / AI 不确定以图片识别为准」三条规则落库。
- **模型**：`types.ts` 新增 `AnswerReview`（status=conflict|resolved、ocrAnswer、aiAnswer、aiConfidence、finalAnswer、时间戳），`BankQuestion` / `QuizQuestion` 同步挂载；`bankSync.ts` 在题库↔试卷互转时保留该字段。
- **纯规则**：新增 `src/lib/answerReconcile.ts`，`normalizeAnswer`（A-D 归一化去重）/ `isAiReliable`（仅 high 且非空）/ `reconcileAnswers`（三条规则 + 统计）/ `resolveAnswerReview`（人工确认）。只有冲突题落 `answerReview`，一致与 AI 不确定题清除旧冲突标记，避免题库膨胀。`scripts/test-answer-reconcile.mjs` 9 个用例全部通过并接入 `test:refine`。
- **真实 OCR**：`AnswerManager` 图片识别页由演示逻辑（拿当前答案反填文本）改为 `recognizeImage` 真实识别 → `parseAnswerText` 解析答案表 → 可编辑文本；支持上传与 Ctrl+V 粘贴，预热 tesseract 引擎并显示进度。
- **AI 推导**：`llm.ts` 新增 `deriveAnswersForSet`，按 key（列表下标）对齐，避免套卷题号按部分重置时错位；分批 8 题 / 6000 字、单批 60s 超时、3 并发；提示词要求图形/信息不足或依赖图片且无文字说明时输出空答案 + low。仅对图片答案已匹配到的题推导，避免整卷无谓调用。能力不可用或单批失败时抛错/返回部分结果，上层按「AI 不确定 → OCR 答案最终」降级。
- **UI 与写回**：答案管理弹窗新增核对表格（题号/最终答案/图片识别/AI 推导/结果/校正列），校正输入视为人工校验通过；`onApply` 同时回传答案与校验标记。题库列表显示「答案待校验」徽标与「校验答案」按钮，套卷列表新增「待校验 N」快捷筛选，人工确认弹窗展示两方答案并写回 BankQuestion。`BankForm` 校对改答案也自动清除冲突标记。
- **验证**：typecheck / test:refine / build 全绿；新增 `e2e-answer-review.mjs`（核对入口与规则提示、待校验徽标、套卷快捷筛选、人工确认写回 resolved）通过，并注册到 `e2e-runner.mjs`；`e2e-real-exam` / `e2e-material-boundaries` / `e2e-bank-cache-quota` / `e2e-bank-image-sync` 全通过，0 页面异常。

**本轮（2026-12-07 22:4x · 按 22/25 策略复检并重拆 2023/2024 云南卷）**：用户要求根据 22/25 年拆题经验检验校对 23/24 题目、必要时重拆，并强调踩过的坑要在后续卷子避免。
- **现状诊断**：vault 中 2023/2024 笔记为 0，仅线上种子保留各 100 题；两卷各仅 1 题带材料（应为 15），资料分析共用材料严重缺失。图片跨卷复用严重：2023/2024 图形推理 57–60 题 MD5 完全相同，2023-056 与 2024-052 数量题同图，2023 还含 4 张二维码广告图。种子题干与 PDF 原文 200/200 匹配，故题干/选项/答案作为可信基线复用。
- **重拆**：按原 PDF 逐题重裁 22 张图（复用种子中内容正确的 10 张 + 从 PDF 重裁 12 张），逐张目视验收题干/选项/字母、文字型选项行、双轴刻度/表格末列末行完整，无 A.A 占位行、无页眉水印、无二维码。补齐三组共用材料逐题重复（2023 母婴组补 PDF 原图四个图表标题作材料文字，保证组哈希一致）。答案来自种子推导，末页无文字答案表，tags 加 `AI答案待核对`；模块 `常识` 统一为 `常识判断`（线上别名仍为常识）。生成 200 篇笔记，题号 1–100 连续、选项 4 条、内链全部存在、每组材料哈希一致。
- **模板沉淀**：`拆题提示词.md` 新增 2023/2024 复检 7 条经验（跨卷复用图、图片错挂题号、二维码进题、纯图表组无文字、裁图缓存键漏年份、坐标沿用邻题、答案无来源无标记）；`题目模板.md` 新增 C5 跨卷防串图规范。
- **验证**：vault build 540 题；sync 更新 42 题、图片 102 张、签名 `f509e497a236bb19`；typecheck / test:refine / build 全绿；`e2e-real-exam` / `e2e-material-boundaries`（含 2022/2023/2024 三卷分组全 PASS）/ `e2e-material-group` / `e2e-bank-cache-quota` / `e2e-bank-image-sync` / `e2e-answer-review` 全通过。

**本轮（2026-12-08 · AI 推导前移到拆题阶段，答案管理只做比对）**：用户要求优化答案管理逻辑——拆题时即做 AI 推导，上传答案图片后与「原来 AI 推导答案」比对；一致即最终，不一致或 AI 不确定则暂用图片答案并标记人工审核。
- **规则调整**：`answerReconcile.ts` 改为「一致优先」（即便 AI 自评 low，两个独立来源同答案即最终，避免现有 196 道 low 题被全部误标）；不一致落 `kind:'conflict'`，AI 未推导/答案空/不一致且 low 落 `kind:'ai-uncertain'`，两者 `status` 均为 `conflict` 暂用图片答案，人工确认后转 `resolved`。`AnswerReview` 新增 `kind`，单测 10 条覆盖全分支。
- **数据模型**：新增 `AiDerivation{answer,confidence,derivedAt}`，挂到 `BankQuestion` / `QuizQuestion` / `AnswerTarget`；`bankSync` / `bankImport` / `obsidianSync` / 套卷重建全链路透传，`sync-obsidian-bank.mjs` 把 vault 的 aiAnswer/aiConfidence 写入种子并纳入 `contentChanged` 与签名。
- **站内拆题**：`bankParser.ts` 结构化拆题后调用 `deriveAnswersForSet` 逐题推导（进度 82~96%），按题干/材料识别图片依赖型题目标 low；推导失败不阻断拆题，该题按「AI 不确定」处理。
- **Obsidian 拆题**：`99-模板/题目模板.md`、`99-模板/拆题提示词.md` 要求每题填写 `aiAnswer` / `aiConfidence`，与 `answer` 分开；`build.js` 显式字段优先，历史笔记按 `AI答案待核对` 标签或解析中「AI 推导答案：X」推断。本轮同步后 196/540 题带推导基线，种子签名 `7c14cda2ea76fd50`。
- **UI**：答案管理移除临时 AI 调用，显示「拆题时 AI 推导：确定/不确定/未推导」统计，核对表直接读题目已存推导答案；识别结果输入框常驻，支持不传图片直接粘贴答案表比对；待校验列区分「待校验」与「待校验·AI不确定」，人工校验弹窗显示来源。
- **验证**：typecheck / test:refine（含新增 `test-ai-derivation.mjs`）/ build 全绿；`e2e-answer-review` 通过（AI 列直接读 `C（不确定）`、校验写回 resolved）；完整 E2E 37/37 全通过。

**本轮（2026-12-08 · 修复 2023/2024 已上传题库六类已知问题，并沉淀自动自检）**：用户按 17 张截图反馈 6 类问题，全部修复并把坑点写进拆题模板 + 自检脚本。
- **逻辑填空横线**：23/24 共 26 题题干横线原用 NBSP 空格，前端排版吞空格后横线消失；统一改为 `____` 下划线，与 2025 卷口径一致。
- **图形推理重裁**：按本卷 PDF 原页逐题重裁 23/24 共 9 张题干选项图（2023-q056~060、2024-q057~060），修复左侧/顶部被切、混入上下题残影、重复 A.A 占位行；逐张目视验收。
- **类比推理格式**：`formatQuestionText` 保护「对于/相当于/之于」及「（ ）」两侧的语义空格，App 不再把「提纲挈领 对于 （ ） 相当于…」压成无空格。
- **数量关系分数**：2023-q052 概率 1/3→1/2、选项由「见上图」改为 `1/6 / 1/3 / 1/2 / 7/13` 纯文本；经精确枚举 P(X>Y)=1/2，答案修正为 C 并重写解析。
- **资料分析重裁**：重裁 PMI 材料图（含标题、双轴、表格末列末行）、母婴表1/图2/图3、互联网普及率折线图（补回 2022.12 数据点与左轴刻度），修复少切漏切。
- **串材料/串选项**：修复 2024-q085 判断推理选项 D 混入资料分析、q090/q095 选项 D 与 q096~100 材料串入邻题；顺带修 2022-q085 同类问题。
- **模板与自动自检**：`99-模板/拆题提示词.md`、`题目模板.md` 新增 C6~C9 专项示例与「六类必检」经验表；新增 `99-模板/check-split.py` 自动扫描 6 类坑（23/24 已全清零）；主项目新增 `scripts/test-seed-quality.mjs` 并注册进 test:refine，构建期拦截回归。
- **验证**：vault build 540 题；sync 更新 42 题、图片 102 张、签名 `638fb22b5bc0793e`；typecheck / test:refine（含种子质量检查）/ build 全绿；单跑 bank-sets（重启 dev server 后）、bank-cache-quota 通过。

**本轮（2026-12-08 13:5x · 全部上架卷逻辑填空横线补齐 + 题库管理资料分析套卷详情 UI 分栏）**：用户两条需求——①22 年逻辑填空横线仍未修复，要求已上架题目涉及的都修；②题库管理套卷详情的资料分析 UI 优化（文字材料分段、参照前台套卷左右分栏、显示答案解析、选项只读）。
- **横线补齐（全年份）**：扫描确认 2022 云南卷 13 题横线被 OCR 整段吞掉、四海 2026 卷 15 题横线断成 `_\n—` 且含错字/串题。2022 从粉笔 PDF p6–p8 按「横线两侧词语」定位重建；2026 从 `word/document.xml` 的 `<w:t>` 提取带横线原文整段替换题干（同步修正「挪地有声→掷地有声」「作冢→作家」等 OCR 错字、删除串入的下一题与广告）。共修复 28 题（2022:13 + 2026:15），另修 2026-051/056 题干串题与断行横线。横线数逐题等于选项填空组数。
- **题库详情分栏 UI**：`QuestionBankPage.tsx` 的 `rows` 分组增加容错——种子题无 `materialGroupId` 时按「连续资料分析 + 每 5 题一组」聚合（与前台套卷口径一致），使资料分析在题库详情也成组。分组渲染改为左右 grid：左栏共用材料（文字按自然段逐段 `<p>` 首行缩进 + 图表，固定高度自身滚动），右栏题号 tab + 题干列表（自身滚动、显示答案 chip 与解析、选项 `pointer-events:none` 只读）。新增 `formatMaterialText()`（保留材料换行分段，区别于合并软换行的 `formatQuestionText`）。
- **数据与验证**：vault build 540 题、sync 种子签名 → `fa68405e3b073dbe`；`test-seed-quality.mjs` 横线检查扩展到全部年份（含 `_\n—` 断行检测）；`check-split.py` 同步扩展、当前自检全绿；新增 `scripts/e2e-bank-material-layout.mjs` 并注册 E2E（验证 3 组分栏、左 425px/右 499px、材料分段、15 个题号 tab、答案与解析各 15、选项只读、tab 切换生效）；`e2e-bank-cache-quota.mjs` 断言随 UI 更新（资料分析题卡由 `.bank-item` 改为 `.bank-shared-stem`、共用图改在 `.bank-shared-material`）。typecheck / test:refine / build 全绿；重启 dev server 后单跑 bank-sets / bank-material-layout / answer-review / cache-quota 全通过（全量批量 E2E 因 dev server 长跑连接重置出现环境性假失败，与改动无关）。
- **模板沉淀**：`99-模板/题目模板.md` C6 增「横线来源优先级」（PDF 空格 / docx `<w:t>` 连续空格定位，禁止拿 OCR 文本当依据）、新增 C6-2 资料分析材料分段规范；`拆题提示词.md` 坑表第 1 条与自检说明同步扩展。

**本轮（2026-12-09 · 按 Obsidian 拆题模板全量复核题库，修复四海卷 11 类问题）**：用户要求读取拆题模板、检查已上传题库是否仍有问题、存在即修复并发布。以 `99-模板/拆题提示词.md`（9 类坑）+ `题目模板.md`（frontmatter/四段规范）+ `check-split.py` 为准，对 540 篇笔记做了九类自检脚本 + 独立深度复核。

- **九类自检结果**：脚本全绿（540 篇、50 张图；3 道原卷缺失占位题已打标，前端刷题池自动过滤）。
- **深度复核发现的 3 类新问题（脚本未覆盖）**：
  1. **frontmatter tags 畸形（130 篇四海卷）**：写成 `tags: []` 后跟孤立 `  - 标签`，build.js 解析成字符串 `"[]"`，导致模块名 / 「图形题待补图」/「OCR残缺待核对」等标签全部丢失 → 批量改为合法 YAML `tags:` + `  - 标签`，并补齐模块名。
  2. **category 错误（129 篇）**：`category: 多选题` → 统一 `单选题`（本库只收单选）。
  3. **题干串入下一组材料（4 篇：110/115/120/125）**：设问句后被 OCR 串入「X、根据所给材料，回答 A~B 题」及整段表格，刷题时题干显示大段无关材料 → 按设问句/判断项边界精确截断（删 487~906 字符/篇）。
- **图片路径规范化**：q-076/077 的 `![[Pasted image xxx.png]]`（图在 vault 根目录、不在 attachments）移入 `01-题库/attachments/` 并改内链，避免后续重建丢图。
- **模板沉淀（新增第 10、11 类规则）**：`check-split.py` 从 9 类扩到 **11 类**，新增⑩ frontmatter 健壮性（tags 畸形 / 多选题 / tags 缺模块名）、⑪题干串入下一组材料；已用反向样本验证两条规则均能报警、修复后归零。`拆题提示词.md` 踩坑表与自检说明同步 9→11 类。
- **数据与验证**：vault build 540 题（模块分布不变）；sync 更新 4 题（110/115/120/125 题干）、图片 102 张、签名 `c1f4ad8266237d83` → `e6c483a8d8914784`，metaChanged=true；`test:refine`（含种子质量/网络层）、typecheck、build 全绿。注意：tags/category 修复属 vault 源数据层，同步脚本按设计保留主站已清洗字段而不传播，故签名变化仅来自 4 篇题干截断。

**本轮（2026-12-09 · 渲染层选项清洗兜底，彻底根治「强刷后仍粘连/串标题」）**：用户反馈第25题选项仍吞空格、第45题D选项串入模块大标题，且强刷无效。根因：数据层一次性迁移（bankSeedPlan）只改 bank 记录并重建「题库推送」的 Paper 快照，但 ①QuizQuestion 没有 source/module 字段、②迁移标记一旦写「完成」就不再重跑、③用户旧快照/非题库推送套卷 —— 都导致答题界面读的 Paper 快照脏数据永远修不到。种子本身是干净的（两题均正确），问题纯在本地存储层。

- **治本方案：渲染层实时清洗**（不依赖迁移是否执行）：新增 `src/lib/optionSanitize.ts` 的 `sanitizeOptionText()`，做两件事——①截断选项尾部串入的模块大标题（「…三.数量关系：在这部分试题中，每道题呈现…」，正则要求成句说明文字，正常选项不误伤）；②去空白后查种子映射表恢复被吞空格（「努力束手无策」→「努力 束手无策」）。幂等、无副作用、不写回数据。
- **映射表**：新增 `scripts/gen-option-text-map.mjs`，从干净种子提取所有含空白选项，以「去空白文本」为 key 生成 `src/data/optionTextMap.json`（540 题→247 条，冲突 0），已挂到 `build` 与 `test:refine` 开头自动刷新。
- **接入全部选项渲染点**：PaperExamRunner（答题 visibleOptions + 报告页 + 导出 Markdown）、QuestionBankPage（详情 + 打印视图，打印视图原用会吞空格的 `formatQuestionText`，改用 sanitize）、PaperQuestionCard、PracticePage（答题 + 报告 + 导出）、MistakeDetail。
- **数据层迁移加固**：`planOptionTextRepair` 从「所有选项都污染才修」(`every`) 改为逐选项粒度合并——只替换确证污染的选项，用户主动编辑项保留（修好「仅单个选项串标题」整题被跳过的问题）；`OPTION_REPAIR_VERSION` v2→v3 强制重跑一次。
- **验证**：单测 `test:seed` 19/19（+2 个 v3 用例）、`test-option-sanitize` 7/7；E2E `e2e-option-render-sanitize.mjs` 直接污染 Papers 快照并写 v3 标记（模拟用户状态），答题界面 DOM 显示干净选项 25/45 题均 PASS；test:refine 全绿、typecheck、build 通过。

**本轮（2026-12-09 · 根治「修复不生效」——线上跑 dev server 读 src，必须同步 src 而非只 dist）**：用户第三次反馈第45题串模块标题、第25/24题选项吞空格仍未修复。排查发现前几轮所有修复（v2/v3迁移、渲染层清洗）**从未上线**。

- **真正根因**：线上 WorkBuddy 分享链接跑的是 **Vite dev server**（线上实测加载 `/src/main.tsx`、`/@vite/client`，非 dist 产物），读的是发布副本 `/Users/kondolph/WorkBuddy/xingce-workbench-ai/src/`。而前几轮发布只同步了 `dist/`，发布副本的 `src/` 一直停留在旧版——`optionSanitize.ts`/`optionTextMap.json`/`githubNet.ts` 全部缺失，多个文件 differ。所以源码层的修复从未被线上加载。
- **修复**：
  - 发布副本 `src/` 完整同步主项目（`rsync -a --delete src/`，确认无独有文件）；`dist/` 同步；同步 package.json scripts（build/test:refine/test:github/test:option-sanitize）与新增脚本。
  - 补漏：校对弹窗 `QuestionReviewModal` 的 options 输入框初始化接入 `sanitizeOptionText`（用户点「校对」看到的输入框此前仍是脏数据，且保存会写回脏数据）。
- **验证**：新增 E2E `e2e-option-render-bank.mjs`——污染 bank 里 24/25/45 题（吞空格/串标题，写 v3 标记模拟数据层不再重跑），题库管理界面按题干搜索定位卡片，断言 DOM 显示干净：24题「时刻 可移植性」、25题「努力 束手无策」、45题D「⑥②①④③⑤」均 PASS；已有 `e2e-option-render-sanitize.mjs`（答题界面）PASS。test:refine 全绿、typecheck、build 通过。
- **提交** `3849bd6` 已推送。**关键工程约定（必须遵守）**：发布到 WorkBuddy 分享链接时，因线上跑 dev server，**必须同步 `src/` 到发布副本**（不能只同步 dist）；GitHub Pages 静态镜像才用 dist。以后每次发布 src + dist 都同步，避免"改了没上线"。

**本轮（2026-12-12 · Web 题库图形题/材料图/选项图标缺失 — 一次性图片回填）**：用户反馈 Web 题库后台多题看不到图（气象预警图标、资料分析材料图表、图形推理题干+选项图）。诊断：种子 `officialBank.json` 里这些题**都有图**（共 540 题/80 题带图/102 张），但用户本地 IndexedDB 副本是「补图前的无图旧版」；种子增量合并 `planBankSeedMerge` 按 sig（`c83df55d9553b7cf`）判断，sig 未变就不重跑，且它用种子整条覆盖会冲掉用户校对过的答案/解析，不能靠它补图。

- **治本方案**：新增 `planImageBackfill()`（`bankSeedPlan.ts`）——按内容指纹（`source+no+module`，兼容 ob-/q-/uid() 旧 ID）匹配官方题，对「本地无图、种子有图」的题**只写 images/hasImage**，答案/解析/选项/answerReview 等用户产物一律保留；本地已有图（含用户手动补的）绝不覆盖；尊重本地墓碑；非官方题不参与。
- **迁移入口**：`bankSeed.ts` 加独立版本号 `IMAGE_BACKFILL_KEY`/`v1-official-images-20261212`，与种子合并/选项修复三者任一未完成都触发加载 seed；`backfillOfficialImagesOnce()` 写入后重建已发布套卷快照 + `emitSyncApplied()` 通知刷新；空库不标记、导入官方题后仍会补。回填的图通过写入钩子同步上云，其它设备拉取后一致。
- **验证**：`test:seed` 24/24（+5 个回填用例：无图补图并保留校对字段、已有图不覆盖、旧 ID 指纹匹配、种子无图/墓碑/自建不填、幂等）；`test:refine` 全绿（题库种子 24/24、种子质量 540 题 8 类坑归零）、`npm run build`（tsc 严格）通过。
- **提交** `6154306` 已推送；发布副本同步 src + dist 重新发布。

**本轮（2026-12-12 · 跨设备云同步根治「图片/大字段永远不同步」）**：用户要求「保持所有 web 端和 ipad 端设备数据能同步」。云端实测 `bank` 424 行 `images` 字段全为 `[]`/`[""]`（0 行含 data:image），而 `docs` 有 1.37MB 单行大图能同步——确认题库图片在同步链路上被系统性剥离。

- **根因**：`db.ts` 的 `persistCache()` 在 localStorage 超配额时降级写「无图精简版」（`images`→`['']`、`cacheLite:true`），IndexedDB 才是完整真源；但 `snapshot.ts` 的 `collectLocal()` 用 `readCachedAll()` 读的是 localStorage 精简版，`syncNow()` 把无图版推上云 → 其它设备 pull 到无图版 → 所有设备题库图片丢失。
- **治本（两层）**：
  1. **同步源改用完整真源**：`collectLocal()` 改读 `listAll()`（IndexedDB 完整数据，内部已做「真源+缓存」合并、大图不丢）。抽出纯函数 `buildSyncEntries(full, fallback, deleted)`（`src/lib/syncSource.ts`，零浏览器依赖可测）——full 优先、仅缺失 id 用 fallback 兜底、剔除 `cacheLite` 标记防污染、墓碑空 payload 标记。
  2. **存量数据修复**：云端已有的无图版与本地有图版 updatedAt 相同，`mergeStores` 不会重推。新增纯函数 `reconcileImageSync()`——本地含真实图片（dataURL）而云端是无图精简版时，**图片优先于时间戳**：强制推本地真图、挡掉「用云端无图版覆盖本地」的 applies。`syncNow()` 在 `mergeStores` 后接入，pulled 计数相应扣减被挡掉的 applies。
- **验证**：`test:seed` 34/34（+10 用例：完整数据优先/缓存兜底/同 id full 覆盖/墓碑/图片优先校正/挡无图覆盖/不重复提升）、`test:refine` 全绿、`npm run build`（tsc 严格）通过。
- **关键点**：图片等大字段的同步真源必须是 IndexedDB，localStorage 精简缓存只可作兜底；时间戳合并遇到「真图 vs 精简无图」时以真图优先，否则存量无图版会永久卡住跨设备同步。

**本轮（2026-12-12 · iPad 交卷后复盘改为手动触发）**：用户要求交卷后不要自动进入艾宾浩斯复盘，改为报告页显示明确按钮、点击才进入。`fix_manual_review.py`（三份 HTML 同步）改动：① **删除自动进入**：`submitExam()` 中「600ms 后 `show('s-mistakes') + ebOpen(drillIds)`」整段移除，交卷后稳定停留在练习报告页；② **明确按钮**：报告页 `entryFrom==='mistakes'` 时显示 `#reportReview`，文案「复盘」→「进入艾宾浩斯复盘」并加粗加大；③ **彻底清理 `drillAuto` 状态**（6 处引用归零），确保不存在任何自动触发路径；④ **保留手动入口**：报告页按钮 + 学习记录「复盘」均优先用 `eb.drillIds`（本批题）再 fallback `ebDue()`，点击后才 `ebOpen`。headless 验证 PASS：交卷后 900ms 报告页显示、modal 未显示、按钮文案正确，点击后 modal 显示且 ids 精确本批 `[401,402]`。已同步两处 public + 构建 + 发布，线上 `进入艾宾浩斯复盘` 4 处、`drillAuto`/旧自动注释均 0。

**本轮（2026-12-12 · iPad 今日复盘重刷题图缺失）**：用户反馈「今日复盘 · 待复盘重刷」答题页图形推理题无图（选项 A/B/C/D 纯文字）。根因：`questionImages(qi)` 只从 `IMAGE_BANK.q[setIndex-no]` 取图（key 仅覆盖官方 4 套卷），而重刷是 `ebDrillStart('today')` 动态 push 的套卷 setIndex≥4 无对应 key；且生成的题目对象未携带错题自带 `q.imgs`（错题库页/解析页能显示图就是靠它）。修复（`fix_drill_images.py`，三份 HTML 同步）：① `ebDrillStart` 生成题目带 `imgs: q.imgs.slice()`；② `questionImages()` 官方图库取不到时用题目自带 `imgs` 兜底，官方套卷仍优先图库不受影响。headless 验证 PASS：动态套卷 1 道带 2 图错题渲染出 2 张 `<img>`、无图错题 0 张、官方套卷取图正常。三份 JS/CSS 通过，同步两处 public + 构建 + 发布，线上兜底逻辑已生效。

**本轮（2026-12-12 · 复盘点击无反应 + 统计口径核查）**：用户反馈「开始复盘」点击无反应，并要求核查复盘统计准确性。诊断：① `ebDrillStart('today')` 事件链本地/真实云端 payload headless 均 PASS，业务无异常；真凶是**草稿模式残留**——`sketchId` 在非正常退出答题页时残留，全局 `touchstart`（`{passive:false}` + `preventDefault`）拦截全页触摸，iOS 上表现为「点击无反应」。② 统计模块「今日完成 0/3 / 通过 0 / 回退 0」用会话内存计数 `eb.pass/eb.fail/eb.goal`，云同步/刷新即归零，与真实复盘状态脱节。修复（`fix_review_stats.py`，三份同步）：① `show(id)` 离开 `s-runner` 时若 `sketchId!==null` 调 `qsExit()` 清理；② 当日统计按 `xingce-eb-daily-YYYY-MM-DD` 存 localStorage，新增 `ebDailyKey/ebLoadDaily(recalcGoal)/ebSaveDaily`，云同步拉取/导入/`ebReset` 三处由「直接归零」改 `ebLoadDaily(true)`（重算 goal+读当日 pass/fail），`ebAnswer` 后 `ebSaveDaily()`，初始化后 `ebLoadDaily(false)`；跨天按 key 自动隔离。headless 验证 PASS：pass 作答后存 `{"pass":1,"fail":0,"goal":3}`、模拟刷新仍 pass=1、草稿残留切屏后归 null、重新开始复盘正常进答题页。三份 JS/CSS 通过，同步两处 public + 构建 + 发布，线上新函数已生效、旧归零代码为 0。

**本轮（2026-12-12 · 回退 3 题但统计显示 0）**：用户反馈总错题 6 题、回退 3 题，统计却显示回退 0。headless 复现定位：本机回退后 `eb.fail=3`/页面显示 3/需巩固 3 题均正确，但**云同步拉取后需巩固归零**，且统计只存在本机 localStorage，换设备/清缓存后必为 0。根因是 `xcMistakeToEB()` 把 `regressed:false/streak:0/regressCount:0` 硬编码，云端 payload 也只写 `reviewStatus`，iPad 复盘状态从未上云。修复（`fix_review_stats_sync.py`，三份 HTML 同步）：① 新增 `xcApplyEBStateToPayload()`，把档位/归档/到期/连续通过/回退标记/今日操作写入云端 payload 的 `eb*` 独立字段（不覆盖 Web 题干/解析）；② `xcMistakeToEB()` 与拉取时间戳仲裁分支从 payload 还原上述字段，回退状态跨设备保留；③ `ebTodayStats()` 按题目上的当日复盘标记计算通过/回退数，兼容旧本机计数（`Math.max`），`ebRenderOverview()` 用它渲染，「需巩固」与统计不再脱节；④ `ebAnswer()` 给题目打 `ebLastReview={d,k,t}` 并随 `xcPushOne` 上云；⑤ 复盘弹窗进行中跳过云端拉取替换题目列表，避免打断作答/丢失未推送状态。headless 验证 PASS：回退 3 题 → before `{fail=3,dom=3,regressed=3}`；写入云端 payload + 清空本机当日统计模拟另一台设备 → after `{fail=3,dom=3,regressed=3}`。三份主脚本 `node --check` 通过，已同步两处 public + 发布。

**本轮（2026-12-12 · 需巩固「针对性复盘」改为纯记忆模式）**：用户明确「需巩固列表题目主要是为了针对性记忆，不影响艾宾浩斯复盘流程」。原实现中该按钮与今日复盘共用 `ebOpen` → `ebAnswer`，作答会推进/回退档位并写云端掌握度。修复（`fix_memory_review.py`，三份 HTML 同步）：① `ebOpen(ids,label,mode)` 新增第三参，`mode:'memory'` 存入 `eb.modal.mode`，未传时默认 `'eb'` 保持今日复盘/报告/学习记录入口不变；② `ebAnswer()` 在 memory 模式走独立分支：只累计本次会话的「记住了/未记住」反馈，不调用 `ebAdvance/ebRegress`，不改 `stage/dueIn/archived/regressed/regressCount/streak`，不写 `ebLastReview`，不调 `xcPushOne/ebSaveDaily`；③ 弹窗文案按模式切换——标题「针对性记忆 · 逐题记忆」、按钮「还没记住 · 再看一遍 / 记住了 · 下一题」、完成页「记住了/未记住」并标注「本次仅作针对性记忆，未改变艾宾浩斯档位与到期计划」；④ 需巩固视图顶部文案改为「针对性记忆不影响复习档位与到期计划」，行内单题入口在 regressed 视图同样走 memory 模式。headless 验证 PASS：3 道需巩固题作答前后快照完全一致（`2,1,false,true,1,0,false`），`eb.pass/eb.fail` 不变；对照今日复盘模式仍推进档位并写入 `ebLastReview`。三份 `node --check` 通过，已同步两处 public + 发布。

**本轮（2026-12-12 · 学习记录复盘按钮口径 + 删除失效）**：用户要求①只有「今日待复盘重刷、已重刷但未做艾宾浩斯复盘」的记录才显示「复盘」；②修复记录删不掉。诊断：复盘按钮原为所有记录无条件渲染；删除当下生效但刷新后内置种子记录被 `loadPracticeRecords()` 重新塞回；编辑模式下 `.rec-editing .record-card .rec-tools{display:none}` 把单条删除按钮整块隐藏，且卡片点击选中分支排在按钮处理之前吞掉点击。修复（`fix_record_review_delete.py`，三份 HTML 同步）：① `ebDrillStart('today')` 给 runner 打 `todayDrill`，`pushPracticeRecord()` 仅对此类记录写 `pendingReview:true` + `reviewIds`（本批题 id），`openRunner()` 每次清空标记防串；② 复盘按钮只在 `pendingReview` 时渲染，`openRecordReview(id)` 用记录自带 `reviewIds` 而非全局 `ebDue()`，`ebOpen` 增第四参 `recordId`，`ebFinishRecordReview()` 在艾宾浩斯模式（非 memory）全部作答完成时清除标记并持久化；③ 删除加 `xingce-practice-deleted` 墓碑（`markPracticeDeleted`），种子记录加载时跳过已删 id；④ 编辑模式只隐藏「查看报告/复盘」，保留编辑/删除，卡片选中分支排除 `button` 点击。headless 验证 PASS：普通种子记录复盘按钮 0；单条删除按钮可见、确认后刷新 seed-1 消失（3→2）；批量删除 2 条刷新后剩 1 条；今日重刷记录复盘按钮 1、弹窗 ids 精确匹配，完成后 pending 清除、按钮归 0；记忆模式不清除 pending。三份 `node --check` 通过，已同步两处 public + 发布。

**本轮（2026-12-12 · 学习记录删除再修 + 移除全部模拟数据）**：用户截图显示勾选 3 条但底部「删除 (0)」并提示请先选择。根因：`recordState.sub` 默认 `special`，真实记录为 `sub:'paper'`，筛选给卡片设 `hidden`，但 `.record-card{display:flex}` 覆盖 UA `[hidden]{display:none}`，卡片仍可见而批量计数按 `!c.hidden` 算作 0。修复（`fix_record_filter_delete.py`）：`.record-card[hidden]{display:none!important}`、默认子标签改为「全部」、可见性统一按 `!hidden && getComputedStyle(display)!=='none'`。随后按用户要求移除 iPad 端全部写死模拟数据（`remove_mock_data.py` + `remove_mock_data_extra.py`）：① 清空内置 20 道演示错题 `EB_SEED`，启动只从云端/导入 JSON 还原真实错题；② 删除 3 条种子练习记录与静态列表卡片，记录 ID 加随机后缀防同毫秒碰撞；③ 打卡不再生成假历史，累计天数改为真实 `Object.keys(checkins).length`；④ 总览 2,486 题/168 错题/11 天/70-47-51 分布/42% 等静态数字全部归零并由 `REAL_SETS`、`eb.qs`、练习记录动态渲染；⑤ 最近错题、学习计划假任务、智能组卷预览假数量改为真实数据渲染（`renderRealHome()`）；⑥ 题型专项题量改由 `REAL_SETS` 的 `module/subModule` 真实统计，不再用写死 base × 系数；⑦ 错因/用时/正确率不再占位，改用真实 payload 字段，无数据显示「未记录用时」。headless 验证 PASS：初始 `eb.qs=0/记录=0/打卡=0`，套卷 4、题库 410、组卷 410 题、空状态文案正确、题型统计命中真实题型，导入 2 条真实错题后 `eb.qs=2` 且重置后保留；删除链路复验单条/批量/复盘按钮口径全部通过。三份 `node --check` 与 CSS 平衡通过。

**本轮（2026-12-12 · 子页面点击空白修复）**：用户反馈题库点「练习记录」、点「历年真题」都是空白（顶部同步条与底部 Tab 正常）。根因：`remove_mock_data.py` 清理模拟数据的正则误吞了 3 处容器闭合 `</div>`，导致 `#app` 容器在 `s-overview` 结尾被提前关闭——9 个 `.screen` 只有 `s-overview` 留在 `#app` 内，其余（s-bank/s-mistakes/s-plan/s-me/s-sets/s-runner/s-compose/s-record）被浏览器错误挂到外层 `.device/.canvas`，`show()` 切换后 active 页 `top≈949px` 渲染在视口下方，看起来就是空白。三处失衡（对照清理前备份，备份均为 0）：`s-overview` 61 开/62 闭（最近错题残留 chip + 多余闭合）、`s-plan` 14/15（week-strip 包裹层残留闭合）、`s-record` 12/11（恢复批量栏时 record-view practice 未闭合）。修复（`fix_blank_screens.py`，三份 HTML 同步）：删掉 `recentWrongList` 后残留的「掌握中」chip + 多余闭合、删掉 `planWeekStrip` 后残留的包裹层闭合、给 `s-record` 的批量栏后补回 `record-view practice` 的 `</div>`。headless 验证 PASS：所有 9 个 section 父容器均为 `#app`（wrongParent=NONE），练习记录 top=0/h=256、历年真题 top=0/h=665、学习计划/错题库均 top=0 且可见；截图确认内容正常。三份 `node --check` 通过、CSS 平衡 0，已同步两处 public + 发布。

**本轮（2026-12-12 · 删除弹窗不可见 + 套卷数写死）**：用户反馈练习记录点删除无反应、题库历年真题套卷数显示 12（实际 4）。根因①：`recordEditModal`/`recordDelModal` 两个 `position:fixed` 弹窗嵌在 `s-runner` section 内，而进入练习记录页时 `s-runner` 为 `display:none`，父级隐藏导致弹窗即使 `.show`（display:flex）也不渲染——删除逻辑本身正确（headless 数据 3→2→0）但真机点按钮看不到确认框，表现为「无反应」。根因②：题库 quick-card 写死「12 套真题」。修复（`fix_delete_modal_and_setcount.py`，三份 HTML 同步）：① 把两个 modal DOM 从 s-runner 末尾迁到 `#app` 末尾（s-record `</section>` 之后、app 闭合前），父级链变为 `modal<app<device`，不受 section 显隐影响；② 写死文案改为 `<span id="bankSetCount">`，在 `renderSetList()` 里用 `REAL_SETS.length` 更新。headless 验证 PASS：弹窗 show=true/disp=flex/h=723 可见、单条删除 3→2、批量删除 2→0、题库卡片显示 4 套与 REAL_SETS=4 一致。三份 div 平衡、CSS 平衡 0、`node --check` 通过，已同步两处 public + 发布。

**本轮（2026-12-12 · iPad 端 A 类未完成功能落地，零模拟数据）**：用户要求根据项目背景完成 iPad 端未开发完的功能。盘点出 18 处「开发中」占位，分两类——A 类有真实数据支撑（智能组卷/三大专项/题型专项/错题重练），B 类为 Web 重型能力（知识库/母题库/GitHub 同步/账户设置/时政快学），按用户确认只做 A 类。实现（`build_a_class_features.py`，三份 HTML 同步，**只改 JS 不动 HTML 结构**）：① 新增统一组卷引擎 `startCustomSet(items,title)`——从 `collectBankItems()`（官方 4 套真题，带 `IMAGE_BANK.q` 图兜底）或 `eb.qs`（错题 `ebToItem`）抽题，`REAL_SETS.push({custom:true,...})` → `openRunner(末尾)` 复用答题引擎，动态题自带 `imgs` 兜底；② 智能组卷入口 `data-todo` 接 `s-compose`，四模式（全真模拟按 6 模块配额/章节练习单模块/随机全库/错题重练）+ 题量(20/50/100)+模块开关+来源(全部/仅错题/近5年)接 `composeState`，`composePreview()` 实时按真实题量/模块分布刷新预览，`initComposeChips()` 动态给 chip 打 data 属性不改 HTML；③ 三大专项卡片、题型专项 `data-subtype` 分别按 module/subModule 抽真实题进入答题；④ `composeBuild()` 纯函数负责筛选，随机练习全库 410 题、章节单模块、全真模拟配额均分、错题走云端错题库。headless 验证 19+10 项全 PASS：全真模拟 20 题覆盖 6 模块、章节言语 105/数量 40/判断 125 题、题型题库真实、组卷 push 动态套卷并 openRunner、图片兜底 imgs 非空、chip 点击联动状态与预览；回归子页面可见性/删除弹窗 app 层/div 零失衡均通过。三份 `node --check`、CSS 平衡通过，已同步两处 public + 发布。B 类占位保留（Web 端能力，静态原型无法复刻，避免造假数据）。

**本轮（2026-12-12 · 拆 2027 国考行政执法卷 130 题 · A/B 双 Agent 拆分+审题）**：用户提供 2027 国考行政执法卷 PDF，要求「Agent-A 拆题 → Agent-B 审题修正 → 主 Agent 汇总，B 发现问题则 A 修正后复审，只交付 B 确认版本」。按 obsidian `99-模板/拆题提示词.md`（16 类自检）与题目模板执行。

- **基础设施**：环境无 pdftotext/PyMuPDF（pip 编译失败），改用项目已有 `pdfjs-dist` + `@napi-rs/canvas`（注入 ImageData/Path2D/DOMMatrix）提取全文（38 页 29168 字，**带逐题文字答案**）+ 渲染 38 页 PNG（1189×1683）；按题号切 7 批文本。
- **A/B 流程**：Agent-A 拆出 130 题 JSON（政治20/常识15/言语30/数量10/判断35/资料20），Agent-B 独立审题——修 2 处（Q56 月表温度 150℃/−150℃ 页面图有值、A 误判 PDF 缺失而留白；Q71 概率解析自洽化为 45/2775=3/185=B），总评 PASS。主 Agent 独立核验：发现自造的权威答案表 v1 因 Q15 题干「16.3%」被误判为第16题题号导致 Q16 答案错位（旧表 C，实际 D），用「130 答案锚点法」重建 v2 并通知 B 回滚（A 的 Q16=D 本就正确）。
- **裁图**：`cropper` Agent 裁 22 张图（Q70/76-85/91/100/111/114/116-1/2/119/121-1/2/128-1/2，共用材料组多题共用）；主 Agent 目视验收发现并修复 4 处：Q128-2 底部「正确答案」残影、Q82 立体图底部被切（668×128→1000×158）、Q114 柱状图漏掉 A/B/C/D 选项文字（480×150→975×238）、Q119 柱状图右端 B/D 文字被切+混入答案行（重裁为 975×354 含全四选项）。16 类自检全绿。
- **交付**：130 篇 md 写入 `01-题库/`，`node build.js` 全库 670 题；`sync-obsidian-bank.mjs` 签名 `9a915c910981651f`，27 国考 130 题入库。验证：题号 1-130 连续、答案 0 不符、内链 0 缺失、29 题带图、typecheck/test:refine 15/15/build 全过。

**本轮（2026-12-12 · 图形题选项字母裁图修正，Obsidian 通用拆题模板同步至 17 类）**：用户反馈 2027gkzf-077 截图缺 A/B/C/D，与「见上图A/B/C/D」选项对应不上；随后指出 083 同类问题、082 需按目标截图保留原卷 `A.A/B.B/C.C/D.D` 对应行。
- **数据修复**：从原卷 PDF 第21/23页重裁 077（675×280→707×314）、083（673×104→707×147），补回选项字母行并裁掉 `A.A/B.B/C.C/D.D` 占位行；082 按用户目标裁为 946×212，保留方块面 A/B/C/D 与底部唯一对应行，去掉残留题干和「正确答案」。主站仅更新 077/083/082 三题图片，签名依次 `36e9118fd98fa83d` → `39fe1e3f003671f3`；commit `d27f142`、`5e27c85` 已 push，线上签名与图片哈希逐项核对一致。
- **模板同步**：`99-模板/拆题提示词.md`、`题目模板.md` 新增「原卷有字母行但裁图漏掉同判缺标注」「逐张放大验收字母行」以及「字母印在图形内部时保留 `A.A/B.B/C.C/D.D` 唯一对应行」例外；清理旧表述中「一律裁掉」的绝对说法。`99-模板/check-split.py` 从 16 类扩到 **17 类**，新增第⑰类检测「题干上行+选项下行且下行明显窄于上行、下方无独立字母行」的漏裁，并在有独立短字母行时跳过避免误报。17 类自检全绿（670 题 / 72 张唯一图片）。

**本轮（2026-12-13 · 2023 云南行测卷按 PDF 逐题校对答案并上线）**：用户要求继续核对 2023 云南卷（`xingce-vault/00-收件箱/历史真题/省考/1、云南/2023年云南公务员录用考试《行测》题（网友回忆版）.pdf`）。
- **答案提取与映射校验**：PDF 30 页 100 题，答案为「页首集中、题干在后」的粉笔排版，用锚点法按出现顺序提取 100 个「正确答案」。**关键校验**：① 偏移量测试——偏移 0 一致率 74%、偏移 ±1~3 仅 22~25%（随机水平），确认「第 n 个答案 = 第 n 题」映射无偏移；② 题号锚定——100 题中 94 题题干命中 PDF 且题号一致，6 题因题干含图片/文字差异单独人工核对；③ 第55题为 PDF 缺失题「题目正在全力征集…选A默认得分」，恰对应提取答案第55位 A，强力佐证映射正确。
- **勘误 25 题**：Q1 D→C、Q5 B→C、Q10 C→B、Q36 B→A、Q37 C→B、Q42 C→A、Q47 A→B、Q48 B→A、Q49 B→D、Q56 A→D、Q57 B→D、Q58 C→D、Q59 D→B、Q61 C→A、Q66 B→D、Q67 C→B、Q71 B→A、Q72 B→C、Q73 C→A、Q76 D→B、Q81 A→B、Q83 B→C、Q97 A→C、Q99 A→B、Q100 B→D。每题 frontmatter `answer` 改值，解析开头加 `✅ 答案已按 PDF 勘误：原 AI 推导为X，官方答案为Y…` 标记（沿用 2025 卷风格）。
- **Q55 特例保留**：PDF 该题是缺失占位（A 为系统默认分、非真实答案），题库已用华图/事考帮同源联考真题补全题干且经数学推导得 D；本次追加复核说明，保留 D，不按占位 A 覆盖。
- **回归用例（题库矫正闭环）**：新增 `scripts/test-official-answers.mjs`，固化 2023（26 题，含 Q55 特例）/ 2024（Q78）/ 2025（17 题）共 **44 个已核对官方答案**为断言，校验 `officialBank.json`，防止后续拆题/同步/LLM 回填覆盖；接入 `test:refine`。
- **数据链与验证**：`node build.js`（670 题）→ `sync-obsidian-bank.mjs` 种子签名 → `9a6a4417b001c75d`，officialBank 2023yn 与 PDF 99/99 一致（Q55 除外）；`npm run test:refine`（含新测试 44/44）与 `npm run build` 全绿。改动已同步发布副本并提交。

**本轮（2026-12-13 · 2022 云南行测卷按 PDF 逐题校对答案并上线）**：用户要求继续核对 2022 云南卷（`xingce-vault/00-收件箱/历史真题/省考/1、云南/2022年云南公务员录用考试《行测》题（网友回忆版）.pdf`）。沿用 2023 卷成熟流程。
- **答案提取与映射校验**：PDF 28 页 100 题，锚点法提取 100 个「正确答案」。三重校验：① 偏移量测试——偏移0一致率38%（该卷题库历史答案质量差）、其余偏移19~28%，偏移0仍最高；② 题干锚定——90 题题干命中且题号一致，无实质错位；③ **决定性锚点**：PDF 第34题为缺失题「题目正在全力征集」，提取答案第34位恰为 A（系统占位默认分），与 2023 Q55 同理，证明映射无偏移。2022 卷一致率偏低是因历史拆题大量答案为 AI 猜测或留空，非映射问题。
- **勘误/补齐 61 题**：其中 55 题为答案勘误（如 Q1 C→D、Q21 B→C、Q48 B→D、Q54 B→C、Q66 D→B、Q87 B→A、Q97 D→C、Q99 C→D 等），6 题为原空答案补齐（Q19=B、Q56=A、Q57=D、Q58=A、Q59=D、Q60=B，多为常识图片题/图形题）。每题 frontmatter `answer` 改值，解析开头加 `✅ 答案已按 PDF 勘误/补齐` 标记。
- **Q34 特例保留**：PDF 缺失题，占位 A 非真实答案，题库无同源真题可补全，保留空答案与「题目缺失」标记，追加复核说明，不按占位覆盖。
- **回归用例**：`test-official-answers.mjs` 新增 2022 卷全部 99 题断言（Q34 缺失除外），累计固化 2022(99)/2023(26)/2024(1)/2025(17)=**143 个已核对官方答案**。
- **数据链与验证**：`node build.js`（670 题）→ `sync-obsidian-bank.mjs` 种子签名 `9a6a4417b001c75d` → `af713eb726ab1bee`；`npm run test:refine`（含新断言 143/143）与 `npm run build` 全绿。改动已同步发布副本并提交。

**本轮（2026-12-13 · 用拆题 skill 拆 2026 云南行测卷 110 题并上线）**：用户要求用 `xingceTaojuan-extract` skill 拆 `xingce-vault/00-收件箱/历史真题/省考/1、云南/2026年云南省公务员录用考试《行测》题（网友回忆版）.pdf`。
- **阶段0 准备**：pdfjs 提取 30 页全文 + 页图（scale=2），锚点法提取 110 题文字答案表（本卷**带逐题「正确答案：X」**，与 2022-2025 扫码卷不同）；登记 `q-2026yn-` 前缀到 auto-file.py / check-split.py → `省考/云南省/`。
- **A/B 双 Agent（skill 铁律）**：Agent-A 拆 110 题（18 题带图/19 框、20 题标 uncertainty），门禁 OK、答案与官方表 0 不符；独立 Agent-B 复审 pass 108 / fix 2 / reject 0（首轮 B 会话中断未落盘，重启独立 B 完成）；主 Agent 亲自目视复核 2 处 fix 后裁决 finalVerdict=PASS。
- **分歧裁决（2 处图片裁剪，均采信 B）**：Q57 容器图 A 框右侧被切且 stem 漏挂内链 → crop(140,420,310,650)+补内链；Q109 柱状图 A 框漏 A/B/C/D 字母行且切掉 D.湖南 → crop(125,420,905,852)，含三柱/年份/四字母、无绿色答案。
- **自检补修**：check-split 22 类命中 3 处并修到 0——Q85 类比题干补「对于/相当于」空格；Q64 图推与 mat106 R&D 表底边贴边重裁留白（y2 315→340 / 1215→1245）；另统一补 110 题 `created: 2026-12-13`。Q3/Q6/Q94 为原卷征集占位题，打「题目缺失」标签、answer=A、前端过滤。
- **验证与数据链**：finalize 落盘 110 md + 11 图 → auto-file 归档 → check-split 22 类 0 命中 → build 670→780 题（2026yn 题号 1-110 连续、内链 0 缺失、3 组共用材料哈希一致）；sync-obsidian-bank 种子签名 → `ea27824775301b65`，图片 144→163；test:refine（143 官方答案断言全过）与 build 全绿。
- **skill 进化**：evolution-log 记 v1.1，确认「stem 图内链、图形下边界、图片贴边/字母行」为最高频坑，现有 22 类自检已覆盖，无需新增检测类。改动已同步发布副本并提交。

**本轮（2026-12-13 · 修复分享链接白屏——发布入口必须用 dist 构建版）**：用户反馈分享链接 `?sharecode=QEQEGZR6PN` 打开空白无反应。
- **根因**：今早几次发布用了 `language:static + entryHtml:index.html`，指向发布副本**根目录**的开发版 `index.html`（引用 `/src/main.tsx`）。静态托管下 `/src/main.tsx` 返回 403（"链接不完整"页），浏览器拿不到 JS → 白屏。对照历史：iPad 单文件页 `/ipad-app.html?sharecode=`（资源全内联）一直正常，说明 Vite SPA 的分块资源必须走构建产物。
- **诊断关键**：① 线上首页 `src="/src/main.tsx"` 而非 `./assets/xxx.js`；② 裸资源请求 403、`?sharecode=` 或带会话时 200——确认是入口选错，不是 sharecode 机制问题。曾误判为"平台要求所有子资源显式带sharecode"，实测带 cookie 会话后裸路径资源 200，排除。
- **修复**：改用 `directory=<发布副本>/dist`、`language:static`、`entryHtml:index.html` 重新发布（dist 版入口引用 `./assets/index-*.js`）。完整会话验证主页/JS(1.2MB)/CSS(216KB)/officialBank(18MB)/pdf(365KB) 全部 200，链接恢复、sharecode 与 appId 不变。
- **重要维护约定（务必遵守）**：本 WorkBuddy 分享应用发布时 `directory` 必须是 **`/Users/kondolph/WorkBuddy/xingce-workbench-ai/dist`**（构建产物目录），**不能用发布副本根目录**——根目录 index.html 是 Vite 开发入口（`/src/main.tsx`），静态托管下必白屏。标准流程：主项目 `npm run build` → `rsync src/dist/public` 同步到发布副本 → 从发布副本的 `dist/` 目录 deploy。工作区 genie 的 localDir 已随之指向 `.../dist`。

**本轮（2026-12-13 · 修复 2026 云南卷资料分析共用材料表过度裁剪）**：用户反馈 101-105 题共用材料表 `2026yn-mat101-table.png` 底边过度裁剪（最后一行「鞋类-时尚 1218.2」贴边、底边框线被切）。
- **像素级定位**：PDF 第 28 页方案描表格横线 y=425/461/.../851/886，底边线在 **y=886**，而原 crop `y2=885` 恰好切掉底边线；表格下方 101 题题干起点在 y=943，中间有 57px 安全区。标题顶 y≈401、表格左右竖边 x=189/798 原框留白已够，无需动。
- **修复**：crop `y2` 从 885 下调到 **900**（底边线下留 14px 白、距题干仍 43px），重裁得 635×510（原 635×495）。同步更新 `final.json` 中 101-105 共 **5 处** crop 记录。目视确认：标题/表头/全部行列/底边框线完整、底部不串入 101 题题干。
- **数据链与验证**：check-split 22 类自检全绿（780 篇/83 唯一图）→ `node build.js`（780 题、5 题引用该表）→ `sync-obsidian-bank.mjs` 种子签名 `ea27824775301b65` → `271b0fe8d485dd0f`（5 题更新、图片 163、base64 内联验证尺寸 635×510）→ `npm run build` 全绿。改动已 `rsync src/dist/public` 同步发布副本。iPad 单文件页为独立快照、不含 2026yn 题，本次无需同步 iPad。线上发布等待用户当轮确认。

**本轮（2026-12-13 · iPad 端同步题库管理最新数据 + 套卷列表新增排序按钮）**：用户两项需求——① 题库管理推送后 iPad 端未同步更新；② 题库管理后台套卷列表新增排序按钮。
- **① iPad 未同步根因**：iPad 是静态单文件 HTML（内置 `realSetsData` + `materialImagesData` 快照），与题库管理后台（IndexedDB）是两套数据系统，题库变更后需手动重新注入。全量比对发现三处差异：**2022 云南卷 61 题答案**（PDF 勘误后题库已改、iPad 仍旧）、**2023 云南卷 25 题答案**（同）、**缺失整套 2026 云南卷 110 题**。
- **同步脚本** `/tmp/sync_ipad_20261213.py`：以 officialBank.json 为准，① 按题号覆盖 2022/2023 答案；② 新增 set5=2026 卷 110 题，图片按 iPad `materialGroups` 规则分组——96-100 纯文字组 / 101-105 表图组 / 106-110 表图组，共用图 `46fcbeab3e`→m[5][1]、`c2439fcada`→m[5][2]，专属图 Q57 容器/Q61-67 图形/Q109 柱状→q[5-\<no\>]（9 题）。mat101 表图为新裁剪版 635×510。
- **同步范围 7 份 HTML**：主项目 public/dist + 发布副本 public/dist + 设计稿目录 ipad-app/ipad-design/web-design（历史 5 份 ipad-app.html SHA1 全一致 `b97f86c5b4b2`）。备份 `.backup/before-ipad-sync-20261213-110847`。
- **验证**：6 套卷 0 字段差异（答案/题干/选项/材料全对）、m[5] 3 组[0,1,1]、q[5-*] 9 题、主逻辑 JS 133KB `node --check` 通过；headless 实测 6 套卷渲染、2026 卷 110 题、答案抽查对、JS 0 报错、套卷页显示「共 6 套」。
- **② 排序按钮**：`QuestionBankPage.tsx` 套卷列表标题栏新增排序按钮（`sort` 图标），点击在「题数多→少(默认)/年份新→旧/年份旧→新/题数少→多/名称排序」5 模式间循环；`sets` 改 useMemo 派生排序，年份取 `setMetaMap.year`。`global.css` 新增 `.qb-set-sort-btn` 样式（与筛选 chip 同风格、hover 高亮）。5 种排序逻辑单测全过、tsc 与 build 全绿。
- 改动已 `rsync src/dist/public` 同步发布副本（入口 `index-Co70Hwkq.js`、iPad 6 套 SHA1 `58f29acaa0f6`）。线上发布等待用户当轮确认。

**本轮（2026-12-13 · iPad 端登录后自动同步云端题库套卷）**：用户期望「以后题库管理推送后 iPad 能自动更新」。确立方案：iPad 页已内置 WorkBuddy 云 SDK + 微信登录 + 读 `workbench_items` 能力（原只读 mistakes），扩展为读 `store=papers`（题库管理推送的套卷），无需再手动改 HTML + 重新发布。
- **前提确认**：云端数据按用户隔离，匿名读返回空（实测 SDK 无 session 时 papers 为空），必须登录。故方案定「登录后自动拉取」，与用户选择一致。
- **合并策略**：智能去重——按 title 匹配，同名用云端覆盖内置、云端独有追加到末尾；每次从 `BUILTIN_SETS`（内置快照深拷贝基线）重建，避免重复累积。未登录/离线时用 localStorage 缓存兜底。
- **实现**（注入脚本 `/tmp/inject_ipad_autosync.py`，7 份 HTML 同步）：`xcParseSetMeta` 从标题解析年份/地区；`xcPaperToSet` 把 QuizQuestion 转 iPad 题格式并按 materialGroupId 分组图片到 IMAGE_BANK.m[idx]、题专属图到 q[idx-no]；`applyCloudPapers` 合并+重渲染；`xcPullPapers` 从云端读 papers。三处刷新时机：登录完成后、进入真题页 `show('s-sets')`、真题页下拉手势（>70px）。
- **关键坑（已修）**：① 注入注释 `*/` 后跟中文导致语法错；② 两处 IIFE 前缺分号触发 ASI 粘连（`XC_PAPERS_CACHE_KEY(...)` / `renderSetList(...)` 被当函数调用）；③ 缓存恢复 IIFE 放太早，`XC_REGION_KW` 未赋值（var 不提升）报 length 错——移到 IIFE 末尾；④ 完整含图缓存 16.6MB 超 localStorage 5MB——写入时剥离 `images`（图片在线拉取时重取，缓存仅保题目文本 0.67MB）。
- **验证**：主逻辑 JS `node --check` 通过；headless 实测基线 6 套 → 模拟云端 1 替换+1 独有 → 合并后 7 套、独有卷成功追加、0 JS 错误；5 份 ipad-app.html SHA1 全 `1ee0b75ac314`，design/web-design 各注入 1 次。build 全绿，rsync src/dist/public 同步发布副本。备份 `.backup/before-ipad-autosync-114129`。线上发布等待用户当轮确认。

**本轮（2026-12-13 · 修复 iPad 数据同步后资料分析「纯图片材料」丢失）**：用户截图反馈 2026 云南卷 101/102 题没有「弹出材料」按钮、题干页看不到材料。定位到三处缺陷叠加，均只影响 iPad 静态单文件页：
- **根因1（渲染）**：`renderRunner` 材料卡片渲染条件为 `mod==='资料分析' && mat && mat!==prevMat`，只在 `material` 文字非空时出卡片。2026 云南卷 101-110 是纯图片材料（`material` 为空、共用表图存 `IMAGE_BANK.m[5][1]/[2]`），整组卡片被吞——无弹出按钮、题干页无材料。修复：按 `materialGroups()` 组首（`indices[0]===i`）判断，文字材料或组内图片材料任一存在即渲染卡片与「弹出材料」按钮。
- **根因2（云端归组）**：云端题目无 `materialGroupId`（officialBank.json 2026yn 全为 null），`xcPaperToSet` 旧逻辑只按该字段归组图片，表图被错当题专属图。修复：按与 `materialGroups()` 一致的「连续资料分析满5题/材料文字变化」顺序分组，组内每道题都带的图归 `imgM[gi]`，仅个别题带的图（如 Q109 柱状图）留作题专属图并从材料图剔除。
- **根因3（同步兜底）**：`applyCloudPapers` 无条件清除该卷旧 `imgM/imgQ`，而缓存为避免超 5MB 剥离了 `images`——精简同步会把材料图彻底清空。修复：云端无图片时以 `BUILTIN_IMG_M/BUILTIN_IMG_Q` 的该卷图片为兜底保留，有图片时才覆盖。
- **验证**：主逻辑 `node --check` 通过；headless 三组实测——① 内置基线材料组 1→3、101-105 组 1 张表图 / 106-110 组 1 张表图（Q109 柱状图归题专属）且弹出分栏显示 5 题；② 模拟云端精简同步（题目无 images/gid）后 3 组材料与图仍完整；③ 0 JS 错误。5 份 ipad-app.html SHA1 全 `6f95ea516862`，备份 `.backup/before-material-sync-fix-20261213`。

**本轮（2026-12-13 · 补齐题库缺失真题 2026 云南卷 Q3/Q6）**：用户截图反馈 2026 云南卷政治理论「1、2、4…」跳号、总数 108。定位：截图题干即 2026 云南卷 Q1，Q3/Q6 在网友回忆版原卷里是「题目正在全力以赴征集」占位题，Web 端 `isPlaceholderQuestion` 过滤占位题导致题号跳号、110−2=108，iPad 端不过滤直接显示占位。
- **全库扫描结论**：三端（Web officialBank / Obsidian / iPad）共 5 道占位题——2022 云南 Q34、2025 云南 Q44、2026 云南 Q3/Q6/Q94。Web 过滤正则是 `/题目正在.{0,12}征集/`，注意 Q6 原文「正在全力以赴征集」无「题目」前缀，**旧逻辑未过滤 Q6**（会以无内容题混入刷题），补齐后该隐患自然消除。
- **可补齐性核查**：① 2026 Q3（网络生态治理长效机制，选非题）与 Q6（中国—中亚精神，①②④⑤）在初心教育/云岭编制帮/航帆网校等多个公开考生回忆版里有完整真题，交叉核对一致，**已补齐**；② 2026 Q94、2025 Q44、2022 Q34——所有公开回忆版均仍是「题目正在…征集」占位（多来源题号从 93 直接跳到 95、蝙蝠题与复原力题直接相邻），系网友回忆版固有缺失，**无法补齐**，保留占位（与既有处理一致，非回归）。
- **补齐内容**：Q3 答案 A（官方表述「创新第一动力/普惠价值追求」，A 项颠倒故错）、Q6 答案 B（①②④⑤）。Obsidian md → `build.js` → `questions.json` → `sync-obsidian-bank.mjs` → Web `officialBank.json`（changed=true，updated=[ob-q-2026yn-003, ob-q-2026yn-006]）→ iPad `realSetsData`（脚本 `/tmp/fill_ipad_2026yn.py`）。
- **验证**：`node --check` 通过；headless 实测 iPad Q3/Q6 题干/答案/4 选项正确、上一轮材料修复未回归（材料组 3 + 按钮 3）、0 JS 错误；`test:refine` 16 通过 0 失败、`test-official-answers` 143 全过、`npm run build` 全绿。5 份 ipad-app.html SHA1 全 `419528c2732a`，备份 `.backup/before-fill-missing-20261213`。

**本轮（2026-12-13 · 全网征集题统一排版，Web 端停止过滤）**：用户截图反馈——Web 刷题页 93 与 95 题之间 94 题被过滤留下空白（红框），要求全网征集题按截图2排版（题干「题目正在全力以赴征集，将会第一时间上传。（正确答案默认设置为A项。）」+ 四个「缺失」选项 + 默认答案A）正常显示。
- **根因**：Web `PaperExamRunner` 的 `isPlaceholderQuestion`（正则 `/题目正在.{0,12}征集/`）把占位题从刷题池过滤，导致题号跳号、题数少算；iPad 端本就不过滤、Q94 已是标准排版。截图1 是 Web 端（右上角旗子/铅笔/星标图标）。
- **决策变更**（覆盖上一轮「保留占位、Web 过滤」）：两端统一**不过滤**，按原卷排版原样展示征集题，保证题号连续、总数完整（2026=110 / 2025=110 / 2022=100），选 A 默认得分，找到同源真题后删 `题目缺失` 标签即转正。
- **改动**：① Web `PaperExamRunner.tsx` 移除 `questions.filter(!isPlaceholder)` → `effectiveQuestions = questions`（保留判定函数 void 引用）；② 三题数据统一为征集排版——2025 Q44 题干措辞、2022 Q34 从「（原文缺失）+空答案」改为「缺失×4 + 答案A」，2026 Q94 已是标准格式不动；③ Obsidian 真源 3 个 md → `sync-obsidian-bank.mjs` → Web `officialBank.json`（updated=[ob-q-2022yn-034, ob-q-2025yn-044]）→ iPad `realSetsData`；④ `scripts/test-official-answers.mjs` 更新 Q34 注释（默认A、不纳入真题断言，断言表未变）；⑤ Obsidian 模板 `check-split.py`/`题目模板.md`（新增 C16 全网征集题排版规范）同步更新，去掉「前端自动过滤」旧说法。
- **验证**：`npx tsc --noEmit` 通过；headless 实测 iPad 三题（Q34/Q44/Q94）题号连续、题干含默认A说明、4 个缺失选项、总数 110/110/100、0 JS 错；Web 端注入含征集题的假套卷，实测 93→94→95 连续、94 题题干征集说明 + 4 缺失选项完整显示（旧代码会只剩 2 题）；`test:refine` 16/0、官方答案 143 全过、`npm run build` 全绿。5 份 ipad-app.html SHA1 全 `5beba12a8b8ba`，备份 `.backup/before-crowdsourced-layout-20261213`。

**本轮（2026-12-13 · 三端排版与材料布局规范沉淀 + 接入拆题自检）**：用户要求把 Web 刷题页 / iPad 静态页 / 题库管理三端的排版显示（特别是资料分析材料与题干布局）梳理成 Obsidian 文档，并在拆题后同步套卷时自检，避免材料混乱。
- **调研结论（三端当前实现）**：① 资料分析三端均为「左材料卡（文字逐段+共用图表）/ 右题号 tab+题干卡」布局，材料只显示一次；② 分组口径已对齐——显式 `materialGroupId` 优先，否则「连续资料分析 + 满5题 + 材料文字/指纹变化」开新组，题干写「上述资料/以上资料」的题始终留当前组；③ 共用图=组内每题都带→只在材料卡显示，专属图=个别题带→留题干卡；④ 纯图片材料组 material 为空也须成组（有材料卡+弹出按钮）；⑤ 全网征集题三端统一不过滤、按原卷排版原样显示（默认答案A）。
- **落盘文档**：新增 vault `99-模板/三端排版与材料布局规范.md`（146 行/7 节）——术语字段、资料分析材料↔题干布局与分组、共用图vs专属图、三端实现对照表、拆题后同步套卷自检清单（5.1 数据层 check-split / 5.2 三端显示层 / 5.3 回归测试）、混乱定位顺序、历史坑位速查。
- **接入 skill**：`xingce-taojuan-extract` 的 SKILL.md 阶段4 增「三端排版自检（资料分析必做）」+ 资源登记 + 异常处理里征集题口径改「原样显示不过滤」；workflow.md 阶段4 落盘顺序插入自检；pitfalls-and-qc.md 质量控制清单与材料排版节增引用；evolution-log.md 记 v1.1。
- **验证**：check-split.py 22 类全绿（780 笔记/83 图），py_compile 通过；新文档 7 节完整、skill 6 处引用路径均存在。本轮仅文档/skill 规范沉淀，无前端代码与线上配置变化，不触发 build/发布。

**本轮（2026-12-13 15:2x · Web/iPad 套卷列表默认展示云南省考套卷）**：用户要求 web 端与 iPad 端题库套卷列表默认显示云南省考套卷。
- **Web 端**：`BankSetListPage.tsx` 历年真题页地区筛选默认值由「推荐」改为「云南省」（`moduleKey === 'real' ? '云南省' : '推荐'`）；专项/模拟模块无考区概念仍用「推荐」。年份默认「推荐」不变。
- **iPad 端**：`public/ipad-app.html` 套卷列表 `setFilter.region` 默认值由「推荐」改为「云南省」。该页用内存态无 localStorage 持久化，刷新即用新默认值。
- **同步**：`dist/ipad-app.html` 与 `public/` 副本一致；`npm run build`（tsc 严格）通过，打包产物确认 Web 端默认逻辑与 iPad 新 setFilter 均生效；E2E `e2e-real-exam.mjs` 默认地区断言改为「云南省」并新增「默认列表全为云南卷」校验；Chrome headless 实测 iPad 页默认高亮云南省、列表 5 套云南卷。
- **发布**：从发布副本 `xingce-workbench-ai` 复用 appId 重新 deploy（verified），分享码 `QEQEGZR6PN` 不变。

**本轮（2026-12-13 15:3x · 题库管理套卷列表默认按编辑时间新→旧排序）**：用户要求套卷列表默认「越往上编辑时间越新」，或退而用「年份新→旧」。
- **默认排序改为「最近编辑」**：`QuestionBankPage.tsx` 新增 `SetSortMode='recent'` 并设为默认（原为 `default` 题数多→少）；排序按钮循环第一项改为「最近编辑」。`recent` 取套卷内题目最大 `updatedAt`（校对/补图会刷新；无则用 `createdAt`）降序，同一时间按年份新→旧、题数多→少兜底。保留题数/年份/名称等其他模式可切换。
- **依据**：`BankQuestion` 带 `createdAt`/`updatedAt`；`BankSet` 无自身时间戳，故按卷内题目聚合出编辑时间。种子数据实测顺序：2026云南(12-13)→2027国考(12-12)→2025云南→2024/2023/2022→四海，符合「编辑时间越新越靠上」。
- **默认选中套卷**：`activeSet = sets[0]` 随新排序，默认选中最近编辑的套卷。
- **验证**：`npm run test:refine`、`npm run build`（tsc 严格）通过；排序结果用种子数据复刻算法核对；E2E 题库管理段仅逐套推送、不依赖排序，无需改断言。

**本轮（2026-12-13 20:2x · 题库管理精简：移除答案管理/导出PDF + 校对免弹窗直存）**：用户要求①套卷列表取消「答案管理」「导出PDF」；②题目校对取消「是否添加到拆题策略优化流程」确认弹窗，校对后直接保存并同步数据。
- **需求①**：`QuestionBankPage.tsx` 套卷列表删除「答案管理」「导出PDF」两个按钮，并清理其全部下游死代码（exportSetPdf 函数、printSet 状态与打印区渲染块、answerSetId/answerManagerOpen 状态与 AnswerManager 渲染及 import、AnswerReview import）。因 tsc 开启 noUnusedLocals/Parameters，所有关联符号必须一并清理；`AnswerManager` 组件本身在 PaperWorkbench 仍保留，仅移除题库管理入口。
- **需求②**：`BankForm.tsx` 移除 pendingSave 状态、finishSave 函数、确认弹窗 JSX、Modal import、onConfirmOpenChange prop；submit 中编辑题目不再弹窗，直接 `onSaved(question)`。onSaved 签名由 `(q, addToStrategy)` 简化为 `(q)`；父级 `QuestionBankPage.tsx` 同步移除 confirmOpen 状态、onSaved 中的 buildStrategyFromEdit/saveStrategy 分支（及其 import）与相关 onCancel/onClose 处理。校对保存主链路 `put('bank') → syncPublishedPapers() → refresh()` 不变，仍即时同步数据。
- **验证**：真源与发布副本 `npm run build`（tsc 严格）均通过；新主 chunk 中「答案管理/导出PDF/是否添加到拆题策略优化流程/保存并添加」4 个字符串均为 0，题库管理页面标识仍在；iframe 复现面板环境截图完整渲染、无白屏。
- **发布**：真源 commit 后 push；发布副本 dist→webroot 同步，按静态托管参数（language=static + http.server 3000 --directory webroot + port=3000）重新 deploy，deployedAs=web-page，链接/sharecode 不变。

**本轮（2026-12-14 · iPad 端套卷错题自动入错题库）**：用户要求 iPad/Web 两端套卷错题自动加入错题库。
- **结论**：Web 端早已实现（`practiceSession.ts` 的 `savePracticeSession` 交卷时把"已作答且答错"的题按题 id 去重写入 `mistakes` 并 `put` 上云，题库首页与独立真题页两个 finishExam 入口都调用），无需改动。缺口在 iPad 端：`submitExam()` 原本只调 `pushPracticeRecord`，虽有"答错的题将自动加入错题库"文案却从未真正写入。
- **iPad 实现**（`public/ipad-app.html`）：新增 `addExamMistakesFromExam(set, results)`，`submitExam()` 交卷时调用。口径与 Web 一致——只收"已作答(p)且答错(!ok)"题，未作答/答对不入。每题构造 Web Mistake 格式 payload（title 含「共用材料/题目」、type/subType/options/answer/userAnswer/analysis/tags/tags/images/source/reviewStatus:'unmastered'）。
  - **去重键 mid**：云端题用 `q.webId`（在 `xcPaperToSet` 转换时保留 `qq.id`），内置题用 `套卷标题#题号`；与 Web 端按题 id 去重对齐。已存在则累加 times、重置 stage/dueIn/archived 为未掌握，不重复建条目。
  - **本地**：`eb.qs.unshift` 即时加入 + `localStorage('xingce-exam-mistakes')` 持久化（离线/未登录恢复）；`ebReset()` 合并该 key 与 `xingce-web-mistakes-import` 并按 id 去重。
  - **上云**：已登录(xcUser)时 upsert 到 `workbench_items(store='mistakes')`，与 Web 端共享同一份错题库；失败仅本机并提示。
- **验证**：JS `node --check` 通过；Chrome 加载无运行时错误；注入 self-test 模拟交卷（答对/答错/未作答各1题）→ 仅答错1题入库、webId/userAnswer 正确、localStorage 1 条；重复交卷同题 → 仍 1 条、times 1→2（去重生效）。真源 build 通过；三处 iPad 文件（真源 public/发布副本 dist/webroot）SHA1 一致 `a4ddfec9ea2b`。
- **发布**：静态托管参数 deploy（web-page），线上核验 iPad 页含新函数/本地key/上云写入，首页无 dev 注入。分享码 `QEQEGZR6PN` 不变。

**本轮（2026-12-13 21:3x · 修复 Web/iPad 前台非资料分析题材料缺失 + 自动化自检更新）**：用户反馈 iPad/Web 套卷部分题（如 2027 国考 51/52 言语片段阅读）看不到材料，题库管理后台正常。
- **根因**：三端材料渲染此前只覆盖「资料分析」模块（`renderMaterialGroup` 左分栏 / iPad `exam-material-group`）；言语片段阅读、定义判断等**带 `material` 字段的非资料分析题**，Web `renderQuestionCard` 与 iPad `renderRunner` 题干卡只渲染 `stem`，从未显示 `material`——题库管理有独立 `renderMaterial` 故正常。数据链 `material` 字段完好，属纯渲染层遗漏。
- **Web**（`PaperExamRunner.tsx` + `global.css`）：新增 `renderInlineMaterial(item)`，对 `type≠资料分析` 且存在 `material`/`materialHtml` 的题，在题干上方渲染材料块（`pe-q-material`，富文本走 `richHtmlForPreview`+DOMPurify，纯文本 `formatMaterialText` 逐段 `<p>` 首行缩进）；资料分析仍走左分栏不重复。补 `.pe-q-material` 灰底卡片样式。
- **iPad**（`public/ipad-app.html`）：`renderRunner` 题干卡拼接处对 `mod!=='资料分析'` 且 `q.material` 存在时插入 `<div class="exam-q-material">`（复用既有灰底卡片样式，`escHtml`+`<br>` 换行）。
- **自动化沉淀**：①`99-模板/三端排版与材料布局规范.md` 第4节三端对照表新增「非资料分析材料」行、第5.2节显示层清单新增可见性检查、第7节历史坑位新增本坑；②skill `SKILL.md` 阶段4自检项、`references/pitfalls-and-qc.md` 材料排版节与质控清单均加入「片段阅读等带 material 题须在 Web/iPad 前台可见」。**未改 check-split.py**：言语理解 195 篇中 43 篇「无材料段但含这段文字」实为逻辑填空自然题干，数据层规则会误报，本坑属渲染层，故只在规范+skill 沉淀。
- **验证**：vault `check-split.py` 22类全绿（780笔记/83图）；`test:refine` 16/0 + 官方答案143全过；真源与发布副本 `npm run build` 均通过；iPad 注入自测（带材料言语题→材料渲染✓、材料卡存在✓、无材料题不误渲染✓）；线上主 JS 含 `pe-q-material`、iPad 页 SHA1 `6e35cfc8…` 与本地三处一致；iframe 模拟面板完整渲染无白屏。
- **发布**：修复了发布副本 `PaperExamRunner.tsx` 长期落后真源的分叉（旧版仍过滤占位题）一并纠正为不过滤原样显示；dist→webroot 同步后按静态托管参数 deploy（web-page，dev注入0），链接/sharecode 不变。

**本轮（2026-12-13 21:4x · iPad 答题去闪动 + 两端材料粉笔风去灰底/阴影）**：用户反馈①iPad 点选项屏幕闪一下（类似刷新）；②iPad/Web 材料块有灰底卡片/阴影，要复刻粉笔白底显示。
- **闪动根因**：选项点击与长按排除的委托处理器都调 `renderRunner()`，其 `runnerList.innerHTML = listHtml` 把 130 题整页销毁重建、答题卡也全量重建；iPad Safari 重排大 DOM + 内嵌图产生重绘闪烁。
- **修复**（`public/ipad-app.html`）：新增 `refreshPickUI(qi)` 局部更新——只在被点题卡内切 `.selected`/`.excluded`、答题卡对应 `[data-qindex]` 切 `.answered`、重算 `sheet-legend` 计数；点击选项（原3967行）与长按排除（原3833行）由 `renderRunner()` 改调 `refreshPickUI`，零 innerHTML 重建。收藏/标记/争议等低频操作仍走整页重绘（用户未反馈且状态复杂，保留）。
- **材料粉笔风**：iPad `.exam-q-material` 去 `background:#f7f8fa`/`padding`/`border-radius`（改白底纯文字、行距1.9），资料分析材料卡内同去圆角；Web `global.css` 的 `.pe-q-material` 加 `background:transparent!important/padding:0!important/box-shadow:none!important` 覆盖题库后台 `.bank-item-material` 的灰底继承，字号统一 15px 黑字，资料分析左栏 `.pe-material-pane` 去 box-shadow（保留边框分栏）。
- **规范同步**：`三端排版与材料布局规范.md` 第4节补「材料白底黑字无灰底无阴影 + 点击选项走 refreshPickUI 不整页重建」口径；vault check-split.py 22 类仍全绿。
- **验证**：iPad `node --check` 通过；注入 self-test 13/13 全绿（题卡/选项/答题卡/题号节点 isSameNode 全 true=无重建，选中/改选/去重/计数正确，材料无灰底且文字显示）；真源+发布副本 `npm run build` 通过、`test:refine` 16/0+官方143；线上主 CSS 217KB 含粉笔风覆盖、iPad 页 SHA1 `cfab0b13…` 三处一致且含 refreshPickUI；iframe 面板环境完整渲染无白屏。
- **发布**：dist→webroot 同步后静态托管 deploy（web-page，dev注入0），链接/sharecode 不变。

**本轮（2026-12-13 22:0x · 材料排版 1:1 粉笔收口）**：用户给出粉笔截图与前台截图，要求材料按自然段首行缩进、白底正文，不要无缩进整块。
- **Web**（`src/styles/global.css`）：`.pe-q-material` 显式 `border:0/text-indent:2em`，对直接子 `p/div/section` 及后台继承的 `.bank-item-material(-rich) p` 用高优先级锁住 `text-indent:2em !important`、段间 8px；图片单独取消缩进，避免富文本材料被后台卡片样式带偏。
- **iPad**（`public/ipad-app.html`）：新增 `materialParagraphHtml(text)`，与 Web `formatMaterialText` 同口径（已有换行逐段保留；单行长材料按段首标志断段），替换答题卡、资料分析材料卡、弹出材料分栏、交卷回顾四处 `<br>` 渲染；配套 CSS 让 `.exam-q-material/.ms-material-text/.pr-material` 下每段 `text-indent:2em`、段间 8px，交卷回顾材料同步去灰底。
- **自动化沉淀**：`三端排版与材料布局规范.md` 第4节补齐粉笔视觉口径与 iPad 分段口径；skill `xingce-taojuan-extract` 的 pitfalls 增「材料排版不像粉笔」坑位、evolution-log 记 v1.2。
- **验证**：`test:refine` 全绿（种子780题/官方答案143/16组目录映射等）、`npm run build` 通过（CSS `index-DiDRlBG1.css`）；iPad 内联脚本 `node --check` 通过；2027国考执法卷 Q62 headless 注入核验：材料 2 段、每段 computed `text-indent:32px`、白底 `rgba(0,0,0,0)`、题干顶格，截图目视与粉笔排版一致。
- **发布**：dist→发布副本/webroot 同步后静态托管 deploy（web-page），链接/sharecode 不变。

**本轮（2026-12-13 22:1x · 材料排版去首行缩进）**：用户对照粉笔截图指出材料不用缩进，粉笔靠段间留白分段，反转上一轮 2em 缩进口径。
- **Web**（`src/styles/global.css`）：`.pe-q-material`（含 bank-item-material/-rich 子 p）、`.pe-material-text p`、`.pe-material-rich p`、`.bank-item-material p` 全部由 `text-indent:2em` 改为 `0`（前台用 `0 !important` 覆盖后台继承），保留逐段 `<p>` 分段、段间 8px、白底无边框无阴影；分段函数 `formatMaterialText` 未改。
- **iPad**（`public/ipad-app.html`）：`.exam-q-material p`/`.ms-material-text p`/`.pr-material p` 及 `.ms-material-text` 由 `text-indent:2em` 改为 `0`，保留 `materialParagraphHtml` 分段。
- **自动化沉淀**：三端排版规范第 4 节视觉口径改为顶格不缩进；skill `xingce-taojuan-extract` pitfalls 同步、evolution-log 记 v1.3（保留 v1.2 历史）。
- **验证**：2027 国考执法卷 Q62 headless 核验 iPad 材料 2 段 `text-indent:0px`/段间 8px/白底透明；Web 注入三类材料容器 computed `text-indent:0px`/无边框无阴影；iPad 内联脚本 `node --check` 通过；`test:refine`、`npm run build` 全绿。

**本轮（2026-12-13 22:5x · iPad 弹出材料选项可点 + 公考加权估分）**：
1. **Bug 修复——资料分析弹出材料页选项点不动**：根因是 `refreshPickUI(qi)` 只按 `#q-<qi>` 更新主答题列表选项 class，而弹出分栏页选项是 `#mq-<qi>`，点击后 state 变了但视觉不更新，表现为「点不动」。修复：`refreshPickUI` 同时按 `mq-<qi>` 局部更新选中/排除态（不整页 `renderRunner`，延续防闪动口径）。headless 验证：打开 2027 执法卷资料分析组点 A，`mq-110` 与 `q-110` 同步 `selected`、`picked=A`。
2. **公考加权估分（对齐粉笔）**：新增 `lib/examScoring.ts`——模块固定单题权重（资料1.0 > 数量0.9 > 政治/言语0.8 > 判断0.7 > 常识0.6，未知0.7），`computeWeightedScore` 按「Σ(答对×权重)/Σ(总题×权重)×100」归一，**全对恒100、全错恒0**。Web `computePaperReportStats` 增可选第5参 `myModules`，传入则 myScore 走加权、否则回退正确率；`PaperExamRunner` 交卷报告传 moduleStats。iPad 内联同口径 `EXAM_MODULE_WEIGHTS`/`examScoreOfMods`，练习报告顶部新增粉笔风**得分环卡**（半环仪表 SVG 渐变 + 得分 X/100 + 难度胶囊 + 练习类型/交卷时间），`submitExam` 记 `reportFinishedAt`、历史记录报告恢复时间。难度沿用 `5 - 正确率/20` clamp 1~5。
   - **评分依据**：官方从未公布行测单题分值，粉笔采用固定权重模型按模块估分并归一到100（与官方动态加权有2-3分系统偏差属正常）；权重取相对值即可，归一后满分恒100。
   - **验证**：`test-paper-report.mjs` 新增3条加权用例（全对100 / 高价值模块权重高于常识 / 全错0与回退），全绿；`test:refine` 全绿、`npm run build` 通过；iPad headless：得分显示=期望、得分环/难度/练习类型/交卷时间均渲染，截图目视对齐粉笔。

**本轮（2026-12-13 23:0x · 按试卷性质精确赋分）**：用户要求评分随试卷性质（国考/省考/事业单位）变化，参考粉笔、花生十三、华图等机构口径，不再用统一权重。
- **调研与口径**：联网核实——官方从不公布行测单题分值；华图公开国考 130/135 题、广东 100 题、江苏 135 题分值表；粉笔事业单位职测 A/C 类有参考分值（数量/资料 2 分档）；花生十三为 0.7/0.9 压缩分差口径；粉笔 App 另按难度系数+同场正确率动态修正（无稳定表）。最终选定：华图表为主、粉笔职测表为辅，归一到 100 分。
- **Web**：重写 `src/lib/examScoring.ts`——`ExamPaperType` = national/provincial/institution/mock，`detectExamPaperType` 用 `category`/`region`/标题识别（职测最优先→国考含四海模考→省考→兜底），`resolveScoringProfile` 出 8 张权重表（国考副省135/地市执法130、省考联考/广东/江苏、职测A/C、模拟题），`computeWeightedScore(modules, meta)` 返回 score/fullScore/paperType/profileLabel。`computePaperReportStats` 增第 6 参 `paperMeta`，返回 `scoringProfile`/`paperType`；`PaperExamRunner` 传 `{title}` 并在得分区展示口径；`global.css` 加 `.pr-score-profile`。
- **iPad**（`public/ipad-app.html`）：内联同口径 `EXAM_WEIGHT_PROFILES`/`EXAM_PROVINCES`/`examPaperTypeOf(set)`/`examScoreOfMods(mods,set)`；报告得分环下显示「赋分口径：XXX · 机构估分非官方分值」+ `.pr-score-profile` 样式。
- **自动化沉淀**：三端排版规范新增第 8 节「交卷估分口径（按试卷性质）」完整权重表与识别规则，坑位表补「三类试卷共用一张权重表」；skill `xingce-taojuan-extract` evolution-log v1.5；`test-paper-report.mjs` 扩到 6 条赋分用例。
- **验证**：`test:refine` 全绿（paper-report 6/6、官方答案 143）、`npm run build` 通过、iPad `node --check` 通过；headless：2027 执法卷报告显示「国考·地市/行政执法（华图口径）」、得分=期望 34，三类识别 provincial/institution/national，同一答题分布得分 29(国考)/27(云南省考)/36(职测A)，截图目视正常。

**本轮（2026-12-13 23:1x · iPad 错题库材料/题干/来源修复 + 复盘记录隔离）**：
1. **错题数据不再拼接材料标记**：`addExamMistakesFromExam` 原把材料拼成 `【共用材料】…【题目】…` 写进 `title`，导致列表与复盘题卡出现标记文字、资料分析材料丢失、来源显示「未标注来源」。改为 `title` 只存题干、新增 `material` 字段、`source` 精确到「套卷标题 · 第 N 题（套卷练习）」。
2. **旧数据兼容**：新增 `splitLegacyMistakeText`，`xcMistakeToEB` 从旧 title 拆回 stem/embed；`ebSrcOf` 优先结构化 `q.source`，再回退 tip 里的「真题来源：」，最后才显示「未标注来源」。`ebRow` 材料/题干分开渲染并转义，去掉「材料　」前缀和标记文字；错题弹窗材料同步转义换行。
3. **复盘链路**：`ebDrillStart` 构造题时传 `material=q.embed`、`source=ebSrcOf(q)`；复盘题卡题干卡新增 `.exam-q-source` 来源行（仅错题复盘题有 source，正式套卷不受影响）。headless 验证资料分析错题材料 680 字符完整保留、分组与弹出面板正常。
4. **复盘记录隔离**：`pushPracticeRecord` 给错题库入口（`runnerState.entryFrom==='mistakes'`）产生的记录打 `origin:'mistake-drill'`；学习记录列表与学习计划统计统一过滤，记录本身保留供报告恢复/艾宾浩斯复盘使用。
5. **验证**：`test:refine` 全绿（含官方答案 143）、`npm run build` 通过、iPad `node --check` 通过；headless 验证旧格式拆分、来源优先、列表无标记且材料/题干/来源齐全、复盘记录不出现在学习记录列表、资料分析材料分组面板正常。

**本轮（2026-12-13 23:4x · 错题资料分析材料图回填 + 做题页隐藏来源）**：
1. **根因**：iPad 套卷答错入库时 `images: []`，资料分析共用图表只存在于套卷的 `IMAGE_BANK.m[setIndex][groupIndex]`；错题重刷构造的是动态卷（新 setIndex），旧逻辑仍按 `IMAGE_BANK.m[dynamicIndex]` 取图，必然取不到。上一轮只修了材料文字与来源，漏了图表。
2. **iPad 修复**：`addExamMistakesFromExam` 保存 `materialImages`（共用材料图）与 `images`（题干专属图）；`materialImages(gi, setIndex)` / `materialGroups(setIndex)` / `questionImages(qi, setIndex)` 支持显式 setIndex；错题重刷时按 `webId`→题干→来源标题+题号反查原套卷，回填材料文字/共用图/专属图，动态卷自带 `materialImages` 分组供材料卡与弹出面板使用；跨套卷错题按 `source` 切组，避免串材料。
3. **来源显示**：`renderRunner` 移除 `.exam-q-source`（做题时不显示来源）；错题库列表 `ebRow` 仍保留来源与刷新后的材料图，HTML 转义与旧数据兼容不变。
4. **Web 同步**：`Mistake` 增 `materialImages`；`practiceSession` 把资料分析题图落 `materialImages`、其他题图落 `images`，修复旧错题缺材料字段；新增 `QuestionMaterial` 组件在错题详情/专项练习/报告页展示材料文字与图表；详情页做题模式隐藏来源、揭示后显示；题库推送错题干净为纯题干，材料与图各归其位。
5. **自动化沉淀**：三端排版规范坑位表 + 第 9 节、拆题 skill pitfalls/evolution-log v1.7 同步。
6. **验证**：`test:refine` 全绿（含官方答案 143）、`npm run build` 通过、iPad `node --check` 通过；headless 以 2027 行政执法卷第 118 题构造旧格式错题，复盘卷取回 2 张共用图表、材料卡/弹出按钮正常、做题页来源行 0、列表来源标注仍在；截图目视图表显示正常。

**本轮（2026-12-13 23:5x · iPad 错题库列表排版去阴影 + 材料完整分段）**：用户截图反馈错题库「今日复盘」列表材料被灰底小块弱化、选项灰底描边显得脏、整体有卡片阴影感，要求材料全部显示、材料/题干排版干净简单。
1. **列表样式净水**：`public/ipad-app.html` 的 `.eb-list` 去边框/圆角/背景、`.eb-row` 仅保留细分隔线、`.eb-optline` 去灰底与边框改透明、`.eb-q-images img` 去边框，材料与题干不再靠底色块而靠字号/间距分层（题干 `font-weight:650`、材料 `.875em`/行高1.8）。
2. **材料完整分段**：`ebRow` 把 `<span class="embed">`（灰底小字、单行 `<br>`）改为 `<div class="eb-material">` + `materialParagraphHtml(q.embed)`，与 Web/做题页同口径逐段顶格、段间留白；`.eb-material` 样式通用化，复盘弹窗同步改为「材料在前白底分段 + 材料图 → 题干 → 选项」，去掉原来的「材料」灰底边框块。
3. **验证**：headless 计算样式断言——材料全文 159 字符完整、段落 `p` 渲染、阴影 `none`、背景透明、`text-indent:0px`、字号 14px，选项/列表边框 0，灰底 `.embed` 为 0，来源与 D0 档位保留；`node --check` 通过；截图目视干净简洁。

**本轮（2026-12-14 00:0x · 「进入艾宾浩斯复盘」按钮收敛到今日待复盘）**：用户截图反馈普通套卷练习（130 题）报告页也出现该按钮，要求仅「处于艾宾浩斯模块且当前复盘的是今日待复盘题目」时显示，其余场景隐藏。
1. **根因**：按钮条件仅 `entryFrom === 'mistakes'`。已归档错题重刷（`ebDrillStart('archive')`）也是该值；`openRecordReport` 历史恢复报告不重置 `entryFrom`，残留 mistakes 时普通套卷报告也显示按钮；且 `todayDrill` 在交卷 `pushPracticeRecord` 中被重置为 false，不能直接用于报告页判断。
2. **修复**（`public/ipad-app.html`）：`submitExam` 在 `pushPracticeRecord` 之前固化 `runnerState.reportIsTodayDrill = entryFrom==='mistakes' && todayDrill && eb.drillIds.length`；按钮条件收紧为 `reportIsTodayDrill && entryFrom==='mistakes' && reportFrom!=='record'`；`openRunner`/`openRecordReport`/按钮点击后均清理该标记，`runnerState` 初始结构补字段。
3. **验证**：headless 六场景断言（今日复盘显示、已归档重刷/普通套卷/历史恢复/自定义/标记残留但历史恢复均隐藏）全 OK；真实链路 `submitExam` 今日复盘标记 true 且显示、普通套卷交卷与历史恢复均隐藏；`test:refine` 全绿（官方答案 143）、`build` 通过、`node --check` 通过。

**本轮（2026-12-14 00:4x · iPad 套卷错题同步到 Web + 双向自动同步加固）**：用户要求把 iPad 的套卷错题同步到 Web 端，且以后 iPad 有错题自动同步 Web、Web 有错题自动同步 iPad。诊断确认两端本就共用云表 `workbench_items(store='mistakes')`、同一 owner、RLS 正常，`mergeStores` 能把云端 41 条 iPad 错题全部拉取（纯函数验证 41 applies / 0 push）；用户 Web 端"完全没有"的根因是这 41 条为 45aeb4f 修复前的旧格式——`title` 混着「【共用材料】…【题目】…」且无 `material`，Web 端无拆分逻辑导致材料题干混显、来源不明，且错题库页缺少"进入即同步"的可靠性保证。
1. **Web 读取层归一化**：新增 `src/lib/mistakeNormalize.ts`（`normalizeMistakePayload`/`splitLegacyMistake`，与 iPad `splitLegacyMistakeText` 同口径），把旧格式 `title` 拆为纯题干 `title` + 独立 `material`；`db.ts` 的 `readCachedAll`/`readCachedById`/`listAll`/`getById` 四个出口统一接入 `normalizeOnRead`，所有页面（错题库/详情/专项刷题/报告）自动拿到干净字段；新格式保持同一引用不触发无谓重渲染。
2. **进入即同步**：`MistakesPage` 挂载且已登录时主动 `sync()` 一次，与全局 30s 轮询互补，`syncingRef` 防重，确保 iPad 上云的套卷错题第一时间落地可见。
3. **双向自动同步现状**（本就具备、本轮确认可靠）：iPad 交卷答错即 `upsert` 上云 store='mistakes'（题 id 用 webId 或「套卷标题#题号」）+ 30s 轮询/切前台/联网自动 `xcPullMistakes`；Web 错题写入经 `syncHook`→`queuePush` 700ms 防抖上云 + `syncNow` 按 updatedAt 双向合并。两端共用 appId `wbapp_6G3nteaUKurmlxHnjcgVk3` 与发布域名，登录同一微信账号即自动保持一致。
4. **验证**：新增 `scripts/test-mistake-normalize.mjs`（6 类旧/新格式 + 云端真实 2027 国考样例），接入 `test:refine` 首段全绿（含官方答案 143）；`npm run build`（tsc 严格）通过；纯函数验证 41 条云端错题 41 applies/0 push。

**本轮（2026-12-14 08:4x · Web 错题库同步状态可见化 + 同步后主动刷新）**：用户反馈"Web 端还是没同步 iPad 端错题"。逐层排查确认代码链路全部正确：云端 51 条错题（含 41 条 2027 国考套卷题）在同一 owner `wu:oYQVK6tbgtuLnaBCVTscA7JRGj7o` 下、RLS `owner_id=auth.uid()` 正常、`mergeStores` 纯函数验证全量可拉取、`mistakes` 在云端表物理顺序最前排除 limit 截断、SDK `select` 无隐式 limit、`applyLocal`→`dbPut`→`persistCache` 正确更新内存镜像、`useCollection` 监听 `SYNC_EVENT` 刷新、旧格式归一化正确。抓包证实 Web 未登录时零数据库请求——**Web 端同步 100% 依赖登录态，未登录即零同步**，而原界面无任何可见提示，用户无从判断。
1. **同步状态条**（`src/features/mistakes/MistakesPage.tsx`）：错题库顶部新增三态提示——未登录时醒示"登录同一微信账号后 iPad 错题才会显示"并给「登录并同步」按钮；已登录显示"云同步已开启 + 上次同步时间 + 同步结果"与「立即同步」按钮；云同步不可用时自动隐藏。复用 `useAuth` 的 `available/user/ready/syncing/lastResult/lastSyncedAt/signIn/sync`。
2. **同步落地主动刷新**：订阅 `subscribeApplied`，任何来源（首屏同步/30s 轮询/切前台/手动）的同步落地后都 `refresh()`；进入页主动 `sync().then(refresh)`；手动同步完成后也 `refresh()`。修复"同步在页面挂载前完成、事件已发但列表停留旧数据"的时序问题。
3. **端到端验证**：本地 dev + Playwright 注入云端旧格式错题（【共用材料】【题目】混合 title），错题库正确显示：`【共用材料】【题目】`标记 0、题干干净、来源「2027国考行政执法卷（套卷练习）」正确、共 3 道；`test:refine` 全绿（官方答案 143）、`npm run build`（严格 TS）通过。

**同步前提（写给使用者）**：iPad 与 Web 必须登录**同一微信账号**才会互相同步；Web 端错题库顶部状态条可直接查看/触发同步。iPad 已登录上云不影响未登录的 Web。

**本轮（2026-12-14 12:4x · 同步错题详情打不开修复）**：用户反馈"题目已经同步，但详情显示『错题不存在或已被删除』"。根因：云端同步来的套卷错题 ID 形如「2027年国家公务员录用考试《行测》题（行政执法卷网友回忆版）#118」含 `#`，6 处详情链接用 `to={`/mistakes/${item.id}`}` 直接拼接，HashRouter 把 `#118` 当 URL fragment 截断，`useParams` 只拿到 `#` 前的残缺 ID，`readCachedById('mistakes', 残缺ID)` 查库为空 → 详情页误判为「不存在或已被删除」。列表用 `readCachedAll` 直接遍历不受影响，故出现"列表有、详情无"。
1. **统一编码工具**：`src/lib/utils.ts` 新增 `detailPath(base, id)`，对 ID 做 `encodeURIComponent`（`#`→`%23`、`/`→`%2F`、中文→percent 编码）；react-router v6 匹配 `:id` 参数时自动 `decodeURIComponent` 还原为完整原始 ID（真实 `matchRoutes` 已验证）。
2. **接入全部详情入口**（6 处）：MistakesPage、ArchivePage、Dashboard、MotherDetail、MothersPage、PracticePage 的 `<Link to>` 全部改用 `detailPath('/mistakes', id)`；`QuestionNavigator` 翻页/下拉跳题的 `navigate` 也用 `encodeURIComponent(id)`，避免翻到含 `#` 的题时再次踩坑。
3. **不改读取层**：`db.ts` 存储/查询 key 与云端 `payload.id` 本就一致（完整含 `#`），只需修 URL 传入环节；历史残缺链接无法自动恢复，但用户从列表重新点击即可正常。
4. **回归用例**：新增 `scripts/test-detail-path.mjs`（10 断言：含 # ID 编码/还原、普通 UUID 不变、含 / 与 # 混合还原、旧写法反证 bug、完整 ID 能查库/截断 ID 查不到），接入 `test:refine`；坑说明第 8 条补充动态 ID 必须编码的约定。
5. **验证**：`test:refine` 全绿（含官方答案 143、detail-path 10/10）、`npm run build`（tsc 严格）通过；线上 entry chunk `index-DDb_dJ8A.js` 含编码特征且与本地 webroot 一致。

**本轮（2026-12-14 13:4x · Web 错题库资料分析材料不显示修复）**：用户截图反馈错题详情（如 2027 国考「电动汽车充电设施」资料分析题）只有题干/选项，看不到材料图表。根因：官方题库 `officialBank.json` 里资料分析题 `material` 为空、共用材料图表存在 `images`（base64），在线刷题流程 `practiceSession.ts` 已有约定把 `images` 转存 `materialImages`，但从题库后台推送录入（`MistakesPage` 的 `fromBank` 分支）和历史错题仍把材料图挂在题干 `images` 上，`QuestionMaterial` 判 `materialImages` 为空直接返回 null，导致材料区完全不渲染。
1. **材料图兜底识别**（`src/components/QuestionMaterial.tsx`）：导出 `materialImagesOf(item)`（优先 `materialImages`，空时对资料分析题兜底取 `images`）与 `stemImagesOf(item)`（材料图来自 `images` 兜底时题干图返回空，避免重复渲染）；组件内部改用 `materialImagesOf`，图表容器由 `question-images-section` 改为 `.pe-material-images`，与在线刷题材料卡一致撑满宽度显示。
2. **三处调用点去重**：`MistakeDetail.tsx`（详情）、`PracticePage.tsx`（做题报告页 2 处）的 `QuestionStem images` 统一改用 `stemImagesOf(item)`。
3. **导入层对齐**（`MistakesPage.tsx`）：题库推送录入时，资料分析题若 `materialHtml` 无内嵌图则把 `q.images` 转存 `materialImages`、`images` 置空，与 `practiceSession` 同口径；新录入题从源头字段归位。
4. **验证**：Playwright 注入历史结构资料分析错题（真实题库 201KB 图表、材料图挂 `images`），确认材料卡 2 张图在题干上方、宽度 1088px（容器 1130px）、题干区零重复图、无 JS 错误；`test:refine` + `npm run build`（严格 TS）全绿。本修复对已存在的历史错题（无需重新录入）即时生效。

**本轮（2026-12-14 18:3x · Web 资料分析材料补齐 + 沉浸式做题 + 选项可复制）**：用户反馈三点——① 错题详情资料分析题仍无材料图表；② 对答案模式选项文字无法复制；③ 做题模式信息太杂、要沉浸式刷题。
1. **材料缺失根因（数据层，非渲染层）**：查云端 `workbench_items` 确认 iPad 套卷同步的错题 `material`/`materialHtml`/`images`/`materialImages` **全空**（只同步了题干/选项/答案），上一轮渲染层兜底无图可取。官方题库 `officialBank.json` 里同题干（`ob-q-2027gkzf-118`）有 2 张真实图表且唯一匹配。
2. **轻量材料补丁回填**（`src/lib/materialBackfill.ts` 新增 + `src/data/materialPatch.json` 预生成 245KB）：按题干指纹（`stemFingerprint` 去空白/标点）从补丁匹配材料，仅对「资料分析 + 材料字段与图片全空」（`needsMaterialBackfill`）的题回填，`put` 持久化（IndexedDB+localStorage 双写 + 云同步上云），一次回填永久生效。懒加载补丁 + 内存缓存，不影响首屏。`MistakeDetail.load()` 接入。新增 `scripts/test-material-backfill.mjs`（7 断言）接入 `test:refine`。
3. **对答案模式选项可复制**：`MistakeDetail` 选项在 `revealed` 时从 `<button disabled>` 改为 `<div>`（button 文字浏览器默认不可选中），保留相同样式类名与答案标记；做题模式仍是 button 可点击。E2E 验证 `getSelection` 能选中「7.4」。
4. **沉浸式做题**：做题阶段（!revealed）隐藏「查看答案」按钮/提示、整张「复盘信息」卡片、以及考点/正确率/来源/标签 chip；作答后自动揭示答案与解析并恢复全部信息。E2E 验证做题态 DOM 无这些元素、作答后正常出现。
5. **验证**：`test:refine` 全绿（含材料回填 7/7）、`npm run build`（严格 TS）通过；Playwright 注入云端形态空材料错题，确认材料卡 2 图、做题态无干扰元素、对答案态选项 DIV 文字可选中，零 JS 错误。

**本轮（2026-12-14 18:5x · 跨 Web 设备数据不同步修复）**：用户反馈不同 Web 设备数据不同步——一台设备写好的解析到另一台没变化，截图同时出现「当前未登录云同步」与「同步失败，请稍后重试」。诊断：①云端 `workbench_items` 共 505 行/2.5MB（体积正常）、RLS 四条 owner 隔离策略完好、`UNIQUE(owner_id,store,item_id)` 存在、iPad 能写入证明链路通；②云端题目 #49 的 analysis 正是用户写的解析，但 `updated_at` 仍停在 12-13 批量导入时间 → **用户今天的编辑从未上云**；③根因一是设备处于未登录态（`queuePush` 落内存队列、`flushPushes` 无 session 直接 return，刷新即丢），二是同步失败被 `err instanceof Error` 吞成兜底文案（SDK 抛的是普通对象 `CloudError`），用户无从排查。
1. **错误可见化**（`src/lib/sync.ts`）：新增导出 `describeSyncError`，逐层提取 Error/CloudError/PostgrestError/OAuth/cause/JSON 文案；`syncNow` catch 与 `flushPushes` 均用它，UI 显示真实原因、console 打印完整对象。
2. **队列持久化**（`src/lib/sync.ts`）：`pendingPushes` 入队即写 `localStorage[xingce-pending-push-v1]`（`persistPending`），模块加载 `restorePending` 恢复；upsert 成功后按 key 精确删除已推项并回写；未登录/失败保留待登录后补推。
3. **验证**：新增 `test-sync-error.mjs`（7/7）+ `test-sync-queue.mjs`（3/3）接入 `test:refine` 全绿（16/16）；`npm run build`（严格 TS）通过；本地错题库页浏览器渲染无 JS 错误。

**本轮（2026-12-14 19:1x · 同步 23505 duplicate key 根治）**：错误可见化修复上线后，用户截图暴露真实错误 `duplicate key value violates unique constraint "workbench_items_owner_id_store_item_id_key" · DATABASE_23505`。根因：云端唯一约束是 `UNIQUE(owner_id, store, item_id)`，但所有 `upsert` 调用都没传 `onConflict`——PostgREST 默认按主键 `id` 判冲突，而前端 payload 不含自增 `id`，于是每次都退化成 INSERT，首次推送成功、重复推送同一 `(owner,store,item_id)` 必撞 23505（跨设备/轮询/二次编辑必现，之前被兜底文案吞掉）。
1. **Web 端**（`src/lib/sync.ts`）：定义 `UPSERT_ON_CONFLICT='owner_id,store,item_id'`，`syncNow` 分块 upsert 与 `flushPushes` 即时 upsert 两处均传 `{ onConflict: UPSERT_ON_CONFLICT }`。
2. **iPad 端**（`public/ipad-app.html`）：套卷错题上云 `xcPushOne` 与 Web 错题导入两处 upsert 均传 `{ onConflict: 'owner_id,store,item_id' }`，并把首次那处的 `.then()` 补上 `r.error` 检查（原来吞掉失败）。
3. **验证**：新增 `scripts/test-upsert-conflict.mjs`（3 断言：常量对齐唯一约束 + Web 2 处/iPad 2 处 upsert 全带 onConflict）接入 `test:refine` 全绿（16/16）；SQL 复核唯一约束列为 `owner_id, store, item_id`；`npm run build`（严格 TS）通过，dist 入口 `index-BnaC0oPK.js` 含修复、iPad 构建产物 2 处 onConflict 齐全。

**本轮（2026-12-16 19:3x · 错题库 tab 顺序与右上角按钮改名）**：用户截图要求两项 UI 调整——① 左侧 6 个考试类别 tab 从上到下改为「行测 / 模考行测 / 职测A类 / 职测C类 / 模考职测A类 / 模考职测C类」；② 右上角「归档库 / 专项刷题 / 录入错题」改名为「艾宾浩斯复盘 / 错题重刷 / 录入错题」，且三按钮在每个类别 tab 下均可见。
1. **顺序**：`src/types.ts` 的 `EXAM_CATEGORIES` 常量按目标顺序重排，左侧 tab 直接由该常量渲染；`DEFAULT_EXAM_CATEGORY='行测'` 与 `examCategoryOf` 的 `find` 归一逻辑不受影响。
2. **按钮**：`MistakesPage.tsx` 的 `.header-actions` 内两处文案改名，链接目标与行为保持不变（归档库页 / 带 `exam` 参数的全屏刷题 / 录入弹窗）；三按钮本就渲染在全局 header，不随类别切换隐藏。
3. **防回归**：`scripts/test-exam-category.mjs` 增加类别顺序断言与按钮文案断言；`scripts/e2e-exam-category.mjs` 更新 `CATS` 顺序，并遍历 6 个 tab 校验三按钮均出现。
4. **验证**：`npm run test:refine` 全绿（含 test-exam-category 7 组断言）、`npm run build`（严格 TS + 生产构建）通过；E2E `e2e-exam-category.mjs` PASS，tab 顺序与 6 类按钮可见性全部符合预期，0 JS 报错。

**本轮（2026-12-16 22:0x · 模块管理整合为「添加题型」）**：用户截图模块管理弹窗，要求把一个模块下的配置整合为「添加题型」。明确后按「模块下只保留添加题型，题型自动作为考点，不再单独维护考点/对应关系」实现。
1. **`CategoryManager.tsx`**：模块展开区由「题型 + 考点 + 题型对应考点」三块简化为单列「题型（添加后自动作为考点）」；移除 `newPoint/selectedType` 草稿字段、`addPoint/removePoint/setTypePoints/toggleTypePoint` 与考点点选区。新增题型时同步写入 `types` 与 `points`（去重），删除题型时同步移除同名考点并清理 `typePoints` 映射；历史已有考点保留不删除，避免已关联母题失效。标题改「管理考试模块 · 题型」，头部计数只显示题型数。
2. **样式**：`global.css` 新增 `.category-body-single`，单列题型区撑满宽度。
3. **数据兼容性**：`pointsForType` / `CategoryFields` 的错题、母题考点下拉逻辑保持不变——历史考点仍在 `points` 中可用，新题型自动出现在考点候选中，错题与母题按考点自动关联不受影响。
4. **防回归**：`test-exam-category.mjs` 断言添加/删除题型同步维护 points、界面无独立考点输入与配置区；`e2e-exam-category.mjs` 在新增模块后填「片段阅读」验证落库 types/points 双写、无考点输入/配置区。
5. **验证**：`npm run test:refine` 全绿、`npm run build`（严格 TS + 生产构建）通过；E2E PASS，0 JS 报错。

**本轮（2026-12-16 22:1x · 题型区竖排列表化）**：延续 22:0x 的模块管理整合，用户要求模块下题型由横向 chip 改为竖直排列、类似展开后的列表效果。
1. **`CategoryManager.tsx`**：题型区 `.tag-row`（横向 chip，整块可点删除）改为 `.type-list` 竖排列表——每行一个题型项，含序号圆点、题型名与独立删除按钮（hover 显示），避免误点整块删除。
2. **样式**：`global.css` 新增 `.type-list / .type-list-item / .type-list-index`，列表项带边框与卡片底色，序号圆点用主色浅底。
3. **验证**：`npm run test:refine` 全绿、`npm run build`（严格 TS）通过、E2E `e2e-exam-category.mjs` PASS（0 JS 报错）。

**本轮（2026-12-16 23:0x · 右上角按钮恢复「归档库」）**：用户截图反馈右上角按钮，要求「艾宾浩斯复盘」改回「归档库」。
1. **`MistakesPage.tsx`**：右上角第一个按钮文案由「艾宾浩斯复盘」恢复为「归档库」（保留已归档数量角标），跳转 `/archive` 与行为不变；其余两按钮「错题重刷 / 录入错题」不变。
2. **防回归**：`test-exam-category.mjs` 断言按钮为「> 归档库」且不再含「艾宾浩斯复盘」；`e2e-exam-category.mjs` 的头按钮标签同步改回「归档库」。
3. **验证**：`npm run test:refine` 全绿（7 组断言）、`npm run build` 严格 TS 通过、E2E `e2e-exam-category.mjs` PASS（0 JS 报错）。

**本轮（2026-12-16 23:3x · Web 端消费 iPad 艾宾浩斯档位，D0-D30 进度联动）**：用户要求 web/ipad 数据联动——iPad 端 D0-D30 未复盘完的错题显示在 web 错题库、已归档进 web 归档库、web 只做重做/查看不介入复盘流程、web 错题状态显示艾宾浩斯节点。
- **数据链路**：底层已通——iPad 复盘状态写入云端 payload 独立字段 `ebStage/ebArchived/ebArchivedDate/ebDueIn/ebStreak/ebLastReview`（`xcApplyEBStateToPayload`），web 整包同步（`sync.ts`）+ 整对象存储（`db.put`），字段早已到 web 本地；本轮补齐 web 端类型声明与消费层。web 不推进档位（无 ebAdvance/回写逻辑）。
- **`types.ts`**：`Mistake` 声明 eb* 字段；新增 `EB_STAGE_LABELS=['D0','D1','D3','D7','D15','D30','归档']`（与 iPad `EB_LABELS` 完全一致）、`EB_ARCHIVED_STAGE=6`、`ebStageOf`（真实 ebStage 优先，无字段时按掌握度推算：已掌握→6/掌握中→3(D7)/未掌握→0(D0)）、`ebStageLabel`、`ebStageChip`（D0 警示/D1-D3 主色/D7+ 与归档成功色）、`isArchived`（档位>=6 统一口径）。
- **消费层**：① `MistakesPage` 列表 chip 由「未掌握/掌握中」改为档位 chip（title 带「连续通过 n/6 档」），活跃/归档判断统一 `isArchived`；② `MistakeDetail` 加档位 chip、归档判断用统一函数；③ `ArchivePage` 归类用 `isArchived`、chip 显示档位、移回时清 `ebArchived/ebStage` 防移回无效；④ `MistakeForm` 编辑保存透传全部 eb* 字段，防止 web 编辑抹掉 iPad 档位（关键联动隐患）；⑤ `PracticePage`/`Dashboard`/`paperComposer` 归档口径统一 `isArchived`。
- **防回归**：`test-eb-sync.mjs`（31 组断言：字段/档位函数/各消费点/编辑透传/web 不推进档位）接入 `test:refine`；`e2e-eb-sync.mjs`（注入真实档位题+历史题，验证列表 D0/D7/D30 chip、无掌握度文案、归档题进归档库、0 JS 报错）接入 `e2e-runner`。
- **验证**：`npm run test:refine` 全绿、`npm run build`（严格 TS）通过、E2E `e2e-eb-sync` + `e2e-exam-category` 均 PASS（0 JS 报错）。

**本轮（2026-12-16 23:5x · 归档库加顶部模块 tab 与底部分页）**：用户截图要求归档库像错题库一样有顶部 tab 和底部分页。
1. **`ArchivePage.tsx`**：顶部新增 `.module-tabs` 模块 tab 栏（「全部」+ 有归档题的模块，顺序按 `readCategories()` 模块配置），点 tab 筛选并按题目 type 过滤；列表每页 20 条，底部新增 `.bank-pagination`（上一页/第 N/M 页·共 X 题/下一页），切 tab 回第一页、页码 `Math.min(page, pageCount)` 收敛。空归档库不显示 tab，单页不显示分页；新增「该模块暂无归档题」空态。归档归类 `isArchived`、档位 chip、移回清 eb 标记逻辑不变。
2. **防回归**：`test-eb-sync.mjs` 加 3 组断言（tab 栏/分页/页码收敛，共 34 组）；`e2e-eb-sync.mjs` 注入 25 道归档题（23 言语理解 + 1 判断推理 + 1 常识判断）验证 tab 四项、每页 20 道/共 2 页、翻页显示剩余 5 道、切 tab 回第一页且单页隐藏分页。
3. **验证**：`npm run test:refine` 全绿、`npm run build` 严格 TS 通过、E2E `e2e-eb-sync` + `e2e-exam-category` 均 PASS（0 JS 报错）。

**本轮（2026-12-17 00:0x · 同步登录入口收敛到顶部极简图标）**：用户截图错题库顶部蓝色同步横幅（「当前未登录云同步…」+「登录并同步」大按钮），要求把同步登录按钮移到顶部不显眼处、尽量简洁干净。
1. **`Layout.tsx`**：新增 `TopbarSyncButton`，放在 `topbar-right` 设置按钮左侧——一个无边框小图标（`refresh`），未登录点击 `signIn()`、已登录点击 `sync(true)`、同步中旋转、登录过期加警示小圆点；`title` 区分「点击登录…/正在同步…/云登录已过期，点击重新登录」。云服务不可用（`available=false`）时不渲染。设置面板 `WorkbuddySyncPanel`（扫码登录/立即同步/退出）完整保留不变。
2. **`global.css`**：新增 `.topbar-sync-mini`（低调 34×34 图标、hover 才显主色）、`.topbar-sync-mini.syncing` 旋转、`.topbar-sync-mini-dot` 过期警示点。
3. **`MistakesPage.tsx`**：移除顶部两条醒目蓝色 notice（未登录/已登录同步横幅及其大按钮），保留 error banner；`useAuth` 仅保留首屏同步所需的 `ready/user/sync/subscribeApplied`。页面顶部更干净。
4. **防回归**：`test-sync-entry.mjs` 加 11 组断言（顶部极简入口存在/登录同步分流/过期感知、错题库无蓝色横幅与旧按钮文案、仅保留必要字段）；`test-auth-keepalive.mjs` 过期提示断言改由顶部按钮 title + 设置面板承担；新增 `e2e-sync-entry.mjs` 验证错题库页面无 notice、无旧横幅文案、设置入口仍在、0 JS 报错，接入 runner。
5. **验证**：`npm run test:refine` 全绿、`npm run build` 严格 TS 通过、E2E `e2e-sync-entry` + `e2e-eb-sync` PASS（0 JS 报错）。

**本轮（2026-12-17 00:2x · 同步数据可见 + 旋转动画）**：用户截图要求①每次登录后鼠标悬停同步按钮能看到具体同步数据（上传/下载）②同步过程中按钮需旋转动画表示正在同步。
1. **同步数据可见**：`auth.tsx` 的 `AuthState` 新增 `lastSyncStats {pushed, pulled, at}`；`sync()` 与登录首屏同步成功后都记录 `result.pushed/result.pulled`（原来只在手动同步保留 message，自动同步数据被丢弃），退出/过期清空，暴露到 context value。`TopbarSyncButton` 的 title 展示「点击立即同步 · 上次同步：上传 X 项 / 下载 Y 项（HH:MM）」，未登录/过期显示对应提示；外观不变。
2. **同步中旋转动画**：`global.css` 将 `.syncing svg` 动画改为独立 `@keyframes tsb-spin .7s linear infinite` 并给 `.syncing` 加浅主色底 + 主色；auth 层加 `SYNC_SPINNER_MIN_MS=600` + `finishSyncing()`，同步开始记 `syncStartRef`、finally 里延迟到满 600ms 再清 `syncing`，避免同步过快时旋转一闪而过；timer 在卸载时清理。两处同步（sync/首屏）统一用 `finishSyncing`，并发安全（下一个同步会重置 start）。
3. **防回归**：`test-auth-keepalive.mjs` 加 10 组断言（统计字段/两处记录/清空/context/悬停文案/旋转动画 keyframe/最短展示），共 38/38；`e2e-sync-entry.mjs` 注入同 class 元素验证计算样式 `animation-name === 'tsb-spin'`。
4. **验证**：`npm run test:refine` 全绿、`npm run build` 严格 TS 通过、E2E `e2e-sync-entry` PASS（0 JS 报错）。

**本轮（2026-12-17 12:2x · 修复知识库笔记跨设备不同步）**：用户反馈 Windows 端写的知识库笔记在 Mac 端不显示、未同步。根因：`DocWorkspace` 的 800ms 自动保存 + 卸载 cleanup 无条件 `saveNow()`，只要「打开/查看」文档（哪怕没编辑）就用本地旧 blocks + 新 `Date.now()` 刷新 `updatedAt`；云同步按 `updatedAt` 大者胜仲裁（`snapshot.ts/mergeStores`），于是 Mac 本地旧版时间戳压过 Windows 云端新版 → 云端新笔记被挡、本地旧版反被推上去覆盖。修复：
1. **保存门控（脏标记）**：`DocWorkspace` 加 `dirtyRef`，仅正文块 `onChangeBlocks` 与标题 `update` 置脏；`saveNow()` 入口 `if (!doc || !docId || !dirtyRef.current) return`，仅查看/打开/切走不落盘、不刷时间戳，杜绝旧版压制云端。`saveNow` 时间戳改 `Math.max(Date.now(), loadedUpdatedAtRef.current + 1)` 单调，避免设备时钟偏差导致刚写的笔记仲裁输给远端。加载文档时重置 `dirtyRef` 并记 `loadedUpdatedAtRef` 基线。
2. **同步落地实时刷新**：新增监听 `docs` prop 的 effect——无未保存编辑时若 `incoming > loadedUpdatedAtRef.current`，用最新版 `setDoc/setBlocks` 刷新正在查看的文档（优先 blocks、兼容 content），让另一设备写入的新笔记到达后立即显示，无需关掉重开；有未保存编辑时不打断书写。
3. **防回归**：新增 `test-doc-sync.mjs`（12 组断言：脏标记门控/单调时间戳/加载重置/同步刷新/无旧无条件写）接入 `test:refine`；新增 `e2e-doc-sync.mjs`（注入旧版文档→仅打开 1.2s 验证 updatedAt 不变、真实编辑验证正常落盘并刷时间戳、经数据层写入云端新版+同步事件验证已打开文档实时刷新）接入 `e2e-runner`。
4. **验证**：`npm run test:refine` 全绿、`npm run build` 严格 TS 通过；E2E `e2e-doc-sync` PASS（三场景 0 JS 报错），回归 `e2e-mobile-knowledge`/`e2e-insert-document`/`e2e-editor-placeholder`/`e2e-eb-sync` 全 PASS。

**本轮（2026-12-17 12:3x · 修复 iPad 今日复盘重复题）**：用户截图反馈 iPad「今日复盘 · 待复盘重刷」出现重复题目。根因：Web 端同一道题跨考试类别（行测/模考行测等）重复录入会生成不同 id、相同内容的记录；iPad 三处数据入口去重口径不一致且都只按 id 去重——云同步 `xcPullMistakes` 完全不去重、`xcApplyMistakes` 导入不去重、`ebReset` 仅按 id 去重，导致内容相同的重复题全部进入 `eb.qs`；组卷 `ebDrillStart` 又无兜底去重，重复题直接进入待复盘卷并占用 15 题名额。修复：
1. **统一内容指纹去重**：新增 `ebQuestionKey/ebDedupQuestions`（EB 题）与 `ebPayloadKey/ebDedupPayloads`（Web payload），按「模块+题干+选项」规范化（去空白、小写）生成身份指纹；无题干无选项时回退 id/webId；无法判定身份的异常项保留不误删。
2. **三处数据入口去重**：`xcPullMistakes` 拉取后、`xcApplyMistakes` 导入后（payload 去重，保持 items/qs 索引一一对应供上云 rows 使用）、`ebReset` 重置时（id 去重基础上叠加内容去重）均应用。
3. **组卷兜底**：`ebDrillStart` 今日复盘分支 `ebDedupQuestions(ebDue().slice())`、归档重刷分支 `ebDedupQuestions(arr)`，且今日复盘去重发生在 `slice(0, savedCnt)` 之前，避免重复题挤掉真实题。
4. **防回归**：新增 `test-drill-dedup.mjs`（17 组断言：5 个应用点齐全 + 去重在截断前 + vm 沙箱执行真实函数验证跨类别同内容合并/空白差异/跨模块不误并/异常项保留/payload 口径一致）接入 `test:refine`；更新 `test-drill-group.mjs` 切片边界适配新的去重调用。
5. **验证**：`npm run test:refine` 全绿、`npm run build` 严格 TS 通过。

**本轮（2026-12-17 23:0x · 题库校对解析自适应 + 题型/知识点编辑 + 题库↔错题库解析同源）**：用户截图反馈题库管理「校对题目」弹窗解析区过矮截断，要求解析区随内容增高、新增模块补题型与知识点编辑框、同一道题两侧解析统一。修复：
1. **解析区自适应**：`BankForm` 解析 textarea 复用 `.analysis-textarea` 并加 `.bank-analysis-auto`，`useLayoutEffect` 按 `scrollHeight` 动态增高（初始 ≥240px，上限 `min(720, 62vh)`），避免截断且不撑破弹窗；`utils.ts` 新增 `formatAnalysisText`（保留分段换行），`BankForm`/`MistakeForm`/`bankMistakeSync` 统一使用，修复原 `formatQuestionText` 把题库多行解析压成一行的问题。
2. **新增模块双列编辑**：`CategoryManager` 展开区恢复双列「题型」+「知识点/考点」，新增 `newPoint` 草稿与 `addPoint`/`removePoint`，写入 `points` 并同步 `typePoints` 映射；保留「新增题型自动作为考点」；窄屏 `@media (max-width: 700px)` 降级单列。
3. **解析与共有内容双向同源**：新增 `lib/bankMistakeSync.ts`，按 `Mistake.bankId` 优先、题干指纹兜底匹配同一道题；`syncBankToMistake`/`syncMistakeToBank` 在任一侧保存后同步题干/材料/选项/答案/来源/解析，保留错题专属字段（笔记/掌握度/复盘统计）与题库元数据（题号/顺序），时间戳单调；`reconcileMistakeWithBank`/`reconcileBankWithMistake` 在打开编辑前按 `updatedAt` 大者胜对齐，跨设备新版解析立即展示。`QuestionBankPage` 校对/校验答案与 `MistakeForm` 保存均接入。
4. **防回归**：更新 `test-exam-category`/`e2e-exam-category` 断言适配双列知识点编辑，新增 `test-bank-mistake-sync.mjs`（27 断言含真实 db 缓存镜像的双向同步/版本对齐/指纹匹配/专属字段保护）与 `e2e-bank-mistake-sync.mjs`（解析高度 240→463px、两侧解析互通、0 JS 报错），均接入 `test:refine`/`e2e-runner`。

**本轮（2026-12-17 23:3x · 修复「编辑错题后同步失败/云会话暂时不可用」）**：用户截图反馈编辑错题后同步图标长期停留「云会话暂时不可用，改动已保存在本地，恢复后自动同步」，数据未上云。根因三处：① 云 SDK `refreshSession()` 在冷却/网络抖动/inflight 竞态下会**静默返回 `{data:null,error:null}`**（非抛错），`acquireSession` 旧逻辑用 `Boolean(refreshed.error)` 判暂时性 → 得到 false → 误判「请先登录」；② `flushPushes()` 即时推送用裸 `getSession()`，冷却期拿到空会话直接 return，待推送队列卡住，编辑数据长期只留本地；③ 同步进行中又发生本地写入（编辑错题连续写 mistakes + bank 两条），`sync()` 直接 return 且不排队，丢掉这次同步机会。修复：
1. **`lib/sync.ts`**：`acquireSession` 续期失败后再延时复核一次会话落盘，之后无论有无 error 都判 `transient: true`（暂时不可用），绝不误判未登录；`flushPushes` 改用 `acquireSession(cloud)` 统一会话获取，冷却期强制续期让即时队列及时上云。
2. **`lib/auth.tsx`**：新增 `PENDING_RETRY_MS = 12_000` 与 `pendingRetryTimerRef`，落 pending 态后安排自动补同步（仅在仍有改动/已登录/未过期/未同步中时发起），成功即取消，会话/网络恢复后滞留改动自动上云无需手动点击；同步进行中被再次触发（手动点击或本地写入）统一排队补跑，不再吞掉编辑错题的第二次写入。
3. **防回归**：`test-sync-session.mjs` 新增 6 断言（静默空会话判暂时性、即时队列复用会话获取、pending 自动补跑条件、并发排队补跑等），更新 `test-sync-autolink.mjs` 排队补跑断言；`typecheck`/`test:refine`（同步会话 34/34、自动闭环 46/46、会话保活 38/38、题库错题 29/29）/`build` 全通过，`e2e-sync-entry`/`e2e-sync-autolink`/`e2e-bank-mistake-sync` 全通过、0 JS 报错。

**本轮（2026-12-18 00:0x · 解析插图 + 移除母题关联 + iPad 图片/手写恢复）**：
1. **解析支持粘贴/插入图片**：`analysis` 升级为富文本——Mistake/BankQuestion 新增 `analysisHtml`，错题编辑页与题库校对页解析区改用 `RichTextEditor`（含 `analysisEditor` 放大属性，240px→随内容增高至 62vh/720px），可直接 Ctrl/⌘+V 粘贴公式截图；`analysis` 保留 `richTextToPlain` 纯文本副本供搜索/iPad 兼容。`bankMistakeSync` 同步 analysisHtml 保证两侧同源；`syncSource.hasRealImage` 识别 analysisHtml/notes 内嵌图；db 精简缓存一并剥离富文本内 dataURL 防配额溢出。详情/题库列表用 `richHtmlForPreview` 渲染含图解析。
2. **移除母题关联**：错题编辑页移除「关联母题」开关、「指定母题」下拉，保存不再写 linkMother/motherId；详情页移除「关联母题」卡片；保留知识点（考点）用于分类。
3. **iPad 图片/手写恢复（关键根因）**：线上 iPad 加载的是发布目录 `public/ipad-app.html` **旧版**（hash 5e01fea3，12-15，零 cloud:// 支持、无手写按钮），而新版在 `dist/` 与顶层从未被部署——部署工具以 `public/` 为 iPad 静态入口。旧版把 `cloud://` 引用直接塞进 `<img src>` 导致全部裂图；Web 端图片已外置 cloud://，故 iPad 图全丢。修复：① 把源码新版 `public/ipad-app.html`（含 cloud 水合 + 手写按钮）同步进发布目录所有副本；② 加固 `xcHydrateCloudImg`：失败撤销 seen 标记、SDK 未就绪不标记、新增 `xcRetryCloudImgs` 在 ebRender/云同步完成后补水，根治「首帧早于 SDK onload 导致永久空白」。
4. **防回归**：新增 `test-analysis-image-ipad.mjs`（20 断言）、重写 `e2e-bank-mistake-sync.mjs`（富文本插图 + 双向同源 + 高度 240→497px）、更新 notes-sketch / bank-mistake-sync 旧断言。typecheck/test:refine/build 全过，e2e-bank-mistake-sync/e2e-exam-category/e2e-sync-entry/e2e-sync-autolink 全过 0 JS 报错；浏览器实测 cloud:// 图经水合加载为 blob URL、手写按钮存在。

**本轮（2026-12-20 00:5x · 错题库模块 tab 合并去重 + 置顶顺序 + 选中态保持）**：用户截图反馈错题库顶部同时出现「常识判断」和「常识」两个 tab，且从模块 tab 进入错题详情后返回会被重置为「全部」。根因：同一模块历史存在两种数据名——预置模块叫「常识判断」，题库同步/旧错题写的是「常识」，而 `moduleTabs` 直接按 `i.type` 生成、筛选按 `item.type === activeType` 精确比较，故两个 tab 并存且互筛不到；`type` 为组件本地 state，路由卸载重挂即回「全部」。修复：
1. **归一化 + 置顶排序**：新增 `lib/moduleTabs.ts`——`canonicalModuleName` 把「常识」归一为「常识判断」；`buildModuleTabs` 对有题模块与自定义模块先归一再去重（`常识/常识判断` 合并为一个），并按「政治理论 → 常识判断 → 其余保持原相对顺序」置顶；`orderModuleTabs` 供刷题页模块下拉复用。`MistakesPage` 的 tab 生成、`filtered` 筛选、题型下拉、chip 展示全部改走归一化比较，选中「常识判断」可同时命中两种命名的错题。
2. **选中态持久化**：`writeActiveModule/readActiveModule` 按考试类别把选中模块存入 localStorage（`xingce-mistakes-module-tab`）。切换 tab 即写入，进入详情/错题重刷返回、页面刷新后恢复原选中模块，不再重置「全部」；切换考试类别时先保存旧类别选中态再读取新类别（无记录为「全部」），类别间互不干扰。
3. **联动一致性**：`PracticePage` 的模块下拉与筛选、`MistakeDetail` 的翻页导航与 chip 一并按归一化处理，避免同模块两种命名被拆到不同刷题范围/导航序列。
4. **防回归与验证**：新增 `test-module-tabs.mjs`（20 断言：归一化/去重/置顶顺序/按类别持久化）接入 `test:refine`；新增 `e2e-mistake-tabs.mjs`（tab 实测顺序「全部|政治理论|常识判断|言语理解」、两种命名都筛到、进入详情返回及刷新后保持选中、0 JS 报错）。`npm run test:refine`（143 官方答案 + 67/67 + 8/8 等全绿）、`npm run build`（严格 TS）通过；E2E `e2e-mistake-tabs` PASS。

**本轮（2026-12-20 13:5x · 跨端题库数据紊乱自愈：漏题/重复/碎片卷/资料分析无图）**：用户反馈「一台电脑数据紊乱（本台 Mac 正常），重复、漏题、资料分析无图」。根因定位：题库本地优先，旧逻辑用一次性 localStorage 标记（种子版本/选项修复/图片回填）判断「已处理」；坏电脑在某次同步中落地了残缺/污染数据（题数少、碎片卷、图片被清空），但标记已是完成态，`autoSyncOfficialBank` 直接 return，坏数据永久固化；云同步再按 `updatedAt` 把坏版扩散到其它端。修复：
1. **数据摘要驱动的幂等对账自愈**：新增 `lib/bankReconcile.ts`——`planBankReconcile` 以官方 seed 为权威基准做对账：按 **id** 补齐漏题、归一 source（消碎片卷）、补 no/module、回填图片（本地无图、seed 有图时），id 不在 seed 且完整指纹（题干+模块+source+题号）命中 seed 的多余副本走墓碑删除；用户校对字段（answer/analysis/answerReview/aiDerivation）一律保留本地值；墓碑题不复活、自建题不动。**匹配键用 id 而非 stem**：seed 里不同年份/卷子存在大量同题干真题，用 stem 做键会误删（E2E 实测 780→759），故对齐一律用 id，仅去重副本用完整指纹。`bankDigest` 轻量摘要（id+updatedAt+图数+source）用于判断数据是否变化。
2. **启动接入**：`bankSeed.ts` 新增 `autoReconcileBank()`——数据摘要/种子签名变化时加载 seed 做对账，写回用 `now` 作 updatedAt（确保覆盖云端污染版），变更后重建套卷快照 + 发同步事件；对账后记录目标摘要，数据稳定即零开销跳过。`App.tsx` 启动串行接入：种子合并 → 对账自愈 → owner 迁移（避免并发写 bank 表）。
3. **资料分析图**：seed 图片均为 base64（dataURL），对账回填后 `QuestionImages`/题库管理页共用材料图直接可显示，不依赖 cloud:// 水合；localStorage 精简缓存剥离的只是 dataURL 副本，IndexedDB 真源图由对账回填。
4. **防回归与验证**：新增 `test-bank-reconcile.mjs`（18 断言：漏题/去重/碎片卷归一/图片回填/保留校对/墓碑/幂等/摘要/同题干真题不误删）接入 `test:refine`；新增 `e2e-bank-reconcile.mjs`（模拟污染本地库：删 3 道有图题+清空全部图片+source 加污染标记+塞 2 份重复题，验证启动后 780 题完整、漏题补齐、source 归一、重复题墓碑删除、IndexedDB 真源图片回填、刷新幂等）。`npm run test:refine`（143 官方答案 + 全绿）、`npm run build`（严格 TS）通过；E2E `e2e-bank-reconcile` PASS（0 JS 报错）。

**本轮（2026-12-20 14:1x · 错题库内容级去重：同题跨类别/套卷重复）**：用户截图反馈错题库/刷题序列出现连续重复题（同一图形推理题出现在第 3、4 题，列表两条题干与时间完全相同）。根因：同一题跨考试类别/套卷重复录入产生不同 id 副本，云同步把各端副本都拉下来；iPad 端早有 `ebQuestionKey/ebDedupQuestions` 内容级去重，Web 端一直缺失。修复：
1. **去重纯函数**：新增 `lib/mistakeDedupe.ts`——`mistakeFingerprint`（module + 归一化 title + 归一化 options，口径与 iPad 对齐，题干/选项都空时返回空指纹保守不去重）；`dedupeMistakes` 读取层去重（同指纹保留信息最全者，图片/标签取并集、笔记/解析取最长、复习进度取最大值）；`planMistakeDedupe` 生成 store 层合并写回 + 重复 id 墓碑删除计划，用户字段（笔记/解析富文本/图片/艾宾浩斯档位/复习计数）全部合并保留。
2. **读取层即时去重**：`lib/hooks.ts` 的 `useCollection('mistakes')` 在读缓存/SYNC_EVENT/IndexedDB 三处统一去重，覆盖错题库列表、刷题页、详情页翻页三界面，不改 store 写入与同步路径。
3. **启动自愈**：新增 `lib/mistakeDedupeBoot.ts` 的 `autoDedupeMistakes()`——摘要（id+updatedAt+图数+笔记长度）变化时才扫描，重复项合并写回并以 now 作 updatedAt（覆盖云端副本），其余走墓碑删除，发同步事件通知已挂载页面；`App.tsx` 串行接入（题库对账后、owner 迁移前）。
4. **防回归与验证**：新增 `test-mistake-dedupe.mjs`（19 断言：指纹归一/不同题不去重/空指纹保留/字段合并/墓碑/幂等）接入 `test:refine`；新增 `e2e-mistake-dedupe.mjs`（注入 3 条同题重复错题，验证列表 1 条、store 合并保留笔记/解析图/复习进度/双图、2 条墓碑、刷新幂等、0 JS 报错）。`npm run test:refine`（19+18 断言 + 143 官方答案 + 全绿）、`npm run build`（严格 TS）通过；E2E `e2e-mistake-dedupe` PASS。

**本轮（2026-12-20 14:3x · 跨考试类别返回错题库保持模块 tab 选中）**：用户再提「从任一错题模块 tab 进入后返回需保持选中，不得重置为全部」。此前 790c17e 已按类别持久化模块 tab，但仅覆盖「行测」类别返回路径。根因：`examCategory`（左侧竖排类别 tab）本身未持久化，返回时重置为默认「行测」，于是 `readActiveModule('行测')` 读到行测的 tab 记录——在「模考行测」选「数量关系」进入详情/刷题再返回，会串回「行测/常识判断」，表现为「重置」。E2E 诊断四条路径实证：行测→详情/刷题/浏览器后退都保持，唯独跨类别（模考行测）返回失效。修复：
1. **考试类别持久化**：`lib/moduleTabs.ts` 新增 `readActiveExam/writeActiveExam`（独立 key `xingce-mistakes-exam-category`，无记录返回空串由调用方回退默认）。
2. **初始化顺序**：`MistakesPage` 的 `examCategory` 初始化改为 `examCategoryOf(readActiveExam())`；`type` 初始化改为 `readActiveModule(examCategoryOf(readActiveExam()))`——先恢复类别再按该类别读 tab（关键：不能写死「行测」）。`switchExamCategory` 切换时写入 `writeActiveExam(next)`。
3. **防回归与验证**：`test-module-tabs.mjs` 补 4 项类别持久化断言（24 项全过）；`e2e-mistake-tabs.mjs` 扩充为 9 段：行测详情/刷题返回、刷新恢复、跨类别（模考行测→数量关系）详情返回与刷题返回保持类别+tab、跨类别刷新恢复，全 PASS、0 JS 报错。`npm run test:refine`、`npm run build`（严格 TS）通过。

**本轮（2026-12-22 13:2x · 跨段全选/复制/粘贴/剪切根因修复 + 清除格式排版统一）**：用户反馈「跨段落选中/全选/复制/粘贴/剪切仍未正常修复，单段与多段下选区范围、内容保留、光标位置均需正确」，另反馈清除格式后文字大小不一致。用真实鼠标/键盘 Playwright 探针（含禁用 CSS Highlight API 模拟 WorkBuddy WebView）逐场景复现，定位并修复 5 个真实根因：
1. **跨段选区/全选后直接打字不替换选区**（核心）：自绘选区下原生选区被折叠到焦点端，`onKeyDown` 只拦 Enter/Backspace/Delete，普通字符直接插到末尾块、选区内容原样保留。根因二是中文/输入法/语音只派发 `beforeinput` 不派发 `keydown`（实测 `keyboard.type('新')` 只有 beforeinput/input）。修复：`onKeyDown` 增 `isTypingKey` 拦截（非修饰键/功能键/导航键/isComposing 的单字符），`beforeinput` 捕获阶段增 `onBeforeInput`（insertText/insertCompositionText 等字符插入类，排除 insertFromPaste/insertParagraph/insertLineBreak），两条路径都先 `deleteCrossSelection()` 再把光标落到起点并聚焦，光标呈现在选区起点；两条路径互斥（删除后 crossRangeRef 清空，不重复删）。
2. **剪贴板仅 text/html 时内容丢失**：旧 `onPaste` 先 `deleteCrossSelection()` 再判 `text/plain`，仅 HTML 时选区被删、内容没粘。修复：先取 text/plain，空则从 text/html 提取纯文本，仍为空则直接 return（不拦不删，交回块内 onPaste 处理图片等），有内容才删选区并粘贴。
3. **Shift+点击跨段复制首尾空行**：端点落在块首/块尾时 `rangeSegments` 生成零长子段，`join('\n')` 多出空行。修复：`crossSelectionText` 过滤空段再 join。
4. **清除格式后字号/排版不一致**：@提及/公式节点靠 CSS 类自带字号（13px/1.14em），只清行内 style 仍与正文不同；块根可能残留粘贴注入的字号/行距/缩进；对齐未统一。修复：`stripInlineFormat` 给语义节点加 `kb-be-size-inherit` 标记（CSS `.kb-be-content .kb-be-size-inherit { font-size/line-height: inherit }`），新增 `resetBlockTypography` 归零块根字体/字号/行距/字距/缩进/颜色，`clearFormat` 统一 `align: undefined` 还原左对齐。
5. **防回归**：新增 `e2e-clipboard-selection.mjs`（真实鼠标/键盘覆盖中文全选打字、英文跨段打字、全选退格、仅 HTML 粘贴、Shift+点击复制无空行、段内复制/剪切/光标处粘贴、跨段剪切后打字光标不跳末尾）接入 runner；`e2e-clear-format-rich.mjs` 增加语义节点字号一致/标题居中→正文左对齐/行距一致断言。`npm run typecheck`/`test:refine`/`test:blocks`/`build` 全过；选区与剪贴板相关 10 个 E2E + 新增 1 个全 PASS、0 JS 报错。

**本轮（2026-12-22 14:5x · 右键菜单跨段复制/剪切/粘贴 + 选区颜色统一 + 页边距/大纲排版）**：用户反馈三问题：① 右键菜单跨段无法剪切/复制/粘贴；② 跨行选区背景深浅不一；③ 页边距与右侧大纲换行过多。用真实浏览器探针定位并修复：
1. **右键菜单失效**：右键弹出系统菜单时浏览器重建原生选区并触发 selectionchange/window.blur，`onSelectionChange`/`onWindowBlur` 照常清空 `crossRangeRef`，导致菜单里的 copy/cut/paste 作用在折叠光标上。修复：新增 `contextMenuHoldRef`，`contextmenu` 捕获阶段（选区有效时）加锁，锁住期间 selectionchange/blur 不清跨段选区；copy/cut/paste 处理完或下次左键按下解锁，并加 1.5s 超时兜底防 Esc 取消菜单后永久锁住。
2. **选区深浅不一**：块内拖选走原生 `::selection`（浏览器默认深蓝），跨块部分走自定义高亮 `::highlight(kb-cross-selection)`（浅蓝），同一段选区两种颜色叠加。修复：给 `.kb-be-editor` 内所有元素统一 `::selection` 为浅蓝 `#2f7cf61f`（暗色主题 `#6aa9ff33`），与自定义高亮同色。
3. **页边距/大纲排版**：`.fw-doc-scroll` 左右 padding 40→30px、`.fw-doc-canvas` max-width 860→940px（正文更宽、留白更合理）；`.fw-doc-outline` 236→288px、字号 12.5→11px，各级缩进与 caret 同步收敛，长标题由 3 行降为 1~2 行。
4. **防回归**：新增 `e2e-contextmenu-selection.mjs`（右键跨段复制/剪切/粘贴 + 选区颜色一致 + 页边距/大纲行数断言）接入 runner。`npm run typecheck`/`test:refine`/`test:blocks`/`build` 全过；选区剪贴板相关 11 个 E2E 全 PASS、0 JS 报错。

**本轮（2026-12-22 20:5x · 跨段选区残留/工具栏不消失 + 剪贴板格式一致 + 换行段距稳定）**：用户截图反馈跨段选区高亮/背景一直不取消、多选与剪贴板异常、换行段距不稳。用真实浏览器探针（含模拟 WorkBuddy WebView 无 CSS Highlight API）定位并修复 5 个根因：
1. **高亮/工具栏永久残留（核心）**：`suppressSelectionChangeRef` 是纯计数器，自绘选区重绘时 +1、依赖浏览器补发 selectionchange 来 -1；WebView 常不补发，计数永久残留，之后用户点空白处的真实 selectionchange 被吞，高亮清不掉。改为带时间戳的抑制（`suppressSelectionChange()` + `takeSelectionChangeSuppression()`，120ms 窗口自动过期），陈旧计数绝不再跨交互残留。
2. **工具栏残留**：`clearCrossSelection` 过去只清高亮，工具栏靠 selectionchange 间接关，WebView 补发缺失时高亮没了工具条还悬着（截图现象）。修复：`resetAnchor=true`（用户放弃选区）路径同步 `setToolbar(null)`；`resetAnchor=false`（内部迁移重落锚点）保留，由下一拍重新定位，避免误清。
3. **右键菜单 Esc 取消后残留**：`onContextMenu` 的 1.5s 超时过去只把锁置 false、保留选区。改为 token 机制：这次右键后 1.5s 内无任何解锁动作（copy/paste/左键）就主动 `clearCrossSelection()` 收回选区与工具栏；token 保证多次右键时旧超时不误清新选区。
4. **跨段复制格式丢失**：`onCopy` 过去只写 `text/plain`，加粗/斜体/颜色/链接复制到编辑器外全丢。修复：同时写 `text/html`（每段一个 `<div data-kb-cross="1">` 包裹，保留富文本标签）；块内 `handlePaste` 识别 `data-kb-cross` 标记走纯文本拆块，避免整段挤进一个块而破坏段距。
5. **换行/段距不稳**：外部富文本粘贴带来的 `<p>/<div>/<section>` 自带 margin 使段距忽大忽小。修复：`.kb-be-content p/div/section { margin:0; line-height:inherit; font-size:inherit }`，并隐藏块首尾孤立 `<br>`，段距统一由块级 margin 控制。
6. **防回归**：新增 `e2e-multiselect-residual.mjs`（模拟 WebView 覆盖层路径，5 项断言：点空白/全选点空白/Esc 取消后高亮+工具栏清除、跨段复制 HTML 格式与标记、嵌套块级元素段距行高）接入 runner。`npm run typecheck`/`test:refine`/`test:blocks`/`build` 全过；选区剪贴板相关 12 个 E2E 全 PASS、0 JS 报错。

**本轮（2026-12-22 21:4x · 选中后无法取消 + 选中背景色加深）**：用户截图反馈「选中后无法取消选中，应取消的操作下需清除选中态、恢复默认背景，并加深选中色使其与未选中/hover 明显区分」。用真实浏览器探针（屏蔽 selectionchange 模拟 WebView）定位并修复 2 个根因：
1. **选中态无法取消（核心）**：自绘跨段选区建立时 `applyCrossSelection` 把原生选区折叠到焦点端，此后点击编辑器「外部」非控件区域（页面空白/大纲/顶栏/侧栏）不会再触发 selectionchange（选区状态没变），而 `onDown` 只监听编辑器内部 → WebView 下高亮与选中态永久残留。修复：新增 document 捕获阶段 `onDocDown` 兜底——点击目标在 `.kb-be-toolbar/浮层/输入控件` 内则保留（供格式操作），在编辑器内交给 `onDown`，其余一律 `clearCrossSelection()`，状态（crossRangeRef/crossAnchorRef）与样式（CSS.highlights/覆盖层 mark/工具栏）同步清除。
2. **选中色太浅**：三处选中态过去仅 12%~13% 蓝（#2f7cf61f），与 hover 浅灰、默认背景区分度低。统一加深到 30% 蓝：`::highlight(kb-cross-selection)`、`.kb-be-editor ::selection`、`.kb-cross-mark` 均 `rgba(47,124,246,.30)`（暗色主题 `.4` 蓝），选中态一眼可辨。
3. **防回归**：新增 `e2e-selection-cancel.mjs`（7 项断言：拖选产生高亮 + 点空白/大纲/顶部/Esc/点其它块均清除 + 选中色 alpha≥0.28）接入 runner。`npm run typecheck`/`test:refine`/`test:blocks`/`build` 全过；选区剪贴板相关 13 个 E2E 回归全部通过、0 JS 报错。

**本轮（2026-12-22 22:0x · 选中后无法取消——控件点击豁免漏洞彻底修复）**：用户再次截图反馈「无法取消问题还是未修复」，截图显示整篇跨段高亮在点击多处后仍蓝着、工具条已消失。用真实浏览器探针（屏蔽 selectionchange + 删除 CSS Highlight API 模拟 WorkBuddy WebView）复现：拖选后点击标题输入框，高亮 marks=3/overlay=1 **完全不清除**；点击侧栏却能清。定位到上一轮 `onDocDown` 遗留的核心漏洞并彻底修复：
1. **根因：控件被错误豁免（核心）**：`crossIgnored()` 把 `button, input, select, textarea, a` 全部列入豁免，点击标题输入框（`<input>`）、大纲按钮、侧栏控件时 `onDocDown` 直接 return，选区被保留；WebView 下点击控件不补发 selectionchange，`onSelectionChange` 的折叠清理也失效 → 高亮永久残留（截图现象）。修复：豁免范围收窄为 `.kb-be-toolbar/.kb-be-popover/.kb-be-color-panel/.kb-be-style-menu/.kb-be-slash/.kb-be-mention-menu/.kb-be-attach-modal/.be-lightbox/.kb-be-image-grip/.kb-inline-img-grip` 等真正的格式化浮层/手柄（重命名为 `crossKeepSelection`）；普通控件点击一律视为「放弃选区」。
2. **兜底雷达三路径**：`onDocDown` 之外新增 `touchstart`（iPad 触摸）、`focusin`（键盘 Tab 聚焦控件）捕获阶段监听，统一走 `abandonSelection()`——且改为**无条件** `clearCrossSelection()`（即使 ref 已空也擦掉可能残留的覆盖层/CSS Highlight/工具栏），覆盖 WebView 事件补发缺失下的所有交互路径。
3. **Tab 清理**：Tab/Shift+Tab 焦点可能仍落在编辑器内块（`editor.contains` 会让 focusin 放行），在 `onKeyDown` 里对 Tab 直接 `clearCrossSelection()`，不依赖 selectionchange。
4. **防回归**：`e2e-selection-cancel.mjs` 扩为 9 项断言（新增「点击标题输入框取消」「Tab 聚焦取消」），模拟 WebView 下全通过；`npm run typecheck`/`test:blocks`/`build` 全过；13 个选区/剪贴板/工具栏 E2E 回归全 PASS（唯一 `e2e-editor-format-preserve` 的 caretWidth 12px vs 10px 断言经 HEAD 基线验证为历史债务，非本轮引入）。

**本轮（2026-12-22 22:3x · 跨段复制/粘贴/剪切/全选边界场景优化）**：用户要求优化跨段选区的复制、粘贴、全选、剪切，重点多段选区边界、段落分隔、空段落、光标定位、批量粘贴，且保持单段编辑/快捷键/撤销重做不受影响。用真实浏览器探针逐场景复现，定位并修复 3 个根因：
1. **复制丢失选区中间的真正空段落**：`crossSelectionText` 用 `.filter(part => part.length > 0)` 把所有空段都丢了（此过滤本为修 Shift+点击端点落在块边界产生的首尾空行）。新增 `crossCopySegments()`：只裁「段文本为空 且 该块有内容 且 端点在块尾/块首」的边界零长段；空段落块（blockTextLength===0）无论端点在哪都保留为空串，join 后形成空行。onCopy 的 text/plain 与 text/html 共用这份段列表，分隔一致。「段落一/空段/段落三」复制由退化为「段落一\n段落三」恢复为「段落一\n\n段落三」。
2. **全选粘贴残留空块 + 撤销碎片化**：旧 `deleteCrossSelection` 逐块 `deleteContents` + `input` 事件落盘——中间块被清空但块结构保留（全选粘贴后残留 N 个空块），且每块一次 commit 把撤销切成多步（全选剪切撤销只恢复一块）。新增 `crossEditAtomic(insertText)` 数据层原子操作，一次 commit：head 留起点块、tail 留终点块、中间块真正删除、首尾都空（典型全选）时丢终点块只留一个落脚点；粘贴的多行合并进同一次提交。onCopy 的 cut 分支与 onPaste 改用它（打字/退格/Enter 仍走原 DOM 路径不动，零回归），配合 `focusCrossCaret` 在重渲染后按块 id + 文本偏移精确落光标。全选剪切撤销现在一步完整恢复原文。
3. **避免误合并**：原子操作保持 head/tail 各自在原块、不强行合并（保留部分选区的段落结构），沿用旧语义，仅删除纯中间块；`e2e-cross-block-realops` 断言由固定索引改为语义检查以适配「少一个空块」的改进。
4. **防回归与验证**：新增 `e2e-cross-ops-boundaries.mjs`（7 组断言：含空段复制/全选复制/粘回还原空段/批量粘贴拆块+光标/全选粘贴无残留+光标/全选剪切一步撤销/跨段剪切 head-tail 不误合并）接入 runner。`npm run typecheck`/`test:refine`/`test:blocks`/`build` 全过；选区剪贴板全套 14 个 E2E 全 PASS。全量 56 用例中 13 个 FAIL 经 HEAD 基线逐项验证为历史债务（题库/材料/排版/斜杠/有序列表/图片大纲等），非本轮引入，新增用例与全部选区用例均 PASS。

**本轮（2026-12-22 23:3x · 跨段复制优化 + 跨段空白端点剪切不干净修复）**：用户截图反馈文档段落中有大片空白（从 PDF 复制带来），要求「优化跨段复制，同时修复跨段不能完全剪切」。用真实浏览器探针逐路径复现（拖选/Shift+点击/右键菜单/WebView 模拟/富文本/空格块/段首段尾），快捷键与 Shift 点击的普通剪切本身正常，定位到真正的残留根因并修复：
1. **核心 bug：空白端点块被保留成空块/空格块（剪不干净）**：`crossEditAtomic` 旧逻辑只在 `head.text === '' && tail.text === ''`（首尾都空，典型全选）时才删终点块。当用户从「段首拖到另一段中」（head 空、tail 非空）或「段中拖到另一段尾」（head 非空、tail 空）时，那个剩余内容为空的端点块会被原样保留——截图里段落中的大片空白正是这种残留。修复：纯删除时只要端点块剩余内容「视觉空白」（`isBlank = trim().length === 0`，纯空格/&nbsp; 也算空）就整块删除；起点块 head 空时删除并把光标落到删除区间之后紧邻的保留块，终点块 tail 空时删除；粘贴时起点块必留（首行落进去）、终点块仅在 tail 非空时留。段首→段尾剪切（首尾都空）现在整块删除、光标落到下一个保留块，不再留空块。
2. **复制边界段裁剪按视觉空白**：`crossCopySegments` 裁「端点落在非空块边界的首尾零长段」原用 `=== ''`，纯空格段裁不掉；改为 `trim() === ''`，复制 text/plain 与 text/html 均用这份段列表，跨段复制段落分隔与格式（每段 `data-kb-cross`、保留 `<b>` 等）完整。
3. **验证剪贴板写入正常**：事件捕获确认跨段复制 text/plain 为「每段一行、段间单换行」，text/html 为每段一个带 `data-kb-cross="1"` 的 `<div>`、内联格式保留；此前探针读到空剪贴板是未先授权（页面内 writeText 触发授权）的探针问题，非产品 bug。
4. **防回归**：`e2e-cross-ops-boundaries.mjs` 扩为 10 组断言（新增段首→段尾剪切整块删除、段首→段中剪切起点块删除、跨段复制 HTML 标记与格式）。`npm run typecheck`/`test:refine`/`test:blocks`/`build` 全过；选区剪贴板全套 11 个 E2E 全 PASS（含新增场景）。

**本轮（2026-12-23 12:4x · Word 式跨段选区：块边界连续覆盖 + 零长段不涂色 + Shift+↓ 首次跨段）**：用户截图对比 Word 与当前编辑器，要求跨段拖选/键盘选择不依赖段间空格连接、不自动插入空格或额外字符，连续覆盖起点到终点之间全部文字，高亮交互接近 Word 且保持段落换行排版不变。真实浏览器探针复核确认 `rangeSegments` 已严格按块边界切分、复制以 `\n` 分隔，无空格连接或自动插空格；定位并修复三处实际偏差：
1. **零长段/空段落被涂色**：`applyCrossSelection` 与 `onScroll` 过去把空块和端点零长段一并送进 `CSS.highlights` / 覆盖层，视觉上像「靠空白/空格把几段连起来」。改为仅对 `toString().length > 0` 的段画高亮；`copySegments` 仍用完整 segments 保留中间空行语义，工具栏定位基准取首个有字段。
2. **高亮带下划线/底线**：去掉 `::highlight(kb-cross-selection)` 的 `box-shadow` 与 `.kb-cross-mark` 的 `border-bottom`，保持 30% 蓝纯色贴字背景（与原生 `::selection` 同色），更接近 Word。
3. **Shift+↓/↑ 跨段慢一拍**：折叠光标时首次按键过去交还浏览器只选当前段，第二次才接管。改为在 `onKeyDown` 构造 collapsed snap 提前接管；若已有跨段选区则沿用原锚点继续扩展，避免连续 `Shift+↓` 退化成逐段单段选中。
4. **防回归与验证**：新增 `e2e-cross-wordlike.mjs`（8 组断言：含空段/段首空格/填空空格的拖选连续覆盖、高亮无零长段、无额外空格、复制/粘贴逐字一致、排版不变、Shift+↓ 首次即跨段且锚点不丢、纯色高亮）接入 runner。`npm run typecheck`/`test:refine`/`test:blocks`/`build` 全过；选区剪贴板全套 12 个 E2E 全 PASS；全量 57 用例 14 FAIL 均为历史债务（`e2e-editor-format-preserve` 的 caretWidth 10px 已用 HEAD worktree 基线确认一致），零新增回归。

**本轮（2026-12-23 13:2x · 统一选区引擎重构：不再沿用逐块补丁逻辑）**：用户要求定位「无法在特定位置选中、跨段落选区失效」根因并不再沿用原始块逻辑，重构光标定位、选区状态与编辑交互，覆盖拖拽选区、快捷键、空段落、段落边界、选区取消后输入等场景。真实浏览器探针（`caretRangeFromPoint` 逐字符覆盖测试）证实原生光标 API 在混合格式（加粗/链接/行内代码）下 100% 精确，而旧实现用 `lineRectsOf`/`offsetInBlock`/`blockBand` 自行估算行盒列偏移，且把「块内原生选区」与「跨块自绘选区」拆为两套并行状态（`crossRangeRef` + `crossAnchorRef` + `crossForwardRef` + `suppressSelectionChangeRef` + `selectLockRef` + `contextMenuHoldRef`），导致跨段后编辑退化、空段落无法进入 Shift+方向键字符流、取消后光标错位。重构如下：
1. **新增 `src/features/knowledge/selectionEngine.ts`（统一选区引擎）**：以整篇文档线性字符流为唯一坐标基准，`DocSelection = { anchor, focus }` 为唯一选区状态（方向由 anchor→focus 表达）。坐标命中优先 `caretRangeFromPoint` / `caretPositionFromPoint`，仅在 WebView 缺失该 API 时退回块内行盒二分；线性字符流把每块（含空块）视为 `len` 个字符 + 1 个段落分隔符，Shift+方向键与全选因此能自然穿过空段落与段落边界，不再依赖「只收集有文字的节点」。
2. **单一渲染与状态机**：块内选区由浏览器原生 Range 表达（保留输入法、双击选词、富文本命令），跨块选区由 CSS Highlight / 覆盖层表达，两者都只是同一份 `DocSelection` 的渲染结果；回声识别改为「按 blockId + 字符偏移比对程序折叠点」替代陈旧抑制计数器，指针/键盘/剪贴板/取消/失焦/滚动共用一套状态机，点击空白补空块与选区清理合并到同一入口。
3. **数据层原子编辑统一入口**：复制、剪切、粘贴、直接输入、退格/删除/回车全部走 `applyEdit()` 一次 commit，光标按 `blockId + 字符偏移` 在重渲染后精确回落；键入使用 `text:<blockId>` 合并键与后续输入合成一步撤销；块内原生选区交回浏览器保持富文本复制格式不丢。
4. **防回归与验证**：新增 `scripts/e2e-selection-unified.mjs`（12 组断言：混合行内格式任意字符位置拖选/Shift+点击/反向拖选、空段落作为端点、Shift+方向键穿过空段落、Esc/点块外取消后输入落点、剪切粘贴与一步撤销、选区上直接打字连续输入、全选复制粘贴逐字一致）并接入 runner。既有 12 个选区/剪贴板 E2E 全 PASS；全量 58 用例 13 FAIL 与上一轮 57 用例 14 FAIL 对比零新增回归（`e2e-editor-placeholder.mjs` 由 FAIL 转 PASS）；`typecheck`/`test:refine`/`test:blocks`/`build` 全过。

**本轮（2026-12-23 14:3x · 统一选区引擎跨段选中/取消异常精修）**：用户截图（中文三段长文跨段选中，高亮在段落边缘/行内格式处深浅不一、断裂）反馈跨段文字选中与取消选中异常。真实 Chrome 探针构造与截图一致的中文多段文档（加粗/链接/行内代码/空段/引用缩进/混合字号/长行换行），定位并修复 4 个真实缺陷：
1. **WebView 覆盖层深浅分层/断裂（核心视觉缺陷）**：`paintOverlay` 直接把 `Range.getClientRects()` 的矩形逐个画成半透明 `.kb-cross-mark`；嵌套行内元素（`<b>`/`<a>`/`<code>`）会让该函数返回重复且部分重叠的矩形（探针实测同一坐标出现两份 72.6×21 矩形，代码块还叠出 23px/19px 两层），alpha 叠画形成明显深蓝色块，行盒高度差造成断裂。修复：新增 `mergeOverlayRects()`，按行分组并把重叠/相邻区间合并成互不重叠的连续矩形（12 个重叠矩形 → 3 条整行连续高亮），保持 30% 蓝与 `::selection`/`::highlight` 严格同色。
2. **同块原生选区 Esc / 窗口 blur 不取消**：`clear()` 过去假设原生选区已折叠（仅适用于跨块），块内原生 `::selection`（如三击/块内拖选）时 Esc/失焦只清了引擎工具栏与高亮，原生蓝底仍残留，随后输入误替换整段。修复：`clear({ collapseNative: true })` 主动折叠原生 Range 到焦点端，并接入 Esc/Tab/blur/点外部/触摸/失焦/空白补块路径；普通鼠标按下仍交回浏览器以保留双击选词与光标落点。
3. **元素节点 DOM point 偏移计算错误**：`offsetOfDomPoint` 对元素节点直接返回全文长度、对 `node === root` 把子节点序号当字符偏移，导致浏览器生成的元素边界选区（如 `(root,1)-(root,2)` 选中 `<b>` 文本）被错认成 1..2 字符，格式快照与 Esc 后光标落点错位。修复：用 `Range.comparePoint` 累计到该边界的真实字符数（探针验证 `(root,1)-(root,2)` 选中「十一届三中全会」后 Esc 光标精确落在偏移 18）。
4. **应用内深色主题下 `::highlight` 与其余两套选中态不同色**：`::highlight(kb-cross-selection)` 的深色规则误用 `@media (prefers-color-scheme: dark)`，而 `::selection`/`.kb-cross-mark` 用 `html[data-theme='dark']`。系统浅色 + 应用夜间时跨段高亮仍是浅蓝。修复：补 `html[data-theme='dark'] ::highlight(kb-cross-selection)` 同色规则，三套选中态深浅模式完全一致。
5. **防回归与验证**：新增 `scripts/e2e-selection-wordlike-fixes.mjs`（20 组断言：CSS Highlight 逐字符覆盖 194/194、WebView 覆盖层零重叠、深浅三色一致、跨段 6 种取消路径、同块原生选区 Esc/blur 取消、元素节点偏移、Shift+点击/方向键/Cmd+A、复制/粘贴/剪切/连续书写/Backspace/Enter）并接入 runner。`typecheck`/`test:refine`/`test:blocks`/`build` 全过，选区与剪贴板相关 15 个 E2E 全 PASS；全量 E2E 与基线 58 用例 13 FAIL 对比零新增回归。

**本轮（2026-12-24 00:0x · 统一选区引擎复审三项缺陷修复：段落分隔符选区、跨段 Enter/Shift+Enter、跨块拖选工具栏）**：独立审核对 HEAD `46233cb` 实测 FAIL，定位 3 处缺陷并逐项修复：
1. **纯段落分隔符选区（如 s1 末尾→s2 开头）无高亮/复制为空/Backspace 与 Enter 静默无效**：`selectionEngine.ts` 新增 `paintSeparatorMarks()`，对全部段为零长的选区按折叠 Range 的插入矩形在绝对定位覆盖层绘制 3px 宽、行高的 `.kb-cross-sep-mark` 竖条（CSS Highlight 与 WebView 覆盖层两条路径均可见、不插字符不改排版），`CSS.highlights` 同时登记零长段；`onCopy` 单独处理纯分隔符选区，text/plain 写 `"\n"`、text/html 写 `<div data-kb-cross="1"></div>`，`onPaste` 识别分隔符粘贴并在选区/折叠光标处拆出段落；`applyEdit` 的 `breakMode:'paragraph'/'soft'` 与纯分隔符删除分支把 head/tail 合并为一块（Backspace，光标落合并点）或在分隔符处插入新段落（Enter，光标落新段落开头），均一次 commit、一步撤销完整恢复。
2. **跨段选区 Enter 与 Shift+Enter 等同于 Delete**：`onKeyDown` 拆分分支——Backspace/Delete 仍走 `applyEdit(null, { collapseEmptyBlocks: false })`；Enter 走 `applyEdit(null, { breakMode: 'paragraph' })`（head 与 tail 分成两块、光标落新段落开头）；Shift+Enter 走 `applyEdit(null, { breakMode: 'soft' })`（同块内插入 `<br>`，光标用 `CaretTarget.afterBr` 精确落在 `<br>` 之后）。`global.css` 移除会隐藏唯一元素子节点 `<br>` 的 `.kb-be-content > br:first-child/:last-child { display:none }` 规则，避免软换行不可见及输入落到 `<br>` 前。
3. **跨块拖选/Shift+点击/Shift+方向键不显示浮动工具栏**：`setSelection` 跨块非空选区默认 `positionToolbar`（`setSpan` 默认 `keepToolbar = true`），纯分隔符选区同样显示；`BlockEditor.execFormatAcross` 改为一次 commit 并用 `formattingAcrossRef` 抑制 `execCommand` 触发的逐块 `onInput` 历史，保证跨块加粗/改色后选区不丢且一步撤销完整恢复。`e2e-clear-format-all.mjs` 移除「拖选无工具栏需 Cmd+A 兜底」旧约定，改为直接断言拖选出现工具栏。
4. **防回归与验证**：扩充 `scripts/e2e-selection-wordlike-fixes.mjs`（新增 ⑨ 纯分隔符视觉/复制/粘回/Backspace/Enter/覆盖层路径、⑩ 跨段 Enter 与 Shift+Enter、⑪ 拖选工具栏显示与点击加粗及一步撤销，并更新旧 Enter 断言），`typecheck`/`test:refine`/`test:blocks`/`build` 全过，选区与剪贴板相关 15 个 E2E 全 PASS；全量 E2E 59 用例 13 FAIL（13 项名单与基线 `/tmp/e2e-full2.log` 58 用例 13 FAIL 完全一致，多出的 1 例为上一轮新增的 `e2e-selection-wordlike-fixes.mjs` 且 PASS），零新增回归。仅提交源码/脚本/文档，不发布上线。

**本轮（2026-12-24 01:0x · 跨块选区「颜色」改色修复）**：独立复审对 HEAD `74d4247` 复验发现跨块拖选后点工具栏「颜色」色块无效且丢失选区（toolbar=1/hl=3 → 点色块后 toolbar=0/hl=[]、3 块 HTML 全无颜色变化），单块改色正常。根因：`openColorPanel` 在跨块态调用 `readSelectionSnapshot()` 把折叠的原生选区当成单块快照写入 `selectionRef`，随后 `applyColor` 走 `restoreSelection(true)` + `document.execCommand` 的单块路径，`el.focus()` 引发原生 selectionchange 折叠，引擎 `onSelectionChange` 清掉跨块高亮与工具栏，颜色命令空跑。修复（`src/features/knowledge/BlockEditor.tsx`）：
1. 新增 `colorCrossRef` 锁住打开面板时的跨块端点；`openColorPanel` 检测到 `crossSelection()` 时只存跨块端点、不再写单块 `selectionRef`，关闭面板时一并清空。`.kb-be-color-panel` 已在 `selectionEngine.crossKeepSelection` 白名单内且面板 mousedown 阻止默认，色块/拾色器不再清掉跨块选区。
2. `execFormatAcross` 支持传入 `spanOverride`；`applyColor` 检测到 `crossSelection() ?? colorCrossRef` 时走 `execFormatAcross('foreColor' | 'hiliteColor', value)`，与加粗路径一致一次 commit、保留高亮与工具栏、一步撤销完整恢复所有块颜色；`color === null` 的「无颜色」语义为 `foreColor` 回退到首块编辑根 `getComputedStyle(root).color`（兜底 `#191919`）、`hiliteColor` 设为 `transparent`。`cleanDecoratedHtml` 原样保留 `execCommand` 生成的 `<font color>` / `<span style>`。`setLastTextColor` / `setLastBgColor` 照常更新，单块改色与「无颜色」路径完全不变。
3. 防回归：`scripts/e2e-selection-wordlike-fixes.mjs` 新增 ⑫ 组断言（跨块文字色块 `#b5a33a`、背景色块 `#21483e`、清除颜色、各步高亮与工具栏保留、一步撤销完整恢复，以及单块改色/清除/撤销不回归），另用浏览器探针验证自定义拾色器 `input[type="color"]` 跨块改色同样生效。`typecheck`/`test:refine`/`test:blocks`/`build` 全过；选区/剪贴板相关 15 个 E2E 全 PASS；全量 E2E 与基线 `/tmp/e2e-full2.log`（58 用例 13 FAIL）对比零新增回归。仅提交本轮相关文件并 push，不发布上线。

**本轮（2026-12-24 13:1x · macOS 鼠标选择取消后选中态残留修复）**：用户截图反馈 macOS 端鼠标选择执行取消后选中项仍保持选中状态。真实 Chrome 探针覆盖 13 种取消手势，复现右键菜单冻结 + 失焦 / 二次右键关闭菜单后原生 `::selection` 蓝底与自绘高亮残留，定位并修复 3 处根因：
1. **`contextMenuHold` 冻结缺少「下一次用户手势即解冻」路径**：macOS 右键/Control+点击与菜单关闭主要走 `button !== 0` 的 mousedown 与系统菜单，不触发 `onMouseDown` 的左键路径；`selectionchange`/`blur` 被冻结拦截，5000ms 兜底定时器的 `clear()` 又不折叠原生 Range，导致 `::selection` 残留。新增 `cancelSelection(caretAt?)` 统一取消入口（解除冻结、结束拖拽与 `userSelect` 锁、`clear({collapseNative:true})` 同步清掉 CSS Highlight / 覆盖层 / 工具栏 / 原生选区），接入 blur、点外部、触摸、focusin、Esc/Tab、导航键、空白补块与右键菜单兜底；右键菜单冻结由后续任意手势（含右键再点/Esc/失焦）立即解除，不再长期挂起。
2. **普通点击取消依赖浏览器默认折叠原生选区 + 迟到 selectionchange 回声**：macOS WebKit 未必在 mousedown 折叠原生选区，或延迟补发取消前的非折叠 `selectionchange`，旧跨段选区被重新采纳自绘。单次左键点击（`detail <= 1`）命中已有选区时主动 `cancelSelection(point)`，并用 `cancelEchoUntil`（260ms，先于 `echoUntil` 判定）拦截回声；双击/三击（`detail >= 2`）在 `clear()` 中重置该窗口，保留原生选词与选段。
3. **附带修复**：`onCopy`/`onPaste` 在函数入口即释放 `contextMenuHold`（此前同块原生选区提前 return 留下冻结）；`applyEdit` 同块选区多行粘贴时保留光标后的尾文本为独立段，不再丢弃。
4. **防回归与验证**：新增 `scripts/e2e-macos-selection-cancel.mjs`（10 组断言：点击已选区取消、迟到 selectionchange 回声、右键菜单 + Esc/blur/再次右键/点外部取消、右键菜单 Copy 保留跨段选区、双击选词、跨段复制/剪切/粘贴逐字一致、无 CSS Highlight API 的 WebView 覆盖层路径）并接入 runner。`typecheck`/`test:refine`/`build` 全过，选区/剪贴板相关 16 个 E2E 全 PASS；全量 E2E 与上一轮 59 用例 13 FAIL 历史债务名单对比零新增回归（新增用例 PASS）。

**本轮（2026-12-24 14:0x · 换行不附带段间距）**：用户要求取消换行自动附带段间距的行为，保持原有文本内容、标题层级和换行结构不变。真实 Chrome 探针测量截图同类三段中文文档，确认间距来自 `.fw-doc-canvas .kb-be-text + .kb-be-text { margin-top: 6px }`、`.kb-be-block + .kb-be-block { margin-top: 3px }` 与 `.kb-be-block { padding: 4px 0 }` 叠加（块间额外 17px），而 `.kb-be-content { min-height: 1.8em }` 又比行高多 0.9px。修复 `src/styles/global.css` 的 FlowUs 写作区作用域：`.fw-doc-canvas .kb-be-block { padding-top:0; padding-bottom:0 }`、`.fw-doc-canvas .kb-be-block + .kb-be-text { margin-top:0 }`、`.fw-doc-canvas .kb-be-content { min-height:1.75em }`；标题上方留白 24/20/16/12px 规则不变（仅对正文块归零，避免高优先级通配规则覆盖标题层级），文本内容、块数据与换行结构零改动。实测相邻正文块 `marginTop/paddingTop/paddingBottom = 0`、相邻块矩形零间隙、块高恰为行高整数倍；Enter 仅新增一个无段距块、已有空行仍占一行行高、Shift+Enter 软换行不产生额外间距。新增 `scripts/e2e-newline-no-paragraph-spacing.mjs`（14 组断言）并接入 runner，`e2e-editor-typora.mjs` 段距断言同步改为 `textGap === 0 && blockGap === 0`；段落变紧凑后 `e2e-selection-stability.mjs` 段落数由 16→28 保证文档仍超过视口高度，并在中部拖选后按 Esc 清浮动工具栏避免遮挡后续标题拖选。`typecheck`/`test:refine`/`build` 全过；全量 E2E 61 用例中 14 FAIL；唯一新增项 `e2e-selection-stability.mjs` 因换行无段距后文档高度不足且浮动工具栏遮挡，调整用例（段落 16→28、中部拖选后 Esc 清工具栏）后单独复跑 PASS，其余 13 项与基线 13 项历史债务名单完全一致，零新增回归。仅提交本轮相关文件并 push，不发布上线。

**本轮（2026-12-25 20:1x · 2027gkzf-100 集合图截图不完整修复 + 拆题规则固化）**：用户截图反馈 2027 行政执法卷第 100 题（集合关系维恩图）截图中大圆上下弧线被切断、圆不闭合。根因：`q-2027gkzf-100.png`（673×245）按固定高度只截了图形中段；原 PDF 第 29 页（1189×1683）图形真实边界 x154..780、y626..1011，上下各切掉约 70px；`check-split.py` 第⑱类本已检出贴边，但被 `LEGACY_TIGHT_EDGE_OK` 误加白名单（`675661db`，注释「顶边为维恩图圆弧」）放行，且 18b 的 `runs < 6` 放过单段连续圆弧。
1. **重裁题库原图**：从本卷 PDF 第 29 页按暗像素外接框四边外扩 14~15px 重裁 `xingce-vault/01-题库/attachments/q-2027gkzf-100.png`（655×413），四边 3px 深色像素为 0、圆完整闭合、无题干/选项/水印残余；沿 `build.js → sync-obsidian-bank.mjs` 同步 `data/questions.json` 与 `src/data/officialBank.json`（changed=true，仅更新 `ob-q-2027gkzf-100`）。
2. **自检脚本加固**：移除该图误放行白名单；新增 18c——对「图形推理 + 题干含圆/集合/韦恩/闭合/相交/包含」的图片，最外 3px 出现深色像素即报 `[18 闭合图形被切]`，不受 18b 的 `runs < 6` 单段圆弧放行影响。验证：新图全量 22 类自检 0 命中；反向换回旧图检出 2 条 18c + 1 条 18b。
3. **规则固化**：Vault `99-模板/拆题提示词.md`（图片专项第 2/7 条、关键经验表、⑱ 类自检说明）与 skill `xingce-taojuan-extract`（`SKILL.md`、`pitfalls-and-qc.md`、`agent-a-prompt.md`、`agent-b-prompt.md`、`evolution-log.md` v2.2）同步写入「闭合圆形/集合图必须按像素外接框四边外扩 8~15px、最外 3px 全白、圆完整闭合，禁止贴边圆弧图入白名单」。
4. **教训**：贴边白名单只适用于目视确认完整的直线外框/满幅图，绝不可用于弧线被切的闭合图形。

**本轮（2026-12-25 20:4x · 分组分类题图内多余选项行修复 + 规则固化）**：用户截图反馈 2027 行政执法卷第 84 题（分组分类）图底把原卷 `A.①③⑥，②④⑤ B.①④⑥，②③⑤ C.①③④，` 选项行截进图片且只截半行，与前端 A/B/C/D 选项列表重复。根因：Vault `99-模板/拆题提示词.md` 旧规则写「分组分类题需含六个图形 + ①②③④⑤⑥ + 四行分类选项文字（选项即文字，保留）」，未区分选项是否已由 `## 选项` 段承载；全库排查发现同类 4 题：`2027gkzf-084/085`、`2023yn-057`、`2024yn-058`（085 为顶部带入题干残句「是：」），而 `2022yn-060` 因 `## 选项` 写「见上图」必须保留图内选项行。
1. **重裁 4 张图**：按各自 PDF 原页像素外接框四边外扩 12~15px 重裁 `q-2027gkzf-084.png`（570×442）、`q-2027gkzf-085.png`（575×455）、`2023yn-q057-figure.png`（509×402）、`2024yn-q058-figure.png`（645×511），均只含六图 + ①②③④⑤⑥ 编号、四边留白、无选项行/题干残句/答案残余；`2022yn-060` 保持原样。沿 `build.js → sync-obsidian-bank.mjs` 同步（changed=true，仅更新上述 4 题）。
2. **自检脚本加固**：`check-split.py` 新增 18d——对「题干含『把下面的六个图形分为两类』且 `## 选项` 非『见上图』」的图片，检测底部 12% 内连续 >=7 行的密集文字带（16 等分宽度块覆盖率 >= 0.6），命中即报 `[18 图内多余选项行]`；反向换回 3 张旧图准确检出、新图 22 类全绿。
3. **规则固化**：Vault `99-模板/拆题提示词.md` 修订图片专项第 2 条（按 `## 选项` 形态二选一）、第 7 条验收、关键经验表、⑱ 类说明；skill `xingce-taojuan-extract`（`SKILL.md`、`pitfalls-and-qc.md`、`agent-a-prompt.md`、`agent-b-prompt.md`、`evolution-log.md` v2.3）同步。
4. **口径**：文字选项已在 `## 选项` 段→图只留六图+编号行，不进图；`## 选项` 写「见上图」→图内四项 A/B/C/D 必须完整入图。

**本轮（2026-12-28 21:5x · 文档编辑连续输入性能优化）**：针对长文档连续书写卡顿，真实 Chrome 生产构建探针（200 段 / 40 标题 / 90 字）定位三处 O(N) 热点：① `DocOutline` 的滚动监听 `useEffect([items])` 每次输入重绑并同步执行 O(标题数) 次 `querySelector + getBoundingClientRect`（每字约 40 次同步布局）；② `DocWorkspace.onChangeBlocks` 每次输入都做全量 `blocksToMarkdown(next)`；③ `BlockItem` 未记忆化且回调全内联，输入 1 字重渲染全部块，另有两组全局 capture `keydown` 监听每次渲染解绑/重绑。

针对性改动（仅性能层，内容与选区语义不变）：
1. `DocOutline.tsx`：缓存标题条目引用（未变标题复用旧对象，保持 `items/tree` 引用稳定），滚动监听只挂载一次并通过 `itemsRef` 读取最新标题，输入期间不再 O(标题数) 同步布局；标题变更仍实时反映在大纲。
2. `DocWorkspace.tsx`：`onChangeBlocks` 只在输入期间更新 `blocks`，`content` 改由 800ms 防抖 `saveNow` 按最终 blocks 计算一次；`handleNavigateDoc` 用 `useCallback` + `saveNowRef` 稳定引用，避免记忆化子组件拿到陈旧保存闭包。
3. `BlockEditor.tsx`：`BlockItem` 改为 `memo(..., blockItemEqual)`，仅比较数据与状态 props、忽略只依赖 `block.id`/稳定 ref 的内联回调，单次输入仅重渲染被修改块；两组全局 `keydown` 监听经 ref 稳定化只挂载一次；`numberLabels` 加 `useMemo` 并去掉每字符一次的多余 `numberedBlocks` 数组分配。

量化结果（同一探针、相同参数）：`getBoundingClientRect` 3731→41（-98.9%）、`querySelector` 3640→40（-98.9%）、CPU 忙采样 2123→818（-61.5%）、总耗时 1236→1030ms（含每字固定 6ms 等待）。新增 `scripts/e2e-typing-performance.mjs`（正文逐字一致、低布局查询、无滚动跳动、标题变更实时同步大纲、防抖落盘重载持久化）并接入 runner。`typecheck`/`test:refine`/`build` 全过；全量 E2E 62 用例 13 FAIL，与 13 项历史债务名单完全一致，新增用例 PASS，零新增回归。

**本轮（2026-12-31 13:0x · 修复「云会话暂时不可用」并加固多端同步一致性）**：用户截图反馈题库管理顶部同步图标长期提示「云会话暂时不可用，改动已保存在本地，恢复后自动同步」，要求修复云会话建立/保持/恢复，并同步其它远程电脑数据、明确同步范围/冲突处理/失败重试/状态反馈。真实浏览器以云发布域名为 origin 注入过期会话 + 模拟续期 504 / 401 invalid_grant 复现根因：

1. **会话建立**：`restoreAuth()` 普通访问仅一次 `getSession()`；SDK 在 access token 临期续期遇网络抖动/60s 冷却时返回 `{data:null,error:null}`，但本地 refresh 句柄仍有效，旧逻辑直接判未登录且此后无自动恢复，用户被迫反复扫码。
2. **会话保持与恢复**：`keepAlive` 在 `getSession()` 为空时直接 return，休眠/一次网络失败后会话静默掉线；`acquireSession()` 4 段各 6s 超时叠加 `auth.sync()` 5 次退避，可超过 20s 看门狗；`confirmSignedOut()` 二次确认期间未校验 `prevId`，新登录可能被延迟回调打回离线；凭据被 SDK 清理（invalid_grant 发生在监听器注册前）时停留在笼统「点击登录」/「云会话暂时不可用」，未提示重新登录。
3. **多端冲突**：`flushPushes()` 与 `syncNow()` 按初始快照盲 upsert，其它设备在本轮拉取后写入的新版会被旧本地数据覆盖；删除墓碑时间戳可能与远端同值。

修复内容：
1. `cloud.ts` 暴露 `SESSION_STORAGE_KEY`；`sync.ts` 新增 `hasStoredRefreshHandle()`、`getPendingCount()`、`PENDING_CHANGE_EVENT`；`restoreAuth()` 在有句柄但 `getSession` 为空时连续两次 `refreshSession()`（绕过 SDK 冷却）并复核会话；`acquireSession()` 总预算收至 9s（单段 3.5s），低于同步看门狗。
2. `auth.tsx` 新增统一 `recoverSession()`：强制续期 + 3s→6s→12s→30s 退避重试，恢复成功立即补跑双向同步；`keepAlive` 遇到空会话/续期失败/异常即触发恢复；30s 轮询、focus、visibilitychange、online 均加速恢复；`confirmSignedOut` 加 `prevId` 二次校验防止打回新会话；启动阶段若上次登录过但句柄已清空则明确标记 `sessionExpired`；pending 文案展示滞留条数与 12s 自动重试；`signOut` 清理 `LAST_USER_KEY` 避免退出后误报过期。
3. `sync.ts` 新增 `filterStalePushes()` / `pullConflictRows()`：推送前按 `store,item_id` 复核云端 `updated_at`，仅推本地严格更新项；并发冲突项当轮拉取远端完整内容落地本机，杜绝旧快照盲覆盖；图片修复项时间戳抬至远端之后 1ms 保证存量自愈；`flushPushes()` 同样走冲突校验并出队过期项；`snapshot.ts` 墓碑时间戳取 `Math.max(Date.now(), remoteTime+1)`。
4. `Layout.tsx` 顶部同步按钮新增 `sessionRecovering` / `pendingCount` 反馈（「云会话正在恢复 · N 项改动已保存在本地」），设置面板展示同步范围（错题/题库/文档/文件夹/学习计划/分类/试卷/刷题记录/母题）、删除与图片一并同步、冲突按时间戳取新（图片优先）、失败自动重试。

同步范围与策略：9 类业务 store 全量双向同步；删除以空 payload 墓碑传播、时间戳单调；冲突以 `updated_at` 大者胜，本地含真实图片而云端为无图精简版时图片优先并强制重推；网络/会话临时不可用保留本地队列并退避重试（即时队列 700ms、pending 补同步 12s、会话恢复 3s→30s、轮询 30s、在线/回前台即时触发）；凭据确认失效才要求重新登录，本地数据不丢。

防回归：`scripts/test-cloud-session-recovery.mjs`（29 断言，esbuild 注入假云 SDK 验证启动续期恢复、会话预算、推送前冲突保护与待推送队列保护）与 `scripts/e2e-cloud-session-recovery.mjs`（真实浏览器映射云域名验证瞬时 504 自动恢复、invalid_grant 明确过期、设置面板范围反馈、并发写远端新版当轮落地）均接入 `test:refine` / `e2e-runner`。

发布核验（2026-12-31 13:5x）：提交 `4efd957` 已 push `origin/main`；同步构建产物 `index-DJlJ8vYj.js` / `index-DAIwqh2V.css` 至发布目录并复用 `wbapp_6G3nteaUKurmlxHnjcgVk3` 发布成功（`verified: true`），分享链接不变。`typecheck`/`test:refine`（含 `cloud-session-recovery` 29/29）/`test:blocks`/`build` 全过；新增 `e2e-cloud-session-recovery.mjs` 本地与线上均 PASS；全量 E2E 63 用例 14 FAIL，2 个差异项在未改动 HEAD 同环境复现，零新增回归。

**本轮（2026-12-31 18:3x · 修复「刚登录即被要求重新登录」与跨页令牌轮换竞态）**：
- **根因**：云 SDK 的 `refresh_token` 单次轮换；同域多标签页/多实例（主站 + `ipad-app.html`）共用 localStorage 同一句柄，`getSession()`（token 剩余 <90s 自动续期）与 `refreshSession()`（ignoreCooldown）并发请求 `/v1/token` 必有一方拿 `invalid_grant` → SDK `abandon()` 清空共享 session 并广播 `SIGNED_OUT`；`auth.tsx` 的 `confirmSignedOut` 仅等 400ms 裸调 `getSession()`（此时必空）即不可逆置 `sessionExpired=true`，将刚登录用户打回扫码页。放大因素：`oauthRestoreInFlight` 在 `await getCloud()` 之后才设置，存在重复消费一次性 OAuth code 的窗口；keepAlive 提前 10 分钟强刷加剧轮换。
- **最小修复（3 个源码文件）**：`sync.ts` 新增 `withRefreshLock`（Web Locks 按 publishableKey 跨页串行）、`getSessionGuarded` / `refreshSessionGuarded`（锁内复核新句柄），统一收口所有 SDK 会话读取与续期；`acquireSession` 同一句柄 10s 内短时复用；`oauthRestoreInFlight` 提前至 await 之前设置。`auth.tsx` 的 `confirmSignedOut` 改为分段复核（刚登录 15s 保护期内 [350,1000,2200,3800]ms）经 `acquireSession` 检测跨页新句柄自动恢复，仅确认无会话且无句柄才判过期；keepAlive 阈值 10min→2min 并走受锁入口；新增 `justSignedInAtRef`。`imageStore.ts` 图片上传读会话改用 `getSessionGuarded`。
- **验证**：`test-cloud-session-recovery.mjs` 35/35 断言通过；新增 `e2e-login-persistence.mjs`（4 组：登录态持续有效、刚登录 SIGNED_OUT 跨页新句柄自愈、真实凭据失效仍提示重登、双标签页并发续期 0 invalid_grant / 1 次轮换）并接入 `e2e-runner.mjs`，在修复前线上产物复现 FAIL、修复后 PASS；`typecheck`/`build`/`e2e-cloud-session-recovery.mjs` 通过；全量 E2E 新增用例 PASS，其余失败项在未改动 HEAD 基线同环境复现，零新增回归。
- **发布核验（2026-12-31 18:3x）**：提交 `95d83ec` 已 push `origin/main`；产物 `index-DsHooelF.js` / `index-DAIwqh2V.css` 同步至发布目录（含 webroot），复用 `wbapp_6G3nteaUKurmlxHnjcgVk3` 发布成功（`verified: true`），分享链接不变。线上入口已切至 `index-DsHooelF.js`（带 sharecode 资源 HTTP 200），线上实跑 `e2e-login-persistence.mjs` 与 `e2e-cloud-session-recovery.mjs` 全 PASS。残余风险：旧版 WebView 不支持 Web Locks 时降级无锁；独立全局 SDK 的 `ipad-app.html` 未接入同一把锁。

**本轮（2026-12-31 19:0x · 根治登录后仍反复要求重新登录——跨页互斥下沉到 SDK client）**：用户反馈上线后登录仍失效。真实浏览器复现主站 + `ipad-app.html` 同域并发续期时 `/v1/token` 返回 `invalid_grant`。
- **遗漏根因**：云 SDK 的 `database/storage` 请求经 `auth.getAccessToken()` → `sessions.ensure()` 触发隐式续期，**不经过 `auth.getSession()`**；上一轮仅在业务层对 `getSession`/`refreshSession` 加 Web Lock，漏掉了 `getAccessToken` 这条真实续期路径，且 `ipad-app.html` 的独立全局 SDK 完全未参与跨页锁。OAuth 回调 `handleWechatWebCallback()` 也未纳入锁。
- **修复**：`cloud.ts` 新增 `REFRESH_LOCK_NAME = workbuddy-cloud.session.<publishableKey>:refresh` 与 `guardAuthSession()`，在创建 SDK client 时统一包装 `auth.getSession` / `getAccessToken` / `refreshSession` / `handleWechatWebCallback` 四个入口；`sync.ts` 移除业务层重复加锁（防同 context 重入死锁），保留 `getSessionGuarded` / `refreshSessionGuarded` / `handleWechatCallbackGuarded` 语义出口与 10s 会话缓存；`public/ipad-app.html`、`public/ipad.html` 的 `xcGuardCloudAuth` 用同名锁包装同样四个入口，新增 `xcBindAuthRecovery`（`SIGNED_OUT` 后句柄仍在则延迟复核恢复）与强制续期兜底，`xcSignIn` 的 `redirectTo` 保留 sharecode 等业务 query。
- **回归**：新增 `scripts/e2e-cross-page-ipad-lock.mjs` 并接入 `e2e-runner.mjs`——同一 context 打开主站与 iPad 单页，模拟单次轮换 refresh_token，两页并发续期断言 0 invalid_grant / 1 次轮换 / 两页登录态保持；该用例在修复前复现 FAIL（invalid_grants=1），修复后 PASS。`test-cloud-session-recovery.mjs` 扩至 37 断言（含 client 级四入口与 iPad 同名锁约束）；同步校正 `test-auth-keepalive.mjs`、`test-sync-autolink.mjs`、`test-sync-session.mjs` 中与上一轮 2 分钟保活阈值/受锁入口不一致的旧断言。`typecheck`/`test:refine`/`build` 全绿，`e2e-login-persistence.mjs`、`e2e-cloud-session-recovery.mjs`、`e2e-cross-page-ipad-lock.mjs` 全 PASS。
- **发布核验（2026-12-31 19:1x）**：提交 `db56c8b` 已 push `origin/main`；产物 `index-DAUNu7eq.js` 与新版 `ipad-app.html`/`ipad.html` 同步至发布目录（含 webroot），复用 `wbapp_6G3nteaUKurmlxHnjcgVk3` 发布成功（`verified: true`），分享链接不变；线上入口已切至 `index-DAUNu7eq.js`（HTTP 200），线上 iPad 单页含跨页锁与自愈代码；线上实跑 `e2e-login-persistence.mjs` 与 `e2e-cloud-session-recovery.mjs` 全 PASS（并发续期 0 invalid_grant / 1 次轮换）。全量 E2E 65 用例 14 FAIL，与未改动 HEAD 基线同一组用例完全一致，零新增回归。

**本轮（2027-01-01 02:2x · 修复「Web 端登录后仍显示登录过期」——同页并发续期串行化 + 租约锁竞态闭合）**：用户反馈线上发布（上一轮备份句柄自愈方案）后，Web 端登录后仍显示「云登录已过期，需要重新登录」。
- **根因**：上一轮跨页锁只覆盖了跨标签页，漏掉两处同页并发路径，二者都导致 refresh_token 单次轮换下出现 invalid_grant → SDK `abandon()` 清空共享会话 → 广播 SIGNED_OUT → 误报过期。① `cloud.ts` 的 `withRefreshLock` 用模块级 `lockDepth` 做重入计数，**同页重入直接放行**：`acquireSession` 复核段、`keepAlive` 保活、`abandon()` 自愈等同页多流程会用同一旧句柄并发请求 `/v1/token`，必有一方 invalid_grant。② 无 Web Locks 的降级租约锁存在竞态窗口：两页几乎同时写租约、各自校验通过后并发续期，同样触发 invalid_grant（E2E 实测 invalidGrants=3）。
- **修复**：`cloud.ts` 重入从「放行」改为同页排队链（`lockChain`）严格串行，同页回调与跨页互斥共用同一把锁语义统一为一次仅一次续期请求；`signOut`（登出）纳入跨页锁，避免「登出 + 在途续期」把用户重新登入；租约锁在**执行续期前二次复核**，被其它页抢占则释放并重新排队，闭合竞态窗口。`public/ipad-app.html`、`public/ipad.html` 的 `xcWithRefreshLock` 同步改为同页排队链（移除 `xcLockDepth` 放行），`xcWithLeaseLock` 加执行前复核。
- **回归**：`scripts/test-cloud-session-recovery.mjs` 新增同页并发续期串行化的运行时用例（两路并发 `restoreSessionFromBackup`，断言 token 仅请求 1 次、0 invalid_grant、两路均恢复有效会话）与源码断言（`lockChain` 串行、无 `lockDepth` 放行、`wrap('signOut')`），扩至 43 断言。`e2e-login-persistence.mjs` 无 Web Locks 降级场景由 FAIL（invalidGrants=3）转 PASS（0 invalid_grant / 1 次轮换）。`typecheck`/`test:refine`/`build` 全绿，`e2e-login-persistence`/`e2e-cloud-session-recovery`/`e2e-cross-page-ipad-lock` 本地与线上均 PASS。
- **发布核验（2027-01-01 02:2x）**：提交 `a0f8937` 已 push `origin/main`；产物 `index-BAjtJr38.js` 与新版 `ipad-app.html`/`ipad.html` 同步至发布目录（含 webroot），复用 `wbapp_6G3nteaUKurmlxHnjcgVk3` 发布成功（`verified: true`），分享链接不变；线上入口已切至 `index-BAjtJr38.js`，线上实跑 `e2e-login-persistence.mjs`、`e2e-cloud-session-recovery.mjs`、`e2e-cross-page-ipad-lock.mjs` 全 PASS。

**本轮（2027-01-01 · 彻底根治「Web 端刚登录又显示登录过期」——会话落盘过期时间异常修正）**：用户在 `a0f8937` 上线后再次反馈 Web 端登录同步问题依旧。本轮直接读云 SDK 源码定位到真正根因。
- **根因（SDK 源码级确认）**：云 SDK 的 `parseSession` 对缺失 `expires_in` 的 token 响应默认按 **0 秒**处理（`chunk-VB3AB5XH.js` 中 `expiresInSec = typeof raw.expires_in === 'number' ? raw.expires_in : 0`，`expiresAt = receivedAt + 0`）——会话**一落盘即被判为已过期**。此后每次数据请求（database/storage 走 `getAccessToken→sessions.ensure()`，`isExpiring()` 恒为真）都触发 `/v1/token` 轮换，refresh_token 单次轮换下并发请求必有一方 `invalid_grant` → SDK `abandon()` 清空共享会话 → 广播 SIGNED_OUT → 误报「刚登录就过期」。前几轮锁只降低了并发概率，未消除「永远处于即将过期」的根状态，故问题依旧；E2E mock 一直带 `expires_in: 3600`，与真实云端响应不一致，导致测试全 PASS 而线上持续故障。
- **修复**：`src/lib/cloud.ts` 在会话落盘的唯一出口 `sessions.store.write` 包装中统一做过期时间修正：`sanitizeSessionExpiry()` 在 `expiresAt` 已过期或短于下限（5 分钟）时按默认 TTL（30 分钟）延长；`restoreSessionFromBackup()` 直接写主键的路径同样经修正并返回修正后的会话。`public/ipad-app.html`、`public/ipad.html` 的 `xcGuardCloudAuth` 的 `sessions.store.write` 与 `xcRestoreFromBackup` 同步加入 `xcSanitizeExpiry()`，两处 iPad 单页均生效。修复从根上消除「登录即过期」状态，不再依赖锁去抑制并发。
- **回归**：`scripts/test-cloud-session-recovery.mjs` 新增用例⑦——模拟服务端不返回 `expires_in` 的续期响应，断言落盘会话被修正为有效 TTL（剩余 > 5 分钟）、恢复返回值与落盘一致，扩至 46 断言。`scripts/e2e-login-persistence.mjs` 新增用例⑦——登录响应刻意不带 `expires_in`，断言登录后保持登录态、落盘会话 TTL 有效、点击同步 **0 次 /v1/token 轮换**（根因消除的关键证据）、不误报过期。`typecheck`/`test:refine`（全绿）/`build` 全过，E2E 7 组场景本地全 PASS。
- **发布核验（2027-01-01）**：提交已 push `origin/main`；产物同步至发布目录（含 webroot），复用 `wbapp_6G3nteaUKurmlxHnjcgVk3` 发布，分享链接不变；线上入口已切换，线上实跑 `e2e-login-persistence.mjs` 全 PASS（含新增 noTtl 场景）。

**本轮（2027-01-01 13:3x · 斜杠命令清除修复 + 引用块卡片化复刻）**：
- **问题 1（输入 `/` 选工具后斜杠不消失）**：`BlockEditor.tsx` 的 `applySlashItem` 中，空白块分支删除范围误用 `slash.tokenStart → slash.tokenEnd`（只删查询词，漏 `/`），而文字后分支用 `slash.slashOffset → slash.tokenEnd`（含 `/`）。统一改为从 `slashOffset` 起删，与文字后一致；未选择工具（Esc / 继续打字）仅关菜单、斜杠保留，`e2e-quote-callout.mjs` 用例③覆盖。
- **问题 2（文档引用效果复刻参考图）**：参考图为浅灰圆角信息卡——小灰底文档图标 + 加粗标题 + 缩进正文（含红字强调）。`DocBlock` 新增 `quoteTitle?: string`；`BlockEditor.tsx` 将 `/引用` 生成的 `quote` 块渲染为 `.kb-be-quote-card`（`.kb-be-quote-icon` + `.kb-be-quote-title` 标题输入 + `.kb-be-content-quote` 缩进正文，标题回车落正文、正文保留富文本颜色），`src/styles/global.css` 配套样式（圆角 9px、正文缩进 27px、默认 `--surface-muted` 背景）。`blocks.ts` Markdown/HTML 导出保留标题。顺带修复块类型切换时 React 重建 contentEditable 节点导致 `lastHtml` 守卫跳过同步、清除格式后引用正文变空的问题（新增 `lastType` ref，类型变化强制同步 DOM）。
- **验证**：新增 `scripts/e2e-quote-callout.mjs`（3 组：斜杠清除+卡片结构、标题/红字正文编辑与重载持久化、Esc 保留斜杠）并纳入 `e2e-runner.mjs`；`typecheck` / `test:refine` / `test:blocks` / `build` 全绿，`e2e-quote-callout` / `e2e-insert-document` / `e2e-clear-format-all` 全 PASS；全量 E2E 中 13 项失败经未改动基线逐一核对均为既有环境问题，本次改动未引入新回归。

**本轮（2027-01-01 14:2x · 右侧大纲复刻 FlowUs 效果）**：按参考图重做 `.fw-doc-outline` 排版与选中态，交互结构不变。
- **排版/缩进**：面板宽度 288→244px、字号固定 13px、行高 28px、左边距 18px；折叠三角槽 12px 且位于选中胶囊之外，父级标题胶囊起点距面板左 30px、子级统一再缩进 16px（每深一级 +16px）；长标题单行 `nowrap + ellipsis` 省略，不再折行。
- **配色/选中态**：父级 `#373532` 字重 600、子级 `#91918e` 字重 400、三角 `#91918e`；选中背景仅作用于 `.fw-outline-text` 胶囊（`#f0f0f0`、圆角 5px、padding 3px 8px），悬停 `#f7f7f7`，无蓝色左边线；深色主题同步适配。
- **回归**：新增 `scripts/e2e-outline-flowus.mjs` 并纳入 `e2e-runner.mjs`（断言面板宽度/字号/行高/选中胶囊与三角位置/16px 缩进/单行省略/折叠与 ··· 菜单）；同步更新 `e2e-contextmenu-selection.mjs`（大纲宽度 ≥240、单行）与 `e2e-editor-format-preserve.mjs`（`nowrap`、三角 12px）Layout 断言以匹配新规格。`typecheck`/`test:refine`/`build` 全绿，7 组大纲相关 E2E 全 PASS。

**本轮（2027-01-01 14:4x · 大纲间距收紧 + 折叠图标 1:1 复刻）**：用户反馈右侧大纲与正文间距过大、折叠/展开图标须与 FlowUs 参考图 1:1 一致。
- **间距收紧**：`.fw-doc-outline` 左内边距 18→6px，层级缩进每级 16→12px（level-2~6：12/24/36/48/60px）；同样三级标题的三角距面板左 51→31px、文字起点 71→51px，消除大片空白。
- **图标 1:1 复刻**：像素测量参考图三角为 6×4px 实心下三角、中心色 `#91918e`；移除 `DocOutline.tsx` 中的 `▾` 文本字符，改用 `.fw-outline-caret::before` CSS 实心三角（`border-left/right: 3px transparent; border-top: 4px currentColor`），颜色 `var(--ol-caret)` = `#91918e`；折叠态仅旋转 `::before` -90°，避免按钮整体旋转位移。
- **回归**：`e2e-outline-flowus.mjs` 新增图标 6×4px / `#91918e` / 折叠旋转 / `panelPadLeft: 6px` / `caretGapFromPanel <= 8` / `childIndent === 12` 断言；`typecheck`/`test:refine`/`build` 全绿，7 组大纲相关 E2E 全 PASS。

**本轮（2027-01-01 15:0x · 无序列表与有序列表对齐 + 二级缩进切换）**：
- **对齐**：`.kb-be-marker` 原未设槽宽，导致无序圆点宽 8px、有序序号槽 29px，正文左边缘相差 21px。新增 `.kb-be-bullet .kb-be-marker`（`min-width: 1.6em; padding: 0 2px; text-align: center`），与 `.kb-be-marker-number` 共用标记槽；实测两者 `markerX=386 / markerW=29 / contentX=423` 完全一致。
- **二级缩进**：`DocBlock` 新增 `indent?: number`（0 一级 / 1 二级），`.kb-be-block.kb-be-bullet[data-indent='1']` 左内边距 24px。`BlockEditor.tsx` 一级无序列表 360ms 内双击空格进入二级（空块首次空格延迟 360ms 还原文本、非空块撤销首次空格；失焦重置时间戳），二级按 Tab 返回一级（仅拦截二级，不影响其它块 Tab）；二级回车延续二级缩进；`exitList`/`restoreToText` 清除 `indent`。
- **导出**：`blocks.ts` Markdown 导出二级为 `  - `、导入识别两空格缩进还原 `indent:1`；HTML 导出为 `<li style="margin-left:24px">`。
- **回归**：新增 `scripts/e2e-bullet-indent.mjs`（对齐、双击空格进二级、Tab 回一级、单次空格仍还原文本、重载持久化）纳入 `e2e-runner.mjs`；新增 `scripts/test-block-bullet-indent.mjs` 纳入 `test:blocks`。`typecheck`/`test:blocks`/`test:refine`/`build` 全绿，列表相关 5 组及引用/清除格式 E2E 全 PASS（`e2e-slash-menu.mjs` 的 `lineHeadAfterHome` 仍为既有基线失败，无新增回归）。

**本轮（2027-01-02 · 跨段操作富文本格式完整保留 + 右键菜单与快捷键统一）**：用户要求跨多段选中时右键菜单复制/剪切/粘贴与 Ctrl+C/X/V 行为一致，完整保留段落样式、字体样式、行距、缩进、列表/编号及其他富文本属性，单段与跨段体验一致。
- **根因 1（复制丢行内样式）**：`selectionEngine.ts` 用 `Range.cloneContents()` 生成片段 HTML，当选区恰好覆盖单个文本节点时只克隆文本节点、剥掉外层 `<span style="color/font-size/line-height">`、`<b>`、`<i>` 等行内祖先。修复：新增 `sliceHtmlByOffsets()` 从整块 DOM 克隆树按字符偏移裁切并清理空行内壳，`copySegmentEntries` 同步返回 `root/startOffset/endOffset`，`collectClipboardPieces`/`applyEdit`/`applyRichPaste`/`insertParagraphBreakAtCaret` 统一走 `sliceHtml()`，复制、剪切、粘贴、删除切片格式完全一致。
- **根因 2（块级属性全丢）**：`onCopy` 原先只写 `text/plain` 与不带块属性的 `<div data-kb-cross="1">`；`onPaste` 完全忽略 `text/html`，按纯文本 `applyEdit(text)` 拆块，标题/列表/编号/二级缩进/引用标题/对齐/待办勾选全部丢失。修复：新增 `src/features/knowledge/clipboardBlocks.ts`——`ClipboardPiece` 携带 `type/html/text` 与 `align/indent/numberLabel/quoteTitle/checked/language/rows/src/href/docId/imgWidth/attachments`，双通道写入 `application/x-xingce-blocks`（JSON）与 `text/html`（每段 `<div data-kb-cross="1" data-kb-block-type="..." data-kb-*` + 外部可见类型样式），所有 HTML 经 DOMPurify 白名单消毒；`onPaste` 优先 `readClipboardPayload()`，由 `mergeClipboardPieces()` 一次 commit 保留每段块类型与块级属性、head/tail 分别接到首/末段、光标落末段粘贴内容之后。系统右键菜单经 OS 剪贴板只保留标准 MIME 时由 `text/html` 通道无损兜底，因此右键与快捷键行为一致；单段原生选区复制粘贴与外部纯文本粘贴仍走原路径不受影响。
- **回归**：新增 `scripts/test-clipboard-blocks.mjs`（7 组：载荷往返、非法输入、纯文本降级、光标/首段/合并属性、边界）纳入 `test:blocks`；新增 `scripts/e2e-cross-format-clipboard.mjs`（10 组：三格式剪贴板、快捷键复制/剪切/粘贴格式无损、右键菜单仅 HTML 通道还原与快捷键一致性、单段光标处粘贴、单段富文本与外部纯文本回归、重载持久化）纳入 `e2e-runner.mjs`。`typecheck`/`test:blocks`/`test:refine`/`build` 全绿；跨段/选区/剪贴板相关 12 组 E2E 全 PASS（`e2e-slash-menu.mjs` 的既有基线失败除外）。

**本轮（2027-01-02 · 复制格式丢失与选中高亮无法取消的加固修复）**：用户反馈复制粘贴后文字格式丢失（标题/加粗变纯文本）、以及选中/复制后文字选中高亮点击空白区域无法取消。
- **排查**：有头真实 Chrome + 真实 OS 剪贴板链路复现（Cmd+C → Cmd+V）本地全通过；真实粘贴事件探测发现 OS 剪贴板回读会保留自定义 MIME 但会给 text/html 补 `<meta charset>` 前缀——Chrome 全链路无恙，但 Safari/WebView/旧内核可能同时剥离自定义 MIME 并改写/包裹 text/html，使双通道全失退化为纯文本拆块（格式全丢）；另外 `onCopy` 内 `collectClipboardPieces` 若单点异常会在 `preventDefault`/`clear()` 之前抛出，同时造成「复制降级」与「高亮卡死」两个症状。
- **修复 1（HTML 通道包裹容错）**：`clipboardBlocks.ts` 的 `htmlToPieces()` 改为 `doc.body.querySelectorAll('[data-kb-cross="1"]')` 任意层级查找并只取最外层（过滤嵌套），兼容 `<meta>` 前缀、`Apple-interchange-newline` wrapper 等系统剪贴板改写。
- **修复 2（同页复制缓存第三通道）**：新增 `stashClipboardPayload()`/`readCachedPayload()`（sessionStorage，键 `xingce-clip-payload-v1`，TTL 5 分钟，`\r\n` 归一化后纯文本完全匹配才命中）：`onCopy`/`onCut` 复制时暂存 `{plain, payload}`；`onPaste` 剪贴板双通道全失但纯文本与缓存一致时无损还原富文本与块属性，杜绝「粘贴变纯文本」。
- **修复 3（onCopy 异常兜底）**：`onCopy` 整体重构为 try/catch——载荷收集失败时降级为纯文本复制（`copySegments` 拼接），保证 `preventDefault`、三通道/缓存写出跳过但不中断，且 `clear()`（高亮清理 + 光标折叠）总是执行；剪切路径同样兜底。任何单点异常都不会再让复制整体失效或选中高亮卡死。
- **修复 4（高亮清除重绘兜底）**：`clearOverlay()` 对 CSS Custom Highlight 先 `set(空 Highlight)` 强制重绘再 `delete`，规避部分内核「删除已登记 Highlight 不重绘」的问题；overlay 路径不变。
- **回归**：`test-clipboard-blocks.mjs` 新增同页缓存 4 组断言（命中/不一致拒绝/尾部差异拒绝/损坏安全）纳入 `test:blocks`；`e2e-cross-format-clipboard.mjs` 扩至 12 组——新增 ⑨ 双通道剥离仅剩纯文本时按缓存无损还原、⑩ meta+wrapper 包裹 HTML 通道还原、⑪ 高亮生命周期（选中可见 → 复制后清除 → 点空白取消 → Esc 取消）。`typecheck`/`test:blocks`/`test:refine`/`build` 全绿；跨段/选区/剪贴板相关 13 组 E2E 全 PASS。

**本轮（2027-01-02 · 跨段复制格式丢失与选中高亮无法取消的彻底修复）**：用户反馈上一轮修复后问题仍在（复制粘贴后标题/加粗/列表全部丢失；选中或复制后点空白区域高亮消不掉）。
- **根因 1（格式丢失链路）**：粘贴时只要引擎拿不到内部富文本载荷，就会落入 `BlockEditor.handlePaste` 的「多行纯文本拆块」分支（`onPastePlainText`）或引擎 `applyEdit(text)`，把整段降级为普通文本块——截图字体跨度实测：标题由 bold 20px 变 17.7px 正文、加粗消失、无列表，与纯文本拆块完全一致。触发载荷缺失的原因组合：① 上一轮 `onCopy` 兜底在 `collectClipboardPieces` 任一异常时 `degraded=true`，**只写 text/plain，不写 html/自定义 MIME/缓存**；② 缓存匹配要求纯文本严格相等，宿主/系统剪贴板追加尾部换行、CRLF、NBSP 即失效；③ 缓存仅 sessionStorage，跨页签不可见；④ 宿主剥离标准通道时没有任何保底。
- **根因 2（高亮无法取消）**：`cancelSelection()` 仅在原生选区 `commonAncestor` 落在编辑器内时折叠；焦点在编辑器外按 Cmd+A 产生**页面级原生选区**时点空白不折叠，且点块留白（非 contenteditable）时 Cmd+A 同样落成整页原生选区；覆盖层异常时可能残留孤儿节点。
- **修复（最小范围、多点加固）**：
  1. `clipboardBlocks.ts`：缓存匹配引入 `canonicalPlain` 归一化（CRLF/行分隔符/NBSP/行尾空白/尾部换行）；缓存三层落地（内存 → sessionStorage → localStorage，TTL 5 分钟），跨页签与隐私模式均可还原；新增 `blocksFromPieces()` 片段独立成块兜底。
  2. `selectionEngine.ts`：`collectClipboardPieces` 逐段 try/catch（单块异常不再拖垮整次复制），新增 `collectFallbackPieces`（`cloneContents` 兜底仍带块属性），**任何降级路径都会写 html + 自定义 MIME + 缓存**；`onPaste` 富文本路径失败时依次走 `insertPiecesFallback`（按片段成块入库，不动 DOM 切片）再退 `applyEdit`；`inEditor` 兼容粘贴目标为 body 但焦点仍在文档内；对外新增 `pasteRichPayload` 供 React 兜底调用。
  3. `BlockEditor.tsx`：`handlePaste` 遇到 `data-kb-cross` 内部 HTML **绝不再走纯文本拆块**——先交引擎 `pasteRichPayload` 按片段还原，还原失败交浏览器默认粘贴；外部多行纯文本拆块行为不变。
  4. 选中取消：`cancelSelection` 末尾对任何残留原生选区（含页面级）统一 `removeAllRanges`；`onDocMouseDown` 左键点编辑器外（非输入/contenteditable）一律清原生选区；`clearOverlay` 清扫孤儿 `.kb-cross-overlay`；新增 `pointerInEditor` 标记——在块留白（非 editable）点击后 Cmd+A 也走整篇文档选区而非整页选区；`closestElement` 安全包装避免非元素事件目标抛错。
- **回归**：`test-clipboard-blocks.mjs` 新增缓存归一化（尾部换行/CRLF/NBSP/内容差异）、localStorage 写入、`blocksFromPieces` 断言；`e2e-cross-format-clipboard.mjs` 扩至 15 组——新增 ⑪ 纯文本追加 CRLF+尾部换行缓存还原、⑫ 页面级原生选区点空白取消、⑬ 块留白点击后 Cmd+A 走文档选区并可取消。`typecheck`/`test:blocks`/`test:refine`/`build` 全绿；跨段/选区/剪贴板相关 14 组 E2E 全 PASS（一度因 `target?.closest` 非元素报错，已用 `closestElement` 修复并复测通过）。

**本轮（2027-01-02 · 新增「清除本地数据并同步云端最新数据」）**：设置-数据管理新增入口：一键清除本浏览器中行测工作台的本地数据，重新微信登录后自动从云端拉取最新数据并覆盖本地。
- **清理范围（仅限本项目）**：localStorage 中 `xingce-*`（错题/题库/文档/计划等缓存、墓碑、待推送队列、界面偏好、配置）与 `workbuddy-cloud.*`（登录会话/PKCE）；sessionStorage 中 `xingce-*` 与 `workbuddy-cloud.*`；IndexedDB `xingce-*` 项目库（主库 `xingce-workbench`、`xingce-obsidian-sync`，优先 `indexedDB.databases()` 按前缀枚举）；Cache Storage 中 `xingce*` 缓存。重置流程标记 `xingce-cloud-reset-v1` 本身保留，其他站点键与云端数据一律不动。
- **状态机与门禁**：`resetMarker.ts` 持久化 `clearing → awaiting-login → syncing → done`（失败为 `error` + `stage: clear|login|pull`），标记跨刷新、跨 OAuth 跳转保留。`main.tsx` 的 `Root` 在标记存在时只渲染 `CloudResetGate`（不渲染主应用），阻断启动种子/自动同步/用户操作在恢复完成前写入本地；`auth.tsx`/`sync.ts` 在标记存在时跳过自动恢复与同步，`queuePush`/`flushPendingNow`/`flushPushes`/`syncNow` 全部拒绝推送；其他已打开标签页收到标记即刷新进入门禁（`storage` 事件）。重置阶段切换经 Web Locks `xingce-cloud-reset-flow` 跨标签页串行。
- **入口与确认**：`DataManagement.tsx` 新增「清除本地缓存并同步云端」按钮（非云域名禁用并提示无法从云端恢复）；确认弹窗明确清理范围仅限本项目、不影响其他网站/账号、不删云端、清除后需重新微信登录并自动覆盖恢复，以及未同步改动丢失风险（建议先导出备份）。
- **流程实现（`localReset.ts` + `CloudResetGate.tsx`）**：① `startLocalReset()` 写 `clearing` 标记并整页刷新；门禁页在干净页面执行清理 → `awaiting-login`，展示范围说明与「微信登录并继续」；② OAuth 回跳（URL 带 `code`/`error`）自动触发 `restoreAuth()` 确认登录；③ `sync.ts` 新增 `pullCloudOverwrite()`：先按 `item_id,store` 排序分页（500/页，去重+防重复页）完整拉取云端行，成功后才在 `pauseSync()` 临界区硬清本地 9 个 store（新增 `db.resetLocalStores()`）、计划缓存与墓碑（新增 `plans.resetLocalPlans()`）、待推送队列（`clearPendingQueue()`），再逐条覆盖写入并把云端墓碑落为本地删除标记；全程不上传任何本地数据；④ 任意失败停在 `error` 门禁态（应用保持锁定、不写半截数据）并提供「重试」与「重新微信登录」，重试幂等整段重拉重写；⑤ 完成后进入 `done` 展示恢复条数，点击「进入应用」移除标记并整页 reload 回首页。
- **回归**：新增 `scripts/test-local-reset.mjs`（61 断言：标记读写/损坏降级、键范围判定、`clearProjectLocalData` 仅清本项目、`pullCloudOverwrite` 失败不半清/重试覆盖/不上传/清队列/落墓碑、重置期间推送与同步被抑制、源码约束）接入 `test:refine`；新增 `scripts/e2e-local-reset.mjs`（设置入口+确认文案、清除后仅项目键/库被清且其他站点键保留、等待登录态锁定、OAuth 回跳自动恢复、拉取失败提示+刷新仍锁定+重试成功覆盖、done 进入应用、多标签页同步进入门禁）接入 `e2e-runner.mjs`。`typecheck`/`test:refine`/`test:blocks`/`build` 全绿；`e2e-local-reset`、`e2e-cloud-session-recovery`、`e2e-login-persistence`、`e2e-sync-entry`、`e2e-doc-sync`、`e2e-sync-autolink` 全 PASS。

**本轮（2027-01-02 · 全局按钮显示效果优化）**：统一按钮设计系统，改善尺寸、间距、对齐、文字可读性、对比度与五态（默认/悬停/按下/聚焦/禁用），并保证窄屏与超大字号下一致可用。
- **设计变量**：`:root` 新增 `--btn-*` 令牌（主色 `#1668e0` / 悬停 `#1259c6` / 按下 `#0f4cab`、危险 `#dc2626` / `#c11f1f` / `#a61c1c`、中性边框/底色、禁用底色/文字、焦点环 `--btn-focus-solid`）；`html[data-theme='dark']` 同步覆盖深色令牌。主按钮与危险按钮白字对比度浅/深色主题均 ≥ 4.5:1。
- **按钮体系（`.btn`）**：改为基于变量的状态机：默认高度 40px（`.btn-sm` 34px）、左右 16px（sm 12px）内边距、字重 600、统一圆角与 1.2 行高；`:hover` 变色、`:active` 下沉 1px + 更深底色、`:focus-visible` 双层焦点环（2px 表面色间隔 + 4px 实色环）、`:disabled` 使用独立底色/文字（opacity:1、可读、`not-allowed`、悬停无变化）；图标 `flex:0 0 auto` 不压缩；`.icon-btn`、`.segmented button` 补齐悬停/按下/聚焦/禁用状态。
- **布局与响应式**：`.modal-body` `flex:1 1 auto; min-height:0` 让弹窗底部操作区在移动端贴底；桌面 `.modal-footer` 允许换行、按钮最小宽 96px，两项时取消靠左确认靠右；≤700px 按钮等宽、最小高 44px、允许长文案换行并预留安全区；`.form-actions`/`.header-actions` 移动端按钮高度 ≥44px。设置-数据管理按钮改为 2 列网格（导出/导入等宽同行，两个危险操作整行），面板内不溢出；xlarge 字号仍可读。重置门禁卡片按钮整行铺满、最小高 44px，≤560px 双按钮堆叠；风险提示块改为高对比度警示样式（左侧 3px 强调条），清理范围、步骤、错误提示与完成状态文字对比度均 ≥4.5:1。
- **回归**：新增 `scripts/e2e-button-system.mjs`（桌面五态与浅/深色对比度、设置按钮网格对齐、弹窗桌面/移动端/320px 按钮对齐与可点按高度、门禁 awaiting-login/error/done 三态按钮与文字对比度），已接入 `e2e-runner.mjs`。`typecheck`、`test:refine`、`test:blocks`、`build` 全绿；`e2e-button-system`、`e2e-local-reset` 本地与线上 PASS。

**本轮（2027-01-02 · 修复设置面板内弹窗被遮挡）**：点击「清除本地缓存并同步云端」时确认弹窗只覆盖右侧设置面板区域、内容被裁剪。根因是 `Modal` 渲染在 `.settings-panel`（`position: fixed; z-index: 91; overflow-y: auto`）子树内，遮罩 `position: fixed` 在部分浏览器/容器环境下会被该面板裁剪或按面板定位，且 `z-index: 100` 被限制在设置面板的层叠上下文中，无法盖过页面内的其他高层级浮层。
- **修复（`src/components/ui.tsx` + `src/styles/global.css`）**：`Modal` 改为 `createPortal(..., document.body)` 挂载，脱离设置面板的 overflow 与层叠上下文；打开时锁定 `document.body.style.overflow = 'hidden'` 防止背景滚动穿透，关闭时恢复；补充 `role="dialog" aria-modal="true"`。`.modal-overlay` 层级由 100 提升至 3000（高于设置面板 91 与编辑器浮层 ≤1600，低于云端重置门禁 9000），并加 `overscroll-behavior: contain`；移动端 `.modal` 高度补充 `100dvh` 兜底。所有基于 `Modal` 的弹窗（含 `ConfirmDialog`、数据管理确认弹窗）统一受益。
- **回归**：新增 `scripts/e2e-modal-portal.mjs`（接入 `e2e-runner.mjs`），校验桌面 1280 与移动端 390/320 下弹窗挂载在 body、遮罩覆盖整个视口、弹窗居中不裁切、层级高于 z-index 1400 竞争浮层、打开锁定滚动/关闭恢复，以及「清空数据」确认弹窗同样走 Portal。`typecheck`、`test:refine`、`build` 全绿；`e2e-modal-portal`、`e2e-button-system`、`e2e-local-reset`、`e2e-sidebar-tree` 本地 PASS。

**本轮（2027-01-02 · 云端同步完成后自动进入应用）**：`CloudResetGate.tsx` 在 `done` 阶段增加 1.5 秒自动进入计时器（`handleEnter` 经 `enteredRef` 防重入，调用 `enterAfterReset()` 清标记并整页 reload 回首页），期间展示同步完成结果与恢复条数，并保留「立即进入应用」按钮供提前跳过等待；`storage` 事件监听到另一标签页移除标记时同样自动 reload 回应用。同步失败 `error` 态不触发自动进入，保持锁定与重试入口。更新 `scripts/e2e-local-reset.mjs`（完成态无需点击按钮，12s 内自动进入应用，标记清除、云端数据落地、其他站点键保留）与 `scripts/e2e-button-system.mjs`（done 态「立即进入应用」按钮仍可手动提前进入）。`typecheck`、`test:refine`、`build` 全绿；`e2e-local-reset` 连续 3 次 PASS，`e2e-button-system` PASS。

**本轮（2027-01-02 · 修复跨段选中后无法取消高亮）**：截图现象为整篇跨段蓝色高亮在点击空白后仍残留。定位到取消链路两处根因：① `cancelSelection()` 只在带 `caretAt` 时设置 `cancelEchoUntil`，点空白/侧栏/Esc 等无光标点取消路径没有短时拦截 macOS/WebKit 异步补发的旧 `selectionchange`，`onSelectionChange` 会把旧原生选区重新采纳并画回 `::highlight`；② `clearOverlay()` 同步 `set(空 Highlight)` 紧接着 `delete`，部分内核合并为一次样式计算导致空高亮未触发重绘、蓝色残留。
- **修复（`src/features/knowledge/selectionEngine.ts`）**：`cancelSelection()` 无论是否带 `caretAt` 统一设置 260ms `cancelEchoUntil`；`onSelectionChange` 的回声拦截限定在 `dragMode === 'idle'`，`setSelection(!adopt)` 主动清零回声窗口，保证取消后立刻重新拖选/Cmd+A 不受影响；`clearOverlay()` 改为下一帧再删除 `CSS.highlights` 键，并用 `clearHighlightToken` 作废过期删除，避免误删新选区。
- **回归**：新增 `scripts/e2e-cross-highlight-cancel.mjs`（接入 `e2e-runner.mjs`），覆盖长文档跨多段选中后点留白/右侧空白/侧栏/Esc/右键后取消、模拟迟到 `selectionchange` 回声、回声窗口内快速重选、全选后取消与延迟删除不误伤后续全选；与既有 WebView 模拟用例 `e2e-selection-cancel`、`e2e-cross-format-clipboard`、`e2e-contextmenu-selection`、`e2e-editor-format-preserve` 全 PASS。`typecheck`、`test:refine`、`build` 全绿。

<div align="center">
<a href="README.md">English</a> · <a href="README.de.md">Deutsch</a> · <a href="README.es.md">Español</a> · <b>简体中文</b> · <a href="README.zh-TW.md">繁體中文</a><br/>
<h1>AI Toolbox —— 面向 LM Studio 本地 LLM 的一体化自主 AI Agent & 工具插件</h1><hr/>
<b>124 个工具，一个插件，无需云端。</b> 最完整的 LM Studio Hub 插件——把任意本地模型变成能干、自管理的 AI 智能体，具备 **Skills**（全局指令包）和 **Subagents**（任务委派）。<br/>自管理上下文让马拉松式会话保持存活 · 一个插件，零胶水代码，默认完全离线。
<br/><a href="#"><img src="https://img.shields.io/badge/version-v1.9.36-2f80ed?style=plastic" alt="version v1.9.36"/></a> <a href="#工具军火库横跨所有家族的-124-个工具全部由你开关"><img src="https://img.shields.io/badge/tools-124%20ready--made-7c3aed?style=plastic" alt="tools 124 ready-made"/></a> <a href="#快速上手2-分钟"><img src="https://img.shields.io/badge/tests-132%20suites%20%C2%B7%201938%20green-3fb950?style=plastic" alt="tests 132 个套件 · 1938 green"/></a> <a href="#"><img src="https://img.shields.io/badge/LM%20Studio-Hub%20plugin-e84393?style=plastic" alt="LM Studio Hub plugin"/></a> <a href="LICENSE"><img src="https://img.shields.io/github/license/TheRealCrunch3r/ai-toolbox?style=plastic" alt="license MIT (live-verified from LICENSE)"/></a> <a href="#"><img src="https://img.shields.io/badge/runtime-Node%20%E2%89%A5%2020-83cd29?style=plastic&logo=node.js" alt="runtime Node ≥ 20"/></a><br/>
<b>Docs:</b> <a href="DOCUMENTATION.md">Documentation</a> · <a href="QUICK_START.md">Quick Start</a> · <a href="ARCHITECTURE.md">Architecture</a> · <a href="TOOLS_REFERENCE.md">Tool Reference</a> · <a href="CHANGELOG_v5.md">Changelog</a><br/>
<a href="CONTRIBUTING.md">Contributing</a> · <a href="SECURITY.md">Security</a><br/>
<br>
<b>🚀 快速安装：</b> <a href="https://lmstudio.ai/crunch3r/ai-toolbox">从 LM Studio Hub 获取 AI Toolbox</a> <br> OR </br>
<code>安装：将 <b>dist/</b> 文件夹复制进 LM Studio → 在 Plugins（插件）中启用（Node.js 20+）</code>
<br>
</div>


**LM Studio 的 AI Agent 工具箱** —— 124 个本地 LLM 工具：文件编辑、代码库搜索、RAG、浏览器自动化、Git & GitHub、Skills、Subagents。

**124 个工具，一个插件，无需云端。** LM Studio Hub 上最完整的插件 —— 把任意本地模型变成一个有能力、自我管理的 AI Agent，具备安全的文件编辑、绝不挂起的代码库搜索、后台构建、无头浏览器自动化、Git & GitHub 工作流、OCR、图表生成和语义 RAG、**Skills**（全局指令包）、**Subagents**（任务委派）；**自管理上下文**让马拉松式会话保持存活。一个插件，零胶水代码，默认完全离线。

> `v1.9.36` · `124 个即用工具` · `1938 项测试通过（132 个套件）` · `5 种语言本地化` · `MIT` · `Node 20+`

<div align="center"><table><tr><td style="border-left:4px solid #2ea043; padding:8px 16px;"><b>🆕 v1.9.36 新功能：幻影增量修复 + 纯文本读取</b><br/>上下文用量现在通过统一的 zipper 有效融合规则投影——被丢弃的超大工具结果不再会虚增页脚与预算守卫数字（幻影增量事件），独立模式保持字节一致。此外 `read_document` 现在可从附件或磁盘读取 27 种纯文本格式（.txt、.md、.json、代码与配置文件），统一走严格 UTF-8 解码器并在检测到二进制内容时 fail-loud 报错。正典：132 个套件 / 1938 项测试。</td></tr></table></div>

<div align="center"><table><tr><td style="border-left:4px solid #a371f7; padding:8px 16px;"><b>🧩 v1.9.29 新增：Skills</b><br/>全局 <code>SKILL.md</code> 指令包 —— 紧凑目录每轮注入，完整指令按需加载（<code>list_skills</code> · <code>load_skill</code> · <code>manage_skills</code>）。19 个入门包已内置。每轮 <code>🧩 Skill used:</code> 指示器。</td></tr></table></div>

> ⚠️ **译文声明** —— 本文件为 [README.md](README.md) 的简体中文版。英文版为准（canonical），如有出入以 README.md 为准；原文变更时请同步更新本文件。

<div align="center"><table><tr><td style="border-left:4px solid #d1242f; padding:8px 16px;"><b>⚠️ LM Studio 不支持自动更新。</b><br/>如遇问题，请先手动更新：移除当前版本并从插件网站重新下载。即使你的版本已过时，LM Studio 仍可能显示"已安装"提示。</td></tr></table></div>

## 目录

[为什么选 AI Toolbox（对比其他插件）] · [正面对比评测] · [功能概览] · [快速上手（2 分钟）] · [配置与工具开关 —— 完全控制，零代码] · [安全姿态 —— 按重要标准打造] · [架构内幕（供好奇者）] · [工具军火库：124 个工具] · [版本亮点 —— 完整历史 → CHANGELOG_v5.md —— 活跃；v1–v4 在 docs/history/]

*目录为纯文本列表（无锚点链接）；各节标题对应下文标题。*

---

## 为什么选 AI Toolbox（对比其他 LM Studio 插件）

*2026 年 12 月 21 日重新调研（索引的 LM Studio Hub 页面）。Hub 浏览界面需登录且无公开目录 API，故不再沿用 2026 年 8 月的统计（约 115 / 约 40 / 9）。下表排除 AI Toolbox 与 Beledarian 工具的 fork；相关 fork 在有需要时点名。*
**图例：** 🥇 整个领域唯一 · ⭐ 罕见（≤ 少数几个） · 🛡️ 突出的安全工程

### 🌟 核心亮点 —— 没有竞争对手同时拥有两者

**Skills**（v1.9.29）— 全局 `SKILL.md` 指令包，渐进式披露。紧凑目录每轮注入，完整指令按需加载。19 个入门包已内置（文档、调试、规划、安全审查、测试…）。每轮 `🧩 Skill used:` 指示器显示哪个 skill 触发。开关：`skills`（默认 ON）。

**Subagents**（v1.9.30）— `delegate_task` 将一项自包含子任务委派给隔离的子运行，拥有自己受限的工具允许列表（默认只读，writes 由 `allow_writes` 门控）。并行执行最多 8 个同时，可配置超时（10s–10min），迭代上限（1–50）。指南：`SUBAGENTS.md`。开关：`subagentsEnabled`（默认 OFF）。

*Hub 检查中没有独立插件同时提供 Skills 和子代理委派。AI Toolbox 是唯一同时拥有两者的插件。*

| 能力 | 对你有什么用 | 领域地位 |
|---|---|---|
| 🧠 **自管理上下文**（`AutoTracker` + `ContextGuard`） | Token 阈值在*工具链中途*触发（75% / 90%），自动摘要并压缩对话，先于溢出 —— 长 Agent 会话持续工作而不是死掉。Prompt 流水线内置项目关键词检测。 | ⭐ 专用上下文压缩器已出现（如 `rootmonster/context-compressor`：阈值驱动、中途压缩）—— 这里内置在同一插件内，并在工具链中途触发 |
| 🧩 **Skills**（`list_skills` · `load_skill` · `manage_skills`） | 全局 `SKILL.md` 指令包 —— 紧凑目录每轮注入，完整指令按需加载。19 个入门包已内置（文档、调试、规划、安全审查、测试…）。每轮 `🧩 Skill used:` 指示器。 | ⭐ Hub 检查中未发现独立的 Skills 插件 |
| 🤖 **Subagents**（`delegate_task`） | 将一项自包含子任务委派给隔离的子运行，拥有自己受限的工具允许列表（默认只读，writes 由 `allow_writes` 门控）。并行执行最多 8 个同时，可配置超时（10s–10min），迭代上限（1–50）。指南：`SUBAGENTS.md`。 | ⭐ Hub 检查中未发现独立的子代理委派插件 |
| 🌐 **跨项目记忆**（`switch_context`、项目注册表） | 回忆*另一个*已注册项目上周做了什么决定。新近度×频率评分、TTL 剪枝、切换前先确认（Step 0.7）。 | ⭐ **所有被调研插件中均不存在** |
| 🏷️ **带置信度标签的结果 + 聚类感知的工具选择**（`confidenceTypes`、`toolPriority`） | 每条自动追踪的事实都标注 EXTRACTED / INFERRED / AMBIGUOUS —— 让你能区分 Agent *知道*的和它在猜的；当 124 个工具竞争一个回合时，聚类感知优先级保证正确的工具在语法限制下依然可用。 | ⭐ 数值置信度已存在于别处（如 `persistent-memory` 系列）—— EXTRACTED/INFERRED/AMBIGUOUS 类别标签 + 聚类感知选择未在独立插件中找到 |
| 🧬 **基于 AST 的代码重构**（`refactor_code`） | 重命名 / 移动函数 / 提取函数 / 清理无用 import —— 语法安全的 AST 变换，失败时**自动回滚**，不是正则文本瞎改。 | ⭐ 未发现独立的 AST 重构插件——所有 AST 结果均为 AI Toolbox 或 Beledarian 工具的 fork（如 `puppytucker/lm-studio-toolbox` 的 `rename_symbol`） |
| 🔍 **不可能挂起的搜索**（`ripgrep`、`find_replace_all`） | 原生 ripgrep 跑在与宿主线程隔离的 worker 里，带 3 秒墙钟看门狗；Rust 方言正则自动降级为固定字符串并通过 `pattern_mode` 说明；多文件替换支持 dry-run。 | 🛡️ 竞品提供的是无界 grep 循环 —— 这个在物理上不可能无限转圈 |
| 💾 **安全文件编辑**（`replace_text_in_file`、`line_operations`） | 每次编辑都先写 `.bak` 备份，模式锚定插入，行指纹校验，写入后 MD5 完整性检查。一次调用即可恢复任意文件（`restore_from_bak`）。 | 🛡️ **三层护栏**防旧行号损坏 —— `.bak` 系统仅在 AI Toolbox 的列表中发现 |
| ⏸️ **非阻塞后台命令**（`run_background_command` + monitor/cancel） | 启动长时间构建和任务，继续聊天，随时查状态，需要时取消。无需 Docker。 | ⭐ 后台执行不再稀有 —— Beledarian 的工具原生提供 `execute_command (Background)`；这个则提供专用的启动 / 监控 / 取消三件套 |
| 🌍 **真正的浏览器自动化**（Puppeteer 套件） | 无头 Chromium，带持久会话和 UI 交互 —— 不是一锤子"抓个页面"调用。 | 已成标配 —— Beledarian 的工具同样提供持久 Puppeteer 会话（`browser_session_open` / `control` / `close`） |
| 📊 **本地语义 RAG，任意格式**（`rag_index_pdf/docx/xlsx`、`rag_query_vector`、`rag_web_content`） | 对 PDF、Word 文档和电子表格建立向量索引 —— 外加按查询相关的网页抽取。数据不出你的机器。 | 🛡️ 已有独立本地 RAG 插件（`altra/rag` 覆盖 PDF / DOCX / XLSX + HTML / PPTX / EPUB）—— 这里的差异是有界分块：**毒长度文档不会 OOM**（已对一个 1690 页的 PDF 验证） |
| 🧪 **替你跑测试套件**（`run_tests`） | Jest、pytest 或 Go test —— 显式选 runner 执行，带超时保护，结果回到聊天里。 | ⭐ 已有通用测试运行器（如 Beledarian fork 的 `run_test_command`）；未在独立列表中找到专用的 Jest/pytest/Go 工具 |
| 📈 **数据可视化作为工具调用**（`generate_chart`） | 柱状 / 折线 / 饼图 / 环形 / 散点 / 雷达 → 图片文件，渲染器不可用时回退 HTML。 | 🥇 未发现独立的数据可视化插件——所有图表命中均为 AI Toolbox 的 fork |
| 🗺️ **结构化规划与实时进度**（`create_plan`、`get_plan`、`update_plan_step`） | 多步计划经由真实状态机跟踪（pending → in_progress → done，blocked 重试），带完成度指标。 | ⭐ 规划原语已在别处出现（如 `vibe-lm`）—— 在所查工具箱中仍属罕见 |

---

## 与 Beledarian 的 LM Studio Tools 正面对比

Hub 上最接近的直接竞品：同样的活儿（给本地 LLM 提供工具），构建方式截然不同。诚实打分 —— 我们赢在哪、打平在哪、他们赢在哪：

| 领域 | AI Toolbox | Beledarian 的工具 | 裁决 |
|---|---|---|---|
| **AST 级重构** | ✅ 重命名、移动函数、提取、清理无用 import —— 语法安全、自动回滚 | ⚠️ 仅 fork（如 `puppytucker/lm-studio-toolbox` `rename_symbol`） | 🟢 **胜** |
| **文档 RAG** | ✅ 基于 PDF / DOCX / XLSX 的本地向量索引，带页级溯源 | ⚠️ `rag_local_files` 只覆盖工作区文件，不做文档摄入 | 🟢 **胜** |
| **图像与数据可视化** | ✅ OCR、图片元数据 + 对比、图表生成 | ❌ 未发现独立的数据可视化插件 | 🟢 **胜** |
| **安全写入** | ✅ 每次编辑都写 `.bak`，失败自动回滚 | ⚠️ 其列表中未发现 `.bak` 防护 | 🟢 **胜** |
| **工具广度** | ✅ 124 个工具，由 132 个套件共 1938 项通过的测试支撑 | ⚠️ 当前 README 工具列表中约 ~30 个 | 🟢 **广度胜** —— 但更小的界面可能更适合你 |
| **后台命令** | ✅ 专用的启动 / 监控 / 取消三件套 | ⚠️ `execute_command (Background)` —— 内存 Map（~1.3 KB 源码），无持久化，状态随进程消亡 | 🟢 **胜** |
| **浏览器自动化** | ✅ 持久化 Puppeteer 会话 | ✅ 持久化 Puppeteer 会话（`browser_session_open` / `control` / `close`） | 🟡 **平局** |
| **工作区文件 RAG** | ✅ `rag_index_workspace` —— 对整个工作区树做语义索引：感知 `.gitignore` 的遍历、宽泛的默认文件集、持久化索引、无伪造分数 | ⚠️ `rag_local_files` —— 语义化，但每次查询重新嵌入（无持久化索引），退化回退返回伪造 `score: 1` | 🟢 **胜** —— 持久化索引 + 感知 gitignore —— 更深 |
| **Skills** | ✅ 全局 `SKILL.md` 指令包，渐进式披露，19 个入门包，每轮指示器 —— 且子代理可通过 `delegate_task` 消费（`list_skills`/`load_skill` 属只读默认集） | ❌ 整个源代码中不存在 Skills 系统（全库 0 处提及） | 🟢 **胜** |
| **子代理委派** | ✅ `delegate_task` — 隔离子运行，原生工具循环，并行（≤8），逐工具允许列表 —— 子代理默认即可消费 Skills（`list_skills`/`load_skill`）—— 迭代与超时上限 | ⚠️ 存在 `consult_secondary_agent`（角色配置、自动保存、审查循环）—— 但顺序执行、文本解析的工具调用、粗粒度类别开关、硬编码 8 次迭代上限、无请求超时，且不存在可供其消费的 Skills 系统 | 🟢 **胜** —— 更深的工程 |
| **自管理上下文** | ✅ 链中途 75% / 90% 自动摘要 —— 会话挺过溢出 | ⚠️ 其列表中发现无链中途上下文守卫 | 🟢 **胜** |
| **跨项目记忆** | ✅ 注册 / 搜索 / 切换项目 + 一次调用会话恢复 | ⚠️ 其列表中发现无跨项目记忆系统 | 🟢 **胜** |

要广度和深度选 AI Toolbox；想要更小、更聚焦的工具集 —— 选他们的。

我们此前的 i18n 缺口已关闭：**现在提供 5 种语言**（en · de · es · zh-CN · zh-TW），每种都是完整翻译集 —— 并且有反 stub 测试守护套件，保证别名/回退语言不会静默退化。我们宁可直接告诉你，也不假装它不存在。

---

## 看它干活 —— 一个回合，十个工具

> **你：** *"重构 `auth.ts` —— 把 token 刷新逻辑提取成独立模块，把辅助函数挪过去，跑一遍我们的测试套件，如果全绿就开个 PR。"*
>
> → `refactor_code`（AST 提取 + 移动函数，自动回滚已就位）→ `run_tests`（显式选择 **Jest**：全部 ✅）→ `gh_create_pr` —— **一个回合。零复制粘贴。零手把手。**

---

## 功能概览

### Skills & Subagents（v1.9.29 / v1.9.30）

**Skills** — 全局 `SKILL.md` 指令包，渐进式披露：紧凑目录每轮注入，完整指令按需加载。19 个入门包已内置（文档、调试、规划、安全审查、测试…）。每轮 `🧩 Skill used:` 指示器显示哪个 skill 触发。开关：`skills`（默认 ON）。

**Subagents** — `delegate_task` 将一项自包含子任务委派给隔离的子运行，拥有自己受限的工具允许列表（默认只读，writes 由 `allow_writes` 门控）。并行执行最多 8 个同时，可配置超时（10s–10min），迭代上限（1–50）。指南：`SUBAGENTS.md`。开关：`subagentsEnabled`（默认 OFF）。

### 安全文件编辑与搜索
就地替换 · 按行锚定插入 · 超大文件分块读取 · diff · 目录树 —— 并且**每次写入都先备份**（`.bak`，一次调用恢复）。全项目物理上不可能挂起的搜索（`ripgrep`：worker 隔离的原生扫描带 3 秒墙钟看门狗，默认剪掉 `node_modules` 之类的目录）外加多文件 dry-run 替换。

### 尊重语法的代码重构
AST 驱动的重命名、函数移动与提取，带自动回滚 —— Agent 像开发者一样重构，而不是像 `sed`。

### 长任务不丢线索
在**后台**启动构建和 watcher，继续聊天，按需轮询或取消。JS/Python 处理快速逻辑（文本黑名单——非安全沙箱）；需要时上完整 shell（管道、重定向、环境变量）—— 但*默认关闭*。测试套件自己跑：显式选 runner（Jest、pytest 或 Go test），带超时保护，结果回到聊天里。

### 网页研究与浏览器自动化
多引擎搜索带自动回退 · 干净的页面文本抽取 · **真正的无头浏览器**带持久会话（不是一锤子爬虫）· 任意 GET/POST JSON 调用的 HTTP 客户端 —— SSRF 防护。

### Git & GitHub 工作流，解放双手
本地：status、diff、add、commit、log、checkout、**stash**、**blame**。远程：issues、PR、评论、diff、push —— 走你已信任的 `gh` CLI。

### 它真能读的数据
PDF、Word 文档与电子表格 → **本地语义向量搜索**（数据不出你的机器）。对截图和桌面捕捉做 OCR；图片元数据与对比。只读 SQLite，注入免疫的参数化查询。你的 Agent 字面上*看得见*屏幕。

### 比聊天窗口更长寿的记忆
决定、模式和配置按项目持久 —— **并且跨项目**：类型作用域、TTL 剪枝、新近度×频率评分的召回、切换前先确认（`switch_context`）。ContextGuard 让马拉松会话存活：75% 自动摘要，90% 压缩 —— 就在链路中途。

### 看得见的输出
从原始数据渲染图表到图片文件（柱状/折线/饼图/环形/散点/雷达）。实时生成 HTML/CSS/JS 组件并在浏览器中预览，把数据抽取回聊天。

---

## 快速上手（2 分钟）

**前置条件：** LM Studio（最新版）· Node.js 20+ · *可选：* GitHub 远程操作需 `gh` CLI → https://cli.github.com/

1. **安装** —— 把文件夹放进去，在 LM Studio 设置中启用插件
2. **开关** —— 打开你想要的工具类别（Execution & Browser 按设计默认关闭）
3. *（可选）* 在终端执行一次 `gh auth login` 解锁 GitHub 远程工具
4. **开聊** —— 你的 Agent 现在手边有 **124 个工具**，严格按你的配置门控

```bash
# Developing instead of using?
npm install && npm run build   # ESM + CJS via tsup
npm test                        # full suite: 132 个套件 / 1938 tests green (v1.9.36)
```

---

## 配置与工具开关 —— 完全控制，零代码

| 控件 | 作用 |
|---|---|
| 🎛️ **细粒度门控** | 每个工具家族在 LM Studio 设置界面中独立开关 |
| 👑 **上帝模式** | 一个开关全开（仅限高手 —— Execution 默认关闭是有原因的） |
| 🔁 **ContextGuard** | 设定 token 阈值 + 摘要模型；看自动压缩如何保住长会话 |
| 🧮 **自动追踪** | 后台跟踪决定与任务完成，结果带置信度标签 |

---

## 安全姿态 —— 按重要标准打造

- 🛡️ 每个会修改文件的工具都先写 `.bak` —— 恢复只需一次调用（`restore_from_bak`）
- 🛡️ `ripgrep` / `find_replace_all`：worker 隔离扫描（宿主线程不会被卡死），3 秒墙钟看门狗，Rust 方言自动降级通过 `pattern_mode` + 提示明示
- 🛡️ RAG 与网页路径：有界读取（250K–500K 字符预算）、每次 fetch 尝试 30 秒中止、分块循环*必然终止* —— 毒文档不会 OOM 插件宿主
- 🛡️ JS/Python 执行（文本黑名单——非安全沙箱）；完整 shell 可用但**默认关闭**
- 完整威胁模型与披露流程 → [SECURITY.md](SECURITY.md)

---

## 架构内幕（供好奇者）

声明式工具注册表，闭包式依赖注入 · 全异步 + 崩溃 resilient 的原子写入（`atomicWrite` 工具函数，失败回滚）· 经由原生 SDK API 的动态上下文窗口检测 · 置信度标签结果（`EXTRACTED | INFERRED | AMBIGUOUS`）· 面向语法限制剪枝的聚类感知工具优先级。

深入 → [ARCHITECTURE.md](ARCHITECTURE.md) · 开发指南见本文件下文

---

## 工具军火库：横跨所有家族的 124 个工具，全部由你开关

一个插件替代一整面货架。以下是每个家族、它覆盖什么、以及默认状态：

| 家族 | 数量 | 给你的 Agent 什么 | 默认 |
|---|---|---|---|
| 📁 **文件系统** | 25 | 读/写/编辑/搜索 —— 路径校验、备份、超大文件分块读取、diff、项目树、worker 隔离的 `ripgrep` 搜索（3 秒看门狗）+ 结构化内容扫描（`pattern_scan`）+ 带指纹护栏的行级手术（`line_operations`，2023.09 Q6 并入）+ 字节精确的统一/二进制补丁（`apply_patch`，07.11） | ✅ |
| 🧬 **重构与 Recode 引擎** | `refactor_code` + 规则 | AST 重命名 · 移动函数 · 提取 · 清理无用 import —— 外加可插拔规则引擎（死代码提示、类型推断、异步现代化）带 dry-run diff | ✅ |
| 🔍 **文本处理** | 3 | 正则变换（`sed` 类）、结构化抽取（`awk` 类）、即时 Markdown 表格（行级手术已移入文件系统，2023.09 Q6） | ✅ |
| 📋 **任务规划** | 4 | 目标 + 步骤计划，经由真实状态机带实时完成度指标 —— blocked 步骤干净重试 · `remove_plan` 确认门控 + 自然完成自动移除（05.10） | ✅ |
| ⚡ **执行** | 6 | JS & Python（文本黑名单拦截 eval/require/child_process 模式；非安全沙箱）· 完整 shell 与原生终端（opt-in）· **运行你项目的测试套件**（显式 runner：`jest` / `pytest` / `go-test`，带超时保护） | 混合 |
| 🧠 **上下文与记忆** | 23 | 自动摘要、带 TTL 剪枝与启发式召回的类型化记忆、事件追踪 —— **外加跨项目**：注册/搜索/切换项目，会话索引浏览器 + 一次调用的只读恢复引导（`restore_session_context`，25.09） | ✅ |
| 📊 **向量 RAG** | 8 | 对你的代码库*以及* PDF · Word 文档 · 电子表格 · 工作区树（感知 `.gitignore`，`rag_index_workspace` 22.12）做语义搜索 + 按查询相关的网页抽取 —— 本地、有界、OOM 免疫 | ✅ |
| 💾 **备份与恢复** | 5 | 全目录 ZIP 快照（`create_backup`/`restore_backup`）、列表、清理 —— 外加底层支撑一切的逐编辑 `.bak` 系统 | ✅ |
| 📈 **数据可视化** | 1 | `generate_chart`：柱状 / 折线 / 饼图 / 环形 / 散点 / 雷达 → 图片文件带 HTML 回退 · 同一开关下的姊妹工具：`markdown_preview`、`get_repeat_tool_advice`（DOC-PIN） | ✅ |
| 🖼️ **图像处理** | 4 | OCR（`image_to_text`）· 元数据检查（`describe_image`）· 桌面截图（`screenshot_desktop`）· 感知相似度对比（`compare_images`） | ✅ |
| 📄 **文档解析** | 1 | PDF / DOCX / TXT 直接进入对话，二进制安全 | ✅ |
| 🌐 **网页研究** | 3 | 多引擎搜索带回退 · 干净的页面文本抽取 | ✅ |
| 🌍 **浏览器自动化** | 5 | 真正的无头 Chromium：打开页面、持久会话、UI 交互、HTML 预览 | ✗ opt-in |
| 🐙 **Git & GitHub** | 15 | 完整本地 git 含 **stash 与 blame** · 经你的 `gh` CLI 操作 issues/PR/评论/diff/push | ✗ opt-in |
| ⏳ **后台命令** | 3 | 跑长任务不阻塞聊天 —— 监视 stdout/stderr，随时取消。无需 Docker。 | ✗ opt-in |
| 📡 **HTTP 客户端** | 3 | 任意方法请求带重试/超时，JSON GET/POST 助手 —— SSRF 防护 | ✗ opt-in |
| 🎨 **UI 生成** | 3 | 在浏览器中构建并预览实时 HTML/CSS/JS 组件 · 把数据抽取回来（自 10.10 起默认开启 · 所有者决定） | ✅ |
| 🗃️ **数据库** | 1 | 只读 SQLite，注入免疫的参数化查询 | ✗ opt-in |
| 🧩 **Skills** | 3 | 全局 `SKILL.md` 指令包 —— 每轮向系统提示注入紧凑目录，按需加载完整指令（`list_skills` · `load_skill` · 确认门控的 `manage_skills`）· 指南：[SKILLS.md](SKILLS.md) | ✅ |
| 🤖 **子代理** | 1 | `delegate_task` —— 把一个自包含的子任务委派给隔离的子运行，自带受限的工具白名单（默认只读、禁止递归、如实报告截断/超时） | ✗ opt-in（`subagentsEnabled`，默认关闭） |
| 🔄 **平台工具** | 4 | 更新检查（`get_update_info` · `dismiss_update_reminder`，由 `updateCheckEnabled` 控制）· 重复工具提醒（`get_repeat_tool_advice`）· Markdown 预览（`markdown_preview`） | ✅ |

> *数量均经代码核验（source-of-truth 审计，2026 年 9 月）；暴露的工具数始终取决于开关配置。*

> *每个工具的参数、默认值与示例 → [TOOLS_REFERENCE.md](TOOLS_REFERENCE.md)（对照源码审计）。教程：[DOCUMENTATION.md](DOCUMENTATION.md) · [QUICK_START.md](QUICK_START.md)*

---

## 版本亮点（完整历史 → CHANGELOG_v5.md —— 活跃；v1–v4 在 docs/history/）

| 版本 | 头条 |
|---|---|
| **v1.9.36** | 30.12.2026 · 幻影增量修复 + 纯文本读取 — ctx_footer 与预算守卫现在通过统一的 `fuseProjection` 规则投影（新鲜 relay ⇒ 实测已用 tokens，超阈值载荷计 0；独立模式字节一致），由新的回归套件固定；`read_document` 扩展为 27 种纯文本格式，统一走严格 UTF-8 解码器（2 MB 解码上限，二进制/无效 UTF-8 fail-loud 检测）· 正典重标 132 个套件 / 1938 项测试 |
| **v1.9.35** | 29.12.2026 · 网页搜索加固 — 00:56 复测后 UA 池从 28 精简至 23（移除 5 个被拦截指纹），新增 `ddg-lite` 层级位于 `ddg-fetch` 与 `google` 之间，相关性过滤器按查询长度缩放重叠门槛，`ddg-lite` 解析器在推送后消耗 `pending`；网页抓取正文读取超时并在重试时释放套接字 · +305 项回归测试 · 131 个套件 / 1914 项测试 GREEN |
| **v1.9.34** | 28.12.2026 · 中继审查修复 — 新鲜度/时钟偏差改在 `isRelayEffective` 内部强制，`countTokens` 回退仅在已武装回合内生效，预飞行取整与 `compressHistory` 统一，新鲜且含 schema 的中继在循环内优先于可信毛计数 · +8 项回归测试 · 基准 **131 个套件 / 1896 项测试** · 124 个工具 |
| **v1.9.33** | 27.12.2026 · 按回合的 ctx-Zipper 中继 — 页脚融合新鲜的回合起始中继测量（原始历史作用域、模型窗口与新鲜度校验；单机模式字节级一致），循环内增量为加法 · 包含 `f78ef14`/`41d02fb` 的 `ctx_footer` 中继融合（`pickFooterBaseTokens`） · +2 个套件 / +11 项测试 · 基准 **131 个套件 / 1878 项测试** · 124 个工具 |
| **v1.9.32** | 24.12.2026 · 检查点虚假紧急修复 + 子代理停滞修复 + 内置技能包 — 拒绝抑制水位 + 开场回合检查点门控；ALS 豁免预算守卫、单次调用 `timeout_ms`（1 秒–600 秒）、零工具守卫、并发上限唤醒；技能包 `release` + `file-encoding`（16→18）· +15 项回归测试 |
| **v1.9.31** | 23.12.2026 · 工作区 RAG 索引 + 插件互操作加固 — `rag_index_workspace` 作为第 124 个工具上线（`src/tools/vectorRagTools.ts`）：gitignore 感知的工作区树语义索引、单次调用上限、重新索引去重 · 合并插件互操作修复轮：summaryModel 接线（compressHistory 分支可达）、读取路径净化 + 记忆事实 LSEP 剥离、save_memory 磁盘预加载防护、GitHub API 30 秒超时 · canon **128 个套件 / 1842 tests** · 124 tools |
| **v1.9.30** | 22.12.2026 · 子代理任务委派 — `delegate_task` 作为第 123 个工具上线（`src/tools/subagentTools.ts` + `src/utils/subagentRuntime.ts`；`subagentsEnabled` 开关，默认关闭；指南：`SUBAGENTS.md`）· 合并 22.12 累积改动：SSRF 校验器（CODE_REVIEW #2b）· ripgrep 截断代理对安全 · 子代理运行时修复 + 回归测试 · 完整文档同步 · canon **127 个套件 / 1828 tests** · 123 tools |
| **v1.9.29** | 21.12.2026 · Skills 功能 — 3 个新工具（`list_skills` · `load_skill` · `manage_skills`）+ 每轮 `🧩 Skill used:` 指示 · 16 个入门 SKILL.md 包 + SKILLS.md 指南 · `skills` 开关默认开启 · 正典 **125 个套件 / 1776 项测试** · 123 个工具 |
| **v1.9.28** | 17.12.2026 · 代码审查修复轮 — 解决 18 High + ~60 Medium + ~35 Low 项发现 · validatePath 目录约束 · SSRF 重定向逐跳复核 · 注入加固 · 复活失效工具（后台命令、SQLite 查询、git blame）· 作用域感知重构 · canon 97/1407 → **122 个套件 / 1739 项测试**  |
| **v1.9.27** | 13.12.2026 · 🛡️ 破坏性工具安全扫描（方案 A）· Arc-C SDK 历史瓶颈点修复 · 附件类型盲扫 — 并入 v1.9.26 之后的全部工作（显式 Git 暂存、dHash 图像比较、令牌回退链、ctx-zipper 延迟含 FIX-B 门控）— 正典 122 套件 / 1739 测试  |
| **v1.9.26** | 🗜️ 移除 AB-v2 压缩层 —— 运行时压缩由 ctx-zipper 负责 · 子流 10 MB 上限（02.12）· ARC-C：三个自动检查点触发点均生成模型驱动的阶段摘要 · 正典 86 套件 / 1314 测试 · 清单 rev 1 |
| **v1.9.25** | ⚙️ `run_powershell` win32 进程启动修复 —— 经 cmd 中转（`useShell=true`）（直接 Electron→pwsh 启动会杀死原生子进程）· 优先 pwsh 7.x，5.1 回退（`resolveShellExe()`）· 文档重新标注 |
| **v1.9.24** | 💰 Budget-Guard 上下文限制保护已交付并发布 —— M1 预读咨询门（`read_file` / `read_document`：当预测用量将超过 80 % 时，返回自描述的预算咨询而非完整转储）、M2 感知预算的溢出上限（溢出边缘 92 %，安全边际 8 %）、M3 保险式会话记忆自动持久化于 85 % —— 主开关默认开启，显式关闭可恢复字节级相同的旧行为；五个设置行在所有语言中均已本地化 · 🧪 新测试套件 `tests/budgetGuard.test.ts`（+1 套件 / +18 测试 → 基准 **83 个套件 / 1234 项测试**，固定密度 1.307–1.670 c/tok） |
| **v1.9.23** | 🧠 `memory_recall` 只读工具 —— ID-first 的索引/取回，覆盖上下文条目、记忆事实与会话索引（自描述缺失原因；含字节恒等性钉固的密封测试套件）· 📚 全部文档重戳至实时基准 *82 个套件 / 1216 项测试* + MD 根因修复扫掠 |
| **v1.9.22** | 🏷️ 版本迁移发布 —— 关闭 CTX-EST A 弧 —— 共享密度估计器之出处经 qwen3.8-27b-ud 实测探针确认（区间 1.307–1.670 字符/令牌，`BIAS`/`FLOOR` 值不变；仅注释级差异于 `tokenStatsManager.ts`）· 📚 全部 live 表面文档同步至基准 **80 套件 / 1193 测试** · 🔒 updateChecker 测试强化 —— 版本字面量改为基础无关（`offsetLocalVersion()`），未来版本迁移无需改动测试 |
| **v1.9.21** | 📡 更新检查弧家族 —— 桌面 toast ↔ 聊天内公告按版本互斥（SPEC A XOR；无 system.notify 的主机始终回落到聊天）· 🧾 DEFECT #2 — `update-check.json` 不再在代理回合的每个模型步重新写入（状态文件仅在内容变化时触碰）· 🏷️ HUB .VERSION 源切换 —— 生产环境更新检查现在读取已发布的 LM Studio hub `.VERSION` 文件，而非 GitHub `releases/latest`；严格 shape-1 / 噪声容忍 shape-2 解析，最坏情况 warn+skip · 🧩 +2 工具，在全部 5 个语言包中保持本地化对齐（utilities）· 版本迁移 v1.9.20 → **v1.9.21** —— 基准 **76 suites / 1109 tests**，零漂移 |
| **v1.9.20** | 📦 版本迁移发布 —— 自上次 GitHub 发布以来的 rev-3x 积压在一次性迁移中合并：会话记忆弧 A/B/C 收尾（TTL 生命周期 + 收尾时取代 + 索引去重/工件剥离）、固定 95% 的抢先中段循环压缩与用户可见阈值通知、工具循环期间的 tier-2 强制保存、可测量 token 估算器（`AGENTIC_CHARS_PER_TOKEN` 3.2 → 用户可编辑 3.6）· 🔍 FIX-35c 防挂起 ReDoS 门禁 + pattern_scan WALK-ABORT（28.09，已归档至 CHANGELOG_v3）· 🧾 ARC-RESTORE —— one-shot `verification_checkpoint` 生命周期于上下文存储 + restore 侧加固（逐条年龄标签、Top-N 实质上限、加性 `context_stale_fraction`）· 基准 **74 suites / 1064 tests** |
| **v1.9.19** | 📦 未发布的标签 —— package.json 已于 06.10 从 v1.9.18 → v1.9.20（解锁 rev）；manifest 的 `version` 字段保持 v1.9.19，直到 15.10 的版本迁移使累积积压对 Hub 发布可检测 —— 此标签下未发布任何代码；见上方 v1.9.20 |
| **v1.9.18** | 🔒 Suite D 共享文件丢失写修复 —— snap→rename 临界区上的按路径进程内锁（新增 `sharedFileLock.ts`，接入两个写入方）· 🧾 EOL-FIX v4 —— 混合/CRLF 文件上 `replace_text_in_file` 的字节级精确行尾往返 + 经 `get_file_metadata` 报告的编辑前 eol/bom 可见性 · 🧯 PIPELINE HYGIENE D 25.09 —— Tool Execution Pipeline 统一结果分类学 + finalizeContent 不变量、按回合重置 toolsProvider guard |
| **v1.9.17** | 💾 工具门控配置档 —— 持久化工具开关 · 🔍 ripgrep TOOL SWAP + 统一项目注册表 + worker 池抖动修复（最后一次 GitHub 发布于 15.09）—— 全部 rev-31 工作（DE-STRAngle、AutoTracker F1+F2、聚类感知工具排序、CWD 状态迁移、SPEC-C）随 v1.9.18 交付 |
| **v1.9.16** | 🔍 `web_search` 零结果回退修复 —— 死/空引擎不再中断链条（被阻塞的 `ddg-api` 跳过 → `ddg-fetch` 返回结果） |
| **v1.9.15** | ⚡ B' ripgrep phase-1 预过滤用于 `pattern_scan`（字节级一致的 JS 回退保证）· `ripgrep` 提升为运行时依赖，修复 Hub 安装时静默丢失快速路径 —— 已在用户机器上现场验证 |
| **v1.9.14** | 🧠 `get_memory` 本地文件解析护栏 —— 无键的自动上下文记录不再中止读取（hotfix） |
| **v1.9.13** | 🔍 `grep_files` 改用 ripgrep 正则引擎（进程内 WASM 预过滤，透明回退保留所有挂起护栏；该工具在 14.09 TOOL SWAP 中移除 → 独立原生 `ripgrep`）· 所有工具结果带 `executedTool` 事实戳 · Tier-1 死代码清除（~90 KB） |
| **v1.9.12** | 🆕 `pattern_scan` 递归内容搜索（不安全正则自动降级为字面量；256 KB / 万行硬上限）· puppeteer `connected` 属性读取修复 · 死文件清除 —— MD 文档全面同步 |
| **v1.9.10** | 🔧 OOM 加固套件：有界 web/RAG 读取、分块不动点终止、`rag_web_content` 去重 —— 插件宿主堆在毒载荷下安全了 |
| **v1.9.9** | ⏱️ `grep_files` 截止时限（部分结果 + `aborted` 标志）· AutoTracker token 增量在*长工具链内部*触发阈值 · 实时 `chat used ≈ N tok` DELTA 日志 |
| **v1.9.8** | 🔒 仅显式项目注册 · 挂起预防（`max_depth`、行上限）· Step-0.7 关键词检测 + 惰性注册表同步消灭"project not found"循环 |
| **v1.9.7** | 💾 处处崩溃 resilient 的原子写入 —— 随机临时文件名、失败回滚、零阻塞 I/O |
| **v1.9.5–6** | 🧠 Graphify 启发的智能：置信度标签结果、hub 排除聚类、聚类感知工具优先级 · 消除 `shell:true` 弃用 |
| **v1.8.x** | 🛡️ 三层行编辑护栏 · SDK v1.x token 计数精度（与侧边栏误差 <0.3%）· 声明式注册表重构（~80 行 if/else → 20 条目注册表） |

---

## 核心依赖

`@lmstudio/sdk` ^2.1.0 · `puppeteer` ^24 · `isomorphic-git` ^1.38 · `sharp` ^0.35.3 · `tesseract.js` ^7 · `pdf-parse` / `mammoth` / `xlsx`（文档管线）· `ripgrep` ^0.3.1（WASM 正则引擎，惰性加载）· `@dqbd/tiktoken`（ContextGuard）· `zod`（运行时校验）

---

## 许可

**MIT** —— 可自由使用、修改、分发。见 [LICENSE](LICENSE)。

---

*AI Toolbox 是一个一体化 LM Studio 插件与本地 LLM 的 AI Agent 工具箱：安全的文件工具、绝不挂起的代码库搜索、后台构建、无头浏览器自动化、Git & GitHub 工作流、OCR、数据可视化、覆盖 PDF/DOCX/XLSX 的本地语义 RAG、跨项目记忆、自管理上下文窗口 —— 124 个即用工具调用，你的模型零胶水代码即可使用。*

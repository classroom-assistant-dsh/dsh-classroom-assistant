# DSH Open 社区收录申请材料

> 本文件是提交给 [polang233/dsh-plugin-index](https://github.com/polang233/dsh-plugin-index) 的公开材料草稿。收录由维护者人工审核；提交申请不等于已通过审查或已上架。

**提交状态**：已于 2026-12-23 提交 [Issue #1259](https://github.com/polang233/dsh-plugin-index/issues/1259)，当前等待社区维护者审核。

## 推荐信息

- **中文名称**：课堂助教
- **English title**：Classroom Assistant
- **类型**：学习 / 课堂笔记 / 知识整理
- **一句话推荐（中文）**：把实时课堂变成可回看、可追问、可自测的本地学习工作区，笔记与导图可回到原文核对，复习提醒只留在本机。
- **English recommendation**: Turn live lectures into an evidence-linked, searchable study workspace with review notes, mind maps, self-tests and private local reminders.

### 为什么推荐它

课堂助教补上的不是又一个“录音转文字”入口，而是听课后真正会用到的闭环：

1. **边听边看**：通过 DSH 已登录的语音识别实时积累转写，云端模型给出随堂总结与追问，本机 Ollama 可把新增内容整理成导图。
2. **三层内容分开**：短节点导图、正式复习版、可回到原文的证据层各自保留；旧版随手总结不冒充正式复习材料。
3. **主动学习**：可以只显示问题、作答后再核对；标出必会点、易混点、自测题和例子，并把把握不足的内容放进本机复习队列。
4. **用户能纠正**：术语表、节点与总结的人工修订、自测解析和答案泄漏检查，以及可回退的版本记录，不让模型输出成为无法更正的“死笔记”。
5. **跨课串联且不上传**：只在本机检索当前用户的课堂，由用户确认是否建立跨课堂知识点关联；复习提醒与笔记学习状态不进入云端提示词。
6. **适合长时间阅读的界面**：四套配色、并排/单栏/专注阅读、字号、可收起大纲、节点搜索与定位、拖拽缩放、分支折叠，以及带选项的打印版。

### 适合谁

- 使用 Windows 桌面版 DSH，经常听高信息密度的课程、讲座或培训，希望课后能快速回到证据并主动复习的人。
- 可以正常登录 DSH 云端服务；需要完全离线者不适合当前版本的云端转写、总结与问答流程。
- 自动导图希望成本低且可接受本机 2B 模型有质量波动的人；需要更强整理时可手动调用已配置的云端模型审校。仓库不内置模型权重。

## 申请时填写的技术信息

- **源码仓库**：https://github.com/classroom-assistant-dsh/dsh-classroom-assistant
- **版本**：`0.9.0`
- **固定 Git 提交（完整 40 位）**：`1c3734704b2ae8af3f05a6dc9b6211b3b7d2148a`，是首版可安装的公开源码快照。
- **包入口**：仓库根目录，不是子目录；`package.json` 含 `dsh.bundle.patch` 与已构建的 `index.js`、`client.js`、`workspace.html`。
- **许可证**：MIT，仓库内有 [`LICENSE`](../LICENSE) 和 `package.json` 的 `license` 字段。
- **npm**：本次不提供 npm 包，按 DSH Open 贡献指南的 Git 来源路径提交；维护者可固定上述提交并记录归档哈希。
- **已测试环境**：Windows x64 桌面版 DSH `0.3.0-rc.4`（`engines.dsh: ^0.3.0-rc.4`）。
- **插件图标**：仓库内 [`icon.svg`](../icon.svg)，DSH bundle 通过 `./icon` 导出；DSH Open 如需 Logo 可附此文件。
- **开发与验证**：见下方。测试不是云服务、ASR 或真实课堂成绩的保证。

## 社区申请表单正文

### 插件地址 / Plugin link

https://github.com/classroom-assistant-dsh/dsh-classroom-assistant

**固定 Git 来源**：版本 `0.9.0`，完整提交 `1c3734704b2ae8af3f05a6dc9b6211b3b7d2148a`，安装目录为仓库根目录。

### 简短说明 / Summary

课堂助教把实时语音转写、随堂总结、可交互思维导图、原文证据定位、自测与间隔提醒整合在同一个 DSH 学习工作区；它只在本机检索自己的课堂，并允许人工修订、版本回退和打印复习材料。支持 Windows x64 的 DSH Desktop 0.3.0-rc.4，通过 DSH 已登录的语音与模型服务工作，可选本机 Ollama `qwen3.5:2b` 自动更新导图，不向用户索取额外 API Key。

Classroom Assistant brings live lecture transcription, notes, interactive mind maps, evidence lookup, self-testing and local reminders into one DSH workspace. It privately searches the user's own classes, supports manual correction and revision history, and exports a print-ready study sheet. Requires DSH Desktop 0.3.0-rc.4 on Windows x64 and the user's configured DSH account services; optional local qwen3.5:2b powers incremental mind maps. No extra API key is requested by the plugin.

### 插件实际效果 / Plugin screenshots

所有图片都是仓库内完全合成的验收课堂（神经调节基础、化学突触传递等模拟材料），不是任何真实用户的课堂、账号或设备截图。

1. [学习复习工作区、三层内容与大纲](https://raw.githubusercontent.com/classroom-assistant-dsh/dsh-classroom-assistant/1c3734704b2ae8af3f05a6dc9b6211b3b7d2148a/docs/screenshots/01-review-1440x1000.png) — 左侧课堂列表，中间正式复习版，右侧联动导图与学习状态。
2. [自测与知识检查](https://raw.githubusercontent.com/classroom-assistant-dsh/dsh-classroom-assistant/1c3734704b2ae8af3f05a6dc9b6211b3b7d2148a/docs/screenshots/02-quiz-revealed.png) — 复习版的层次、自测入口和提醒队列。
3. [只显示问题、回忆后再核对](https://raw.githubusercontent.com/classroom-assistant-dsh/dsh-classroom-assistant/1c3734704b2ae8af3f05a6dc9b6211b3b7d2148a/docs/screenshots/03-recall-mode.png) — 自测时先回忆，再点开答案与解析。
4. [导图铺满工作区](https://raw.githubusercontent.com/classroom-assistant-dsh/dsh-classroom-assistant/1c3734704b2ae8af3f05a6dc9b6211b3b7d2148a/docs/screenshots/05-layout-map.png) — 放大图形梳理全课结构，仍可看到学习状态与节点标注。
5. [跨课堂知识库·仅本机](https://raw.githubusercontent.com/classroom-assistant-dsh/dsh-classroom-assistant/1c3734704b2ae8af3f05a6dc9b6211b3b7d2148a/docs/screenshots/08-knowledge-search.png) — 搜索已保存的自己的课堂，命中后由用户确认关联。
6. [离线导出/打印复习版](https://raw.githubusercontent.com/classroom-assistant-dsh/dsh-classroom-assistant/1c3734704b2ae8af3f05a6dc9b6211b3b7d2148a/docs/screenshots/10-export-modal.png) — 选择要包含的大纲、标记、术语与详解，生成独立文档；不修改自测记录。

### 补充信息 / Additional details

- **许可证与归属**：MIT；源码、图标与测试已公开在源码仓库，发布提交为干净快照。`repository`、`license`、`engines.dsh`、`files` 和 bundle 入口均已填写。
- **可安装性路径**：提交给 DSH Open 的固定 Git 提交是 `1c3734704b2ae8af3f05a6dc9b6211b3b7d2148a`；仓库根目录直接为可安装插件目录，实际构建产物随提交保存，不依赖安装后远程下载前端代码。
- **本机验证**：在独立干净工作副本（只含公开文件与合成数据）运行 `node selftest.mjs` → 202 项通过；`node tests/review-backend-v090.mjs` → 38 项通过；`node tests/v090-ui-harness.mjs` → 28 项通过（1440px、1366px、960px、断点、暗色/纸张等；UI 报告保存在 `tests/v090-fixtures/output/acceptance-report.json`）。这些测试包含实际 Edge 页面与本地 mock 服务交互；不应当被理解为云端 ASR 或真实课堂效果保证。
- **维护与隐私**：数据默认仅写入用户本机的 `%USERPROFILE%\.dsh\classroom-assistant-data`（受 `DSH_HOME` 覆盖）。README 和 PRIVACY 说明了哪些内容发送到用户已登录的 DSH 云服务、哪些只在本机保存以及清除方式。公共仓库不含任何真实用户课堂、密码、令牌或 API Key。
- **AI 辅助声明**：代码、文档与测试由人类用户指导，AI 编程代理协助生成与验证；公开发布者对内容负责并接受维护者审查。
- **后续联系**：请以仓库 Issues 或本提交讨论为准；若需要调整许可、版本、入口或截图请直接留言。

### 给维护者的可选标签建议

`学习`, `课堂`, `笔记`, `思维导图`, `复习`, `本地优先`, `Windows`, `DSH bundle`

> 以上标签只是建议；实际分类与排序由 DSH Open 维护者决定。

# 课堂助教 v0.9 · 合成验收夹具与无依赖浏览器 harness

本目录是 **v0.9 学习层** 的验收测试数据与工具，只用于测试，不进入产品数据与打包产物。

- **全部为合成数据**：两堂课的主题、转写、题干、解析、导图、术语、标记、提醒均为本目录手写的虚构教学示例（解剖生理/神经生物学基础概念），**不是任何真实课堂、生活记录、声纹、凭据或用户数据的复制/派生**。
- **写入边界**：工具只会读写仓库内的 `tests/v090-fixtures/**`；入口脚本是 `tests/v090-ui-harness.mjs`。不会向真实 `dataDir`、真实课堂 API 或任何云端写入。
- **零第三方依赖**：只用 Node 内置模块 + 本机 Microsoft Edge（headless，经 CDP 驱动）。mock 是 `127.0.0.1:0` 随机端口的临时 HTTP 服务；浏览器用一次性 profile 临时目录。测试结束关闭页面、浏览器进程和 mock 服务，并清理 profile。`PageSession` 还会在 CDP 层屏蔽真实的课堂服务端口 `127.0.0.1:59769`/`localhost:59769`。
- **测试数据可重建**：`data/*.mjs` 是手写源；生成 JSON 由 `build-fixtures.mjs` 确定性输出，可重复执行。

## 文件布局

| 路径 | 作用 |
|---|---|
| `../v090-ui-harness.mjs` | 验收入口：28 项检查，写 `output/acceptance-report.json`，失败时退出码非 0 |
| `build-fixtures.mjs` | 生成并校验公共 state、raw session、期望值；用生产 `../../learning-core.mjs` 的 `parseLearningResult` 校验 review/mapSkeleton |
| `data/neuro-a.mjs` | 《神经调节基础》合成源（课堂 A） |
| `data/synapse-b.mjs` | 《化学突触传递》合成源（课堂 B） |
| `data/shared.mjs` | 合成提醒、学习关联、搜索期望、固定时间锚 `2026-12-23T02:00:00.000Z` |
| `lib/build-state.mjs` | 把源数据投影成 API 形状的 public state 和 library |
| `lib/mock-server.mjs` | 无依赖的内存 mock：静态提供仓库里已构建的 `workspace.html`，按 API 路由读写内存状态 |
| `lib/cdp.mjs`、`lib/browser.mjs`、`lib/page-session.mjs` | 最小 CDP 客户端、隔离 Edge 启动/清理、页面操作与请求/异常记录 |
| `public/*.state.json`、`public/library.json` | 可独立使用的合成 public state/library fixture |
| `sessions/*.json` | 可独立使用的合成 raw session（含 `synthetic: true`） |
| `expectations.json`、`learning-reminders.json`、`learning-links.json` | 期望值/合成提醒与链路 fixture |
| `output/acceptance-report.json` | 最近一次验收结果证据（保留） |
| `output/*.png` | 仅临时截图，默认运行后删除；`--keep-screenshots` 时保留供排查，**不是交付图/视觉基线** |

## 两个合成课堂的数据契约

| | A · 神经调节基础 | B · 化学突触传递 |
|---|---|---|
| sessionId | `cloud-syn-a1-neuro` | `cloud-syn-b2-synapse` |
| 合成转写 | 12 段 / 599 字 | 10 段 / 591 字 |
| `learning.review` | 固定 `conclusion,keyPoints,comparisons,examples,quiz,details,focusQuestions,emphasis,uncertainties` | 同左 |
| 数量 | keyPoints 4 / comparisons 2 / examples 2 / quiz 4 / details 4 / uncertainties 2 / focusQuestions 2 / emphasis 2 / keywords 8 | keyPoints 4 / comparisons 2 / examples 2 / quiz 4 / details 4 / uncertainties 2 / focusQuestions 3 / emphasis 3 / keywords 9 |
| 正式导图 `learning.mapNodes` | 18 个节点（root + 17），`relation` 为必填空串字段 | 16 个节点（root + 15） |
| 术语 `learning.glossary` | 4 条 | 4 条 |
| `learning.versions` | `v-neuro-model`、`v-neuro-manual-1`、`v-neuro-manual-2`、`v-neuro-manual-3`；active `v-neuro-manual-3` | `v-synapse-model`、`v-synapse-manual-1`、`v-synapse-manual-2`、`v-synapse-manual-3`；active `v-synapse-manual-3` |
| `learning.revisions` | 3 条：`review`、`node`、`node` | 3 条：`review`、`review`、`node` |
| `quizState` | q1 已掌握；q2/q3 有状态但未掌握；q4 还没有状态 | q1 已掌握；q2/q4 有状态但未掌握；q3 还没有状态 |
| 节点 marks | 待复习 `k1,k222`；重点 `legacy-long-1,k223` | 待复习 `b23`；重点 `b1,legacy-long-1` |

- `learning.review` 的固定五节是 `conclusion | keyPoints/comparisons/examples | quiz | details | focusQuestions/emphasis/uncertainties`；`evidenceIds` 挂在各 item 上并引用该课堂转写 id，`details[i].id` 与条目的 `detailIds` 对应。
- **新旧图同时保留**：raw session 的 `mindmap.nodes` 保留旧图（含 `legacy-long-1` 等长节点/短节点、适合的 `relation`）；正式版只写入 `learning.mapNodes`，不改 raw 旧图做兼容演示。public state 两套图都返回。旧 `summary` 仍可读。
- **版本与修订**：每课 1 个模型原稿 + 3 个人工修订快照；修订记录覆盖 review 文本/节点标签/节点 relation 等（`before/after`、`versionId`、`mode:'formal'`）。恢复会新增版本，不清除旧版记录。
- `learning.review.id` 在部分合法数据中缺失；稳定锚是 public state 顶层的 `learning.reviewId = review-<sessionId>`。`review.evidenceIds` 不要求顶层字段。
- 共享提醒 5 条（`rem-syn-a-kp1`、`rem-syn-a-q3`、`rem-syn-b-q3`、`rem-syn-b-kp1`、`rem-syn-b-q1`），其中 3 条到期；`rem-syn-b-q3` 带复查标记。学习关联 2 条：`lnk-syn-001` 为当前有效，`lnk-syn-002` 故意指向旧版本用于 stale 演示。
- 搜索期望（大小写不敏感、字面子串、全词 AND）：`胆碱酯酶`→B；`反射弧`→A；`全或无`→A+B；`突触小泡`→B；`静电不存在的词`→无结果。
- 时间戳全部由 `data/*.mjs` + `ANCHOR_NOW` 决定；测试不会读取系统“现在”来制造数据。

## 命令

在仓库根目录执行；需 Node 22+（使用内置 `WebSocket`）以及已构建的最新 `workspace.html`。Edge 默认从标准安装位置查找，找不到时可设 `EDGE_PATH` 指向本机 `msedge.exe`（兼容 `CHROME_PATH`）。

```powershell
# 1) 重新生成 8 个 JSON fixture（可选；确定性的）
node tests/v090-fixtures/build-fixtures.mjs

# 2) 语法检查
node --check tests/v090-ui-harness.mjs

# 3) 运行全部验收（默认会在结束后删除本轮临时 PNG；只留 acceptance-report.json）
node tests/v090-ui-harness.mjs

# 4) 排查失败时保留截图（同样在 output/ 下）
node tests/v090-ui-harness.mjs --keep-screenshots
```

- mock 服务在进程内启动，监听 **ephemeral loopback port（端口 0）**；`startedAt` 后每次运行端口会变，不固定连接真实端口。
- `acceptance-report.json` 包含：每项通过/失败及毫秒数、隔离信息（mock origin、请求计数、actions、errors、unknown requests）、shots 列表、清理状态（browser/mock closed、profileRemoved、screenshotsRemoved/screenshotsKept）。`--keep-screenshots` 时看 `.shots[].file`。
- 退出码 0 的条件：全部检查通过、无页面异常/console error、无 mock 未知请求、所有页面请求都在 ephemeral mock origin 上。任一项失败退出码 1。

## Harness 检查范围（28 项）

1. fixture 数据契约：2 堂课标题、raw/public 形状、正式节点数、旧图仍保留、版本/修订/quizState 混合。
2. 隔离：mock 在临时 loopback 端口、Edge 全新 profile、无真实来源请求。
3. 初始学习复习：标题、conclusion、keyPoints/comparisons/examples、4 测验卡、q1 已掌握/q2-q3 未掌握/q4 无状态、答案初始隐藏、details 初始折叠、术语清单。
4. 导图顶部 `#nodeCount` 与正式图一致（17 个非根知识点；见下方“已知 UI 问题”）。
5. 旧 summary 兼容显示（随堂速记）。
6. 隐藏答案与测验结果：揭示 q2 的答案/解析，点“还不熟”，状态与 streak 更新。
7. “一分钟”模式显示短要点并能打开完整复习。
8. “背诵自测”模式：线索、全部隐藏、揭示/收起、退出。
9. 三个筛选：全部 / 只看必点 / 只练自测。
10. details 手风琴：初始折叠且正文为空，展开有正文，再次点击收起。
11. 4 个主题：松石青 / 杏纸晨光 / 雾海蓝 / 深林夜，`data-theme`、localStorage 持久化。
12. 3 个布局：并排 / 总结铺满 / 导图铺满，真实 pane 宽度、`data-layout`、class、localStorage；切换后回到并排。
13. 字号 80%–140% 步进 5，自设缩放、重置到 100%，`--wa-read-scale` 生效。
14. 阅读大纲：8 个复习节链接、当前节高亮、点击跳转到自测题后高亮同步、收起/恢复、文案“收起大纲/阅读大纲”。
15. 导图搜索：`电位` 命中 3 个（k2/k21/k22）、1/3→2/3→1/3、清除、无结果提示、不命中 root。
16. 折叠/展开：折叠 k22 隐藏 3 个后代（18→15），全部展开恢复 18。
17. 节点详情：抽屉、label、relation、breadcrumb、detail 正文、detail 提醒 chip、关闭。
18. 术语清单：新增 → 编辑备注 → 行内确认删除（4→5→4），状态真实更新。
19. 知识搜索：`胆碱酯酶`、`全或无`、`反射弧`、无意义词的结果列表与匹配提示。
20. 复习提醒清单：5 行、3 条到期、掌握/待复查标签；点“记住了”后 intervalIndex 1→2、行与状态更新。
21. 复习内提醒开关：给 kp2“加入提醒”成功 → 再点移除成功；store actions 有 add/remove。
22. 切换到 B：标题/正文/16 个正式节点/B 自己的 `quizState`。
23. 回 A + 历史弹窗：4 个版本 + 3 条修订，预览旧模型版本。
24. 手工编辑：结论字段新增版本+修订、DOM 更新、旧值记录（35 个可编辑字段）。
25. 恢复：从历史选旧模型版，确认后追加 restore 版本、正式渲染回到旧内容、quizzes 清理。
26. 导出弹窗 + 打印窗口：默认 outline/marks/glossary 勾选、details 默认不勾；弹窗预览含当前结论、要点、自测题及答案、展开后的详细解释、大纲/重点标题。
27. 960×1000 窄屏冒烟：无页面错误、工具栏/内容仍渲染、无横向溢出（960 是现有外壳 `workspace-live.css` 的桌面 min-width）。
28. 最终隔离与稳定性：没有 page error、console error、未知 mock 请求或离开 mock origin 的请求；状态轮询与 store actions 均有记录。

注：A/B 主题/布局/字号步骤会写 localStorage（mock 的 fresh profile 内部），不会影响宿主真实浏览器 profile。

## Mock 路由（内存，不写磁盘）

`GET /api/classroom/state`、`GET /api/classroom/workspace/library`、`POST /api/classroom/workspace/select`；
`GET /api/classroom/learning/versions`（可带 `versionId` 取版本 artifact）、`GET /api/classroom/learning/revisions`、`POST /api/classroom/learning/restore`、`POST /api/classroom/edit`；
`POST /api/classroom/learning/quiz/result`、`POST /api/classroom/learning/glossary`、`POST /api/classroom/learning/generate`（mock 返回 409 `mock-no-cloud`，不做真实生成）；
`GET /api/classroom/learn/reminders`、`POST /api/classroom/learn/reminders/{add,result,remove}`；
`GET /api/classroom/study/search?q=...`；`GET /api/classroom/learn/links`、`POST /api/classroom/learn/links/{add,remove}`；
`GET /__mock/health`。

- 提醒“记住了”：在固定锚时间上按 `[1,2,4,5,7,15,30]` 天序列推进 `intervalIndex`，`consecutiveCorrect+1`，达到 3 次标为 mastered；“还不熟/忘了”重置连续正确与掌握。“待复查”下一点结果会清掉 recheck。
- add 对同一 session/item/version 幂等；mock 生成 `rem-mock-*`、`lnk-mock-*` 只存在内存。
- `store.actions` 记录所有写动作；`store.unknownRequests` 抓未知路由（最终必须为空）。
- mock **不调用真实模型、ASR、云端或真课堂存储**；`learning/generate` 也不会生成新内容。

## 未覆盖 / 明确限制

- 不验证真实 ASR/录音、云端总结、真实 AI 生成（mock 明确 409）、真实文件持久化和多用户/鉴权。只在内存 state 上验证前端 UI 与 API 形状。
- 不测试桌面外壳的登录/选课真实后端；`/kind:background` 背景弹窗、AI 问答、生成/取消按钮、学习关联的 UI 添加/移除按钮、拖拽节点、云端导出等未纳入这次 28 项；mock 路由/数据里有 link、generate 支持是留给后续扩展。
- 不覆盖 960px 以下：现有工作区外壳本身声明 `min-width:960px`；更窄视口可能出现旧外壳的页面级横向滚动（实测 900px 时 `scrollWidth` 比视口大 60px，截图确认新学习面板本身仍能纵向堆叠渲染）。这不是 v0.9 学习层的新增回归，但移动端需要另行适配后再验收。
- 这是 DOM/状态断言 + 一次性冒烟截图，不是像素级视觉回归基线；未做完整无障碍/色彩对比审计。
- 截图默认清理，不属于产品交付图，不打包；`acceptance-report.json` 为最近一次运行的证据。

## 验收过程中发现并反馈给前端的生产 UI 问题

以下由本工具发现，按代理边界只报告、没有改生产文件：

1. 提醒弹窗首次渲染 `busy is not defined` → 已由 ui-learning 修复。
2. `ui.reminderBusy=''` 时 `busy=''` 传入 `disabled` 被 `h()` 当成布尔属性写出，弹窗所有“记住了/还不熟/移除提醒”按钮始终 disabled → 已反馈并由 ui-learning 修复。
3. 正式导图顶部 `#nodeCount` 仍按旧原始 `mindmap.nodes` 数量显示“5 个知识点”（A 状态），而实际绘制 18 个 `learning.mapNodes`、页脚显示 17 个正式知识点；来源 `workspace-live.js:189` 未改用 `displayMapNodes(st)` → 已定位并报 ui-learning/lead，**由前端修复并重建，复测显示 17，harness 已加第 28 项断言防回归**。

## 本次实测结果

最后一次运行命令（在仓库根目录，最新前端构建，`workspace.html` 359663 bytes）：

```powershell
node tests/v090-ui-harness.mjs
```

- **`RESULT 28 passed, 0 failed / 28 checks; screenshots: 12`，退出码 0**（`finishedAt: 2026-12-23T02:17:47.792Z`）。
- 隔离证据：mock origin 为临时 loopback `http://127.0.0.1:65491/workspace.html`；45 次页面请求全部在该 mock origin；10 次 state 轮询；11 次 store 写动作（quiz、glossary×3、reminder-result、reminder-add、reminder-remove、select×2、edit、restore）；外部请求 0、页面异常/console error 0、未知 mock 路由 0。
- 清理证据：`browserClosed:true`、`mockClosed:true`、`profileRemoved:true`、`screenshotsRemoved:11`、`screenshotsKept:0`。12 次截图调用写入 11 个文件名（`09-history-modal.png` 在历史步骤里重复采集了一次，覆盖同一文件），默认运行后 PNG 全部删除；`output/` 只剩 `acceptance-report.json`（9277 bytes）。额外核对：`%TEMP%\classroom-v090-edge-*` 无残留目录，无命令行含 `classroom-v090-edge-` 的残留 `msedge.exe` 进程。
- 末尾两次完整运行的隔离/耗时略有波动（第一次 47 请求/11 轮询，第二次 45 请求/10 轮询），检查结果均为 28/28；以 `output/acceptance-report.json` 的本次记录为准。
- 完整逐项记录、`isolation.pageErrors` 与 `cleanup` 字段见 `output/acceptance-report.json`。

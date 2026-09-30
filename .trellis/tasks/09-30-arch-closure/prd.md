# 架构收口：残留边界清理

## Goal

把 ADR-0038 那一轮架构收敛之后**残留的边界问题清干净**：消灭第二份真相、第二条传输、第二套实现与悬空资源。

这是「收口」，不是重构：不引入新架构层（Repository / Factory / EventBus / JobRegistry / utilityProcess / 新 package），不改变用户可见行为（除下方明列的三处例外），不因为代码「不够优雅」而扩大范围。

## 源需求（用户 2026-09-30 提出，五项）

1. Renderer 业务请求未完全收敛到 `apiClient`
2. Anki 仍绕过 HTTP-first 边界，且 `main/index.ts` 自算 DB 路径
3. TTS runtime / 引擎生命周期存在悬空资源
4. CLI 与 Desktop 的搜索召回存在第二实现
5. 上一轮目录 / 架构重构留下文档与规则漂移

## 任务地图

| 子任务 | 交付物 | 顺序 |
| --- | --- | --- |
| `09-30-renderer-apiclient` | apiClient 扩错误体 + 通用 method；约 31 处直接 fetch 收敛；`coverUrl.ts` 收敛；`window.okashi` 白名单 gate | 1 |
| `09-30-anki-http-first` | `POST /api/anki/cards`；删 2 条死 IPC + 170 行浏览器模式第二实现；DB 路径改用 `resolveWorkspacePaths` | 2 |
| `09-30-tts-engine-lifecycle` | runtime 替换前停旧引擎；TTS 接入退出编排；`packages/tts` 两处泄漏修复；并发闸 | 3 |
| `09-30-search-recall-single` | `@okashi/jp-nlp` 新增参数化 `buildSearchCandidates`；desktop / CLI 改为调用；`isRecallContentPos` 入 core；CLI romaji bug 修复；召回 gate + 回归门禁 | 4 |
| `09-30-docs-drift` | AGENTS×3 / README×3 / glossary / search README / trellis spec / ADR 状态注记 / ADR-0039 / change-log 0.38.0 | 5（最后） |

1→4 之间无强依赖、可独立验收；**5 必须在 1–4 全部落地之后**（1/2 会改变 `window.okashi` 面，4 会让 `packages/search/README.md` 失效）。Trellis 父子结构不表达依赖，该顺序由各子任务 `implement.md` 显式声明。

## 环境定位（2026-09-30 用户新定的策略，优先级高于本文件其余关于浏览器模式的表述）

- **Electron 桌面壳 = 唯一的产品运行环境**（main + preload + renderer）。所有产品行为、验收标准与回归判据都只针对它。
- **`pnpm dev:desktop:browser` = 开发辅助环境**，不是产品运行目标。
- 由此得出三条规则：
  1. **不为浏览器模式新增产品能力**，也**不为它保留第二实现** —— `useAnki.ts:37-210` 那 170 行正是「只为浏览器模式存在的第二实现」，删除它是本策略的直接推论，而不是需要权衡的取舍。
  2. **浏览器模式的完整性不作为验收标准**。子任务验收里凡「浏览器模式下功能 X 可用」的条目一律降级为观察项。
  3. **但它作为开发工具必须仍然可用**：页面能加载、控制台无 error。这是「开发辅助环境」这个定位的最低要求，不是产品要求。保留 `apps/desktop/AGENTS.md:67` 那条既有的全局检查，但**不再逐功能验证**。
- ⚠️ 现有的浏览器模式降级守卫（`useSettings.ts:242-243,263,284,316`、`useDictionaries.ts:63-64`、`useTtsEngine.ts:267-268` 的「当前模式不支持…」提示）**保留不动** —— 它们零成本、且让开发辅助环境不至于无声失败。本策略禁止的是「为它新增/维护第二路径」，不是「删掉已有的廉价守卫」。

## 全局约束（对所有子任务生效）

- 保留 ADR-0038 四条边界，不新增架构层。
- 优先消灭「第二份真相 / 第二条传输 / 第二套实现 / 悬空资源」；其它问题一律记债不动。
- 每项修改同步类型、调用方、测试与必要文档。
- 校验类验证一律用**临时夹具目录**，不得拿真实曲库根当「应当失败」的输入。
- 重命名 / 移动文件必须**单独一个 commit**（`git mv`），严禁与内容修改混在一起。
- 审计中新发现的清单外违规：**默认只记债**（写入 `closure-notes.md` §债务），只有当它阻塞本子任务收口时才动，且必须在 change-log 单独说明。

## 行为改变的三处明确例外（其余一律零行为改变）

1. **hostname 从 `localhost` 统一到 `127.0.0.1`** —— 服务端只绑 IPv4（`apiServer.ts`），统一后消除 IPv6 偏好机器上的潜在失败。
2. **CLI 获得 romaji 归一化** —— `pnpm dev:cli -- search kawaii` 今天返回 `No result`，修复后与 desktop 一致。
3. **Anki 未预期异常的错误文案不再带 Electron IPC 包装前缀** —— 走 IPC 时 main 抛出的异常会被 Electron 包成 `Error invoking remote method 'anki-submit-card': Error: <msg>`，用户看到的就是这一长串；改走 HTTP 后 500 + `{error: <msg>}`，`apiErrorMessage` 取到干净文案。这是**离开 IPC 的必然结果**（无法、也不应该在 HTTP 上复刻 Electron 的包装格式），且是单向改善。仅影响「未预期异常」路径——领域失败（AnkiConnect 不可达等）本来就走 `{status:'error', message}` 带内返回，文案不受影响。

> 原先这里还有一条例外「浏览器模式 Anki 获得音频切片」。按 §环境定位 的新策略，**浏览器模式不是产品运行目标，因此它的行为变化不构成产品行为改变**，该条已移除。删除 `useAnki.ts` 那 170 行第二实现后浏览器模式 Anki 会顺带走同一条 HTTP 路由并获得音频——这是免费的副作用，不需要验证、不记例外。

## 跨子任务验收标准（父任务持有，最终集成复核）

**复核状态（2026-09-30）：全部通过。** 证据见各子任务的 `baseline.md` / `main-session-verification.md`。

- [x] `pnpm check:architecture` 全绿（**五条**门禁 `violations=0 exemptions=0`），且**无 `arch-gate:allow-*` 豁免残留**
- [x] `pnpm typecheck`（9/9 Done，零 error）与 `pnpm test`（无失败）全绿
- [x] `pnpm --filter @okashi/desktop build` 成功（renderer bundle 1315.16 → **1304.81 kB**）
- [x] `grep -rn "new Database" apps/desktop/src/main` 只命中 `services/indexDb.ts`（5 处，含 1 处注释）
- [x] `grep -rn "okashi\.db" apps/desktop/src packages/*/src` 零命中
- [x] renderer 中除**已登记例外**外无直接业务 `fetch` —— 实测只剩 2 处：`apiClient.ts:67`（传输本体）与 `useTtsPlayer.ts:118`（媒体字节例外）。`useAnki.ts:42` 已随子任务 2 消失，例外清单从 5 条缩到 4 条
- [x] `window.okashi` 上除白名单外无业务成员，且由 `ipc-native-surface-only` 门禁断言（实测 preload 只剩 15 个原生面成员 + `getAppInfo`）
- [x] 搜索召回编排只有一份实现，且由 `single-recall-orchestration` 门禁断言（scope 含 `packages/cli/src`）
- [x] `pnpm check:search-recall` 绿：16 词 × {desktop, desktopWordLayer, cli} **逐位**等于 golden；desktop 端到端 16/16 一致；CLI 三词 stdout 与基线**逐字一致**（130 / 163 / 18 行）
- [x] 实机（`D:\VOICEVOX`，VOICEVOX 0.25.2）：4.1 正常退出回收 PID 6180 / 4.2 切 `enginePath` 回收 PID 25476 / 4.3 **用户自启 PID 28168 未被误杀** / 4.4 损坏路径 0s 返回 503 且 main 未崩 / 4.5 并发两个代启动只有 1 个 `run.exe` —— **全部通过**
- [x] **Electron 实机**（唯一产品运行环境）：`check:app-shell --cdp` **15/15**（七页导航 + 控制台零 error）；搜索 `可愛い` 58 条命中；点命中行 → `audio-file` **206** `audio/flac` + Range 定位；歌词联动渲染整首歌带时间戳歌词行；封面 13/13 加载（200 `image/jpeg`）；TTS `speak` 拿到 `audio/wav` 71,724 字节；Anki 路由 400/400/200/404 四探针全中（真实出卡因本机 AnkiConnect 无响应未能验证，见子任务 2 baseline）
- [x] `dev:desktop:browser` 按 Q36 降级为**开发辅助环境最低可用性检查**，不作产品验收项（未执行）
- [x] `change-log/0.38.0.md` 与 `docs/adr/0039-architecture-closure.md` 落地；ADR-0037（第四次修订）/ 0038（四条注记）/ 0001 / 0002 / 0007 / 0008 / 0011 均加**带日期注记**，`git diff --numstat docs/adr/` = **8 增 0 删**（正文零改动）
- [x] 冻结区零改动：既有 70 个 change-log 文件、`docs/architecture-audit-2026-09-29.md`、`.trellis/tasks/archive/`、`CONTEXT.md`、`package.json` 的 diff 为空；root `package.json` version 仍 **0.9.3**
- [x] 持久文档（AGENTS ×3 / README ×2 / glossary / ADR-0039 / change-log / `.trellis/spec`）**零处**引用 `.trellis/tasks/**`（任务目录会被归档，引用即制造新的漂移）
- [x] 文档中出现的每条 `pnpm <script>` 都在对应 `package.json` 的 scripts 里存在

## 已决决策（grilling 访谈 Q1–Q35，2026-09-30 全部按推荐采纳）

| # | 决策 |
| --- | --- |
| Q1 | 父任务 + 5 子任务；顺序写进各子任务 `implement.md`，不靠父子关系表达 |
| Q2 | 冻结**用户可见行为**，传输替换是预期内的。~~浏览器模式 Anki「可用 + 控制台 0 error」是验收目标~~ → **已被 Q36 取代**：浏览器模式是开发辅助环境，其功能完整性不作为验收标准 |
| Q3 / Q31 | 新建 ADR-0039（Anki 传输归属 / 召回单一实现 / TTS 引擎回收）；ADR-0037 与 0038 各加带日期修订注记，**只加不改正文** |
| Q4 / Q30 | 架构术语（业务通道 / 原生面 / 索引族 / 第二真相 / 收口）进 `docs/glossary.md`，**不进** `CONTEXT.md`（后者纯领域）；在 glossary 开头写明两份词汇表分工 |
| Q5 | 清单外违规默认只记债；仅当阻塞本子任务时才动，且 change-log 单独说明 |
| Q6 | 验证 = typecheck + test + check:architecture + desktop build + CDP 无头冒烟 + **真实 VOICEVOX 实机进程回收验证**；不做打包态验证（本次不碰 indexer / worker） |
| Q7 | 新增环境无关的 `tests/check-search-recall.mjs` + 根 `package.json` 入口 |
| Q8 | 提交按性质切：纯移动一个 commit、行为补齐一个 commit、文档一个 commit；`git mv` 严格分离 |
| Q9 | 「我们启的」身份**只活在内存**，接受会话内语义；**不**持久化 pid（pid 复用会误杀无辜进程） |
| Q10 | 退出用 `before-quit` + `preventDefault()` + **2s 硬上限**，到点放行 |
| Q11 | **允许改 `packages/tts`**（超时不 kill / 无 exit 监听两处只能在包内修）+ 补 `engine-manager.test.ts` |
| Q12 | CLI 自己 spawn 后不停引擎 → 记债不动（Q11 的超时 kill 会自动惠及 CLI） |
| Q13 | apiClient 只扩 ①读响应错误体 ②通用 method + body；**不加** blob / timeout |
| Q14 | `POST /api/tts/speak` 列为**媒体字节例外**，写进 AGENTS 例外清单，不进 apiClient |
| Q15 | 各调用点**原样保留**自己的失败契约（composable 内 catch `ApiError` 后映射） |
| Q16 | hostname 统一到 `127.0.0.1`，change-log 记为 bug 修复 |
| Q17 | `cover-file` 三处手抄收敛为 `renderer/utils/coverUrl.ts` |
| Q18 | 只删 `useTokenization` 的死 AbortController；`getAppInfo` **保留**（ADR-0038:36 明列）；`ankiGetSongLyrics` 归 Anki 子任务 |
| Q19 | apiClient 只做 transport，composable 保留缓存 / dedup / seq 守卫；删 composable 里的裸 fetch |
| Q20 | Anki：1 条活 IPC → HTTP；2 条死链直接删；170 行第二实现**删不移植**。按 Q36，那 170 行是「只为非产品环境存在的第二实现」，删除是本策略的直接推论 |
| Q21 | 删 `resolveDesktopDbPath` 与 legacy `.db` fallback，改用 `workspaceConfig.getWorkspacePaths().dbPath`；**不**在 core 补 legacy fallback |
| Q22 | ffmpeg 长请求保持**单次 await**，不改成 task + poll |
| Q23 | Anki 设置留在 localStorage、客户端传 `mediaPath` → **记债不动** |
| Q24 | 共享召回逻辑落 **`@okashi/jp-nlp`**，`packages/search` 完全不动（ADR-0017:30 禁止把 jp-nlp 拉进查询层） |
| Q25 | **参数化**保留分歧：`buildSearchCandidates({ normalizeRomaji, expandVerbForms, posFilter, includeSurface, wholeWordPreference })`，两边各传当前组合 + **单独修 CLI romaji bug** |
| Q26 | desktop 的 `isContentTokenPos` **原样搬进 core** 并改名 `isRecallContentPos`；core 从此有两个词性谓词，ADR-0039 说明理由 |
| Q27 | UniDic 标点泄漏（`補助記号` / `空白` / `symbol`）**记债不修** |
| Q28 | 修 CLI romaji bug |
| Q29 | gate 加三条：① `window.okashi` 白名单断言 ② `single-recall-orchestration`（scope 含 `packages/cli/src`）③ `tests/check-search-recall.mjs`；`fluent-ffmpeg` 子进程盲区**只登记豁免不改规则** |
| Q32 | 只给 ADR-0001 / 0002 / 0007 / 0011 加状态注记，不做全量 38 份梳理 |
| Q33 | `change-log/0.38.0.md` 一个文件（代码 + 文档合并）；**不碰** root `package.json`（0.9.3 与 change-log 已脱钩，ADR-0039 记一句） |
| Q34 | 文档修正范围 = 已证实为假的**当前规范**；`change-log/*`、`docs/architecture-audit-2026-09-29.md`、`.trellis/tasks/archive/**`、ADR 正文散文**冻结不改** |
| Q35 | 文档子任务排最后；1–4 各自把造成的文档失效点写进 `closure-notes.md` |
| **Q36**（2026-09-30 用户新增，晚于 Q1–Q35） | **环境定位策略**：Electron = 唯一产品运行环境；`dev:desktop:browser` = 开发辅助环境，**不是产品运行目标**。推论：①不为浏览器模式新增产品能力、不为它保留第二实现 ②浏览器模式功能完整性不作验收标准 ③但它作为开发工具必须能加载且控制台无 error ④既有的廉价降级守卫保留不动。详见 §环境定位 |

## Notes

- 五项的完整代码级审计证据（file:line）已在 2026-09-30 的 grilling 会话中获得，各子任务 `design.md` 引用其结论。
- 父任务**不是实现目标**；实现在子任务内进行。
- 运行期共享记录：`closure-notes.md`（文档失效点 / ADR 素材 / 新债务）。

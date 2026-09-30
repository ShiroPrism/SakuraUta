# 收口运行期共享记录

本文件由子任务 1–4 在执行过程中**追加**，子任务 5（`09-30-docs-drift`）消费它。
不要重写既有条目，只追加。每条注明来自哪个子任务。

- **【来自子任务 1】`no-ipc-business-search` 门禁的目标形态与启用时机**：现门禁只匹配 `search|wordStats`（`tests/check-architecture.mjs:71`），所以 `window.okashi?.ankiSubmitCard` 能通过。目标形态 = 断言 `window.okashi` 上除白名单（`pick-*` / `window-*` / `on*` / `getAppInfo`）外不得出现业务成员。
  ⚠️ **顺序约束**：必须等子任务 2 删掉 Anki 三个 IPC 方法**之后**才能启用，否则门禁立刻变红。子任务 1 **刻意没有用 `arch-gate:allow-*` 豁免来暂时放行** —— AGENTS.md 要求批次完成后删豁免收网，一开始就不引入豁免更干净。启用动作归子任务 2 的步骤 4。
- **【来自子任务 1】为什么 apiClient 只扩「读错误体 + 通用 method」而不做端点清单**：本模块收敛的是**传输决策**（基址、错误模型、JSON 解析），不是端点清单。绝大多数端点只有一个调用点，再包一层具名方法只是把路径字符串从 composable 搬进来，既不减少重复也丢掉就近可读性；只有需要额外整形的端点（`songLines` 解包 `{lines}`）才值得具名。这条要写进 ADR-0039，否则下一个人会来「补齐 API 方法」。
- **【来自子任务 1】媒体字节例外清单必须在 AGENTS.md 显式登记**：`audioUrl`（audio-file）/ `mediaUrl`（video-file，Range 流式）/ `coverUrl`（cover-file）/ `POST /api/tts/speak`（音频 blob + AbortController + generation 守卫）。前三类是 ADR-0038 决策 3 点名的例外，`/api/tts/speak` 与之同类（响应体是音频）只是触发动作是 POST。**不登记就会被当成「漏收」而被下一个人塞进 apiClient**，那会污染一个纯 JSON 契约的模块。
- **【来自子任务 1】基址单一真相**：新增 `renderer/utils/apiBase.ts`，业务 JSON（apiClient）与三个媒体 URL 构造器共用。此前有两份互相矛盾的真相（apiClient 用 `127.0.0.1`、其余全用 `localhost`），而服务端只绑 IPv4 —— `localhost` 在偏好 IPv6 的机器上会先解析到 `::1` 连不上。已由 `apps/desktop/tests/api-error-contract.test.mjs` 钉住。
- **【来自子任务 1】「六条曲库路径文案逐字不变」已从散文变成可执行断言**：`apps/desktop/tests/api-error-contract.test.mjs`（由既有 `check:renderer` 自动发现，无需新增根入口，环境无关）。钉住的核心不变量是「`ApiError` 有 detail 时 `message` **就是** detail 本身、不拼前缀」与「无 detail 时 `apiErrorMessage` 回落调用点默认文案、**不漏出**『（HTTP n）』尾巴」。ADR-0039 可把它作为「散文约束必然漂移、门禁不会」的又一实例（另一个是 `.trellis/spec/frontend/state-management.md:100` 自称已更正却仍是错的）。
- **【来自子任务 1】`/api/song-lines` 的响应类型曾有三份宽窄不同的描述**，其中 `apiClient.songLines` 声明成窄视图 `GojuuonSongLine` 是 `useSongLyrics` 无法复用、只能自己再拼一次 URL 与 `{lines}` 解包的**直接原因**。已把 `apiClient.songLines` 放宽到端点真实返回的 `SongLine`（`SongLine[]` 可赋给 `GojuuonSongLine[]`，故 `useGojuuon` 零改动）。ADR-0039 可把它作为「类型窄化会催生第二实现」的实例。main 侧那两份缺 `endTime` 的标注仍记在 §债务。

## §文档失效点

> 子任务 1–4 每造成一处文档失效，就在这里记一行：`文件:行 | 现在写的是什么 | 为什么失效 | 应改成什么`。
> 子任务 5 照此清单执行，并自己再全量扫一遍。

### 来自子任务 1（`09-30-renderer-apiclient`）

- `apps/desktop/AGENTS.md` §验证重点「改传输 / handler / apiClient」条 | 只写「业务一律 HTTP、新增 IPC 前确认属『原生面』三类」 | 收敛后 renderer 有了**显式登记的媒体字节例外清单**，且基址收敛到唯一一份 | 补：例外清单 = `utils/audioUrl.ts`（audio-file）/ `utils/mediaUrl.ts`（video-file）/ `utils/coverUrl.ts`（cover-file）/ `POST /api/tts/speak`（音频 blob + AbortController，见 `useTtsPlayer`）；基址只有 `renderer/utils/apiBase.ts` 一份，业务 JSON 与媒体 URL 共用
- root `AGENTS.md` §核心边界第 3 条 | 「renderer 唯一业务入口是 `renderer/utils/apiClient.ts`」 | 本次收敛后这句**才真正成立**（此前 16 个文件约 34 处裸 fetch） | 补一句基址单一真相与媒体字节例外清单的位置，指向 `apiClient.ts` 头部
- `.trellis/spec/frontend/state-management.md:96-100` | 声称 `preload.ts` 暴露 `search` / `wordStats` / `resolveAudioPath` / `getLibraryRevision` / Anki 三个方法 | 前四个**本来就不存在**（ADR-0038:37 已随迁移删除），Anki 三个将在子任务 2 删除；`:99` 还写 `localhost:3001` | 改为实际面（`pick-*` / `window-*` / `on*` / `getAppInfo`），并把 `:99` 改为「一律经 `renderer/utils/apiClient.ts`」。⚠️ `:100` 自称「已按实际通道更正」却仍是错的 —— 修正时留一句指向 `window.okashi` 白名单 gate，说明该清单不再靠散文维护

### 来自子任务 2（`09-30-anki-http-first`）

- `.trellis/spec/frontend/state-management.md:98` | 「…/ Anki 三个方法」 | 子任务 2 已删除 preload 的三个 Anki 桥，`window.okashi` 现在**只有**白名单成员（`getAppInfo` / `pick*` / `window*` / `on*`），且由 `no-ipc-business-search` gate 钉住 | 上面子任务 1 那行的修正现在可以落地为最终事实；补一句「该面由 `tests/check-architecture.mjs` 白名单断言，不再靠散文维护」
- `apps/desktop/AGENTS.md` §目录结构 `handlers/` 条目 | 列举 `mediaHandlers.ts`、`queryHandlers.ts`、`settingsHandlers.ts` 等 | 新增 `ankiHandlers.ts`（`POST /api/anki/cards`，transport-only）；`services/ankiService.ts` 的**下游从 IPC handler 变成 HTTP handler**（service 本体零改动） | handlers 列举处补 `ankiHandlers.ts`；§验证重点可补一行「改 Anki 链路：领域结果一律 200 + `AnkiSubmitResult`，只有 400（body 非法）/ 500（未预期）非 200；`apps/desktop/tests/anki-handler.test.mjs` 钉住形状」
- `apps/desktop/AGENTS.md` §本地约定「三方一致」 | `window.okashi` / HTTP API / Renderer 类型声明三方一致 | Anki 已从 `window.okashi` 面移到 HTTP 面；三方一致清单里 Anki 只剩「HTTP API ↔ Renderer 类型声明」两方（`shared/types/anki.ts` 仍是共享类型源） | 措辞不必改（规则仍成立），但举例时不得再拿 Anki 当 IPC 方法示例
- root `AGENTS.md` §核心边界第 3 条 / §改动入口表 | 「IPC 只承载原生面」 | 本次之后才**真正无例外**：renderer 裸 fetch 只剩 `apiClient.ts` 本体、`useTtsPlayer.ts`（媒体字节例外）、~~`useAnki.ts:42`~~（已删）—— 子任务 1 登记的例外清单第 5 条（外部 AnkiConnect）**随之失效，应从清单移除** | 子任务 5 更新例外清单为 4 条

## §ADR-0039 素材

> 需要进 ADR 的决策理由、被否决的备选方案、以及「无背景会让未来读者困惑」的点。

- **【来自 Q36 / 2026-09-30 用户新增策略】环境定位决策**：Electron 桌面壳 = **唯一的产品运行环境**；`pnpm dev:desktop:browser` = **开发辅助环境**，不是产品运行目标。
  - 需要新增一节决策，含两个被否决备选：①把浏览器模式当第二产品目标（否决理由：会导致为它维护第二实现 —— `useAnki.ts:37-210` 那 170 行就是这个决策缺失的直接后果，它只为浏览器模式存在，且行为与 main 侧分叉）②完全移除浏览器模式（否决理由：改 renderer 时不必起 Electron，作为开发辅助仍有价值，`vite.config.ts` 复用 renderer 段的成本极低）。
  - ⚠️ **ADR-0038:38 需要修订注记**：正文写「`dev:desktop:browser`（无 Electron 的纯浏览器联调）因此继续成立——这是 HTTP-first 相对 IPC-first 的**决定性优势**」。按新策略，浏览器模式不是产品目标，因此它**不能作为 HTTP-first 的主要理由**。HTTP-first 的正当理由应改述为「单一传输、消灭 IPC-or-HTTP 二选一、消灭第二实现」，浏览器联调可用只是**附带收益**。正文按冻结纪律不改。
  - ⚠️ **`apps/desktop/AGENTS.md:67` 是这条策略最关键的落点**：它今天写「`dev:desktop:browser`（无 preload）下**业务页可用且控制台 0 error**」，是**逐功能产品验收**的口径。正是这条口径让 Anki 的浏览器模式第二实现被长期当作"必须保留的支持"。改写为「开发辅助环境的最低可用性检查：能加载 + 控制台无 error + 不逐功能验收 + 不为它维护第二路径」。
  - 新增两个 glossary 词条：`产品运行环境（Product Runtime）` / `浏览器联调模式（Browser Dev Mode）`，并点出与 `原生面` / `业务通道` 的配套关系（`原生面` 只在产品运行环境存在，浏览器联调模式下天然缺失 —— 这正是它"辅助"而非"产品"的技术表现）。
  - 既有的廉价降级守卫（`useSettings.ts:242-243,263,284,316`、`useDictionaries.ts:63-64`、`useTtsEngine.ts:267-268` 的「当前模式不支持…」）**刻意保留**：它们零成本，且让开发辅助环境不至于无声失败。ADR 要写明这一点，否则下一个人会把它们当"为浏览器模式维护的产品降级逻辑"删掉。
- **【本次策略调整连带移除的一条例外】** 原父 PRD 的「行为改变例外之一：浏览器模式 Anki 获得音频切片」**已删除**。理由：浏览器模式不是产品运行目标，其行为变化不构成产品行为改变。删除 `useAnki.ts:37-210` 后浏览器模式 Anki 顺带获得音频，是免费副作用，不验证、不记例外。change-log/0.38.0.md 的例外清单因此从三条变**两条**（hostname 统一 + CLI romaji）。
- **【来自子任务 2】Anki 为什么必须从 IPC 迁走**：ADR-0038:36 的 IPC 保留清单是**封闭的**（`pick-*` / `window-*` / 事件推送 / `get-app-info`），Anki 三个方法不在其中 —— 迁移前代码与 ADR 直接矛盾且无任何 ADR 背书。迁移后 `window.okashi` 面**恰好等于**白名单，并由 `no-ipc-business-search` gate（本子任务启用）钉住；`browseAnkiMediaPath` 留下是因为它复用的 `pick-library-directory` 是**原生系统目录对话框**（决策 3 明列的原生面），不是 Anki 专属 IPC。
- **【来自子任务 2】为什么领域失败返回 200 而不是 4xx（design.md §1，重要判例）**：`POST /api/anki/cards` 对所有领域结果（成功 / 去重 append / AnkiConnect 不可达 / 数据库未就绪）返回 `200 + AnkiSubmitResult`（形状逐字不变），只有 body 非法 → 400、未预期异常 → 500。理由：「AnkiConnect 没开」「找到重复笔记」是**领域结果**不是 HTTP 层失败，renderer 靠 `result.status` 分支处理；映射成 4xx 会迫使所有调用方重写并改变错误语义。**HTTP-first 不等于把所有失败都变成 HTTP 错误码** —— 未来读者看到 200 里有 `status:'error'` 时，答案在这条。
- **【来自子任务 2】为什么不补 legacy `okashi.db` fallback（Q21）**：`data/` 实测只有 `okashi.sqlite`；其余全部模块（searchRuntime / libraryIndexer / dictionaryService / mediaHandlers / indexWorker）早已走 canonical 解析，只有 legacy 文件的机器上它们今天已经在用 `okashi.sqlite`。补 fallback 等于把没人需要的兼容分支提升为全局规则。删除 `resolveDesktopDbPath` 后 Anki **加入**既有行为（经 `getCurrentDbPath()` → `resolveWorkspacePaths`，自动获得 `settings.json` 优先级与 `OKASHI_DB_PATH` env override —— 迁移前 Anki 两者都无视）。
- **【来自子任务 2】ffmpeg 子进程是被批准的例外（Q29=d 落地形式）**：`ankiService.sliceAudio` 经 `fluent-ffmpeg` 在 main 起子进程，是 `no-child-process` gate 正则的盲区（只匹配 `spawn(` 等字面量）。**刻意不改规则、也不加 in-code 豁免标记**（gate 本来就不命中它，加 `arch-gate:allow-*` 反而制造需要收网的豁免）——「登记」的形式就是本条 + ADR-0039 正文：ffmpeg 切片是秒级、有终态回调、失败会以领域错误返回，属已批准的 main 侧子进程。
- **【来自子任务 2】为什么 Anki 只有 handler 形状测试、没有端到端测试（design.md §8）**：端到端需要真实 Anki + AnkiConnect + collection.media 目录 + ffmpeg，环境相关，违反「测试必须环境无关」。落地为 `apps/desktop/tests/anki-handler.test.mjs`（stub service，钉住 400/200/500 与领域结果透传，由既有 `check:renderer` 自动发现）。「Anki 无端到端测试」是**决定**不是疏漏。
- **【来自子任务 2】单次 await 而非 task+poll（Q22）的核验结论**：`apiServer` 的 `createServer`/`listen` 未显式设任何 timeout；Node 默认 `requestTimeout=300s` 只约束接收请求侧。ffmpeg 句级切片是秒级操作，落在安全区，无需 task+poll（task+poll 的先例是分钟级的 TTS 模型安装）。

## §文档失效点（续：Q36 环境定位策略）

- `docs/glossary.md:94` | 「曲库版本探测：IPC `library-revision`（桌面端）**或** HTTP `GET /api/library-revision`（浏览器模式）」 | **IPC 那条路已不存在**（preload 只有 `onLibraryUpdated` 事件推送；`libraryRevision()` 早在 `apiClient.ts:88`），且它把「HTTP = 浏览器模式专用」这个已被 ADR-0038 决策 3 否定的二分又写了一遍 | 改为「事件推送 `onLibraryUpdated`（原生面）+ HTTP `GET /api/library-revision`（业务通道，两种环境同源）」
- `apps/desktop/AGENTS.md:67` | 「`dev:desktop:browser`（无 preload）下业务页可用且控制台 **0 error**」 | 按 Q36 这是逐功能产品验收口径，与「浏览器模式是开发辅助环境」矛盾 | 改为开发辅助环境的最低可用性检查（见上）
- `docs/adr/0038-architecture-convergence.md:38` | 「…这是 HTTP-first 相对 IPC-first 的**决定性优势**」 | 浏览器模式非产品目标 ⇒ 不能作为主要理由 | **正文冻结**，加带日期修订注记（见上）
- `README.md:132` | 「Electron 模式与浏览器模式共用同一份产物」 | 事实无误，但易被读成两个并列的产品目标 | 补一句浏览器模式是开发辅助环境
- `README.md:62,81` / `apps/desktop/README.md:45,59` / `apps/desktop/AGENTS.md:57-58` / root `AGENTS.md:69` | 只写「浏览器模式」「纯浏览器联调」，未写定位 | 缺定位说明 | 统一补「开发辅助环境，非产品运行目标」

## §债务（本次不处理）

> 审计中发现、但按 Q5 规则不在本次范围内的问题。最终报告的「仍存在但暂不值得处理的债」直接取这一节。

- **CLI spawn VOICEVOX 后从不停止** —— `packages/cli/src/cli.ts:590`；`OKASHI_TTS_ENGINE_PATH` 只在 CLI 侧生效。与第 3 项同类泄漏，但不阻塞 desktop 收口。（来源：TTS 审计 / Q12）
- **Anki 设置只存 renderer localStorage，且 `mediaPath` / `ankiConnectUrl` 由客户端逐请求传给 main** —— `useUiPreferences.ts:41-44,168-179`；main 按 `mediaPath` 决定往哪写文件。loopback 服务器上的 SSRF + 任意路径写入面。迁 HTTP 不会让它变差，但也不修它。（来源：Anki 审计 / Q23）
- **UniDic 标点泄漏进搜索候选** —— `searchEngine.ts:67-74` 的排除式规则漏了 `補助記号` / `空白` / `symbol`（core 的 `isSymbolPos` 覆盖了这些）。只在换用 UniDic 词典时可观察；修它会改变召回，落在「不改变搜索行为」禁区内。（来源：搜索审计 / Q27）
- **`expandVerbForms` / `wholeWordPreference` 的 desktop ↔ CLI 分歧被参数固化，未被裁决** —— `change-log/0.3.0.md:22`（刻意移除動詞変形）与 `change-log/0.9.0.md:32`（分层预算含動詞変形）互相矛盾，说明该决策从未被干净地做过。裁决它需要产品判断，不该搭收口的车。（来源：搜索审计 / Q25）
- **`fluent-ffmpeg` 在 main 起子进程，是 `no-child-process` gate 的盲区** —— `ankiService.ts:286`；gate 正则只匹配 `spawn(` 之类（`tests/check-architecture.mjs:53`）。本次只登记豁免 + 在 ADR-0039 注明 ffmpeg 是已批准的 main 侧子进程，不改规则。（来源：Anki 审计 / Q29）
- **`packages/online-music/` 是孤儿目录** —— 只有 `dist` + `node_modules`，无 `package.json` / `src`。ADR-0038「明确不做 #5」已明令不碰。（来源：文档审计）
- **root `package.json` 版本 `0.9.3` 与 change-log 版本序列（0.37.1）早已脱钩** —— AGENTS.md「小修提修订号」按字面无法执行。本次不碰 package.json，只在 ADR-0039 记一句「以 change-log 为准」。（来源：文档审计 / Q33）
- **`/api/song-lines` 的响应形状有三份宽窄不同的类型描述**（来源：子任务 1 实施中发现）——
  `main/handlers/mediaHandlers.ts:246-249` 的 handler 参数类型是 `{time, rawText, rubyText?, romajiText?}`，**缺 `endTime`**；
  `main/services/songLibraryService.ts:71` 的返回类型同样缺 `endTime`，但 `:154` **实际构造了它**；
  `renderer/types/media.ts:10-22` 的 `SongLine` 是完整且正确的那份；
  `shared/types/gojuuon.ts` 的 `GojuuonSongLine`（`{time, rawText?}`）是**刻意的窄视图**，不算债。
  运行时真值 = `{time, rawText, endTime, rubyText, romajiText}`。main 侧两处标注漏了 `endTime` 却仍通过 typecheck，说明返回值字面量没被该标注约束住 —— 这是真的第二/第三份真相。
  **不修的理由**：修它要动 main + shared 类型，与 renderer 传输收敛无关、也不阻塞它（Q5：清单外违规默认只记债）。
  **建议修法**（留给后续）：在 `shared/types/` 建一个 song-lines 响应行类型，service / handler / renderer 三方共用，`GojuuonSongLine` 保留为 gojuuon 自己的窄视图。
- **`useTokenization.ts:153-156` 的 `AbortError` 分支不可达** —— signal 从未接进 fetch，不会产生 AbortError。留着无害；删除属清理而非收口。
  ⚠️ **同时纠正一处审计结论**：`fetchAbortController`（`:61,126-129,149`）**不是死代码**。它的 signal 确实没接进 fetch（所以不做网络取消），但 `:149` 用它做「本次请求是否已被更晚一次顶掉」的**陈旧守卫**，删掉会让旧响应覆盖新行的分词。子任务 1 的 prd/implement 里「删掉死 AbortController」那一条**作废**，实际处置 = 保留 + 加注释说明它不是死代码（已落地）。
- **⚠️ 给子任务 2 的前置纠正**：`AnkiCardModal.vue:149` **正在 import** `AnkiLyricLine`（`@shared/types/anki.js`）并用它标注 `/api/lyrics-metadata` 的响应。子任务 2 的 R2 写「删 `AnkiLyricLine`（若确认无其它消费者）」—— **前提不成立**，它有活的消费者。处置：保留该类型，或把它随 HTTP 响应类型重新安置；不要在 R2 里直接删。
- **【来自子任务 2 · 备注（非债）】迁移带来的一处可观察文案差异（改进向）**：service 抛错场景（如 `该笔记的 4 个例句槽已满，无法继续追加`、note type 创建失败）旧 IPC 路径经 Electron 包装成 `Error invoking remote method 'anki-submit-card': Error: <文案>` 展示给用户；新 HTTP 路径是 500 `{error: <文案>}` → `ApiError.detail` → 用户看到**干净文案**。所有 200 领域结果文案（成功 / append / AnkiConnect 不可达 / 数据库未就绪）逐字不变。change-log/0.38.0.md 记 Anki 迁移时顺带提一句即可。
- **【来自子任务 2 · 确认】上一条前置纠正已采纳**：`AnkiLyricLine` **保留**（活消费者：`AnkiCardModal.vue:149,171,223` 与 `AnkiCardPayload.selectedLines`）；`ankiService.checkAnkiAvailable` 同样保留（内部消费者 `submitAnkiCard:309`，只是失去了 IPC 外部调用方）。子任务 2 未删除任何有消费者的符号。

## §文档失效点（续：子任务 3 TTS 引擎生命周期）

### 来自子任务 3（`09-30-tts-engine-lifecycle`）

- `apps/desktop/AGENTS.md` §验证重点 TTS 条 | 现有三条硬约束①②③（离线置灰 / VVM 只补缺 / 清单按 core 版本 + 重启健康检查回滚） | 本次新增了「退出 / 切 enginePath 时回收本进程启动的引擎」行为，未登记就会被下一个人退回同步 `will-quit`（那样 Electron 会在 kill 中途直接退出，回收形同虚设） | 补**第④条硬约束**：应用内退出（before-quit 闸门，2s 硬上限）与切 `enginePath`（getRuntime 先换后停）时必须回收**本进程 spawn 的**引擎，用户自启的绝不被杀（`stopEngine()` 返回 false 不动手）；判据 = 任务管理器 PID 且**必须走应用内退出**（dev Ctrl+C 走 SIGINT，是已知残留缺口，不作为失败判据）。
- `docs/adr/0037-tts-engine-abstraction-and-interlude.md` 决策 5 | 「记录『本进程 spawn』身份，供重启归属判断」，对退出期回收只字未提 | 本次补上了退出期回收，且身份语义被限定为**只在会话内有效** | 加**带日期的修订注记**（正文不改，Q31=a）：退出期回收是决策 5「spawn 身份」概念的自然延伸；身份是纯内存字段，主进程被强杀后遗留孤儿与用户自启引擎不可区分，按「绝不误杀」只能永远不动它。
- `packages/tts/src/engine-manager.ts` 文件头 doc 与 `SpawnedChild` 注释 | 「可注入的 spawn 形状（只用到这三个成员）」 | 新增可选 `on?` 事件面（exit/error 监听） | 已随代码改为「这几个成员」并注明 `on?` 为可选的原因（既有测试替身没有事件面）。

## §ADR-0039 素材（续：子任务 3）

- **【来自子任务 3】为什么不持久化 spawn 身份（Q9=a，「会话内有效」是正确边界而非偷懒）** —— `wasSpawnedByUs()` 的真值是纯内存字段，应用崩溃/强杀后重启，仍在跑的孤儿与用户自启引擎**在信息上不可区分**。方案对比表（design.md §1 整段搬入）：
  | 方案 | 否决理由 |
  | --- | --- |
  | 持久化 pid（pid 文件 / settings 记一笔） | Windows 上 pid 会被系统复用；重启后按陈旧 pid 去 kill 有真实概率**杀掉无辜进程**，直接违反「绝不误杀用户引擎」这条最高优先约束 |
  | 按 exe 路径匹配杀进程 | 用户自启的引擎与我们的引擎**路径完全相同**，无法区分；等于无差别杀 |
  | 用端口占用反推归属 | 端口占用者可能是用户自启的引擎，同样无法区分 |
  | **接受会话内语义**（采纳） | 覆盖全部实际场景：正常退出、切 enginePath、spawn 失败、引擎自崩。只有「主进程被强杀」留下孤儿，而那种情况下应用本身也没机会做任何清理 |
  ⚠️ 这条必须进 ADR：有人会发现强杀场景的孤儿仍存在，然后试图"修好"它，很可能选到 pid 持久化那条危险路径。
- **【来自子任务 3】退出为什么用 `before-quit` + `preventDefault()` + 2s 硬上限，而不是把同步 `shutdown()` 改异步**：`stopEngine()` 是异步的（kill 后轮询 `/version` 至下线，上限 10s），`will-quit` 不 preventDefault 的话 Electron 会在 kill 中途直接退出；而 `shutdown()` 改异步会波及 SIGINT/SIGTERM/will-quit 三条接线，且 `server.close()`/`analyzer.terminate()`/`closeReadOnlyDbs()` 本来就是同步语义。**2s < 10s**，所以超时分支真实可达——引擎挂住时用户觉得应用「关不掉」比留一个孤儿更糟，到点必须放行（一次性标志先于 preventDefault 置位防重入死循环；`withTimeout` 超时后仍 **resolve** 保证 `finally → app.quit()` 可达）。
- **【来自子任务 3】dev 终端 Ctrl+C 是已知且被接受的残留缺口**：Ctrl+C 走 SIGINT，**不触发 before-quit**；引擎是 `detached:true + unref()` 起的，不在终端进程组里，Ctrl+C 后存活。处置 = 在 apiServer 的 SIGINT/SIGTERM 接线里追加 best-effort `shutdownTts()`（fire-and-forget，不阻塞既有同步 `shutdown()`），但**信号路径不保证回收**（进程可能在 kill 落地前退出）；**应用内退出才是受保证的路径**。实机验收必须以应用内退出为硬门禁，Ctrl+C 只作观察项——否则会把一个已知限制误判为失败。
- **【来自子任务 3】runtime 替换为什么「先换后停」**：`stopEngine()` 最长 10s，若先停旧再建新，这期间所有 TTS 请求都会拿到旧 runtime 或阻塞；先赋值新 runtime 再停旧的，新请求立刻可用。停旧失败被 `stopQuietly` 吞掉记日志——一次引擎卡死不得让 TTS 整体不可用。同理 `getRuntime`/`startEngine` 各加一个模块级 in-flight promise 杜绝双 spawn（第二个覆盖 `this.spawned`、第一个 child 句柄永久丢失）——这是最小必要编排，**不是**任务句柄抽象（ADR-0037 决策 5 / ADR-0038「明确不做」）。
- **【来自子任务 3】`ttsService` 的 runtime 替换与 `shutdownTts` 幂等不做单测、改靠实机清单覆盖的取舍**：desktop 侧测试需要 Electron 环境（`workspaceConfig`/`findWorkspaceRoot` 链路），成本高；包内 4 条新用例（超时清理 / 自崩清理 / 归属回归 / 迟到 exit 不误清新身份）已钉住归属模型的全部边界，服务层只剩「装配替换 + 停旧」的编排，由实机验收四项（正常退出 / 切 enginePath / 绝不误杀 / 损坏路径）+ PID 证据覆盖。操作手册已写进 `09-30-tts-engine-lifecycle/baseline.md` §四。
- **【来自子任务 3】`packages/tts` 修复的三处泄漏与既有测试兼容手法**：① spawn 超时先 kill + 清身份再抛错（顺序颠倒会让清理不可达）；② child 挂 `exit` 监听清身份，回调**必须比对 `this.spawned?.child === child`**（迟到的旧 child exit 不得清掉新 child 的身份）；③ 挂 `error` 监听吞掉（spawn 已消失的 exe 会异步 emit 'error'，无人监听会炸掉 main 进程；`existsSync` 预检只是 TOCTOU 保护）。`SpawnedChild.on` 做成**可选**成员 + 调用处可选链，既有 274 行测试的 fake child 零修改通过。`stopEngine()` 一字未改（归属模型的安全基石，被 `engine-manager.test.ts:261-271` 钉住）。

## §债务（续：子任务 3 新增/补充）

- **【来自子任务 3 · 补充既有条目】CLI spawn VOICEVOX 后从不停止**（`cli.ts:590`）：本次未动（Q12=a）；包内超时 kill 修复（R3）自动惠及 CLI 的超时路径。implement.md 步骤 4.6 的 dev Ctrl+C 实测结果**待主会话实机验证后补记**（baseline.md §四已给出操作指令）。
- **【来自子任务 3】端口被外部进程占用时 `ensureRunning` 可能把 spawn 身份记在一个没在服务的 child 上**：`/version` 探测只认端口不认进程，竞态窗口存在。本次刻意不修（父 PRD 非目标明列），记录在此。
- **【来自子任务 3】后台模型下载被退出打断时 `.part` staging 可能残留**（清理只在 catch 里跑，`ttsService.ts` 的 `startModelInstall`）：prd R5 给了「记债 or 顺带清理」二选一，**选择记债**——before-quit 预算只有 2s，删大文件可能超预算挤掉引擎回收；残留无害（下次安装同名模型会覆盖 staging）。

## §文档失效点（续：子任务 4 `09-30-search-recall-single`）

- `packages/search/README.md:12` | 「限制最多 16 个候选词」 | **假**：预算是 32、单一来源已收敛为 `@okashi/jp-nlp` 的 `SEARCH_CANDIDATE_BUDGET`，且**住在调用方**（`searchAny` 只 trim+dedup，`search/src/index.ts:109`） | 改为「预算 32 由调用方截断（desktop / CLI 各自 slice），常量单一来源于 jp-nlp」
- `packages/search/README.md:19` | 「`lt.surface IN (...)`」 | **假**：SQL 只匹配 `base_form` / `reading`（`search/src/index.ts:149`）；surface 从不参与匹配（CLI 的 `includeSurface:true` 是纯占预算的固化现状） | 更正为实际 SQL 口径
- `packages/search/README.md:41-43` | 「desktop 在上游负责候选生成」 | 本任务落地后**变为假**：候选生成收敛在 `@okashi/jp-nlp` 的 `buildSearchCandidates`，desktop 与 CLI 都只是调用方 | 改为指向 jp-nlp 编排 + `pnpm check:search-recall`
- root `AGENTS.md`「⚠️ 已知未收敛：搜索召回…两处已分叉」整段 | 描述 A-03 未收敛现状 | **已收敛，整段失效** | 删除，或改写为「已收敛（ADR-0039）：编排在 jp-nlp `buildSearchCandidates`，分歧以 `SEARCH_CANDIDATE_PRESETS` 固化，golden 门禁 `pnpm check:search-recall`」
- root `AGENTS.md` §常用命令 | 无搜索门禁入口 | 缺 `pnpm check:search-recall` | 补一行（改召回/候选口径必跑）
- root `AGENTS.md` §改动入口表「搜索召回 / 排序 / 跨语言汉字」行 | 只指 ADR-0008/0009/0010/0017 | 新增单一实现的落点与门禁 | 补「ADR-0039 + `pnpm check:search-recall`（golden 逐位比对）」
- `packages/AGENTS.md` §包职责 `jp-nlp` 条目 | 未含召回编排 | 新增职责：搜索召回候选编排（`buildSearchCandidates` + `SEARCH_CANDIDATE_PRESETS` + `SEARCH_CANDIDATE_BUDGET`） | 补该职责；同时 §验证重点「搜索/召回改动至少回归…」的散文词表改为**指向** `pnpm check:search-recall`（权威词表在 `tests/check-search-recall.mjs`，散文保留为人类可读摘要）
- `apps/desktop/AGENTS.md` §验证重点「改搜索 UI 或结果结构」条 | 散文回归词清单（权威清单见 packages/AGENTS.md） | 同上，门禁已脚本化 | 改为指向 `pnpm check:search-recall`；实机回归词保留
- `apps/desktop/AGENTS.md:41`「边界门禁…断言**四条**边界」 | check-architecture 现有**五条** gate（新增 `single-recall-orchestration`，依据 ADR-0039、首次覆盖 `packages/cli/src`，不属于 ADR-0038 四边界） | 措辞过期 | 改为「四条边界 + 召回编排单一实现门禁」或指向 `tests/check-architecture.mjs` 的 GATES

## §ADR-0039 素材（续：子任务 4 `09-30-search-recall-single`）

- **为什么共享编排落 `@okashi/jp-nlp` 而不是 `packages/search`**：ADR-0017:30 明确拒绝给查询层加 `@okashi/jp-nlp` 依赖——理由是会把 Lindera native 绑定拖进 `packages/search` 与它的单测（search 的 deps 至今只有 `@okashi/core` + `better-sqlite3`，本任务保持其**源码零改动**）。jp-nlp 本来就拥有全部变体原语（`expandKanaVariants` / `expandReadingCandidates` / `expandKanjiVariants` / `expandJapaneseVerbForms` / `normalizeJapaneseInput`）与 `analyzeForSearch`，编排放在原语旁边是最自然的内聚；新建 package 被 ADR-0038「明确不做」禁止。落点 = `packages/jp-nlp/src/search-candidates.ts`。
- **为什么用参数固化分歧而不裁决**：`change-log/0.3.0.md:22`（desktop **刻意移除**動詞変形）与 `change-log/0.9.0.md:32`（分层预算**含**動詞変形）互相矛盾 ⇒ 该决策从未被干净做过，裁决需要产品判断，不该搭收口的车。固化形式 = `SEARCH_CANDIDATE_PRESETS.{desktop,cli}`（**唯一** flag-set 真相）；golden 门禁直接消费同一份 presets，调用方与门禁不可能漂移；改 preset = 改 golden = 必须显式、独立 commit。⚠️ 局限：门禁不能防「调用方换用另一个 preset」（那会红 golden，因为两侧候选数组不同——实际上会被 golden 抓住，前提是新组合的输出与 golden 不同）。
- **为什么 core 有两个词性谓词**：`isContentPos` = **包含式**白名单（ADR-0013/0017 词频统计与展示口径，只认 `CONTENT_POS_HEADS`）；`isRecallContentPos` = **排除式**规则（召回口径：只排 `助詞/助動詞/記号`，放行 `unknown`/`接続詞`/`感動詞`）。**合并它们会静默改变召回**——候选集与「整词优先早退」判定（`shouldPreferWholeWordSearch` 用同一谓词）都会变。`packages/core/tests/pos-taxonomy.test.ts` 用**对照断言**钉住两者对 `unknown`/`接続詞`/`感動詞` 答案相反；搬迁三步语义（① `pos?.trim() ?? ''` ② **空串返回 false** ③ 前缀排除）逐步有用例（丢②会让 pos 缺失 token 从排除变放行）。
- **jp-nlp → core 新增依赖边的理由（R5 采纳方案，未退备选）**：AGENTS.md 记载的依赖方向就是 `core ← 其余包`；core 零依赖 ⇒ 结构上不可能成环；ADR-0017:30 反对的是反方向（search → jp-nlp）。验证：`pnpm install` 链接、core/jp-nlp build、全量 typecheck、`pnpm test`、CLI 实机（dev:cli 走 dist）全绿，无构建/打包问题 ⇒ **注入谓词的备选方案未使用**。
- **golden 逐位比对作为「零行为改变」证明的方法论**：候选生成是纯函数（词 → 分析 → 候选数组），golden 不需要曲库 DB、只需 pin 版本词典。流程 = 先纯提取两边内联编排 → 临时脚本 dump **当前真实代码**的候选数组（13 词 × desktop/desktopWordLayer/cli）→ 建 builder + 委派 → 永久门禁 `tests/check-search-recall.mjs` **直接调 builder**（两套 preset，不依赖本地函数存在——规避 design §10 回滚陷阱）逐位比对（顺序敏感，因为调用方 `slice(0,32)` 使插入序可观察）。sha256 证据链：步骤 2 捕获 `5286639a…`，步骤 3/4 后 `sha256sum -c` OK（零改动）；步骤 5 独立变更（+3 探针、既有 13 词零变化，程序化断言）。纪律：**golden 变了绝不许改 golden**，先找第一个不同下标回 design §3bis 核对层序。
- **golden 的词典口径（环境无关性决策）**：门禁与捕获固定 **ipadic 默认 + cc-cedict 双路**，**不加载用户词典**（`data/user-dict` 是 gitignore 的用户数据）、不读 settings.json 的词典选择——否则 golden 随机器漂移。分工：golden 钉「编排逻辑」，CLI 实机基线（cli-baseline.txt）钉「生效词典下的端到端输出」。默认词典若变更，golden 需显式重捕获。
- **`single-recall-orchestration` gate 是启发式的局限**：pattern = 五个标识符（四个变体原语 + `SEARCH_CANDIDATE_BUDGET`）后接 `=` 或 `(`；防的是「在 desktop main / CLI src 里重新拼一套编排」这一具体复发形态。它**不能证明语义唯一**（改名局部变量、经中间模块转发可绕过）；`analyzeForSearch` 刻意不在列（共享原语入口，两边合法调用，重复的是分层编排不是分析调用）。语义唯一性由 golden 门禁补位：绕过 arch gate 重写编排的人仍会在改 builder 时撞红 golden。import 清单、`slice(0, SEARCH_CANDIDATE_BUDGET)`、注释行均不命中（夹具自检钉住「会红」与「不误伤」两面）。首次把 `packages/cli/src` 纳入 check-architecture 扫描。
- **整词优先早退的三条既有行为（别顺手"修"）**：① 早退是**调用方控制流**（`executeSearch` 内），不进 builder；② 早退 `searchAny(wordLayer)` **刻意不带 `primaryTerm`**（换了排序键——`search/src/index.ts:241-288` 的 whole-strength 打分依赖它）；③ 早退路径**刻意不做 32 预算截断**（正常路径才截）。②③ 都有代码注释 + golden 的 `desktopWordLayer` 条目（触发词 `食べて寝る`，实测触发判据成立）钉住。
- **builder API 形状决策（对 design §6 草案的改良）**：草案的 `wordLayerOnly` flag 未落地——照草案 desktop 需要**二次调用** builder（早退判定前后各一次），会产生第二次 `analyzeForSearch` 往返（WorkerAnalyzer 是跨线程请求），原实现没有。改为结果**恒带 `wordLayer` 字段**（L1 快照），`executeSearch` 只调一次；语义等价且更贴近现状。ADR 若引用 design §6 伪代码需按此更新。
- **R6（CLI romaji）的隔离证明**：翻转 `PRESETS.cli.normalizeRomaji` 后，既有 13 词 × 全部 golden 键**程序化断言零变化**；只有 `kawaii`/`damasu`/`itai` 的 cli 条目变化（`["kawaii"]` → `["kawaii","かわいい","カワイイ"]` 等）；实机 `dev:cli -- search kawaii` 从 `No result` 变为有结果。design §8 担心的「归一化溢出到非 romaji 输入」**未发生**（中止判定未触发）。
- **CLI 的 hangul 输入在 R6 后仍然等价（实测，非假设）**：CLI preset `hangulGuard:false` + `normalizeRomaji:true` 下，谚文输入经 wanakana `toKana(...,{IMEMode:true})` 与 `toHiragana` 均**原样透传**（node 实测 identity）⇒ `normalizedWord === originalWord === hiraganaWord`，forms 与修复前一致、分析文本等价（analyzeForSearch 内部 trim）。desktop 的 hangulGuard 是为「绕过 wanakana」存在的守卫，CLI 无守卫也行为等价；词表无谚文探针，此等价性由实测记录在此而非 golden 钉住。

## §债务（续：子任务 4 新增/补充）

- **【来自子任务 4 · 状态更新】UniDic 标点泄漏进搜索候选（Q27）**：规则本体已从 `searchEngine.ts:67-74` 搬进 core（`isRecallContentPos`，零行为改变）；泄漏面不变（`補助記号`/`空白`/`symbol`/`SY` 不被排除式规则覆盖）。已由 `packages/core/tests/pos-taxonomy.test.ts` 的显式用例**钉成「有意为之」**（含 `isSymbolPos` 对照，注明修它必须连 core 测试 + 召回口径一起显式变更）。仍只在换 UniDic 时可观察；本次不修。
- **【来自子任务 4 · 状态更新】`expandVerbForms` / 整词优先 的 desktop ↔ CLI 分歧**：已固化为 `SEARCH_CANDIDATE_PRESETS` 的 flag 组合（jp-nlp 单一来源），golden 钉住两套输出。**裁决仍待产品判断**；裁决时改 preset + 独立 commit 更新 golden（既有词条目变化必须在该 commit 内可解释）。
- **【来自子任务 4 · 无新债记录】R6 中止判定未触发**：CLI 打开 `normalizeRomaji` 后既有 13 词 golden 零变化（程序化断言），「romaji 归一化溢出到非 romaji 输入」的风险**未成为事实**，不记债。

## §消费确认（子任务 5 `09-30-docs-drift` 追加，2026-09-30）

> 逐条标明每个 §文档失效点 的处置。「本子任务」= 09-30-docs-drift；证据与偏差说明详见该任务 `baseline.md`。

### §文档失效点（子任务 1）

- `apps/desktop/AGENTS.md` §验证重点「改传输 / handler / apiClient」条 → **主会话已修**（媒体字节例外清单 + `apiBase.ts` 单一基址均已写入 `:67`）。
- root `AGENTS.md` §核心边界第 3 条（补基址单一真相与例外清单位置）→ **已修（本子任务）**：例外清单四项 + 「登记在 `apiClient.ts` 头部」+ `apiBase.ts` 唯一。
- `.trellis/spec/frontend/state-management.md:96-100` → **主会话已修**（15 个原生面成员 + 指向 `ipc-native-surface-only` 门禁 + 「本节已两次与代码不符」的教训说明）。

### §文档失效点（子任务 2）

- `state-management.md:98` Anki 三方法 → **主会话已修**（同上；「不再靠散文维护」已写明）。
- `apps/desktop/AGENTS.md` handlers 条目补 `ankiHandlers.ts` + ankiService 下游说明 → **主会话已修**；建议的 §验证重点「改 Anki 链路」行 → **已修（本子任务）**（200+`AnkiSubmitResult` / 400 / 500 口径 + `anki-handler.test.mjs` + 「不做端到端是决定」）。
- §本地约定「三方一致」收窄 → **主会话已修**（只有原生面需要三方一致；不再拿 Anki 当 IPC 示例）。
- root `AGENTS.md` 例外清单第 5 条（外部 AnkiConnect）移除 → **已修**：glossary「媒体字节例外」词条为 4 条（主会话）；root AGENTS 的清单落点由本子任务补齐（同上）。

### §文档失效点（续：Q36 环境定位）

- `docs/glossary.md:94`「曲库版本探测」→ **已修（本子任务）**：改为「事件推送 `onLibraryUpdated`（原生面）+ HTTP `GET /api/library-revision`（业务通道，两种环境同源）」，并带 ⓘ 0.38.0 更正说明（IPC 路径已随 0.37.0 C3 删除、二分已被 ADR-0038 决策 3 否定）。
- `apps/desktop/AGENTS.md:67` 浏览器模式验收口径 → **主会话已修**（最低可用性检查，不逐功能验收）。
- ADR-0038 `:38`「决定性优势」→ **已修（本子任务）**：带日期修订注记（附带收益而非主要理由；HTTP-first 的正当理由 = 单一传输、消灭二选一、消灭第二实现），正文零改动。
- `README.md:132` → **主会话已修**（`:136` 已注明开发辅助环境）。
- `README.md:62,81` / `apps/desktop/README.md:45,59` / root `AGENTS.md:69` → **主会话已修**；`apps/desktop/AGENTS.md:57-58` → **已修（本子任务）**（常用命令的 browser 行补「开发辅助环境，非产品运行目标」注释）。

### §文档失效点（子任务 3）

- `apps/desktop/AGENTS.md` TTS 条第④硬约束 → **主会话已修**（commit `1d215d7`，含四项内联回归）。
- ADR-0037 修订注记 → **主会话已修**（第四次修订，链式状态行）。
- `packages/tts/engine-manager.ts` 头 doc / `SpawnedChild` 注释 → **已随代码修**（子任务 3 代码 commit 内）。

### §文档失效点（子任务 4）

- `packages/search/README.md:12`「16 个候选」→ **主会话已修**（commit `20b922e`）；其括注内「`handleSearch` 各自 `.slice(0, 32)`」→ **已修（本子任务）**为「`SEARCH_CANDIDATE_BUDGET` 单一来源于 `@okashi/jp-nlp`」（closure-notes 原条要求的完整形态）。
- `packages/search/README.md:19`「`lt.surface IN`」→ **主会话已修**。
- `packages/search/README.md:41-43`「desktop 在上游负责候选生成」→ **已修（本子任务）**：改为 jp-nlp `buildSearchCandidates` 单一实现 + 两侧传 `SEARCH_CANDIDATE_PRESETS` + desktop 只留整词优先早退控制流与按歌曲聚合 + 指向 `pnpm check:search-recall`。
- root `AGENTS.md`「⚠️ 已知未收敛」段 → **已修（本子任务）**：改写为「已收敛（ADR-0039，0.38.0）：单一实现 + PRESETS 固化（裁决待产品判断）+ 改口径必须过 `pnpm check:search-recall` 并记 change-log」。
- root `AGENTS.md` §常用命令补 `pnpm check:search-recall` → **已修（本子任务）**（并把 `check:architecture` 注释更新为五条门禁）。
- root `AGENTS.md` §改动入口表搜索行 → **已修（本子任务）**（搜索行补 ADR-0039 + golden 门禁；另加 Anki/传输边界/TTS 回收/环境定位 的 ADR-0039 独立行）。
- `packages/AGENTS.md` jp-nlp 职责 + §验证重点指向门禁 → **已修（本子任务）**（jp-nlp 补 `buildSearchCandidates`/`SEARCH_CANDIDATE_PRESETS`/`SEARCH_CANDIDATE_BUDGET`；core 补两谓词警告；搜索与跨语言两条改为指向 `pnpm check:search-recall`，词表保留为人类可读摘要；§常用命令补入口）。
- `apps/desktop/AGENTS.md` 搜索 UI 条 → **已修（本子任务）**（指向门禁，实机回归词保留为摘要；跨语言条同步）。
- `apps/desktop/AGENTS.md:41`「断言四条边界」→ **已修（本子任务）**（四条边界 + `single-recall-orchestration`，指向 `tests/check-architecture.mjs` 的 GATES）。

### 子任务 5 自行全量扫描新发现（清单外）

- `docs/glossary.md`「实词口径」引用 `searchEngine.ts` 的 `isContentTokenPos` → **已修**（core `isRecallContentPos` + 不得合并警告）。
- `docs/glossary.md`「契约多份拷贝」的「候选生成两套…已分叉」→ **已修**（追加 → 0.38.0 收敛注记，原审计文字保留）。
- `docs/glossary.md`「main-dev backend」注记的「四条门禁」→ **已修**（0.38.0 起五条）。
- `.trellis/spec/frontend/library-list-contract.md:12` / `type-safety.md:71` 的 `localhost:3001` → **已修**（`127.0.0.1`；type-safety 示例补 apiClient ingress 说明）。
- `docs/adr/0009` 正文的 `../plan/多字段双路召回策略.md` 死链 → **有意不修**（ADR 正文冻结；Q32=a 的注记范围限定 7 份，0009 不在列。已登记在 `09-30-docs-drift/baseline.md` §四，留待后续批次）。
- `tests/check-search-recall.mjs` 头注释引用本任务目录（`.trellis/tasks/09-30-search-recall-single/design.md §3bis`）→ **有意不修**（源码，本子任务禁改；归档后会成死引用，已登记在 baseline.md §五.4 建议后续代码批次内联层序说明）。

### §ADR-0039 素材 / §债务 消费确认

- §ADR-0039 素材（子任务 1–4 + Q36 全部条目，含 apiClient 不做端点清单、媒体例外登记、200+status 判例、legacy fallback、ffmpeg 盲区、形状测试取舍、单次 await 核验、会话内归属对比表、2s 闸门、先换后停、Ctrl+C 缺口、ttsService 不单测取舍、包内三处泄漏、jp-nlp 落点、参数固化、两谓词、依赖边、golden 方法论与词典口径、门禁启发式局限、早退三条行为、wordLayer 形状改良、R6 隔离、hangul 实测等价、环境定位与否决备选、版本脱钩）→ **全部写进** `docs/adr/0039-architecture-closure.md`（hangul 等价记录落在 `change-log/0.38.0.md` §验证）。
- §债务（含子任务 3/4 续条，共 12 项）→ **全部写进** `change-log/0.38.0.md` §债务清单（Ctrl+C 缺口与 `.part` staging 残留在列；「AnkiLyricLine 前置纠正」与「文案差异备注」两条非债项已分别落在 ADR-0039 决策 2 与 change-log 例外之三）。
- 行为改变例外按最终口径记**三条**（hostname / CLI romaji / Anki 文案前缀）；「浏览器模式 Anki 获得音频」按 Q36 撤销的判断已在 change-log 与 ADR-0039 决策 8 说明。

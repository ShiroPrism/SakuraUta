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

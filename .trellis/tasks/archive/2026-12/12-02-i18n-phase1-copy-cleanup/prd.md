# Phase 1：全仓文案治理、精简与术语归一化

> 归属父任务：`12-02-i18n-support`。本阶段必须在 `Phase 2（12-02-i18n-phase2-i18n-runtime）` 之前完成并验收通过。

## 范围与边界

- **只做纯中文基线治理**，本阶段**不**引入 `vue-i18n` 或英文翻译包。
- **保留特制内容**：`TokenizerView.vue` 占位例句（`例：やりますね。\n悔い改めて。`）与 `useTokenizer.ts` 的 `SAMPLE_TEXT` 原样保留。

## 需求与验收标准

### 1. 缺陷、过时文案与脏字符串修复
- 移除 `OnlinePlaylistLinkImport.vue` 违反 ADR-0050 的「可在歌单详情中下载」过时提示。
- 修复 `TtsSettingsPanel.vue`（444–455 行）与 `main/handlers/ttsHandlers.ts`（116–200 行）仅判断 `ja`/`en` 导致中文/韩语错误显示「日语在线声音」或报错文本过期的问题。
- 消除 `SettingsLibrarySection.vue`（3 处）与 `GrammarSidecarPanel.vue`（1 处）模板中会原样渲染出的 Markdown 反引号 `` `.suta` ``。
- 消除 `useDictionaries.ts`、`useSettings.ts`、`useSearchHitContext.ts`、`usePlaybackOrchestrator.ts` 中 10 处会在无服务端 `detail` 时拼出「XX失败: XX失败」的自我重复错误前缀。
- 清理已退场浏览器模式的 5 处残余提示（`useSettings.ts` 4 处 + `useDictionaries.ts` 1 处）。
- 移除面向终端用户泄露开发命令或内部工具指示的文案（`TokenizerView.vue` 的 `pnpm fetch:dicts` / `mode =` / `unknown`、`TokenizerDictionaryPanel.vue` 的 `sha256 供回填` / `schema 回填` / `lindera` 内部术语等）。

### 2. Walküre 启动随机语录彩蛋
- 每次启动桌面应用随机选取 1 条 Walküre 语录，同时用于 `SidebarNav.vue` 品牌副标题（替换已过时错字「音乐で日本語を学ぶ」）与窗口标题 `document.title`（`SakuraUta - <slogan>`）。
- 副标题字体颜色使用对应角色官方主题色，悬停 `title` 展示角色名；在同一个应用会话内两处保持一致。

### 3. 冗余清理、长句精简与死文案清除
- 消除同屏复读与自明废话（`SettingsAnkiSection` 5 遍复读、`SettingsLibrarySection` 字幕 3 遍复读与自明目录说明、`SettingsGeneralSection`/`SettingsDictionarySection` 复述卡片标题、`PlaylistListPanel` 与 `PlaylistView` 双栏同义空态、`GrammarSidecarPanel` 重复诊断行、`WordStatsView` 重复筛选提示与表尾常驻加载提示、`NeteaseAccountPanel` 扫码无需密码、`LyricsTimelineEditBar` 禁用态废话、`LyricsMetadataPanel` 无标签占位、`GrammarBlockDetailPanel` 无额外说明分隔线、`LyricsDisplayPanel` 装饰性 `TIME`/`ON`）。
- 消除意义不明短标签（`"一致"`、`"起句"`、`"重叠"`、`"当前"`、`"库索引"`）改为清晰表述或移除。
- 精简设置页、语法分析 5 态提示、分词词典目录、词频/搜索空态及窄横幅（`RebuildBanner` 420px）超长多从句文案。
- 清理确认零消费的死文案与冗余中文请求标签（`importRows.ts` 未读 `hint`、`remoteAudioLabel`、`apiClient.ts` 3 个未使用具名方法、`useTokenization.ts` 不可达 `catch`、被吞错调用处的无用 `label`）。

### 4. 术语对齐 `CONTEXT.md` 与跨模块归一
- 统一 `词典形`（去掉 `WordDetailPopup` 对日语特判 `辞書形`）、`译文`（统一播放/元信息/字幕/段落面板开关与说明）、侧栏与标题栏 `分词调试`、`当前媒体 / 当前项`（底栏切歌在命中队列下显示 `上一句/下一句`，曲目队列下显示 `上一首/下一首`）。
- 统一网易云体系文案：`网易云账号 / 连接账号 / 账号歌单 / 我喜欢的音乐`，以及统一的 VIP 等级判定与展示格式（`黑胶 VIP` / `黑胶 SVIP`）。
- 统一本地 `音频/歌词/视频/字幕文件夹` 与 WebDAV `视频目录 / 字幕目录`，消除「扫描根 / 根目录」面向用户暴露。
- 本地化 `LyricsMetadataPanel`「复制全文」头标签（修复 `.suta` 也输出 `LRC Source:` 的问题）。
- 合并重复映射与格式化器：导航标题只保留 `SIDEBAR_ITEMS` 一份、合并平台名称映射、合并 `tokenDisplay.ts` 与 `grammarPanel.ts` 的重复词性表、复用时长 `m:ss` 格式化、统一文件大小格式（1024 进制带空格）。
- 统一标点与常用语：中文省略号 `…`、中文冒号 `：`、全角破折号 `—`、时间单位 `秒`、一致的空态前缀/句末标点与常用动作词（`清空`/`重试`/`折叠`/`点击`）。

### 5. 回归验证
- 同步更新受文案与测试断言影响的 `apps/desktop/tests/*.test.mjs`，确保 `pnpm --filter @okashi/desktop typecheck`、`pnpm --filter @okashi/desktop test` 与 `pnpm check:architecture` 全部通过。

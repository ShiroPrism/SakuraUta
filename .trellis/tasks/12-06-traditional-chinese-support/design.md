# 技术设计

## 基线和现有契约

规划基于 main f01e0f75283e488d8c00d2b3889a321ee6bc844c（2026-12-05），执行时以本地最新代码为准。必读 AGENTS.md、apps/desktop/AGENTS.md、ADR-0038、ADR-0083、ADR-0084、歌词 sidecar spec。已核对：
- apps/desktop/src/shared/types/locale.ts：UI_LOCALES、UiLocale、isUiLocale、normalizeOsLocaleToUiLocale、UiSettingsPatch。
- renderer/i18n/index.ts：getUiLocale 目前将非 en 一律归为 zh-CN，必须修复。
- renderer/i18n/locales/{zh-CN,en}.ts；main/i18n.ts 原生壳 Record<UiLocale, MainShellMessages>。
- main/services/workspaceConfig.ts：SettingsJson、patchSettingsJson、read/init/writeUiLocale；main/handlers/settingsHandlers.ts：GET /api/settings、POST /api/settings/ui（当前只允许 locale）；main/server/apiServer.ts 接线需同步核验。
- renderer/composables/useSettings.ts：uiLocale、loadSettings、saveUiLocale 的即时更新/失败回滚；SettingsView.vue 与 SettingsGeneralSection.vue；沿调用链核对 App/根组合模块和冷启动同步。
- renderer/utils/lyricLines.ts：buildDisplayLyricLines 将同时间戳译文映射到 translationText；renderer/types/lyrics.ts 的 DisplayLyricLine 没有独立 translationLanguage。
- packages/core/src/lyrics-grammar.ts：HydratedGrammarAnalysisV4 和 extensions.learnerLanguage；renderer/utils/grammarPanel.ts：effectiveMeaningUnitTextById、effectiveBlockMeaning、phrase override 与 buildGrammarPanelPresentation；GrammarSidecarPanel.vue 使用 computed 构造 presentation。

## A. 界面与设置

添加 zh-TW，系统首次启动 zh-TW / zh-Hant（含 HK/MO）可归为 zh-TW，zh-CN / zh-Hans 保持 zh-CN，已有有效配置优先，不修改外部音源偏好等 OS 路由。处理所有旧二元 locale 判断、Intl/HTML lang、原生菜单。完整静态 zh-TW.ts，可用 OpenCC 辅助初稿但人工校对台湾用语，保留插值、转义、特殊样例、品牌和日语原文，不在每次 t() 时转换语言包。扩充三语 key/placeholder parity。

继续 settings.json + HTTP-first，不扩充 preload。建议字段 convertSimplifiedContentToTraditional: boolean，缺省 false；locale 与开关可分别 patch，验证未知键、空 patch、类型错误；兼容旧仅 locale 请求，GET/POST 统一返回归一化状态。复用现有配置写入逻辑，防止快速切换请求乱序或覆盖其他设置；失败按最新请求状态回滚。有效条件 = locale === 'zh-TW' && flag。复用现有 Select/SelectTrigger/SelectContent/SelectItem/SelectValue 与 Switch，透传真实状态，主题控件不动。

## B. 简繁转换引擎

首选 opencc-js，执行时核对其实际 npm API、license、TS 类型、Electron renderer 打包兼容、词典体积；使用 cn → twp（台湾常用词汇）作为规划默认，无地区选择器。若发现术语转换改变教学含义可评估 tw 并记录取舍。仅在 desktop 所需层引依赖，更新 pnpm-lock.yaml；不引入原生模块、联网依赖或新 package。统一转换入口（如 renderer/utils/traditionalChinese.ts），复用 converter；可懒加载，确保切换时响应且不出现异步陈旧结果；仅在内容/开关变动时投影，复用 computed 或有界缓存，不为每行每帧重复转换。

## C. LRC

保留 useSongLyrics 原始缓存、SongLine、buildDisplayLyricLines 的原文/译文分类规则。沿实际消费者追踪 timeline、段落分词、metadata、进度预览、时间轴编辑、Anki 等，选择统一的显示派生层，仅外置 LRC 译文适用；若 buildDisplayLyricLines 被编辑/制卡等共用，应在其后派生展示数据而非改变原始投影。使用现有来源/语言元数据；必要时在展示 DTO 上增加可选译文语言/来源信息（不改存储 schema，兼容缺失）。不能将所有 translationText 认定为简中；纯汉字中日文不可仅凭 Unicode 或无假名判定，未知/歧义保守跳过并报告覆盖限制。原生繁中优先使用现有资源选择结果，不人为发明文件命名协议。不得转换 rawText、rubyText、romajiText、时间/行索引；不影响字幕或其他非目标资源。

## D. SUTA V4

仅在 learnerLanguage 明确 zh-CN（及经当前契约确认的等价简中标识）且有效开关开启时转换。保持原始 sidecar 读取、schema 校验、正文锚定、补水和缓存。对 hydrated 数据或最终 presentation 生成不可变展示投影；原始对象/learnerLanguage/contentHash 不改。优先在最终 block meaning 拼接后做转换，避免 textBefore 与 meaningUnit 连接处词组上下文丢失；正确处理 semanticOverride 与重复 occurrence。明确字段白名单：
- meaningUnits[].text、occurrences[].semanticOverride.{text,reason}（reason 若为学习者说明）、blocks[].meaning.parts[].textBefore、blocks[].notes；
- phrases[].{explanation,gloss,notes}、occurrences[].semanticOverride 同类字段及中文 reason；
- relations[].explanation、grammarNotes[].explanation、uncertainties[].message；
- alternatives、labels[].display 等仅在字段确为中文学习者说明时处理；原文候选、标签 namespace/key、role/register/type 等机器标识不转换。
- 保留 lines、sourceSegments（含补水 text）、surface、ID、confidence、时间、索引、schema、source 和未知扩展；不要递归转换所有 string。

保护中日混合：现有 ja-cross-line fixture 含「覚えている」表示记忆状态持续。应得到「覚えている」表示記憶狀態持續。结合明确引用标记、假名、已知 surface/原文片段匹配（长匹配优先），保守保护含歧义的引用或未标记片段；不能宣称通用语言识别可完全解决纯汉字日语。不得为了此任务升级 schema 或要求重生成资源。若必要，记录无法区分的自由文本限制。

## E. 热更新与非目标边界

显示适配只读取全局响应式有效开关，不污染原始缓存；依赖 locale/flag 变化重算当前内容，不清空选择、播放时间、语法面板位置或触发索引。核对文件编辑/制卡/搜索仍取原始数据。禁止对索引、NLP 或原始资源写入。使用临时夹具验证。

## 文档与取舍

更新 ADR-0083 的三语与内容转换独立开关决策、相关 Trellis spec、按仓库规范维护 change-log/版本（仅实现阶段）。保留 ADR-0084 V4 磁盘契约；如需调整设计，记录原因。默认关闭、zh-TW 与 twp 是规划决策而非用户指定的地区词汇偏好。原始 LRC 缺乏可靠语言信息的覆盖率、未标记混合文本保护以及依赖性能必须实测，不预先承诺 100% 识别。

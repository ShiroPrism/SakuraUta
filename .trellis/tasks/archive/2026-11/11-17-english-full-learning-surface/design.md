# 英语完整学习面与逐语言 TTS — 技术设计

## 1. 边界与常量

### 1.1 三个概念拆开

`packages/core/src/nlp-scope.ts` 改为：

```ts
export const FULL_LEARNING_NLP_LANGUAGES = ['ja', 'en'] as const;
export const DEFAULT_ROUTE_LANGUAGE = 'ja' as const;
export const JAPANESE_READING_LANGUAGE = 'ja' as const;

export type FullLearningNlpLanguage = (typeof FULL_LEARNING_NLP_LANGUAGES)[number];
export type DefaultRouteLanguage = typeof DEFAULT_ROUTE_LANGUAGE;
export type JapaneseReadingLanguage = typeof JAPANESE_READING_LANGUAGE;

export function isFullLearningNlpLanguage(lang: string | null | undefined): lang is FullLearningNlpLanguage;
```

删除 `FULL_LEARNING_NLP_LANGUAGE` 单数常量。调用点按语义迁移：

| 语义 | 常量 | 典型调用点 |
| --- | --- | --- |
| 完整学习能力 | `FULL_LEARNING_NLP_LANGUAGES` | 词卡 TTS / Anki、整句 TTS、词频读路径、搜索命中 Anki |
| 默认路由 / 兜底 token | `DEFAULT_ROUTE_LANGUAGE` | `packages/indexer` 的 route fallback、阶段一兜底 |
| 日语读音 / ruby / romaji | `JAPANESE_READING_LANGUAGE` | `metadataRomaji`、`songLibraryService` 的注音与句级罗马音 |

### 1.2 为什么不能保留单数别名

`packages/indexer` 现在把 `FULL_LEARNING_NLP_LANGUAGE` 当作“路由缺省值 / 兜底 token 语言”使用；英语加入完整学习面后，这个值仍必须是 `ja`，但它已经不再表达“完整学习面”。保留单数会让下一个人继续把两个概念混在一起。项目未发布，直接删别名，不写兼容层。

## 2. TTS

### 2.1 共享契约

`apps/desktop/src/shared/types/tts.ts`：

```ts
export type TtsLanguage = 'ja' | 'en';
export type TtsEngineId = 'voicevox' | 'edge';

export interface TtsLanguageSettings {
  engineId: TtsEngineId;
  speed: number;
  voiceByEngine: Partial<Record<TtsEngineId, string>>;
}

export interface TtsSettings {
  languages: Record<TtsLanguage, TtsLanguageSettings>;
  voicevox: { port: number };
}

export type TtsSettingsPatch = {
  languages?: Partial<Record<TtsLanguage, Partial<TtsLanguageSettings>>>;
  voicevox?: { port: number };
};

export interface TtsEnginesResponse {
  language: TtsLanguage;
  activeEngineId: TtsEngineId;
  engines: TtsEngineSummary[];
}

export interface TtsStatus {
  language: TtsLanguage;
  state: TtsEngineState;
  version: string | null;
  port: number | null;
}

export interface TtsVoicesResponse {
  language: TtsLanguage;
  state: TtsEngineState;
  voices: TtsVoice[];
}

export interface TtsSpeakRequest {
  lang: TtsLanguage;
  text: string;
  kind: TtsSpeakKind;
}
```

`TtsVoice.group`：VOICEVOX = 角色名；edge 日语 = `日语`；edge 英语 = locale（如 `en-US`）。

### 2.2 设置归一化与迁移

`apps/desktop/src/main/services/workspaceConfig.ts`：

- 新默认值：
  - `ja`: `{ engineId: 'edge', speed: 1, voiceByEngine: {} }`
  - `en`: `{ engineId: 'edge', speed: 1, voiceByEngine: {} }`
  - `voicevox.port`: 50021
- `readTtsSettings()`：
  - 优先读 `tts.languages.ja` / `tts.languages.en`；
  - 日语槽缺失时，用旧 `tts.engineId` / `tts.speed` / `tts.voiceByEngine` 作为回退；
  - 英语槽缺失时使用默认值；
  - 忽略旧 `enginePath` / `voiceId`，不迁移。
- `writeTtsSettings(patch)`：
  - 先 `readTtsSettings()` 得到归一化全量；
  - 对 `patch.languages[lang]` 做逐字段合并，`voiceByEngine` 再按 engine 浅合并；
  - 对 `patch.voicevox.port` 更新共享端口；
  - 写回完整 `tts` 对象，旧顶层字段自然消失。
- `en.languages.en.engineId` 必须是 `edge`；读取时若为 `voicevox` 归一为 `edge`，写入时 handler 拒绝。

### 2.3 edge client locale

`packages/tts`：

- `EdgeClient.listVoices(localePrefix: string)`，`NodeEdgeTtsClient` 内部缓存按 localePrefix 分桶。
- `toEdgeVoices(raw, localePrefix)` 过滤 `voice.Locale.startsWith(localePrefix)`：
  - 日语：`ja-JP`
  - 英语：`en-`
- `cleanEdgeVoiceName` 去掉任意 `^[a-z]{2,3}-[A-Z]{2}-` 前缀，再处理 `Neural` 后缀。
- `createDefaultTts` 从 `voiceShortName` 推导 locale（`en-US-AriaNeural` → `en-US`），传给 `node-edge-tts` 的 `lang`；不再硬编码 `ja-JP`。
- `EdgeTtsEngine` 构造参数 `{ client, localePrefix, group: string | ((voice) => string) }`。`ttsService` 创建两个实例：
  - ja: `localePrefix='ja-JP'`, `group='日语'`
  - en: `localePrefix='en-'`, `group=(voice) => voice.locale`

### 2.4 主进程服务

`apps/desktop/src/main/services/ttsService.ts`：

```ts
getEngines(language: TtsLanguage): Promise<TtsEnginesResponse>
getStatus(language: TtsLanguage): Promise<TtsStatus>
listVoices(language: TtsLanguage): Promise<TtsVoicesResponse>
speak(language: TtsLanguage, text: string): Promise<SynthesizeResult>
```

- 支持的引擎：
  - `ja`: `voicevox` + `edge`
  - `en`: `edge`
- 当前引擎 = `settings.languages[language].engineId`。
- VOICEVOX 仍只使用共享 `voicevox.port` 与共享 runtime；英语不会创建 VOICEVOX runtime。
- 声音选择 = `settings.languages[language].voiceByEngine[engineId]`，不存在时回落该语言声音列表第一个。
- 语速 = `settings.languages[language].speed`。
- 缓存键不变：VOICEVOX 用 `voicevoxCacheKey`，edge 用 `edgeCacheKey`；edge 的 voice id 自带 locale，因此键天然按语言隔离。
- 错误不跨语言回退：英语 edge 失败不得悄悄改用日语声音。

### 2.5 HTTP

`apps/desktop/src/main/handlers/ttsHandlers.ts`：

- `GET /api/tts/engines?lang=ja|en`
- `GET /api/tts/status?lang=ja|en`
- `GET /api/tts/voices?lang=ja|en`
- `POST /api/tts/speak` body `{ lang, text, kind }`
- 缺省 / 非法 `lang` 返回 400；不默认成 `ja`，避免静默读错声音。
- `POST /api/settings/tts` 接受新 patch 形状：
  - `languages.<ja|en>.engineId`
  - `languages.<ja|en>.speed`
  - `languages.<ja|en>.voiceByEngine.<engineId>`
  - `voicevox.port`
  - 未知键、非法引擎、英语 voicevox、越界语速都返回 400。

### 2.6 Renderer

`useTtsEngine(language: Ref<TtsLanguage>)`：

- 每次 `loadAll` 都带 `?lang=`；
- `activeEngineId` 描述该语言当前引擎；
- `voices` 只含该语言声音；
- `connectedNoticeText` 的引擎名 / 版本按该语言状态。

`useTtsPlayer`：

- `engineOfflineByLanguage: Record<TtsLanguage, boolean>`，暴露 `isEngineOffline(lang)`。
- `refreshEngineState(lang?: TtsLanguage)`：无参刷新两种语言；有参只刷新一种。
- `requestSpeech(text, kind, lang)` 发送 `lang`；503 只标记该语言离线。
- `speak(text, key, kind, lang)`；`speakLines(lines, kind, queueKey, lang)`。
- 队列运行态增加 `queueLanguage`，预取与逐段合成复用同一语言。
- 失败 / 停止 / 插曲收尾语义不变。

设置面板：

- `TtsSettingsPanel` 顶部语言 Tab（日语 / 英语），默认日语。
- 每个 Tab 的引擎行：
  - ja: `edge`, `voicevox`
  - en: `edge`
- 声音 / 语速 / 引擎都写 `languages[activeLanguage]`；VOICEVOX 端口只在日语 Tab 显示，缓存清理共享。
- 切换 Tab 重新 `loadAll`，并 `ttsPlayer.refreshEngineState(activeLanguage)`。

调用方：

- `WordDetailPopup`：语言取 `selectedToken.lang`（`ja` / `en`）；`ko` / `zh` 不显示 TTS。
- `TokenizationPanel`：语言取 `lineTokens.language`；只对 `ja` / `en` 显示整句朗读。
- `LyricsMetadataPanel`：语言取 entry 的 `language`（由主进程补）；只对 `ja` / `en` 显示逐行 / 所选朗读。
- `TokenizerView`：语言取结果引擎语言；只对 `ja` / `en` 显示。
- 所有离线 tooltip 改成语言中性文案（如“TTS 引擎未连接，请到设置页检查”），避免英语 edge 离线时提示“VOICEVOX 未启动”。

### 2.7 CLI

`packages/cli` 的 `tts` 子命令：

- 新增 `--lang ja|en`，缺省 `ja`。
- 引擎优先级：`--engine` > `settings.tts.languages[lang].engineId` > `edge`。
- 声音优先级：`--voice` > `settings.tts.languages[lang].voiceByEngine[engineId]` > 该语言第一个声音。
- 语速默认取 `settings.tts.languages[lang].speed`，`--speed` 覆盖。
- 英语只允许 edge；`--engine voicevox --lang en` 直接报错。

## 3. Anki

### 3.1 全局目标

- Anki 配置保持语言无关：`useSettings` 只有 `ankiDeckName` / `ankiNoteType` 两个全局 ref；不再存在 `*Ja` / `*En`。
- `useUiPreferences` 只持久化全局 Anki 键；不新增 per-language 键。
- 语言不参与 Anki 配置选择，只参与卡片内容格式（reading / furigana / lemma / UPOS）。

### 3.2 内置卡组选择

`useAnkiProfileSettings` 保持单实例：

- 移除 `language` 参数与按语言 storage key，恢复单一 `${STORAGE_KEY}`；
- `builtinProfiles` 载入 registry 全部内置 profile；
- `profileOptions` = 全部内置 profile + “自定义映射”，不按语言 / 当前模型过滤；
- 设置页“内置卡组”选择：
  - 选择内置 profile → `activeProfileId` 设为该 id，`deckName` 设为 `profile.defaultDeck`，并在实时 `AnkiCatalog.models` 中找匹配模型（`profile.match.modelName` + `requiredFields`）后设置 `noteType`；
  - 没有匹配模型 → 保留选择并给“刷新 Anki 数据 / 检查笔记类型”的可行动提示；
  - 选择“自定义映射” → 从当前笔记类型自动草拟通用 profile；
- `draftProfileFromModel(modelName, fieldNames, deckName)` 不再接收 language；通用映射保持 `highlight: { target: 'sentence', syntax: 'bold', wrap: 'b' }`，5mdld 的 furigana 只属于内置 profile；
- 修改字段 / 策略仍生成自定义副本，不修改内置 JSON；
- 内置 profile 的 `language` 字段只作来源元数据，不参与匹配。

### 3.3 主进程 profile 引擎

`apps/desktop/src/main/services/ankiProfileService.ts`：

- `getBuiltinProfiles()` 返回全部内置 profile；
- `matchProfile(modelName, fieldNames, profiles?)` 按字段形状 + 名称匹配；
- `findBuiltinProfileForFields(fieldNames)` 返回最贴近的内置 profile；
- `getBuiltinEggrollsProfile()` 仍定位 5mdld，但只作为内置 registry 的一员，不是按语言分支。

`apps/desktop/src/main/services/ankiService.ts`：

- `discoverEggrollsModel(url, override)` 按实时模型字段发现任意内置 profile；找不到时提示“请在设置页选择内置卡组或配置自定义映射”；
- `resolveAnkiTarget(payload)` 不再读取 `lang`；无 profile 时按字段发现，有 profile 时只校验 profile 与实时模型；
- `findDuplicateNote` / `appendToExistingNote` 使用目标 profile 或 5mdld 兜底，不再有语言分支；
- 英语不再有“自动发现直接报错”的特例；英语是否可用取决于用户选择的内置 / 自定义 profile 是否匹配其笔记类型。

### 3.4 Payload 与 UI

`apps/desktop/src/shared/types/anki.ts` 删除 `AnkiLearningLanguage` 与 payload / target 的 `lang`。

- `AnkiCardDialog` 不再接收 `lang`；只接收全局 `ankiDeckName` / `ankiNoteType` / `profile`；
- 默认牌组不再硬编码 `eggrolls-JLPT10k-v3`；空牌组 / 笔记类型在提交前给出可行动错误；
- 英语 Reading 为空，弹窗不显示 reading pill（现有条件渲染即可）；
- `SongHitsCard` 的 Anki 入口按 `isFullLearningNlpLanguage(token.lang)` 显示；target 只带 `baseForm` / `reading` / `songId` / `hitTime` / `pos`；
- `useWordDetailPopup.canCreateCard` 仍按 `isFullLearningNlpLanguage(selectedToken.lang)`；
- `ko` / `zh` 不显示 Anki；日语 / 英语都使用同一个全局 Anki 目标。

## 4. 词频

### 4.1 POS 口径

`packages/core/src/pos-taxonomy.ts`：

```ts
export const ENGLISH_CONTENT_POS_HEADS = ['NOUN', 'PROPN', 'VERB', 'ADJ', 'ADV'] as const;
export const ENGLISH_NOUN_POS_HEADS = ['NOUN', 'PROPN'] as const;

export const WORD_STATS_POS_HEADS = {
  ja: {
    content: ['名詞', '動詞', '形容詞', '形容動詞', '形状詞', '副詞'],
    noun: ['名詞'],
    verb: ['動詞'],
    adjective: ['形容詞'],
    adverb: ['副詞']
  },
  en: {
    content: ENGLISH_CONTENT_POS_HEADS,
    noun: ENGLISH_NOUN_POS_HEADS,
    verb: ['VERB'],
    adjective: ['ADJ'],
    adverb: ['ADV']
  }
} as const;
```

- `CONTENT_POS_HEADS` 保留为跨语言“实词”集合，但英语部分去掉 `PRON` / `NUM`；`isContentPos` 语义同步。
- 词频 SQL 使用 `WORD_STATS_POS_HEADS[lang]` 生成条件；`all` 不加 POS 条件，但仍排除 `unknown`、空 base、标点 / 符号。

### 4.2 查询

`packages/search`：

```ts
export type WordStatsLanguage = 'ja' | 'en';

export interface WordStatsOptions {
  lang?: WordStatsLanguage;
  // ...existing
}

export interface WordStatEntry {
  lang: WordStatsLanguage;
  // ...existing
}
```

- SQL 的 `lt.lang = ?` 参数化；不得把 `lang` 拼进 SQL。
- 英语 reading 选择为 `''`，不调用 `toRomajiFromKana`。
- 归并仍按 `base_form`；英语 `base_form` 已是 lemma。
- `WORD_STATS_POS_CONDITIONS` 按语言两套；英语 `content` 不含 `PRON` / `NUM`。

### 4.3 API 与 renderer

- `GET/POST /api/word-stats` 接受 `lang=ja|en`，缺省 `ja`；非法值回落 `ja`。
- `WordStatsApiEntry` / `WordStat` 增加 `lang`。
- `useWordStats` 增加 `language` ref（默认 `ja`），缓存签名加入 `lang`；`loadMore`、`openWordDetail` 都传语言。
- `WordStatsView` 工具条增加语言 Select；英语列隐藏 reading / romaji；骨架列适配。
- `WordStatRow` 按 `showReading` / `showRomaji` 条件渲染；点击详情时把 `lang` 带进 `TokenDetail`，使词频弹窗 TTS 路由正确。

## 5. 搜索结果空格

### 5.1 根因

`SongHitsCard.vue` 在词汇命中分支逐 token 渲染 `token.surface`，token 之间没有原文空白。日语不需要空格，掩盖了缺陷；英语表现为 `Learnhowtoletyougo`。

### 5.2 修法

在 `apps/desktop/src/renderer/utils/searchHighlight.ts` 增加：

```ts
export function buildTokenHighlightSegments(
  rawText: string,
  tokens: ReadonlyArray<{ surface: string; matched: boolean }>
): HighlightSegment[];
```

算法：

1. 从 `cursor = 0` 开始，按 token 顺序在 `rawText` 中 `indexOf(token.surface, cursor)`；
2. 找到时，把 `[cursor, found)` 的原文压成非命中段，再压入命中的 token 段，`cursor = found + surface.length`；
3. 找不到时跳过该 token（不推进 cursor），保留原文；
4. 结束后压入剩余原文；
5. 若没有任何 token 命中，返回 `[{ text: rawText, matched: false }]`。

`SongHitsCard` 词汇分支改为使用该函数；raw 模式继续使用现有 `buildHighlightSegments`。这样原文空格、标点、大小写全部保留，命中 token 仍有高亮。

### 5.3 边界

- 重复词：按顺序逐个定位，不会全部标到第一个。
- 缩写：tokenizer 保存的 surface 与原文一致时正常定位；找不到时宁可不高亮，也不拼接错误文本。
- 日语：原文标点会重新出现；这是“原文渲染”的正确结果，不是回归。
- 不在 renderer 重新分词、不改索引、不改 `rawText`。

## 6. 歌词元信息语言

`/api/lyrics-metadata` 的 entries 增加 `language: 'ja' | 'ko' | 'zh' | 'en' | null`：

- main 读取整份歌词后，用 `detectSongPrimaryLanguage` + `detectLanguage` 为每行标注；
- renderer `LyricsMetadataEntry` 同步字段；
- `LyricsMetadataPanel` 用 `entry.language` 决定 TTS 入口（ja/en 显示，ko/zh 隐藏），不再依赖 tokens 是否恰好存在；
- `AnkiCardDialog` 只消费 tokens 与全局 Anki 目标；payload 不携带语言。

## 7. 兼容 / 迁移 / 回滚

- 无数据库 schema 变更；英语 token 已在 0.74 写入。
- TTS settings.json 一次性归一化到 `languages`；旧字段不保留。
- Anki localStorage 继续使用旧的全局牌组 / 笔记类型键；旧的 per-language 键忽略，不再写新键。
- 词频 API `lang` 缺省 `ja`，旧调用不破坏。
- 回滚：代码可 revert；已迁移的 settings/localStorage 不会自动回滚，必要时用户重新选择一次声音 / 牌组。

## 8. 不做

- 不做英语 IPA / 音标数据源。
- 本版不新增英语专用内置卡组；内置卡组 registry 与语言无关，后续按社区使用量追加 JSON。
- 不做按文本自动猜语言；TTS 显式 `lang`。
- 不做日语 / 英语混合行的多声音分段朗读；一行仍由一个语言声音朗读。
- 不引入新的通用 JobRegistry、事件总线或第二套 TTS / Anki / 词频实现。

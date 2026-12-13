# Technical Design — Add Japanese UI Locale Support

## Architecture & Boundaries

This change follows `docs/adr/0083-i18n-architecture-and-copy-contract.md` strictly:

- **Shared Locale Contract (`apps/desktop/src/shared/types/locale.ts`)**: Single source of truth for `UI_LOCALES` (`['zh-CN', 'zh-TW', 'en', 'ja'] as const`), `UiLocale`, `isUiLocale`, and `normalizeOsLocaleToUiLocale`. Both `main` and `renderer` import from `@shared/types/locale.js`.
- **Main Process Native Shell (`apps/desktop/src/main/i18n.ts`)**: `MESSAGES: Record<UiLocale, MainShellMessages>` holds only macOS menu items and Electron native file/recovery/bootstrap dialog copy. No business logic or domain package coupling.
- **Renderer i18n (`apps/desktop/src/renderer/i18n/`)**: `index.ts` registers `ja` alongside `'zh-CN'`, `'zh-TW'`, and `'en'` in `vue-i18n` (`legacy: false`, `fallbackLocale: 'en'`). `locales/ja.ts` implements `MessageSchema` (`typeof zhCN`) with full static TypeScript verification.
- **Zero Boundary Expansion**:
  - `packages/*` remain completely untouched and locale-agnostic.
  - `preload` (`window.okashi`) remains closed at 13 members (`ADR-0038`); language updates continue flowing through HTTP `PATCH /api/settings` → `settingsHandlers.ts` → `onLocaleChanged` → `createMenu(locale)`.
  - `apps/desktop/src/renderer/styles/globals.css` (`--ok-font-ui`) remains untouched (`DESIGN.md` Locale-Stable Font Rule).

## Data Flow & Contracts

1. **Cold Start / Bootstrap**:
   - Main process reads `app.getLocale()` → `normalizeOsLocaleToUiLocale` (`parts[0] === 'ja'` → `'ja'`) → falls back to persisted `locale` in `data/settings.json` when valid (`isUiLocale`).
   - Renderer first frame reads `navigator.language` → `resolveRendererBootstrapLocale` → `normalizeOsLocaleToUiLocale` → sets `i18n.global.locale.value` and `document.documentElement.lang`, then reconciles with `GET /api/settings` response (`useSettings.ts`).
2. **Runtime Language Switch**:
   - User selects `日本語` (`value="ja"`) in `SettingsGeneralSection.vue` → `handleLocaleChange` validates `isUiLocale('ja')` → `onUpdateUiLocale('ja')` → `useSettings.saveUiLocale('ja')` sends `PATCH /api/settings { locale: 'ja' }`.
   - `settingsHandlers.ts` validates via `isUiLocale`, persists to `data/settings.json`, and invokes `onLocaleChanged('ja')` to rebuild the Electron menu (`createMenu('ja')`) and update `workspaceConfig.getCachedUiLocale()`.
   - Renderer calls `setUiLocale('ja')`, updating `i18n.global.locale.value = 'ja'` and `document.documentElement.lang = 'ja'`.
   - `shouldConvertSimplifiedContent` remains `false` because `getUiLocale() !== 'zh-TW'`; `SettingsGeneralSection.vue` hides the Simplified-to-Traditional switch.

## Japanese Translation & Terminology Guidelines

- **Tone & Register**:
  - Button labels, nav items, tabs, badges, column headers: concise natural UI nouns/verbs (e.g., `保存`, `キャンセル`, `確定`, `削除`, `閉じる`, `再試行`, `更新`, `設定`).
  - Hints, descriptions, status messages, error messages, dialogs: polite `です・ます` form matching modern Japanese desktop software conventions.
- **Core Domain Glossary**:
  - 音乐库 / 曲库 → `ライブラリ`
  - 搜词 / 搜索 → `語句検索` / `検索`
  - 文件夹 → `フォルダー`
  - 在线歌单 → `オンラインプレイリスト`
  - 词频统计 → `単語頻度`
  - 分词调试 → `形態素解析デバッグ`
  - 设置 → `設定`
  - 释义词典（Yomitan）→ `意味辞書` / `辞書`
  - 分词词典 → `形態素解析辞書`
  - 歌词 → `歌詞`
  - 语法分析 → `文法解析`
  - 词典形 → `辞書形`
  - 假名注音 / 注音 → `ルビ` / `振り仮名`（contextual; keep `ふりがな` / `ルビ` consistent within lyrics/player controls）
  - 制卡 / Anki → `Anki カード作成`
  - 外链音源 → `外部音源`
  - 音量补偿 → `音量補正`
  - 重建索引 → `インデックス再構築`
- **Formatting & Invariants**:
  - Preserve every `{placeholder}` variable name verbatim.
  - Keep proper nouns, format names, and technical identifiers unchanged (`SakuraUta`, `Yomitan`, `Anki`, `AnkiConnect`, `WebDAV`, `YouTube`, `VOICEVOX`, `SBV2`, `LRC`, `SUTA`, `IPADIC`, `IPADIC NEologd`, `UniDic`, `SudachiDict`, `Jieba`, `CC-CEDICT`, `ko-dic`, `ffmpeg`, `dB`, `HTTP`).
  - `pos.ja` retains exact Japanese MeCab/UniDic labels (`名詞`, `動詞`, `形容詞`, etc.); `pos.en`, `pos.zh`, and `pos.ko` use standard Japanese linguistic terminology (`名詞`, `固有名詞`, `動詞`, `助動詞`, `形容詞`, `副詞`, `代名詞`, `限定詞`, `前置詞`, `接続詞`, `助詞`, `間投詞`, `数詞`, etc.).
  - Never include `WALKURE_SLOGANS` or tokenizer debug meme samples (`やりますね`, `人間の三大欲求`) in `ja.ts`.

## Compatibility, Trade-offs & Rollback

- **Compatibility**: Purely additive to `UI_LOCALES`. Existing `data/settings.json` configurations with `'zh-CN'`, `'zh-TW'`, or `'en'` remain unaffected. Japanese OS users on first launch will default to `'ja'` rather than `'en'`, while users with existing saved `'en'`/`'zh-CN'`/`'zh-TW'` keep their saved preference.
- **Trade-offs**: Typing `ja` as `MessageSchema` guarantees compile-time structural parity with `zh-CN.ts`, while `i18n-locales-parity.test.mjs` guarantees runtime leaf-key and placeholder parity across all 4 bundles.
- **Rollback**: Reverting the changes cleanly restores the 3-locale state without any database, index, or config migration.

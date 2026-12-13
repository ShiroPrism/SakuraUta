# Add Japanese UI Locale Support

## Goal & User Value

Add complete Japanese (`ja`) UI language support to the SakuraUta desktop application alongside the existing `zh-CN`, `zh-TW`, and `en` locales, enabling Japanese-speaking users and Japanese learners who prefer a full Japanese interface to use SakuraUta natively with automatic OS locale detection and instant in-app switching.

## Confirmed Facts & Constraints

- **Architecture & Boundaries (`docs/adr/0083-i18n-architecture-and-copy-contract.md`)**:
  - `apps/desktop/src/shared/types/locale.ts` defines `UI_LOCALES`, `UiLocale`, `isUiLocale`, and `normalizeOsLocaleToUiLocale`.
  - `apps/desktop/src/main/i18n.ts` holds `Record<UiLocale, MainShellMessages>` for macOS application menu items and native system dialogs.
  - `apps/desktop/src/renderer/i18n/index.ts` configures `vue-i18n` (`legacy: false`, `fallbackLocale: 'en'`), updates `document.documentElement.lang`, and exposes `shouldConvertSimplifiedContent` (active only when `getUiLocale() === 'zh-TW'`).
  - `apps/desktop/src/renderer/i18n/locales/zh-CN.ts` defines the canonical `MessageSchema` (18 top-level namespaces, ~1,753 lines); `zh-TW.ts` and `en.ts` maintain strict leaf-key and `{placeholder}` parity.
  - `apps/desktop/src/renderer/components/settings/SettingsGeneralSection.vue` renders language self-names in Settings → General → Interface & Search (`SelectTrigger` width `w-[128px]`).
  - `packages/*` must never depend on UI locale or translation libraries; `preload` native surface (`window.okashi`) must not be expanded.
- **Locale-Stable Font Rule (`DESIGN.md` & `apps/desktop/src/renderer/styles/globals.css`)**:
  - `--ok-font-ui` already includes `'Yu Gothic UI', 'Hiragino Sans'` in the explicit stack and must **not** branch `font-family` or `font-weight` by `:lang(ja)`.
- **Untranslated Special Content (`ADR-0083 §4`)**:
  - `WALKURE_SLOGANS` (`apps/desktop/src/renderer/utils/brandSlogan.ts`) and tokenizer debug page meme placeholder/sample texts (`TokenizerView.vue`, `useTokenizer.ts`) remain outside locale bundles; product brand name `SakuraUta` remains unchanged.
- **Existing Locale-Adjacent Behavior**:
  - `packages/core/src/external-media.ts` already defaults non-`zh-CN` locales (including `ja`/`ja-JP`) to `'youtube'`.
  - `apps/desktop/src/renderer/components/anki/AnkiSettingsPanel.vue:169` uses `locale === 'en' ? ', ' : '、'`, which already formats list items with `、` when `locale === 'ja'`.

## Requirements

- **R1 — Shared Locale Contract (`apps/desktop/src/shared/types/locale.ts`)**:
  - Extend `UI_LOCALES` to `['zh-CN', 'zh-TW', 'en', 'ja'] as const`.
  - Update `normalizeOsLocaleToUiLocale` so OS locales whose primary language subtag is `ja` (e.g. `ja`, `ja-JP`, `ja_JP`) normalize to `'ja'`; other unsupported locales continue falling back to `'en'`.
- **R2 — Main Process Native Shell Messages (`apps/desktop/src/main/i18n.ts`)**:
  - Add complete, natural Japanese `ja` entries to `MESSAGES` covering every `menu` and `dialogs` key, including `unwritableInstallDirBody` and `backendBootstrapFailedBody`.
- **R3 — Renderer Japanese Locale Bundle & Registration**:
  - Create `apps/desktop/src/renderer/i18n/locales/ja.ts` typed as `MessageSchema` (`typeof zhCN`), translating all 18 top-level namespaces (`common`, `nav`, `settings`, `dictionary`, `tts`, `anki`, `library`, `search`, `player`, `lyrics`, `grammar`, `wordStats`, `tokenizer`, `playlists`, `webdav`, `pos`, `errors`, `backend`) into natural, idiomatic desktop-app Japanese (`です・ます` for descriptions/hints/errors, concise noun/verb labels for UI controls, accurate Japanese linguistic terminology for `pos.ja`/`pos.en`/`pos.zh`/`pos.ko`).
  - Add `settings.general.languageJa: '日本語'` across all four locale files (`zh-CN.ts`, `zh-TW.ts`, `en.ts`, `ja.ts`).
  - Register `ja` in `apps/desktop/src/renderer/i18n/index.ts` `createI18n({ messages: { 'zh-CN': zhCN, 'zh-TW': zhTW, en, ja } })`.
- **R4 — Settings UI Dropdown (`apps/desktop/src/renderer/components/settings/SettingsGeneralSection.vue`)**:
  - Add `<SelectItem value="ja">{{ t('settings.general.languageJa') }}</SelectItem>` to the interface language selector.
  - Keep the Simplified-to-Traditional conversion toggle visible only when `uiLocale === 'zh-TW'`.
- **R5 — Automated Tests & Parity Gates**:
  - Update and extend desktop tests to cover `ja`:
    - `apps/desktop/tests/i18n-locales-parity.test.mjs` (leaf-key & `{placeholder}` parity for `ja`, `WALKURE_SLOGANS` & tokenizer meme exclusion for `ja`, `UI_LOCALES`/`isUiLocale('ja')`/`normalizeOsLocaleToUiLocale('ja' | 'ja-JP' | 'ja_JP')`, `mainMessages('ja')`, `shouldConvertSimplifiedContent === false` under `ja`, `pos.ja` preservation).
    - `apps/desktop/tests/renderer-bootstrap-locale.test.mjs` (`ja-JP` → `'ja'`).
    - `apps/desktop/tests/first-launch-settings.test.mjs` (`ja-JP` → `'ja'` bootstrap normalization & persisted `'ja'` resolution).
    - `apps/desktop/tests/window-recovery.test.mjs` (include `'ja'` in `mainMessages(locale).dialogs` completeness loop).
    - `apps/desktop/tests/i18n-error-codes.test.mjs` (include `ja.errors` in `assertErrorCodeDefined` and error translation checks).
    - `apps/desktop/tests/settings-ui-locale.test.mjs` (verify switching to `'ja'` persists and updates `getUiLocale()` / `document.documentElement.lang`).

## Acceptance Criteria

- **AC1**: `UI_LOCALES` includes `'ja'`, `isUiLocale('ja') === true`, and `normalizeOsLocaleToUiLocale` maps `'ja'`, `'ja-JP'`, and `'ja_JP'` to `'ja'` while keeping `'zh-CN'`, `'zh-TW'`, `'en'`, and `'ko-KR' → 'en'` unchanged.
- **AC2**: `ja.ts` type-checks cleanly against `MessageSchema` and passes strict leaf-key & `{placeholder}` parity against `zh-CN.ts`; all 4 locales contain `settings.general.languageJa: '日本語'`; `WALKURE_SLOGANS` and tokenizer meme texts do not enter `ja.ts`.
- **AC3**: `mainMessages('ja')` covers every `menu` and `dialogs` key with non-empty Japanese strings/functions.
- **AC4**: Settings → General → Interface & Search displays `日本語` in the language selector; selecting it updates UI copy immediately, persists `locale: 'ja'` to `data/settings.json`, updates `document.documentElement.lang = 'ja'`, keeps the Simplified-to-Traditional toggle hidden, and preserves `getComputedStyle(document.documentElement).fontFamily` without per-locale font branching.
- **AC5**: Targeted desktop i18n/locale tests, `pnpm --filter @okashi/desktop typecheck`, `pnpm --filter @okashi/desktop test`, and `pnpm check:architecture` pass with 0 failures.
- **AC6**: Related specs and docs (`.trellis/spec/frontend/state-management.md`, `.trellis/spec/frontend/first-launch-routing.md`, and `docs/adr/0083-i18n-architecture-and-copy-contract.md` / `change-log/` as applicable) are updated during Phase 3 to document the four supported locales.

## Out of Scope

- Changing `--ok-font-ui` order or introducing `:lang(ja)` font overrides (forbidden by `DESIGN.md` Locale-Stable Font Rule).
- Translating `WALKURE_SLOGANS` or tokenizer debug page meme samples (`ADR-0083 §4`).
- Modifying `packages/*` runtime behavior, `preload` IPC surface, or external audio defaults.
- Adding Japanese-specific text conversion toggles (Simplified-to-Traditional conversion remains exclusive to `zh-TW`).

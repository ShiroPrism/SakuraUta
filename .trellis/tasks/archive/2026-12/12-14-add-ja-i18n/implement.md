# Implementation Plan — Add Japanese UI Locale Support

## Ordered Implementation Checklist

1. **Shared Locale Contract**
   - Edit `apps/desktop/src/shared/types/locale.ts`:
     - Add `'ja'` to `UI_LOCALES` (`['zh-CN', 'zh-TW', 'en', 'ja'] as const`).
     - Update `normalizeOsLocaleToUiLocale`: return `'ja'` when `parts[0] === 'ja'`, `'zh-CN'`/`'zh-TW'` for `parts[0] === 'zh'`, and `'en'` otherwise.
2. **Main Process Shell Messages**
   - Edit `apps/desktop/src/main/i18n.ts`:
     - Add `ja: { menu: { ... }, dialogs: { ... } }` to `MESSAGES` covering every key in `MainShellMessages`.
3. **Add `languageJa` Self-Name Key to Existing Locales**
   - Edit `apps/desktop/src/renderer/i18n/locales/zh-CN.ts`, `zh-TW.ts`, and `en.ts`:
     - Add `languageJa: '日本語'` under `settings.general` right after `languageEn`.
4. **Create Renderer Japanese Locale Bundle**
   - Create `apps/desktop/src/renderer/i18n/locales/ja.ts`:
     - Type as `const ja: MessageSchema = { ... }` (importing `type { MessageSchema } from './zh-CN.js'`).
     - Translate all 18 namespaces (`common`, `nav`, `settings`, `dictionary`, `tts`, `anki`, `library`, `search`, `player`, `lyrics`, `grammar`, `wordStats`, `tokenizer`, `playlists`, `webdav`, `pos`, `errors`, `backend`) cleanly and idiomatically, preserving all `{placeholder}` names and excluding `WALKURE_SLOGANS` / tokenizer meme texts.
5. **Register `ja` in Renderer i18n & Settings UI**
   - Edit `apps/desktop/src/renderer/i18n/index.ts`:
     - Import `ja from './locales/ja.js'` and register `ja` in `createI18n({ messages: ... })`.
   - Edit `apps/desktop/src/renderer/components/settings/SettingsGeneralSection.vue`:
     - Add `<SelectItem value="ja">{{ t('settings.general.languageJa') }}</SelectItem>` to the language `<SelectContent>`.
6. **Update & Extend Regression Tests**
   - `apps/desktop/tests/i18n-locales-parity.test.mjs`: add `ja` to leaf-key/placeholder parity loop, `WALKURE_SLOGANS` & tokenizer meme exclusion assertions, `UI_LOCALES` / `isUiLocale('ja')` / `normalizeOsLocaleToUiLocale('ja' | 'ja-JP' | 'ja_JP')`, `mainMessages('ja')` menu/dialog checks, `shouldConvertSimplifiedContent` false under `'ja'`, and `pos.ja` preservation check.
   - `apps/desktop/tests/renderer-bootstrap-locale.test.mjs`: add `{ osLocale: 'ja-JP', expected: 'ja' }`.
   - `apps/desktop/tests/first-launch-settings.test.mjs`: add `ja-JP` → `'ja'` normalization and persisted `'ja'` resolution checks.
   - `apps/desktop/tests/window-recovery.test.mjs`: add `'ja'` to the `mainMessages(locale).dialogs` completeness loop.
   - `apps/desktop/tests/i18n-error-codes.test.mjs`: import `ja` and assert `ja.errors` defines every error code + verify `'ja'` translation behavior.
   - `apps/desktop/tests/settings-ui-locale.test.mjs`: verify saving/switching to `'ja'` updates `getUiLocale()` and persists cleanly.
   - Inspect `first-launch-routing.test.mjs` and `now-playing-open-animation.test.mjs` to see if any assertions iterate over locale bundles and update if needed.
7. **Verification Gates**
   - Run targeted desktop i18n/locale tests.
   - Run `pnpm --filter @okashi/desktop typecheck`.
   - Run `pnpm --filter @okashi/desktop test`.
   - Run `pnpm check:architecture`.
8. **Phase 3 Spec & Documentation Wrap-Up (after execution)**
   - Update `.trellis/spec/frontend/state-management.md`, `.trellis/spec/frontend/first-launch-routing.md`, and `docs/adr/0083-i18n-architecture-and-copy-contract.md` (add note/amendment if appropriate) and record `change-log/` if applicable.

## Validation Commands

```bash
node --test apps/desktop/tests/i18n-locales-parity.test.mjs apps/desktop/tests/renderer-bootstrap-locale.test.mjs apps/desktop/tests/first-launch-settings.test.mjs apps/desktop/tests/window-recovery.test.mjs apps/desktop/tests/i18n-error-codes.test.mjs apps/desktop/tests/settings-ui-locale.test.mjs
pnpm --filter @okashi/desktop typecheck
pnpm --filter @okashi/desktop test
pnpm check:architecture
```

## Risky Files & Rollback Points

- **`apps/desktop/src/renderer/i18n/locales/ja.ts`** (~1,750 lines): High volume of keys and `{placeholder}` strings; verify compile-time `MessageSchema` check + runtime `i18n-locales-parity.test.mjs` parity gate.
- **`apps/desktop/src/renderer/components/settings/SettingsGeneralSection.vue`**: Ensure `SelectTrigger` width (`w-[128px]`) renders `日本語` cleanly without truncation and `zh-TW` conditional toggle stays exclusive to `zh-TW`.
- **`apps/desktop/src/renderer/styles/globals.css`**: Do **not** modify `--ok-font-ui` or add `:lang(ja)` font selectors (verified against `i18n-locales-parity.test.mjs` Locale-Stable Font Rule).
- **Rollback**: All edits are confined to `apps/desktop` i18n/settings/tests and docs; reverting the working tree restores the 3-locale baseline cleanly.

## Follow-up Checks Before `task.py start`

- Confirm `prd.md`, `design.md`, and `implement.md` are reviewed and approved by the user in the next turn before running `python ./.trellis/scripts/task.py start .trellis/tasks/12-14-add-ja-i18n`.

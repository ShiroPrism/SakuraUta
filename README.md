<div align="center">

<img src="docs/assets/readme/logo.png" alt="SakuraUta Logo" width="88" />

<h1>SakuraUta</h1>

<p><strong>Turn replayable songs, anime, and ASMR into your local-first language learning workbench.</strong></p>

<p>
  <strong>English</strong> | <a href="docs/readme/README.zh-CN.md">简体中文</a> | <a href="docs/readme/README.ja.md">日本語</a>
</p>

<p>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0--only-blue.svg" alt="License: GPL-3.0-only" /></a>
  <a href="https://github.com/ShiroPrism/SakuraUta/releases"><img src="https://img.shields.io/github/v/release/ShiroPrism/SakuraUta?include_prereleases&label=Release&color=ed2d7a" alt="GitHub Release" /></a>
  <a href="https://github.com/ShiroPrism/SakuraUta/releases"><img src="https://img.shields.io/badge/Platform-Windows%20x64%20(Public%20Beta)-0078d4.svg" alt="Platform: Windows x64 Public Beta" /></a>
</p>

<p>
  <a href="https://sakurauta.shiroprism.com">🌐 Website & Guides</a> ·
  <a href="https://sakurauta.shiroprism.com/experience">▶️ Live Web Demo</a> ·
  <a href="https://github.com/ShiroPrism/SakuraUta/releases">⬇️ Download Desktop</a> ·
  <a href="https://github.shiroprism.com/SakuraUta-Lyrics/">📚 Study Catalog</a>
</p>

<br />

<img src="docs/assets/readme/en/hero-workbench.webp" alt="SakuraUta Dual-Pane Desktop Workbench" width="100%" />

</div>

---

## ✨ Core Features

- **4-Language Offline Tokenization & `.suta` Deep Study**: Supports Japanese, English, Chinese, and Korean. The left pane displays furigana / tone-marked pinyin / romaji, POS color coding, and dictionary-form deinflection; the right pane unpacks full-stanza meaning and grammar from `.suta` bundles (with optional NetEase / YouTube audio sources).
- **Cross-Media Familiar-Word Recall**: Indexes local audio, anime videos, ASMR transcripts (`.lrc` / `.vtt`), and WebDAV mounts (`.srt` / `.ass` / `.vtt`). Query a base verb once to surface every conjugated line across your library, or switch to Exact Text mode for literal symbol matching.
- **Yomitan Lookup & 1-Click Anki Audio Cards**: Import local Yomitan `.zip` dictionaries, click any token for instant deinflected definitions, and pair Edge-TTS / VOICEVOX playback with local `ffmpeg` audio clipping to export complete Anki cards.
- **Word Frequency & Long-Text Tokenizer Pad**: Rank vocabulary across your entire library, queue, or current track to prioritize high-impact words, or paste arbitrary passages into the built-in Tokenizer pad (bundled read-only IPADIC offline out of the box, with IPADIC NEologd / UniDic / SudachiDict / Jieba / CC-CEDICT / ko-dic downloadable on demand).
- **Portable Local-First Workspace**: Stores configuration, dictionaries, SQLite index, and cache inside `data/` and `user-data/` beside the app without polluting `AppData` on `C:`, with Simplified Chinese, Traditional Chinese, English, and Japanese UI support.

<p align="center">
  <img src="docs/assets/readme/en/feature-search.webp" alt="Dictionary-Form Recall Across Local Tracks" width="49%" />
  <img src="docs/assets/readme/en/feature-yomitan-anki.webp" alt="Yomitan Lookup and 1-Click Anki Export" width="49%" />
</p>

<details>
<summary>More screenshots: Library Word Frequency &amp; Long-Text Tokenizer Pad</summary>
<br />
<p align="center">
  <img src="docs/assets/readme/en/feature-word-frequency.webp" alt="Library Word Frequency Statistics" width="49%" />
  <img src="docs/assets/readme/en/feature-tokenizer.webp" alt="Offline CJK Long-Text Tokenizer Pad" width="49%" />
</p>
</details>

---

## 🚀 Quick Start

1. **Download**: Grab `SakuraUta-<version>-setup-x64.exe` or portable `SakuraUta-<version>-portable-x64.zip` from [GitHub Releases](https://github.com/ShiroPrism/SakuraUta/releases) *(Windows x64 Public Beta; macOS planned)*.
   - Because Public Beta builds are not commercially code-signed yet, click **More info → Run anyway** on Windows SmartScreen (or use the portable `.zip`). Avoid installing into read-only protected paths such as `C:\Program Files\`.
2. **Import**: On first launch, open **Settings → Library**, add your local audio/video/subtitle folders or drop in prebuilt `.suta` bundles from [SakuraUta-Lyrics](https://github.shiroprism.com/SakuraUta-Lyrics/), and click **Save & Index**.
3. **Study & Export**: Read with offline furigana and paragraph grammar notes, click any unfamiliar word to inspect imported Yomitan dictionaries, and export the sentence with clipped audio straight to Anki.

> 📖 **Need step-by-step illustrated guides, Yomitan / Anki setup details, or want to try it without installing?**
> Visit the **[Official Website](https://sakurauta.shiroprism.com)** or launch the browser-based **[Live Web Demo](https://sakurauta.shiroprism.com/experience)**.

---

## 🛠️ Tech Stack & Local Development

- **Stack**: Electron 45 · Vue 3 · TypeScript · Tailwind CSS v4 · Reka UI · SQLite (`better-sqlite3`, N-API prebuilt) · Lindera 7.x (`lindera`) + `wink-nlp` + `opencc-js` · Node.js 24 (`.nvmrc`, `fnm` / `nvm`) · pnpm 10+ Monorepo.

```bash
# 1. Clone and install dependencies + development tokenizer dictionaries
git clone https://github.com/ShiroPrism/SakuraUta.git
cd SakuraUta
pnpm install && pnpm fetch:dicts

# 2. Build initial index & smoke-test CLI search
pnpm dev:cli -- rebuild
pnpm dev:cli -- search 食べる

# 3. Launch the Electron desktop workbench (sole dev & runtime environment)
pnpm dev:desktop
# Preview first-launch setup flow on isolated ports/data: pnpm dev:desktop:setup
# Clean port 3001 before dev launch if occupied:        pnpm dev:desktop:clean

# 4. Build, package Windows x64 installer/portable ZIP, and run smoke checks
pnpm --filter @okashi/desktop build
pnpm package:desktop
pnpm check:packaged-desktop

# 5. Type-check, tests, and architecture gates
pnpm typecheck
pnpm test
pnpm check:architecture
pnpm check:renderer
pnpm check:app-shell
```

<details>
<summary>Developer Reference: Internal Naming, Monorepo Layout, Environment Variables &amp; Docs</summary>

- **Internal Naming & Versioning**: `SakuraUta` is the user-facing product name; `okashi` is the internal technical namespace (`@okashi/*` workspace packages, `window.okashi`, `OKASHI_*` env vars, `okashi` CLI, and database/cache filenames). Release versions are maintained only in root [`package.json`](package.json) and [`apps/desktop/package.json`](apps/desktop/package.json); internal `packages/*` remain unversioned private workspace packages.
- **Monorepo Layout**:
  - `apps/desktop/` — Electron + Vue desktop shell (main / renderer / HTTP-first API)
  - `packages/core/` — Domain models, shared types, workspace settings & cross-process contracts
  - `packages/nlp/` — Multilingual tokenization, language routing, furigana/romaji/pinyin, dictionary catalog & installer
  - `packages/lyric-parser/` — `.lrc` / subtitle / `.suta` parsing
  - `packages/music-import/` — Playlist parsing, source matching & lyric/audio fetching
  - `packages/indexer/` — Media scanning, SQLite indexing & incremental updates
  - `packages/search/` — SQLite vocabulary & exact-text search (`SearchQueryError` on failure)
  - `packages/tts/` — VOICEVOX / Edge-TTS adapters & caching
  - `packages/dictionary/` — Local dictionary import & lookup (Yomitan `.zip` input)
  - `packages/cli/` — Dev / CI / maintenance CLI (not a runtime dependency of desktop)
  - `data/`, `scripts/`, `tests/`, `docs/` — Default workspace data, dev scripts, regression gates, ADRs & glossary
- **Environment Variables** (priority: explicit runtime arg → `data/settings.json` → env var → default):
  | Variable | Default | Description |
  | --- | --- | --- |
  | `OKASHI_AUDIO_DIR` | `[]` | Audio directories (platform path-delimiter separated) |
  | `OKASHI_LYRICS_DIR` | `[]` (falls back to `audioDirs` if set) | `.lrc` / `.suta` directories |
  | `OKASHI_VIDEO_DIR` | `[]` | Local video directories |
  | `OKASHI_SUBTITLE_DIR` | `[]` | Standalone subtitle directories |
  | `OKASHI_DB_PATH` | `data/okashi.sqlite` | SQLite index path |
  | `OKASHI_SCAN_CONCURRENCY` | `1` | Filesystem `stat` concurrency |
  | `OKASHI_PROCESS_CONCURRENCY` | `1` | Lyric parsing concurrency |
  | `OKASHI_COMMIT_EVERY_SONGS` | `100` | Batch SQLite commit threshold |
- **Index Rebuild Note**: Schema or tokenizer dictionary changes require a full rebuild via **Settings → Tokenizer Dictionaries** or `pnpm dev:cli -- rebuild`.
- **Further Docs**: [Desktop Architecture](apps/desktop/README.md) · [Change Logs](change-log/) · [Glossary](docs/glossary.md)

</details>

---

## 🧩 Ecosystem & License

| Repository | Scope | License |
| --- | --- | --- |
| [**ShiroPrism/SakuraUta**](https://github.com/ShiroPrism/SakuraUta) | Desktop client & core workspace packages | **GNU GPL v3.0 (`GPL-3.0-only`)** |
| [**ShiroPrism/make-skills**](https://github.com/ShiroPrism/make-skills) | Agent Skills, automation scripts & `.suta` Schema v4 | **MIT License** |
| [**ShiroPrism/SakuraUta-Lyrics**](https://github.com/ShiroPrism/SakuraUta-Lyrics) | Prebuilt `.suta` bundles & bilingual `.lrc` catalog | **CC BY-NC-SA 4.0** |

- **Source License**: SakuraUta client and core package source code is licensed under **GNU General Public License v3.0 (`GPL-3.0-only`)** (Copyright © 2026 ShiroPrism); see [LICENSE](LICENSE).
- **Trademark Notice**: The `SakuraUta` name, logo, and brand visual assets are reserved by **ShiroPrism** and are not covered by the GNU GPL v3.0 code license.
- **Third-Party Data & Dictionaries**: Packaged builds include notices for the bundled read-only IPADIC dictionary (`resources/dicts/lindera-ipadic/NOTICE.txt`), `opencc-js` (`resources/licenses/opencc-js/`), and Electron / Chromium (`LICENSE.electron.txt`, `LICENSES.chromium.html`). On-demand tokenizer dictionaries (IPADIC NEologd / UniDic / SudachiDict / Jieba / CC-CEDICT / ko-dic) remain subject to their upstream licenses, and the bundled conversion table `assets/kanji-variants/kanji-variants-trad-simp.json` is derived from **CC-CEDICT** (**CC BY-SA 4.0**).

---

## 🙏 Acknowledgments

SakuraUta would not exist without the foundational open-source projects and linguistic datasets below:

- **NLP, Tokenization & Dictionaries**:
  - [Lindera](https://github.com/lindera/lindera) — Core offline morphological analysis engine (`lindera` N-API bindings) and its prebuilt dictionary ecosystem (**IPADIC / NAIST**, **IPADIC NEologd**, **UniDic**, **SudachiDict**, **Jieba / mecab-jieba**, **CC-CEDICT**, **ko-dic**)
  - [wink-nlp](https://github.com/winkjs/wink-nlp) & [node-lemmatizer](https://github.com/lamblabo/node-lemmatizer) — English POS tagging and lemmatization
  - [WanaKana](https://github.com/WaniKani/WanaKana) & [opencc-js](https://github.com/nk2028/opencc-js) — Kana/romaji conversion and Traditional ↔ Simplified Chinese conversion
  - [Yomitan](https://github.com/yomidevs/yomitan) — Local dictionary package format and lookup ecosystem
- **Media, Streaming, TTS & Anki Integration**:
  - [music-metadata](https://github.com/Borewit/music-metadata) & [FFmpeg](https://ffmpeg.org/) — Audio metadata parsing and per-line audio slicing
  - [YouTube.js (`youtubei.js`)](https://github.com/LuanRT/YouTube.js) (with `bgutils-js` / `googlevideo`) & [Meting (`@meting/core`)](https://github.com/metowolf/Meting) — External audio source streaming and playlist resolution
  - [node-edge-tts](https://github.com/SchneeHertz/node-edge-tts) & [VOICEVOX](https://voicevox.hiroshiba.jp/) — Word and sentence speech synthesis
  - [Anki](https://apps.ankiweb.net/) & [AnkiConnect](https://github.com/FooSoft/anki-connect) — 1-click spaced-repetition flashcard export

<div align="center">

<img src="../assets/readme/logo.png" alt="SakuraUta Logo" width="88" />

<h1>SakuraUta</h1>

<p><strong>好きな曲、アニメ、ASMR をそのままローカル語学学習ラボへ。</strong></p>

<p>
  <a href="../../README.md">English</a> | <a href="README.zh-CN.md">简体中文</a> | <strong>日本語</strong>
</p>

<p>
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0--only-blue.svg" alt="License: GPL-3.0-only" /></a>
  <a href="https://github.com/ShiroPrism/SakuraUta/releases"><img src="https://img.shields.io/github/v/release/ShiroPrism/SakuraUta?include_prereleases&label=Release&color=ed2d7a" alt="GitHub Release" /></a>
  <a href="https://github.com/ShiroPrism/SakuraUta/releases"><img src="https://img.shields.io/badge/Platform-Windows%20x64%20(Public%20Beta)-0078d4.svg" alt="Platform: Windows x64 Public Beta" /></a>
</p>

<p>
  <a href="https://sakurauta.shiroprism.com/ja/">🌐 公式サイト・ガイド</a> ·
  <a href="https://sakurauta.shiroprism.com/ja/experience">▶️ ブラウザで体験</a> ·
  <a href="https://github.com/ShiroPrism/SakuraUta/releases">⬇️ デスクトップ版入手</a> ·
  <a href="https://github.shiroprism.com/SakuraUta-Lyrics/">📚 .suta ライブラリ</a>
</p>

<br />

<img src="../assets/readme/ja/hero-workbench.webp" alt="SakuraUta 2ペイン学習ワークベンチ" width="100%" />

</div>

---

## ✨ 主な機能

- **4言語オフライン形態素解析 & `.suta` 段落精読**：日本語・英語・中国語・韓国語に対応。左ペインにふりがな・ピンイン・ローマ字・品詞色分け・辞書形への逆活用を表示し、右ペインで `.suta` パック（対訳 LRC・段落文法解説・任意の NetEase / YouTube 外部音源）を読みやすく解説します。
- **作品横断の「聴いたことがある単語」検索**：ローカルの楽曲・アニメ動画・ASMR 字幕（`.lrc` / `.vtt`）・WebDAV 共有（`.srt` / `.ass` / `.vtt`）を統合インデックス化。動詞の基本形で検索すれば全活用形を一括抽出し、完全一致モードで記号入りセリフにも即ジャンプできます。
- **Yomitan 辞書引き & 音声付き Anki カード出力**：お好みの Yomitan `.zip` 辞書を取り込み、単語をクリックするだけで辞書形へ戻して語義を表示。Edge-TTS / VOICEVOX 読み上げやローカル `ffmpeg` の音声切り出しと合わせてワンクリックで Anki へ送れます。
- **語彙頻度ランキング & 長文テキスト学習パッド**：ライブラリ全体・キュー・再生中の曲ごとに頻出単語を集計し、登場フレーズへ即アクセス。読み取り専用の IPADIC を内蔵してオフライン即利用でき、必要に応じて IPADIC NEologd / UniDic / SudachiDict / Jieba / CC-CEDICT / ko-dic を追加できます。
- **ポータブル完結 & 多言語 UI**：設定・辞書・SQLite インデックス・キャッシュはすべてアプリフォルダ内の `data/` と `user-data/` に保存され、システム `C:` ドライブの `AppData` を汚しません。UI は 简体中文 / 繁體中文 / English / 日本語 に対応しています。

<p align="center">
  <img src="../assets/readme/en/feature-search.webp" alt="辞書形による活用形横断検索の画面" width="49%" />
  <img src="../assets/readme/en/feature-yomitan-anki.webp" alt="Yomitan 辞書ポップアップと Anki ワンクリック出力" width="49%" />
</p>

<details>
<summary>その他のスクリーンショット：語彙頻度ランキング &amp; 長文形態素解析パッド</summary>
<br />
<p align="center">
  <img src="../assets/readme/en/feature-word-frequency.webp" alt="ライブラリ語彙頻度ランキング画面" width="49%" />
  <img src="../assets/readme/en/feature-tokenizer.webp" alt="オフライン長文形態素解析パッド画面" width="49%" />
</p>
</details>

---

## 🚀 3 ステップクイックスタート

1. **ダウンロード**：[GitHub Releases](https://github.com/ShiroPrism/SakuraUta/releases) から Windows x64 インストーラー `SakuraUta-<version>-setup-x64.exe` またはポータブル版 `SakuraUta-<version>-portable-x64.zip` を入手します *（現在 Windows x64 Public Beta、macOS は対応予定）*。
   - Public Beta 版には商用コード署名が付いていないため、SmartScreen が表示された場合は **「詳細情報」→「実行」** を選択してください（またはポータブル版 `.zip` をご利用ください）。`C:\Program Files\` など書き込み保護されたフォルダへのインストールは避けてください。
2. **ライブラリを追加**：初回起動時の **「設定 → ライブラリ」** からローカルの音声・動画・字幕フォルダ、または [SakuraUta-Lyrics](https://github.shiroprism.com/SakuraUta-Lyrics/) の `.suta` 学習パックを配置したフォルダを指定し、**「保存してインデックス作成」** をクリックします。
3. **精読・辞書引き・Anki 保存**：オフラインの読み仮名と段落解説で聴き込み、気になる単語をクリックして Yomitan 辞書を確認し、原曲クリップ付きの復習カードを Anki に書き出します。

> 📖 **詳しいセットアップ手順、Yomitan / Anki 連携ガイド、FAQ は公式サイトへ**
> **[公式サイト](https://sakurauta.shiroprism.com/ja/)** を見るか、インストール不要の **[Web ライブデモ](https://sakurauta.shiroprism.com/ja/experience)** でそのまま動作を試せます。

---

## 🛠️ 技術スタックとローカル開発

- **技術スタック**：Electron 45 · Vue 3 · TypeScript · Tailwind CSS v4 · Reka UI · SQLite（`better-sqlite3`、N-API prebuilt）· Lindera 7.x（`lindera`）+ `wink-nlp` + `opencc-js` · Node.js 24（`.nvmrc`、`fnm` / `nvm` 推奨）· pnpm 10+ Monorepo。

```bash
# 1. リポジトリを取得し、依存パッケージと開発用形態素辞書を導入
git clone https://github.com/ShiroPrism/SakuraUta.git
cd SakuraUta
pnpm install && pnpm fetch:dicts

# 2. 初回インデックス作成 & CLI 検索のスモークテスト
pnpm dev:cli -- rebuild
pnpm dev:cli -- search 食べる

# 3. Electron デスクトップ版を起動（唯一の開発・実行環境）
pnpm dev:desktop
# 初回起動セットアップを分離ポートでプレビュー：pnpm dev:desktop:setup
# ポート 3001 競合時にクリーン起動：              pnpm dev:desktop:clean

# 4. ビルド、Windows x64 パッケージ生成、およびスモーク検証
pnpm --filter @okashi/desktop build
pnpm package:desktop
pnpm check:packaged-desktop

# 5. 型チェック・テスト・アーキテクチャゲート
pnpm typecheck
pnpm test
pnpm check:architecture
pnpm check:renderer
pnpm check:app-shell
```

<details>
<summary>開発者向けリファレンス：内部命名・Monorepo 構成・環境変数・関連ドキュメント</summary>

- **内部命名とバージョン管理**：製品名は `SakuraUta`、内部技術ネームスペースは `okashi`（`@okashi/*` パッケージ、`window.okashi`、`OKASHI_*` 環境変数、`okashi` CLI、DB・キャッシュファイル名）です。リリースバージョンはルート [`package.json`](../../package.json) と [`apps/desktop/package.json`](../../apps/desktop/package.json) の 2 箇所のみで管理され、9 つの `packages/*` は `version` を持たないプライベートワークスペースパッケージです。
- **Monorepo 構成**：
  - `apps/desktop/` — Electron + Vue デスクトップシェル（Main / Renderer / HTTP-first API）
  - `packages/core/` — ドメインモデル・共有型・ワークスペース設定解決・プロセス間契約
  - `packages/nlp/` — 多言語形態素解析・言語ルーティング・読み/ピンイン/ローマ字・辞書カタログと取得
  - `packages/lyric-parser/` — `.lrc` / 字幕 / `.suta` パーサー
  - `packages/music-import/` — 外部プレイリスト解析・音源マッチング・歌詞/音声取得
  - `packages/indexer/` — スキャン・SQLite インデックス構築・差分更新
  - `packages/search/` — SQLite 語彙検索および原文検索（失敗時は `SearchQueryError`）
  - `packages/tts/` — VOICEVOX / Edge-TTS アダプターとキャッシュ
  - `packages/dictionary/` — ローカル辞書インポートと参照（Yomitan `.zip` 入力対応）
  - `packages/cli/` — 開発 / 運用 / CI 用 CLI（デスクトップ実行時の依存対象外）
  - `data/`、`scripts/`、`tests/`、`docs/` — デフォルトデータ・補助スクリプト・回帰テスト・ADR・用語集
- **環境変数**（優先順位：`実行時引数 → data/settings.json → 環境変数 → デフォルト値`）：
  | 変数名 | デフォルト値 | 説明 |
  | --- | --- | --- |
  | `OKASHI_AUDIO_DIR` | `[]` | 音声ディレクトリ（プラットフォーム区切り文字で複数指定可） |
  | `OKASHI_LYRICS_DIR` | `[]`（`audioDirs` 指定時はフォールバック） | `.lrc` / `.suta` 歌詞ディレクトリ |
  | `OKASHI_VIDEO_DIR` | `[]` | ローカル動画ディレクトリ |
  | `OKASHI_SUBTITLE_DIR` | `[]` | 独立字幕ディレクトリ |
  | `OKASHI_DB_PATH` | `data/okashi.sqlite` | SQLite データベースパス |
  | `OKASHI_SCAN_CONCURRENCY` | `1` | ファイルシステム `stat` 並列数 |
  | `OKASHI_PROCESS_CONCURRENCY` | `1` | 歌詞ファイル解析並列数 |
  | `OKASHI_COMMIT_EVERY_SONGS` | `100` | バッチ SQLite コミット閾値 |
- **再インデックスについて**：DB スキーマ変更や形態素辞書の切り替え時は、「設定 → 形態素解析辞書」または `pnpm dev:cli -- rebuild` でフル再構築を行ってください。
- **関連ドキュメント**：[デスクトップアーキテクチャ](../../apps/desktop/README.md) · [変更履歴](../../change-log/) · [用語集](../glossary.md)

</details>

---

## 🧩 エコシステムとライセンス

| リポジトリ | 役割 | ライセンス |
| --- | --- | --- |
| [**ShiroPrism/SakuraUta**](https://github.com/ShiroPrism/SakuraUta) | デスクトップクライアント本体 & コアパッケージ | **GNU GPL v3.0 (`GPL-3.0-only`)** |
| [**ShiroPrism/make-skills**](https://github.com/ShiroPrism/make-skills) | Agent Skills・自動化スクリプト・`.suta` Schema v4 仕様 | **MIT License** |
| [**ShiroPrism/SakuraUta-Lyrics**](https://github.com/ShiroPrism/SakuraUta-Lyrics) | 作成済み `.suta` 学習パック & 対訳 `.lrc` ライブラリ | **CC BY-NC-SA 4.0** |

- **ソースコードライセンス**：本クライアントおよびコアパッケージのソースコードは **GNU General Public License v3.0 (`GPL-3.0-only`)** のもとで公開されています（Copyright © 2026 ShiroPrism）。詳細は [LICENSE](../../LICENSE) をご覧ください。
- **商標およびブランド表記**：`SakuraUta` の名称、ロゴ、ブランドビジュアルアセットの権利は **ShiroPrism** に留保されており、GNU GPL v3.0 のコードライセンス範囲には含まれません。
- **サードパーティデータ・辞書表記**：パッケージ版には、同梱の読み取り専用 IPADIC 辞書（`resources/dicts/lindera-ipadic/NOTICE.txt`）、`opencc-js`（`resources/licenses/opencc-js/`）、および Electron / Chromium（`LICENSE.electron.txt`、`LICENSES.chromium.html`）のライセンス表記が同梱されます。オンデマンド取得辞書（IPADIC NEologd / UniDic / SudachiDict / Jieba / CC-CEDICT / ko-dic）はそれぞれの上流ライセンスに従い、同梱の簡繁変換テーブル `assets/kanji-variants/kanji-variants-trad-simp.json` は **CC-CEDICT**（**CC BY-SA 4.0**）に由来します。

---

## 🙏 謝辞

SakuraUta は以下の強力なオープンソースプロジェクト・言語データ・関連ツールの支えによって成り立っています。各開発者およびメンテナーの皆さまに心より感謝申し上げます。

- **NLP・形態素解析・辞書エコシステム**：
  - [Lindera](https://github.com/lindera/lindera) — コアとなるオフライン形態素解析エンジン（`lindera` N-API バインディング）および各種プリビルド辞書エコシステム（**IPADIC / NAIST**、**IPADIC NEologd**、**UniDic**、**SudachiDict**、**Jieba / mecab-jieba**、**CC-CEDICT**、**ko-dic**）
  - [wink-nlp](https://github.com/winkjs/wink-nlp) & [node-lemmatizer](https://github.com/lamblabo/node-lemmatizer) — 英語の品詞タグ付けおよび見出し語化（lemmatization）
  - [WanaKana](https://github.com/WaniKani/WanaKana) & [opencc-js](https://github.com/nk2028/opencc-js) — 仮名・ローマ字変換および中国語簡体字・繁体字変換
  - [Yomitan](https://github.com/yomidevs/yomitan) — ローカル辞書パッケージ形式および辞書引きエコシステム
- **メディア・外部音源・TTS・Anki 連携**：
  - [music-metadata](https://github.com/Borewit/music-metadata) & [FFmpeg](https://ffmpeg.org/) — 音声メタデータ解析およびフレーズ単位の音声切り出し
  - [YouTube.js (`youtubei.js`)](https://github.com/LuanRT/YouTube.js)（`bgutils-js` / `googlevideo` を含む）& [Meting (`@meting/core`)](https://github.com/metowolf/Meting) — 外部音源ストリーミングおよびプレイリスト取得
  - [node-edge-tts](https://github.com/SchneeHertz/node-edge-tts) & [VOICEVOX](https://voicevox.hiroshiba.jp/) — 単語・文単位の音声読み上げ
  - [Anki](https://apps.ankiweb.net/) & [AnkiConnect](https://github.com/FooSoft/anki-connect) — ワンクリックの間隔反復カード書き出し連携

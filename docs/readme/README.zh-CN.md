<div align="center">

<img src="../assets/readme/logo.png" alt="SakuraUta Logo" width="88" />

<h1>SakuraUta</h1>

<p><strong>把单曲循环的歌单、番剧与 ASMR，变成你的本地外语学习工作台。</strong></p>

<p>
  <a href="../../README.md">English</a> | <strong>简体中文</strong> | <a href="README.ja.md">日本語</a>
</p>

<p>
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0--only-blue.svg" alt="License: GPL-3.0-only" /></a>
  <a href="https://github.com/ShiroPrism/SakuraUta/releases"><img src="https://img.shields.io/github/v/release/ShiroPrism/SakuraUta?include_prereleases&label=Release&color=ed2d7a" alt="GitHub Release" /></a>
  <a href="https://github.com/ShiroPrism/SakuraUta/releases"><img src="https://img.shields.io/badge/Platform-Windows%20x64%20(Public%20Beta)-0078d4.svg" alt="Platform: Windows x64 Public Beta" /></a>
</p>

<p>
  <a href="https://sakurauta.shiroprism.com/zh/">🌐 官网与完整教程</a> ·
  <a href="https://sakurauta.shiroprism.com/zh/experience">▶️ 免安装在线体验</a> ·
  <a href="https://github.com/ShiroPrism/SakuraUta/releases">⬇️ 下载桌面版</a> ·
  <a href="https://github.shiroprism.com/SakuraUta-Lyrics/">📚 现成曲库</a>
</p>

<br />

<img src="../assets/readme/zh/hero-workbench.webp" alt="SakuraUta 桌面端双栏精读工作台" width="100%" />

</div>

---

## ✨ 核心特性

- **四语离线分词与 `.suta` 整段精读**：覆盖日语、英语、中文、韩语。左栏展示假名注音 / 带声调拼音 / 罗马音、词性着色与词典形还原；右栏展示 `.suta` 单文件自带的双语时间轴、整段意思与语法结构解析（支持网易云 / YouTube 可选外链音源）。
- **跨媒体「假生词」召回与原文直达**：本地音乐、番剧视频、ASMR 语音字幕（`.lrc` / `.vtt`）及 WebDAV 远程目录（`.srt` / `.ass` / `.vtt`）统一建库；「词汇搜索」输入动词原形即可召回全部活用变形，「原文搜索」字面直达特殊符号与名台词。
- **Yomitan 点词查词与一键 Anki 音频切片制卡**：导入本地 Yomitan `.zip` 词典后点击任意词元即可自动还原原形并展示双语释义，结合 Edge-TTS / VOICEVOX 朗读与本机 `ffmpeg` 音频切片，一键导出 Anki 复习卡片。
- **全库词频统计与离线长文分词调试台**：按全曲库、播放队列或单曲统计高频词并直达命中原句；随包内置只读 IPADIC 日语词典断网即用，支持按需下载 IPADIC NEologd / UniDic / SudachiDict / Jieba / CC-CEDICT / ko-dic。
- **本地优先便携工作区与多语言界面**：全部配置、词典、SQLite 索引与缓存保存在程序目录内 `data/` 与 `user-data/`，不写入系统 `C:` 盘 `AppData`；内置简体中文 / 繁體中文 / English / 日本語 界面。

<p align="center">
  <img src="../assets/readme/zh/feature-search.webp" alt="词汇搜索原形召回实机界面" width="49%" />
  <img src="../assets/readme/zh/feature-yomitan-anki.webp" alt="Yomitan 查词与一键 Anki 制卡实机界面" width="49%" />
</p>

<details>
<summary>查看更多截图：全曲库词频统计 &amp; 离线长文分词调试台</summary>
<br />
<p align="center">
  <img src="../assets/readme/zh/feature-word-frequency.webp" alt="全曲库词频统计实机界面" width="49%" />
  <img src="../assets/readme/zh/feature-tokenizer.webp" alt="离线长文分词调试台实机界面" width="49%" />
</p>
</details>

---

## 🚀 3 步快速上手

1. **下载安装**：前往 [GitHub Releases](https://github.com/ShiroPrism/SakuraUta/releases) 下载 Windows x64 安装版 `SakuraUta-<version>-setup-x64.exe` 或便携版 `SakuraUta-<version>-portable-x64.zip` *（当前为 Windows x64 Public Beta，macOS 支持计划中）*。
   - Public Beta 版本尚未购买商业代码签名证书，首次运行 `.exe` 若触发 Windows SmartScreen，点击 **「更多信息」→「仍要运行」** 即可（或直接使用便携版 `.zip`）；请勿安装到只读受保护目录（如 `C:\Program Files\`）。
2. **导入曲库或学习包**：首次启动进入 **「设置 → 媒体库」**，添加本地音频/视频/字幕目录，或直接放入来自 [SakuraUta-Lyrics](https://github.shiroprism.com/SakuraUta-Lyrics/) 的 `.suta` 精读学习包，点击 **「保存并索引」**。
3. **精听查词制卡**：开箱享受离线注音与整段语法拆解，点击任意生词查询 Yomitan 词典并一键切片导出至 Anki。

> 📖 **想要保姆级图文教程、Yomitan / Anki 详细配置与常见问题解答？**
> 请前往 **[SakuraUta 官网落地页](https://sakurauta.shiroprism.com/zh/)**，或直接在浏览器打开 **[免安装在线体验台](https://sakurauta.shiroprism.com/zh/experience)** 试听试玩。

---

## 🛠️ 技术栈与本地开发

- **核心技术栈**：Electron 45 · Vue 3 · TypeScript · Tailwind CSS v4 · Reka UI · SQLite（`better-sqlite3`，内置 N-API prebuilt）· Lindera 7.x（`lindera`）+ `wink-nlp` + `opencc-js` · Node.js 24（`.nvmrc`，推荐 `fnm` / `nvm`）· pnpm 10+ Monorepo。

```bash
# 1. 克隆仓库并安装依赖与开发态分词词典
git clone https://github.com/ShiroPrism/SakuraUta.git
cd SakuraUta
pnpm install && pnpm fetch:dicts

# 2. CLI 首次建库与搜索冒烟验证
pnpm dev:cli -- rebuild
pnpm dev:cli -- search 食べる

# 3. 启动 Electron 桌面端（唯一开发与产品运行环境）
pnpm dev:desktop
# 独立端口与空配置预览首次启动设置流：pnpm dev:desktop:setup
# 若 3001 端口被占用可先清理再启动：  pnpm dev:desktop:clean

# 4. 编译、打包 Windows x64 安装包/便携版与打包冒烟验证
pnpm --filter @okashi/desktop build
pnpm package:desktop
pnpm check:packaged-desktop

# 5. 类型检查、单测与架构门禁
pnpm typecheck
pnpm test
pnpm check:architecture
pnpm check:renderer
pnpm check:app-shell
```

<details>
<summary>开发者参考：内部命名、Monorepo 结构、环境变量与文档索引</summary>

- **内部命名与版本说明**：`SakuraUta` 为面向用户的产品名；`okashi` 保留为内部技术命名空间（`@okashi/*` workspace 包、`window.okashi`、`OKASHI_*` 环境变量、`okashi` CLI 及数据库/缓存文件名）。发布版本仅维护在根 [`package.json`](../../package.json) 与 [`apps/desktop/package.json`](../../apps/desktop/package.json) 两处，9 个 `packages/*` 均为不带 `version` 的私有工作区包。
- **Monorepo 目录结构**：
  - `apps/desktop/` — Electron + Vue 桌面壳（主进程 / 渲染进程 / HTTP-first API）
  - `packages/core/` — 领域模型、共享类型、工作区路径解析与跨进程契约
  - `packages/nlp/` — 多语种分词、语种路由、假名/拼音/罗马音、词形扩展与分词词典安装
  - `packages/lyric-parser/` — `.lrc` / 字幕 / `.suta` 解析
  - `packages/music-import/` — 外部歌单解析、音源匹配与歌词/音频获取
  - `packages/indexer/` — 媒体扫描、SQLite 建库与增量索引
  - `packages/search/` — SQLite 词汇与原文查询（异常抛 `SearchQueryError`）
  - `packages/tts/` — VOICEVOX / Edge-TTS 引擎适配与缓存
  - `packages/dictionary/` — 本地词典导入与查询（支持 Yomitan `.zip`）
  - `packages/cli/` — 开发 / 运维 / CI 入口（非桌面端运行时依赖）
  - `data/`、`scripts/`、`tests/`、`docs/` — 默认数据目录、辅助脚本、回归门禁、ADR 与术语表
- **环境变量**（解析优先级：`运行时显式传入 → data/settings.json → 环境变量 → 默认值`）：
  | 变量 | 默认值 | 说明 |
  | --- | --- | --- |
  | `OKASHI_AUDIO_DIR` | `[]` | 音频文件目录（多值按平台路径分隔符切分） |
  | `OKASHI_LYRICS_DIR` | `[]`（`audioDirs` 非空时回落之） | `.lrc` / `.suta` 歌词目录 |
  | `OKASHI_VIDEO_DIR` | `[]` | 本地视频目录 |
  | `OKASHI_SUBTITLE_DIR` | `[]` | 独立字幕目录 |
  | `OKASHI_DB_PATH` | `data/okashi.sqlite` | SQLite 索引库路径 |
  | `OKASHI_SCAN_CONCURRENCY` | `1` | 文件系统 `stat` 并发度 |
  | `OKASHI_PROCESS_CONCURRENCY` | `1` | 歌词解析并发度 |
  | `OKASHI_COMMIT_EVERY_SONGS` | `100` | 批量 SQLite 提交阈值 |
- **索引重建说明**：修改数据库 schema 或切换分词词典后，需在「设置 → 分词词典」或通过 `pnpm dev:cli -- rebuild` 执行一次全库重建。
- **更多文档**：[桌面端架构与 API](../../apps/desktop/README.md) · [版本变更日志](../../change-log/) · [领域术语表](../glossary.md)

</details>

---

## 🧩 生态仓库与开源协议

| 仓库 | 定位 | 开源协议 |
| --- | --- | --- |
| [**ShiroPrism/SakuraUta**](https://github.com/ShiroPrism/SakuraUta) | 客户端主程序与核心工作区包 | **GNU GPL v3.0 (`GPL-3.0-only`)** |
| [**ShiroPrism/make-skills**](https://github.com/ShiroPrism/make-skills) | Agent Skill 工作流、自动化脚本与 `.suta` Schema v4 | **MIT License** |
| [**ShiroPrism/SakuraUta-Lyrics**](https://github.com/ShiroPrism/SakuraUta-Lyrics) | 现成 `.suta` 学习包与双语 `.lrc` 曲库 | **CC BY-NC-SA 4.0** |

- **源码开源协议**：本客户端与核心包源码基于 **GNU General Public License v3.0 (`GPL-3.0-only`)** 开源（Copyright © 2026 ShiroPrism），详见 [LICENSE](../../LICENSE)。
- **商标与品牌声明**：`SakuraUta` 项目名称、Logo 及品牌视觉资产由 **ShiroPrism** 保留所有权利，不包含在 GNU GPL v3.0 代码授权范围内。
- **第三方数据与词典署名**：打包产物随附只读 IPADIC 词典声明（`resources/dicts/lindera-ipadic/NOTICE.txt`）、`opencc-js` 许可（`resources/licenses/opencc-js/`）及 Electron / Chromium 许可（`LICENSE.electron.txt`、`LICENSES.chromium.html`）；按需下载的分词词典（IPADIC NEologd / UniDic / SudachiDict / Jieba / CC-CEDICT / ko-dic）各自遵循上游开源协议；仓库内置繁简字表 `assets/kanji-variants/kanji-variants-trad-simp.json` 派生自 **CC-CEDICT**（**CC BY-SA 4.0**）。

---

## 🙏 致谢

SakuraUta 的诞生离不开以下核心开源项目、语言学数据与生态工具的强力支撑，谨在此向各位作者与维护者致谢：

- **NLP、分词与词典生态**：
  - [Lindera](https://github.com/lindera/lindera) — 核心离线分词引擎（`lindera` N-API 绑定）及其预构建词典生态（**IPADIC / NAIST**、**IPADIC NEologd**、**UniDic**、**SudachiDict**、**Jieba / mecab-jieba**、**CC-CEDICT**、**ko-dic**）
  - [wink-nlp](https://github.com/winkjs/wink-nlp) & [node-lemmatizer](https://github.com/lamblabo/node-lemmatizer) — 英语词性标注与词形还原
  - [WanaKana](https://github.com/WaniKani/WanaKana) & [opencc-js](https://github.com/nk2028/opencc-js) — 假名/罗马音转换与繁简汉字转换
  - [Yomitan](https://github.com/yomidevs/yomitan) — 本地释义词典包格式与查词生态
- **音视频、外链音源、TTS 与 Anki 集成**：
  - [music-metadata](https://github.com/Borewit/music-metadata) & [FFmpeg](https://ffmpeg.org/) — 音频元数据解析与单句音频切片
  - [YouTube.js (`youtubei.js`)](https://github.com/LuanRT/YouTube.js)（含 `bgutils-js` / `googlevideo`）& [Meting (`@meting/core`)](https://github.com/metowolf/Meting) — 外链音源流式取流与歌单解析
  - [node-edge-tts](https://github.com/SchneeHertz/node-edge-tts) & [VOICEVOX](https://voicevox.hiroshiba.jp/) — 单词与整句语音朗读
  - [Anki](https://apps.ankiweb.net/) & [AnkiConnect](https://github.com/FooSoft/anki-connect) — 一键间隔重复制卡闭环

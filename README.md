# SakuraUta「お歌詞」

让单词在音乐中被再次听见。

`SakuraUta` 是产品名；`okashi` 保留为仓库内部技术命名空间（npm workspace 包、
`window.okashi`、`OKASHI_*` 环境变量、CLI 与数据库/缓存文件名）。阅读代码时看到
`okashi` 不代表另一个产品，用户界面与安装包统一使用 `SakuraUta`。

## 环境要求

- **Node.js 24.x**（与 `.nvmrc` 一致，通过 fnm 或 nvm 管理；Lindera 引擎最低要求 `^20.17.0 || ^22.13.0 || >=23.5.0`）
- **pnpm v10+**

### 安装 Node.js 版本管理工具（推荐 fnm）

```bash
winget install Schniz.fnm --source winget
```

配置 PowerShell 自动切换（添加到 `$PROFILE`）：

```powershell
fnm env --use-on-cd | Out-String | Invoke-Expression
```

安装指定版本并切换：

```bash
fnm install 24
fnm use 24
```

项目根目录已有 `.nvmrc`，支持 fnm/nvm 自动读取。

## Monorepo 结构

```
apps/
  desktop/        Electron + Vue 桌面壳（唯一的产品运行环境）
packages/
  core/           领域模型、共享类型与跨进程契约（路径解析 / 词性口径 / 歌词文字判定）
  nlp/            多语言 NLP：分词、语种路由、UPOS / 屈折 lemma、注音、罗马音、词形扩展、分词词典目录与安装
  lyric-parser/   LRC 解析与字幕解析
  music-import/   外部歌单解析、换源、歌词获取与下载编排
  indexer/        扫描、建库、增量索引（桌面端 worker 与 CLI 共用）
  search/         SQLite 查询与结果组织（失败抛 SearchQueryError，不吞成空结果）
  tts/            TTS 引擎适配（VOICEVOX / edge-tts、缓存）
  dictionary/     释义词典资产的导入与转换适配
  cli/            开发 / 运维 / CI 入口（**不是运行时依赖**）
data/             默认数据库与媒体目录
scripts/          辅助脚本（开发 / 调试 / 环境准备；一次性诊断用完即删）
tests/            根级回归检查与架构门禁（环境无关，每个都有根 package.json 入口）
docs/             ADR 与术语表
```

## 快速开始

```bash
pnpm install && pnpm fetch:dicts # 开发态默认四套日语词典；--all 装 7 套
pnpm dev:cli -- rebuild          # 首次建库
pnpm dev:cli -- search 食べる    # 冒烟验证
```

## 开发模式

Electron 桌面壳是唯一的开发与产品运行环境，启动完整桌面应用：

```bash
pnpm dev:desktop
```

> better-sqlite3 13.x 内置 N-API prebuilt 二进制，Node 与 Electron 通用，启动前无需任何原生模块重编译。

### 预览首次启动设置路由

```bash
pnpm dev:desktop:setup
```

每次启动都会让 Electron 主窗口直接打开普通设置页的媒体库分区，不显示独立配置页。预览使用独立端口（Vite `5174`、API `3002`、CDP `9223`），
语言、主题和设置数据保存在独立的 `data/.first-launch-preview/`。预览使用与打包版相同的只读 IPADIC 资产。
首次准备该资产需要联网，准备后可以断网启动预览并验证日语歌词分词。
要重测完全空白的配置，关闭预览后重命名该目录，再运行命令。
若 `9223` 已被占用，可用 `OKASHI_SETUP_DEBUG_PORT` 指定预览的 CDP 端口。
预览与常规开发共用主进程和 preload 的编译目录，修改这两部分后请只重启正在调试的那一个实例。

### 遇到端口冲突时

```bash
pnpm dev:desktop:clean          # 启动前清理 3001 端口
```

## 构建与发布

```bash
pnpm --filter @okashi/desktop build   # 仅编译
pnpm package:desktop                  # 打包 Windows 安装包
pnpm check:packaged-desktop           # 冒烟验证 unpacked 产物可独立启动
```

打包产物位于 `apps/desktop/release/`，上一次成功产物移到 `release.prev/`；若该目录被系统
文件句柄占用（Windows Search 等），会优先整体轮换到 `release.prev-<timestamp>/` 再尝试清理；
若旧目录本身无法重命名，则把当前产物归档到时间戳目录并继续构建。归档清理失败时保留供人工处理，两种历史产物均不入库。
全新配置按系统语言映射到简体中文、繁体中文或英语（不支持的系统语言回退英语），并默认使用亮色主题。Windows 安装包和便携包仅内置只读 IPADIC；全新配置首次打开时直接进入设置页的媒体库分区，可
按需安装 SudachiDict 等其他分词词典。用户切换到并应用另一套日语词典后，可以在设置页删除 IPADIC，也可随时恢复。
Windows 安装版和便携包在安装或解压目录下使用 `user-data/` 和 `data/`。常规开发态使用 `%APPDATA%\SakuraUta-dev` 和仓库 `data/`。
项目尚未发布，不迁移旧 `@okashi/desktop` 目录。

打包产物为 `apps/desktop/release/SakuraUta-<version>-setup-x64.exe`，unpacked 可执行文件为
`apps/desktop/release/win-unpacked/SakuraUta.exe`。用户可见产品名统一为 `SakuraUta`；
内部包名 `@okashi/*` 保持不变。发布版本只维护 root 与 `apps/desktop/package.json` 两处，
9 个 `packages/*` 都是不带 `version` 的内部 `private` workspace 包。

## CLI 命令

```bash
pnpm dev:cli -- rebuild          # 全量重建索引（清空后重建）
pnpm dev:cli -- index            # 增量索引（基于文件修改时间）
pnpm dev:cli -- search 食べる    # 搜索
```

## 其他脚本

```bash
pnpm typecheck                   # 对所有 packages/* 与 apps/* 类型检查
pnpm test                        # 对所有 packages/* 与 apps/desktop 运行测试
pnpm check:architecture          # 架构边界门禁（改任何东西都跑）
pnpm check:renderer              # 桌面端 renderer/main 单测（含 apiClient 错误契约）
pnpm check:app-shell             # 侧栏 / 路由表 / 绑定表三方同源；dev 实例在跑时加 `-- --cdp`
```

## 环境变量

⚠️ **真源是 `data/settings.json`，环境变量只是 override**。优先级（`packages/core/src/workspace-settings.ts` 的 `resolveWorkspacePaths`，CLI 与桌面端**同源解析**，ADR-0038 决策 6）：运行时显式传入 → `data/settings.json` → 环境变量 → 默认值。所以「设了环境变量却不生效」通常是因为 `data/settings.json` 里已有值。

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `OKASHI_AUDIO_DIR` | `data/library` | 音频文件目录 |
| `OKASHI_LYRICS_DIR` | 同 `OKASHI_AUDIO_DIR` | LRC 歌词目录 |
| `OKASHI_VIDEO_DIR` | — | 本地视频目录（多值按平台分隔符切分；缺省 = 不扫视频） |
| `OKASHI_SUBTITLE_DIR` | — | 独立字幕目录（缺省为空；视频同目录字幕仍作为兜底） |
| `OKASHI_DB_PATH` | `data/okashi.sqlite` | SQLite 数据库路径 |
| `OKASHI_SCAN_CONCURRENCY` | `1` | 文件系统 stat 并发（串行对 U 盘友好；健康盘可调高） |
| `OKASHI_PROCESS_CONCURRENCY` | `1` | LRC 读取/解析并发（健康盘可调高） |
| `OKASHI_COMMIT_EVERY_SONGS` | `100` | 批量提交阈值 |

## 注意事项

- **改索引 / 分词口径 / schema 结构需要重建**：零历史兼容基线（indexer DDL 一步建表，不在运行期做旧库列迁移）。桌面端入口是「设置 → 分词词典」底部的重建入口，CLI `pnpm dev:cli -- rebuild` 同源可用。日常新增 / 删除扫描根走媒体库的「保存并索引」，不再触发全量重建。
- 当前数据库主表结构：`song_lyrics` + `lyric_tokens` + `song_state` + `song_subtitles`（以及词频统计与远程曲目表），旧版不兼容库直接重建。
- 搜索有两种模式：**词汇搜索**查 `lyric_tokens`（日语按词典形 / 读音，英语按屈折 lemma；中韩也可按词元搜索）；**原文搜索**直接对 `song_lyrics.original_text` 做字面连续匹配，覆盖所有语言与字幕正文，不依赖 NLP。
- 完整学习能力覆盖日语、英语、中文和韩语。英语使用内置分析器；日语随包提供 IPADIC，中文和韩语分词词典可按需下载。改分词口径后需要一次全库重建（ADR-0082）。
- 搜索结果按歌曲分组，每首歌包含 `hits[]` 行，默认不截断结果数量。
- 桌面端会监控音频/LRC 文件增删改，自动触发防抖增量索引（约 2s 延迟）；全量 rebuild 仅在切换路径、切换词典或 schema 变更时需要。
- `better-sqlite3` 13.x 使用 N-API prebuilt 二进制（`prebuilds/`），Node 与 Electron 共用同一份产物，无需按 ABI 重编译。Electron 桌面壳是唯一的开发与产品运行环境（见根 `AGENTS.md` §核心边界与 `docs/glossary.md` §架构边界与协作）。

## 文档索引

- 版本变更日志：[change-log/](change-log/)
- 桌面端架构与 API：[apps/desktop/README.md](apps/desktop/README.md)


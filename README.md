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
  core/           领域模型、共享类型与跨进程契约（改名清单 / 路径解析 / 词性口径 / 歌词文字判定）
  nlp/            多语言 NLP：分词、语种路由、UPOS / 屈折 lemma、注音、罗马音、词形扩展、分词词典目录与安装
  lyric-parser/   LRC 解析与字幕解析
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
pnpm install && pnpm fetch:dicts # 默认四套日语词典；安装版在设置页按需下载；--all 装 7 套（中韩仅词汇搜索）
pnpm dev:cli -- rebuild          # 首次建库
pnpm dev:cli -- search 食べる    # 冒烟验证
```

## 开发模式

### 浏览器调试模式（推荐日常开发）

在浏览器中运行，热重载方便（**开发辅助环境，不是产品运行目标** —— 没有 preload，因此没有 `window.okashi`：原生对话框、窗口控制与事件推送都不可用）：

```bash
pnpm dev:desktop:browser
```

访问 http://localhost:5173；后端 API 是同一个进程内 HTTP 服务，绑在 `127.0.0.1:3001`。

### Electron 桌面模式

启动完整桌面应用：

```bash
pnpm dev:desktop
```

> better-sqlite3 13.x 内置 N-API prebuilt 二进制，Node 与 Electron 通用，启动前无需任何原生模块重编译。

### 遇到端口冲突时

```bash
pnpm dev:desktop:clean          # Electron 模式，启动前清理 3001 端口
pnpm dev:desktop:browser:clean  # 浏览器模式，启动前清理 3001 端口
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
安装包只携带程序、静态资源与 `data/user-dict/ja.csv` 种子；**不内置任何分词词典**
（IPADIC / IPADIC NEologd / UniDic / SudachiDict / CC-CEDICT / Jieba / ko-dic 均在设置页「分词词典」按需下载，
已下载的词典也可在设置页删除以释放空间）。
安装态 `userData` 固定为 `%APPDATA%\SakuraUta`（业务工作区为
`%APPDATA%\SakuraUta\workspace`），首次启动会在其中创建可写数据目录；开发态使用
`%APPDATA%\SakuraUta-dev`，业务数据仍留在仓库 `data/`。安装包不会写入安装目录，也不会读取
仓库里的个人曲库、索引库或缓存。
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
pnpm test                        # 对所有 packages/* 运行测试
pnpm check:architecture          # 架构边界门禁（改任何东西都跑）
pnpm check:renderer              # 桌面端 renderer 侧测试（含 apiClient 错误契约）
pnpm check:app-shell             # 侧栏 / 路由表 / 绑定表三方同源；dev 实例在跑时加 `-- --cdp`
```

> JMDict 转换脚本曾在此处记载，但它**已不存在于任何 `package.json`**；
> `data/jmdict-eng-3.6.2.db` 与 `resource/` 下的产物是既成资产，不需要本地重转。

## 环境变量

⚠️ **真源是 `data/settings.json`，环境变量只是 override**。优先级（`packages/core/src/workspace-settings.ts` 的 `resolveWorkspacePaths`，CLI 与桌面端**同源解析**，ADR-0038 决策 6）：运行时显式传入 → `data/settings.json` → 环境变量 → 默认值。所以「设了环境变量却不生效」通常是因为 `data/settings.json` 里已有值。

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `OKASHI_AUDIO_DIR` | `data/library` | 音频文件目录 |
| `OKASHI_LYRICS_DIR` | 同 `OKASHI_AUDIO_DIR` | LRC 歌词目录 |
| `OKASHI_LIBRARY_DIR` | — | `OKASHI_AUDIO_DIR` 的兼容别名 |
| `OKASHI_VIDEO_DIR` | — | 本地视频目录（多值按平台分隔符切分；缺省 = 不扫视频） |
| `OKASHI_SUBTITLE_DIR` | — | 独立字幕目录（缺省为空；视频同目录字幕仍作为兜底） |
| `OKASHI_DB_PATH` | `data/okashi.sqlite` | SQLite 数据库路径 |
| `OKASHI_SCAN_CONCURRENCY` | `1` | 文件系统 stat 并发（串行对 U 盘友好；健康盘可调高） |
| `OKASHI_PROCESS_CONCURRENCY` | `1` | LRC 读取/解析并发（健康盘可调高） |
| `OKASHI_COMMIT_EVERY_SONGS` | `100` | 批量提交阈值 |

## 注意事项

- **改索引库的列名 / 表名不需要重建** —— 改名由自愈迁移完成，收敛点只有桌面端 `main/services/indexDb.ts` 一处（ADR-0030）。**改索引 / 分词口径 / schema 结构**才需要重建：桌面端入口是设置 → 词典卡片底部的重建入口，CLI `pnpm dev:cli -- rebuild` 同源可用。日常新增 / 删除扫描根走媒体库的「保存并索引」，不再触发全量重建。
- 当前数据库主表结构：`song_lyrics` + `lyric_tokens` + `song_state`，旧版数据库不兼容。
- 搜索有两种模式：**词汇搜索**查 `lyric_tokens`（日语按词典形 / 读音，英语按屈折 lemma；中韩索引 token 只服务该模式）；**原文搜索**直接对 `song_lyrics.original_text` 做字面连续匹配，覆盖所有语言与字幕正文，不依赖 NLP。
- 英语歌词支持语言学 token、Universal POS、屈折 lemma 与点击词典；英语行与词卡暂不提供 TTS / Anki，日语既有学习能力不变，中韩仍只服务词汇搜索。改英语分词口径后需要一次全库重建。
- 搜索结果按歌曲分组，每首歌包含 `hits[]` 行，默认不截断结果数量。
- 桌面端会监控音频/LRC 文件增删改，自动触发防抖增量索引（约 2s 延迟）；全量 rebuild 仅在切换路径或 schema 变更时需要。
- `better-sqlite3` 13.x 使用 N-API prebuilt 二进制（`prebuilds/`），Electron 与浏览器联调模式共用同一份产物，无需按 ABI 重编译。注意浏览器联调模式是**开发辅助环境、不是第二个产品形态**（见根 `AGENTS.md` §核心边界）。

## 文档索引

- 版本变更日志：[change-log/](change-log/)
- 桌面端架构与 API：[apps/desktop/README.md](apps/desktop/README.md)


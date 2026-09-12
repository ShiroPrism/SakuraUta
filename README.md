# okashi「お歌詞」

让单词在音乐中被再次听见。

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
  desktop/        Electron + Vue 桌面壳
packages/
  core/           领域模型与共享类型
  jp-nlp/         日语 NLP 与词形扩展
  lyric-parser/   LRC 解析
  indexer/        扫描、建库、增量索引
  search/         SQLite FTS 查询与结果组织
  cli/            CLI 入口
data/             默认数据库与媒体目录
scripts/          辅助脚本
```

## 快速开始

```bash
pnpm install
pnpm dev:cli -- rebuild          # 首次建库（或 schema 变更后必须执行）
pnpm dev:cli -- search 食べる    # 冒烟验证
```

## 开发模式

### 浏览器调试模式（推荐日常开发）

在浏览器中运行，热重载方便：

```bash
pnpm dev:desktop:browser
```

访问 http://localhost:5173，后端 API 运行在 http://localhost:3001。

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
```

## CLI 命令

```bash
pnpm dev:cli -- rebuild          # 全量重建索引（清空后重建）
pnpm dev:cli -- index            # 增量索引（基于文件修改时间）
pnpm dev:cli -- search 食べる    # 搜索
```

## 其他脚本

```bash
pnpm typecheck                   # 对所有 packages/* 类型检查
pnpm test                        # 对所有 packages/* 运行测试
pnpm convert:jmdict:db           # 将 JMDict JSON 转为 SQLite
```

`convert:jmdict:db` 可选参数：

```bash
pnpm convert:jmdict:db -- --input resource/jmdict-eng-3.6.2.json \
  --output data/jmdict-eng-3.6.2.db --table jmdict
```

## 环境变量

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `OKASHI_AUDIO_DIR` | `data/library` | 音频文件目录 |
| `OKASHI_LYRICS_DIR` | 同 `OKASHI_AUDIO_DIR` | LRC 歌词目录 |
| `OKASHI_LIBRARY_DIR` | — | `OKASHI_AUDIO_DIR` 的兼容别名 |
| `OKASHI_DB_PATH` | `data/okashi.sqlite` | SQLite 数据库路径 |
| `OKASHI_SCAN_CONCURRENCY` | `1` | 文件系统 stat 并发（串行对 U 盘友好；健康盘可调高） |
| `OKASHI_PROCESS_CONCURRENCY` | `1` | LRC 读取/解析并发（健康盘可调高） |
| `OKASHI_COMMIT_EVERY_SONGS` | `100` | 批量提交阈值 |

## 注意事项

- **schema 变更后必须执行** `pnpm dev:cli -- rebuild`，否则搜索不工作。
- 当前数据库主表结构：`song_lyrics` + `lyric_tokens` + `song_state`，旧版数据库不兼容。
- 搜索结果按歌曲分组，每首歌包含 `hits[]` 行，默认不截断结果数量。
- 桌面端会监控音频/LRC 文件增删改，自动触发防抖增量索引（约 2s 延迟）；全量 rebuild 仅在切换路径或 schema 变更时需要。
- `better-sqlite3` 13.x 使用 N-API prebuilt 二进制（`prebuilds/`），Electron 模式与浏览器模式共用同一份产物，无需按 ABI 重编译。

## 文档索引

- 版本变更日志：[change-log/](change-log/)
- 桌面端架构与 API：[apps/desktop/README.md](apps/desktop/README.md)
- 日语动词变形参考：[doc/日语动词变形规律一览表.md](doc/日语动词变形规律一览表.md)


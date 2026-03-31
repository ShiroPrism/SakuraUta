# AGENTS.md — okashi（全仓统一协作约定）

本文件是 `okashi` 仓库的统一协作规范，适用于人类开发者与 AI coding agents。

目标：在不破坏现有架构原则的前提下，持续推进项目从 P3 向 P4/P5 演进。

---

## 1) 项目定位与核心原则

项目名：**okashi「お歌詞」**  
Slogan：让单词在音乐中被再次听见。

### 核心技术原则（不可破坏）

1. **UI 出现之前，核心逻辑必须可 Node 独立运行**。
2. `packages/*` 必须保持：
   - 不依赖 Electron
   - 不依赖 UI
   - 可 CLI 运行
   - 可单元测试
3. Electron 仅作为桌面壳（Main + Renderer + IPC）。
4. 改动优先“修根因”，避免表面 patch。

---

## 2) 当前阶段状态（基于已完成结果）

### 已完成

- **P0 架构准备**：monorepo + 分层模块完成。
- **P1 CLI 原型**：搜索链路打通（扫描 → 解析 → NLP → FTS → 输出）。
- **P2 索引系统工程化**：支持 `rebuild` / `index`、增量更新、删除同步、异常回退、性能优化。
- **P3 Electron 最小壳**：桌面端可搜索、点击播放跳转、歌词联动高亮滚动、进度与音量控制。
- **P3+ 搜索结果结构升级**：desktop `/api/search` 已统一为“同曲聚合 + 子歌词列表（含 token 命中/读音/释义）”固定契约。
- **P3+ 搜索策略收敛**：搜索链路已升级为“Kuromoji 原形归一化 + `base_form` 精确匹配 + backend 受控 JMDict 候选扩展”，减少误召回并恢复汉字/假名对称召回。
- **P3+ 歌词交互增强（desktop）**：已支持歌词区右键菜单（字号/时间偏移/注音开关）、音量与倍速弹出控制、翻译/罗马音互斥显示、罗马音整句空格化显示。- **P3+ 歌曲列表模块**：新增"歌曲"Tab，展示曲库所有歌曲（封面/标题/歌手/专辑），支持点击直接播放；新增 `/api/songs` 与 `/api/song-metadata` 接口，支持 ID3 元数据与嵌入封面提取。
- **P3+ SQLite 兼容性升级**：全部 SQLite 访问从 `node:sqlite` 迁移至 `better-sqlite3`，兼容 Electron 内置 Node 20.x 运行时，确保打包后可直接运行。
### 下一目标

- **P4 搜索体验优化**：命中词高亮、历史记录、读音显示、快捷键。
- **P5 工程完善**：README/架构图/Demo、打包发布、测试体系完善。

---

## 3) 仓库结构与职责

- `apps/desktop/`：Electron + Vue 桌面壳（UI、IPC、桌面开发服务）。
- `packages/core/`：统一领域模型（如 `LyricLine`、`TokenIndex`）。
- `packages/jp-nlp/`：NLP 抽象、MeCab 封装、fallback 与词形扩展。
- `packages/lyric-parser/`：LRC 解析与异常统计。
- `packages/indexer/`：扫描配对、索引构建/增量、索引状态维护。
- `packages/search/`：FTS 查询与结果组织。
- `packages/cli/`：CLI 命令编排（`search` / `rebuild` / `index`）。
- `data/`：默认数据库与媒体库目录。
- `scripts/`：运维/开发脚本。

---

## 4) AGENTS 作用域与优先级

1. 本文件（仓库根）是**全局基线规则**。
2. 子目录存在更细粒度规则时：
   - `apps/desktop/AGENTS.md` 约束 desktop 子项目；
   - `packages/AGENTS.md` 约束后端核心包。
3. 冲突处理：
   - 更深层目录规则优先于根规则；
   - 但不得违反“核心技术原则”。

---

## 5) 常用命令（仓库根目录）

```bash
pnpm install
pnpm typecheck
pnpm test
```

### CLI（核心能力）

```bash
pnpm dev:cli -- rebuild
pnpm dev:cli -- index
pnpm dev:cli -- search 食べる
```

### Desktop（P3）

```bash
pnpm dev:desktop
pnpm dev:desktop:browser
pnpm dev:desktop:browser:clean
pnpm --filter @okashi/desktop build
```

说明：`dev:desktop:browser:clean` 会先重建 `@okashi/search` 并清理 `3001` 端口旧进程，避免旧后端缓存导致搜索行为不一致。

---

## 6) 环境变量与默认路径

默认：

- 媒体库：`data/library`
- SQLite：`data/okashi.sqlite`

可选环境变量：

- `OKASHI_AUDIO_DIR`（音乐文件目录）
- `OKASHI_LYRICS_DIR`（歌词文件目录；未设置时默认跟随音乐目录）
- `OKASHI_LIBRARY_DIR`
- `OKASHI_DB_PATH`
- `OKASHI_SCAN_CONCURRENCY`（默认 `4`）
- `OKASHI_COMMIT_EVERY_SONGS`（默认 `100`）

说明：`OKASHI_LIBRARY_DIR` 仍可用，等价于仅设置 `OKASHI_AUDIO_DIR`（兼容旧配置）。

PowerShell 示例：

```powershell
$env:OKASHI_LIBRARY_DIR = 'F:\Music\jp'
$env:OKASHI_AUDIO_DIR = 'F:\Music\jp'
$env:OKASHI_LYRICS_DIR = 'F:\Music\jp\lyrics'
$env:OKASHI_DB_PATH = 'F:\okashi\data\okashi.sqlite'
$env:OKASHI_SCAN_CONCURRENCY = '6'
$env:OKASHI_COMMIT_EVERY_SONGS = '60'
```

---

## 7) 编码与改动约束（全局）

1. **最小改动原则**：不重写无关模块，不擅自改公共契约。
2. **边界清晰**：
   - 禁止在 Renderer 直接访问 Node 能力（必须经 preload/IPC）；
   - 禁止把 UI 逻辑耦合进 `packages/*`。
3. **兼容优先**：修改 API/IPC/数据结构必须同步更新调用方与类型声明。
4. **类型安全**：保持 TypeScript 严格类型，避免 `any` 扩散。
5. **索引策略变更后**：必须提醒执行一次 `rebuild`。

---

## 8) 验证清单（按改动范围选择）

### 改 `packages/*`（后端核心）

1. `pnpm typecheck`
2. `pnpm test`
3. `pnpm dev:cli -- search <关键词>` 做最小冒烟验证

### 改 `apps/desktop/*`

1. `pnpm --filter @okashi/desktop build`
2. `pnpm dev:desktop` 验证可启动、可搜索
3. 验证点击命中后播放与歌词联动

### 改歌词展示/播放器交互逻辑（desktop）

- 验证歌词右键菜单：字号调节、时间偏移累加、注音开关均生效。
- 验证切歌后时间偏移重置为 `0.0s`。
- 验证翻译/罗马音按钮互斥，且罗马音按可读分段空格显示（非整串粘连）。
- 验证代表词例：`不在` 搜索后进入首条歌曲，检查歌词主行、翻译行、罗马音行切换正常。

### 改索引/分词逻辑

- 建议至少覆盖回归词例：`食べる`、`重ねる/重ねて`、`心`。

### 改搜索召回/精度逻辑

- 必测词例：`可愛い / かわいい`（结果应对称，不写死固定数量基线）
- 必测词例：`痛い`（噪音 `合いたい/言いたい` 命中数必须为 0）
- 必测词例：`押し寄せる`（应可命中 `押し寄せた`）
- 必测词例：`仕込む`（不得误命中 `差し込む/射しこむ`）
- 必测词例：`騙す` 与 `だます`（双向一致）

---

## 9) P4/P5 执行建议（统一优先级）

### P4（先做）

1. 搜索结果命中词高亮（基于 `surface`）
2. 历史搜索记录（本地持久化）
3. 读音显示（MeCab 第 8 列）
4. 键盘交互（Enter / ↑ / ↓）

### P5（后做）

1. 文档资产：README 动机、架构图、Roadmap、Demo GIF
2. 打包发布：`electron-builder`（Windows installer + portable）
3. 测试补全：至少覆盖 `lyric-parser`、`jp-nlp`、`search`

---

## 10) 文档维护规则

当出现以下变更时，必须同步更新文档：

- 命令、端口、环境变量变化
- API/IPC 契约变化
- 阶段完成状态变化
- 目录职责变化

建议同步更新：

- `AGENTS.md`（本文件，统一规则）
- `apps/desktop/AGENTS.md`（桌面细则）
- `packages/AGENTS.md`（核心包细则）
- `P2_STATUS.md` / `P3_STATUS.md`（阶段里程碑）

---

## 11) 一句话协作准则

**保持核心可独立运行、保持边界清晰、用最小改动持续推进。**

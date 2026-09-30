# 执行计划：索引库 schema 命名规范与视频对象命名收敛（父任务）

> 父任务是**需求源与共享设计源**，不直接改代码（`prd.md` / `design.md` / `implement.md` 三件套是它的交付物）。
> 实现与逐项验收在两个子任务里；父任务负责阶段 0 的契约准备、阶段 3 的集成验收、阶段 4 的文档收尾。

## 导航

| 阶段 | 主体 | 产出 |
| --- | --- | --- |
| 阶段 0 | 父任务 | 需求、共享设计、冻结契约、审计报告、ADR-0030（**已完成**） |
| 阶段 1 | `09-19-naming-batch-a-docs-contracts` | 零 schema 变更：规范落地 + 事实纠偏 + 消歧 + 断言 + 前缀契约测试 |
| 阶段 2 | `09-19-naming-batch-b-schema-rename` | schema 标识符改名 + 幂等迁移 + 双名兜底 + 命名契约测试 + 行为回归 |
| 阶段 3 | 父任务 | 集成验收（M1–M5 + 视频/音频回归 + grep 断言） |
| 阶段 4 | 父任务 | `change-log/0.30.0.md`、文档收尾、归档 |

⚠️ **阶段 2 不得在阶段 1 合入并验完之前开工。** 这不是形式要求：阶段 1 产出的 `MEDIA_KINDS` 断言与
`video:` 前缀往返测试是阶段 2 改列名时的安全网；反过来做，改名失败时没有任何自动断言能告诉你「是命名问题还是数据问题」。

## 阶段 0：契约与准备（父任务，已完成）

- [x] 命名技术债审计 → `outputs/video-naming-debt-audit-2026-09-19.md`（10 条债 + 6 个咬人场景 + 实测证据）
- [x] 决策轮 8 项定稿（父 `prd.md` §已确认决策）
- [x] 规范与目标名定稿 → `docs/adr/0030-index-schema-naming-conventions.md`
- [x] 执行计划 → `outputs/video-naming-refactor-plan-2026-09-19.md`
- [x] 基线实测（`song_state` 1367 / `song_lyrics` 77975 / `subtitle_source` 11）
- [x] 父任务三件套 + 两个子任务建立

## 阶段 1：批次 A（零 schema 变更）

详见 `.trellis/tasks/09-19-naming-batch-a-docs-contracts/implement.md`。

**门禁**：见 §门禁命令。
**回滚点**：`git revert`（不碰 DB，无残留）。
**产出后父任务核对**：`MEDIA_KINDS` 已从 `@okashi/core` 导出（阶段 2 的消费前提）；`StatJob.jobKind` 已改名完成；前缀往返测试已存在且通过。

## 阶段 2：批次 B（schema 标识符改名 + 迁移）

详见 `.trellis/tasks/09-19-naming-batch-b-schema-rename/implement.md`。

**门禁**：见 §门禁命令 + M1–M5 迁移验收。
**回滚点**：
- B0 备份库（`data/okashi.sqlite.bak-*`）是唯一无损退路；
- 代码回滚 = `git revert` **+ 反向 RENAME**（或重建库）。

## 阶段 3：集成验收（父任务）

- [x] **M1 数据不丢**：用 B0 备份库（旧列名）→ 新代码打开 → `song_state` 列名收敛为 `text_path`/`media_path`/`text_mtime_ms`/`media_mtime_ms`，且 `COUNT(*)` = **1367**
- [x] **M2 幂等**：再打开一次，不报错、列名不变
- [x] **M3 表改名保数据**：`song_subtitles` 行数 = **11**，`is_primary=1` / `format='ass'` 分布与迁移前一致
- [x] **M4 反向可重入**：手工 RENAME 回旧名 → 新代码仍能通过双名兜底读到数据
- [x] **M5 不需要重建**：迁移后直接实机播放视频，未触发全量重建、audio 侧 `duration_sec` 回填值仍在
- [x] **视频回归（`D:\temp`）**：配对 11 集、`song_lyrics` video 3570 行；搜索 → 视频徽标 → 点命中行 → 右栏切视频组件并起播 → seek 到该句并继续播 → 字幕居中跟随 → 「全局播放」→ 面板右栏整体替换 → 底栏进度与标题（无 `video:` 前缀）
- [x] **音频回归**：`可愛い / かわいい`、`痛い`、`押し寄せる`、`仕込む`、`騙す / だます` 与改动前一致；跨语言 `梦 → 夢`、`铁 / 鐵 → 鉄`、`愛 / 風` 不变；`song_lyrics` audio = **74405**
- [x] **grep 断言**：`lrc_path|audio_path|lrcPath|audioPath|subtitle_source|SubtitleSourceRecord` 在 `packages/*/src` `apps/desktop/src`（排除 dist）0 命中；白名单 = 迁移代码里的旧名字面量
- [x] 视频实测**必须去掉 `--disable-gpu`**（开发机 `pnpm dev:desktop` 既有参数带它），否则会误判成「播不了」

## 阶段 4：文档收尾（父任务）

- [x] 新建 `change-log/0.30.0.md`：结论先行、新增能力、改动清单（按层）、实测对照、**升级注意（回滚不能只 `git revert`）**、已知遗留
- [x] `ADR-0027` 加「分叉说明」栏：§3 与「后续重构方向」条目已被 ADR-0030 取代，保留原文供追溯
- [x] `AGENTS.md`：SQLite 改名能力的事实提示（若阶段 1 未落）
- [x] `.trellis/spec/guides/repository-architecture-and-operations.md`：加一行指针 → ADR-0030
- [x] 登记「双名兜底待删」为待办（阶段 2 遗留）
- [x] `task.py archive` 两个子任务 → 父任务

## 门禁命令（每个阶段收尾都跑）

```bash
# 包间解析走 dist：改 @okashi/core 导出后必须先 build
pnpm build

pnpm typecheck

# 唯一能真正编译 .vue 的门禁
pnpm --filter @okashi/desktop build

# 全量单测
node node_modules/tsx/dist/cli.mjs --test "packages/**/tests/*.test.ts"
```

⚠️ `.vue` 类型不被任何门禁覆盖 → 改了 `.vue` 后唯一可信验收是**实机走一遍该路径**。
⚠️ **不要**用 CLI 裸跑 `rebuild` / `index` / `enrich-tokens`：它们不读 `data/settings.json`，会清空索引。重建走桌面端「保存并重建」。

## 回滚点

| 阶段 | 回滚 | 残留 |
| --- | --- | --- |
| 阶段 1 | `git revert` | 无（不碰 DB） |
| 阶段 2 | `git revert` + 反向 RENAME，或重建索引库 | 若只 revert 不反向改名 → 旧代码读不到列 |
| 阶段 3 | —— | —— |

## 已知遗留（写进 change-log）

1. 双名兜底（`fileResolver` / `videoResolver` 的旧名分支）是有期限的过渡态，下次索引运行后应删除。
2. `subtitle_source` / `song_subtitles` 仍只写不读（无 UI 展示落选字幕）。
3. 既有命名债（`line_token_cache` 词根、`updated_at` 单位、`dictionaries.enabled`、`dictionary_*`）已登记未收敛。
4. `user_version` 迁移 runner 未引入（`docs/glossary.md` 的 Phase 2 诉求）。
5. `packages/lyric-parser` 包名仍名不副实（ADR-0029）。

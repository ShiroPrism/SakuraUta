# 执行计划：ASS/SRT 字幕解析与视频播放支持（父任务）

> 父任务**不直接改产品代码**。它的工作是：冻结契约（已完成，见 `design.md` §4）、编排三个子任务的顺序与并行、在每个子任务结束后做**跨层集成验收**、以及收口文档。
> 子任务各自的执行清单在各自 `implement.md`；本文件只写与它们之间有关的事。

## 导航

```
C1  parsing-and-media-model   ──┐
                                ├──► C3  video-panel-and-badges ──► 父：集成验收 + 文档
C2  video-media-service       ──┘
```

- **C1 与 C2 可并行**：C1 改 `packages/*` 与 schema；C2 改 `apps/desktop/src/main/handlers` + 渲染层播放器。二者唯一的接触面是「`songId` + `videoDirs` 形状」，已在 `design.md` §4.3 / §4.5 冻结。
- **C3 必须等 C1 的 §4.4（搜索带 `mediaKind`）与 C2 的 §4.6（播放器契约）落地**才开工。
- 三个子任务的 `implement.md` 都必须在 `task.py start` 之前存在（复杂任务三件套要求）。

## 并行执行的写入边界（C1 ‖ C2 同时开工时强制遵守）

两个实现 agent 共用同一个工作区，**按文件清单独占写权**，避免互相覆盖与构建竞态。

| 归属 | 独占可写 | 明确不可写 |
| --- | --- | --- |
| **C1** | `packages/**`（含 `jp-nlp` 之外的全部）、`apps/desktop/src/main/services/fileResolver.ts`、`main/services/libraryIndexer.ts`、`main/handlers/settingsHandlers.ts`、`main/services/workspaceConfig.ts`（或其等价模块）、`apps/desktop/src/shared/types/**`、`apps/desktop/src/renderer/views/SettingsView.vue`、`composables/useSettings.ts`、`CONTEXT.md`、`docs/adr/0027`、`docs/adr/0029`、`AGENTS.md` | 不得写 `mediaHandlers.ts` / `apiServer.ts` 的端点注册区 / `main/index.ts` / `renderer/utils/mediaUrl.ts` / `composables/useVideoPlayer.ts` / `App.vue` / `docs/adr/0028` |
| **C2** | `apps/desktop/src/main/services/videoResolver.ts`（新增）、`main/handlers/mediaHandlers.ts`、`main/server/apiServer.ts`、`main/index.ts`、`renderer/utils/mediaUrl.ts`（新增）、`renderer/composables/useVideoPlayer.ts`（新增）、`App.vue` **仅互斥接线区**、`docs/adr/0028` | 不得写 `fileResolver.ts`（改由 C1 代做「`resolveAudioPath` 排除视频条目」那一行）、不得写 `packages/**`、不得写 settings 相关文件 |

配套纪律：

1. **`resolveVideoPath` 落在新文件 `main/services/videoResolver.ts`**（不塞进 `fileResolver.ts`），这样两个 agent 的文件集完全不交。它可以自己按 `readonly: true` 打开库并加同形的路径缓存 —— 这是一处**被接受的轻微重复**（换来零冲突），记录在此。
2. `resolveAudioPath` 必须排除视频条目（否则 `.mkv` 会被当音频源给 `<audio>`）—— 这一行由 **C1** 在 `fileResolver.ts` 里改，C2 不得动该文件。
3. **桌面端构建只由 C2 跑**（`pnpm --filter @okashi/desktop build` 会写同一个 `out/`）；C1 只跑 `pnpm build`（packages）、`pnpm typecheck`、`node node_modules/tsx/dist/cli.mjs --test "packages/*/tests/*.test.ts"`。集成阶段由父任务统一再跑一次全量门禁。
4. **谁都不许 `git commit` / `git add`**：提交是 Phase 3 的事，由父任务在集成验收后统一做。
5. 谁都不许动 `mainWindow.ts` 的 `webPreferences`、`pnpm-lock.yaml`、`packages/jp-nlp/**`。
6. C3 的文件（`components/VideoPlaybackPanel.vue`、`components/MediaKindBadge.vue`、`utils/centerRowInScroller.ts`、`SearchView.vue`、`NowPlayingOverlay.vue`、`BottomPlayerBar.vue`、`NowPlayingTitleBar.vue`、`SongHitsCard.vue`、`usePlaybackQueue.ts`、`useAudioPlayer.ts`、`useViewBindings.ts`）本轮**谁都不碰** —— 它们属于 C3。

## 阶段 0：契约与准备（父任务，已完成）

- [x] 冻结媒体身份（`video:` 前缀 + `mediaKind`）与存储形状 —— `design.md` §2.1 / §2.2
- [x] 冻结解析产物结构（`SubtitleLine` / `timedCandidates`）—— §4.2
- [x] 冻结搜索/端点/播放器契约 —— §4.4 / §4.5 / §4.6
- [x] 真实字幕文件勘查（U4）—— §2.0
- [x] Electron 原生播放能力实测（决定「不转码」）—— §2.5
- [x] context7 核对 Electron 协议 / better-sqlite3 迁移 / VueUse 尺寸观测
- [ ] `CONTEXT.md` 补四个词条（媒体条目 / 媒体类型 / 字幕文件 / 字幕行）—— 归 C1 收尾，父任务复核
- [ ] ADR-0027 / 0028 / 0029 落盘 —— 归 C1（0027、0029）与 C2（0028）收尾，父任务复核

## 阶段 1：C1 —— 解析与媒体模型（关键路径）

见 `.trellis/tasks/09-18-subtitle-parsing-and-media-model/implement.md`。

**父任务在此阶段的闸门**（C1 完成后复核，不通过不许开 C3）：

1. 真数据可入库：配置 `F:\Videos\[SweetSub&VCB-Studio] Oniichan ha Oshimai! [Ma10p_1080p]` 为视频目录 → 桌面端触发重建 → 库里 `SELECT media_kind, count(*) FROM song_state GROUP BY media_kind` 出现 12 条 `video`。
2. 口径正确：`SELECT count(*) FROM song_lyrics WHERE media_kind='video'` 约等于「12 集 × 日语行数」，且**任取一条**原文里不含 `{` 或 `\N`（覆写标签与硬换行已处理）。
3. 译文轨不落库：中文字幕行在 `song_lyrics` 里零出现（抽查「有吧」「没吧」这类只在 CN 轨出现的串）。
4. 落选字幕有记录：`SELECT * FROM subtitle_source WHERE is_primary=0` 为 12 行（`cht` 那份）。
5. 音频侧零回归：`pnpm dev:cli -- search 可愛い` 与改动前结果一致；`pnpm test` 全绿。

## 阶段 2：C2 —— 视频媒体服务与内置播放（可与 C1 并行）

见 `.trellis/tasks/09-18-video-media-service/implement.md`。

**父任务在此阶段的闸门**（C2 完成后复核）：

1. 端点正确：`curl -I -H "Range: bytes=0-" http://localhost:3001/api/video-file?songId=<视频songId>` 返回 `206` + `Content-Range` + `Accept-Ranges`。
2. 实机可播：去掉 `--disable-gpu` 启动 dev —— 视频有画面、有声音、可 seek。
3. 失败可观测：指向一个不存在的 `songId` 时前端显示**明确错误**而不是空白（判据是 `error` 事件，不是 `canPlayType`）。
4. 互斥成立：视频播放中主音频与两路影子音频均静默（给 `HTMLMediaElement.prototype.play/pause` 打点验证）。

## 阶段 3：C3 —— 组件与接线（收口）

见 `.trellis/tasks/09-18-video-panel-and-badges/implement.md`。

**父任务在此阶段的闸门**：

1. U2 两条路径都通（点命中行 → 右栏切组件；全局播放 → 面板右栏整体替换）。
2. U1 徽标在搜索卡片 / 底栏 / 面板标题栏一致。
3. 字幕行数随窗口尺寸变化而变（AC6）。
4. 音频侧的歌词面板与分词面板行为不变。

## 阶段 4：集成验收与文档收尾（父任务）

- [ ] 逐条走 `prd.md` 的 **AC1–AC10**（AC7/AC8 是回归，AC9/AC10 是门禁与文档）。
- [ ] 全量门禁三连（见下）。
- [ ] `change-log/0.29.0.md`：写清「新增了什么 / 影响面 / 已知遗留（K1 平台解码、K2 AC-3、列名重载）/ 需要重建索引」。
- [ ] `AGENTS.md` 的「验证要求」补两条：
  - 改字幕解析 / 配对口径：至少回归真实数据的 12 集配对 + `resource/` 那份 SRT 的解析断言。
  - 改视频播放/互斥：验证「四路互斥」与「视频可 seek」，并提醒验证时必须去掉 `--disable-gpu`。
- [ ] `CONTEXT.md` 复核（四个词条 + 「字幕行 ≠ 歌词句」的 Avoid 提示）。
- [ ] 三个 ADR 复核：编号连续、无被推翻的早期方案残留（`MEMORY-verification.md` 的「失效陈述扫描」要求）。
- [ ] 子任务归档（`task.py archive`），父任务最后归档。

## 门禁命令（每个阶段收尾都跑）

```bash
# 唯一能真正编译 .vue 的门禁
pnpm --filter @okashi/desktop build

# 全量类型检查与单测
pnpm typecheck
node node_modules/tsx/dist/cli.mjs --test "packages/*/tests/*.test.ts"

# 搜索回归（音频侧，口径不许变）
pnpm dev:cli -- search 可愛い
pnpm dev:cli -- search 押し寄せる
```

⚠️ 改 `packages/*` 的导出一律先 `pnpm build`（包间运行时解析走 `dist`），改 `main/**` / IPC 后必须重启 dev。
⚠️ ⚠️ **不要**用 CLI 裸跑 `rebuild` / `index` / `enrich-tokens` 做验证：它们不读 `data/settings.json`，会清空索引。重建走桌面端入口。

## 回滚点

| 位置 | 回滚方式 | 影响面 |
| --- | --- | --- |
| C1 之后 | 清空视频目录设置 + 一次重建 | 音频侧完好；`media_kind` 列留着无害（默认值 `'audio'`） |
| C2 之后 | 代码回滚（纯增量端点与 composable） | 无数据影响 |
| C3 之后 | 代码回滚（纯呈现层） | 无数据影响 |
| 整个特性 | git 回滚到分支起点 | 索引库需一次重建（`media_kind` 列会留在库里，SQLite 不支持 drop column，需容忍） |

## 已知遗留（本次不修，写进 change-log）

1. 无 HEVC 平台解码能力的机器 → 视频播不了，只有错误提示（K1）。
2. AC-3 音轨不可解 + Chromium 无音轨切换 API（K2）。
3. `song_state` 列名语义重载未重命名（K6）。
4. 视频不进曲库列表 / 歌单 / 最近播放；不支持按视频名搜索（Out）。
5. `subtitle_source` 表只写不读，尚无任何 UI 展示它。

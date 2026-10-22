# 播放队列双模式与来源快照——执行计划

## 0. 前置

- [ ] 确认工作区干净，读取 `AGENTS.md`、`apps/desktop/AGENTS.md`、`.trellis/spec/frontend/index.md`。
- [ ] 确认本任务状态为 `planning`，完成产物评审后再 `task.py start`。
- [ ] 记录基线：`pnpm check:architecture`、`pnpm check:renderer`、`pnpm check:app-shell`。

## 1. 队列类型与 owner

- [ ] 新增 `PlaybackQueue` / `TrackQueueEntry` / `PlaybackQueueSource` 判别联合，放在共享类型层。
- [ ] 在 View 透传层新增 `toTrackQueueEntries(rows)` 显式映射；本地 `playable = true`，在线歌单读 `remote.audio !== 'unavailable'`。
- [ ] 改造 `usePlaybackQueue`：
  - [ ] 单一 `activeQueue` owner + `mode` / `source` / `entries`。
  - [ ] `replaceFromResults` 增加 source label。
  - [ ] 新增 `replaceFromTracks`。
  - [ ] `findQueueIndex` 按 mode 分派：命中 `songId + time`，曲目 `songId + index`。
  - [ ] `playQueueItem` 按 mode 分派。
  - [ ] `removeQueueItem` 仅命中模式生效。
  - [ ] 保留 `alignCursorToSongStart`、`setCursorToHit` 的既有语义。
- [ ] 更新 `useDerivedDataRefresh` 的队列投影，保持 songIds 去重口径。

## 2. 列表入口载荷

- [ ] `SongListPanel` 的 `play` 事件改为携带 `{ song, visibleSongs }`，其中 `visibleSongs = filteredSongs` 的快照（数组浅拷贝，避免后续 computed 重算引用）。
- [ ] `LibraryView` / `FoldersView` / `PlaylistView` 透传完整 payload。
- [ ] `useViewBindings` 的三个 case 接上新回调，组合根不重新按原始 songs 过滤。
- [ ] 在线歌单 View 生成 `TrackQueueEntry[]` 时使用 `detail.tracks` 的标题/专辑/时长，不使用 `remote:` 原文；缺失 album 用空串，duration 未知用 0。
- [ ] 确认 `playSongFromList` 的剩余调用点；若无，删除或收窄，避免两套点击语义。

## 3. 组合根播放接线

- [ ] 新增 `playTrackQueue(payload)`：`replaceFromTracks` → `alignCursorToSongStart` → `playSongById`。
- [ ] `playTrackQueue` 对 `playable=false` 的目标条目在播放前拒绝：不移动游标、不调用播放器、写显式错误。
- [ ] `playNext` / `playPrevious` 按 mode 分派：命中走 `playQueueEntry`，曲目走 `playSongById`。
- [ ] 主 `<audio>` 增加 `@ended="onAudioEnded"`；只在曲目模式且 `canPlayNext` 时调用 `playNext`。
- [ ] `onAudioEnded` 增加“当前媒体仍在队列当前项”守卫，防止迟到 `ended` 重复推进。
- [ ] 播放失败必须跨页面可见：共享 `error` 状态由应用级 `PlaybackErrorToast` 呈现（底栏上方、`role=alert`、可关闭），不得只依赖搜索页结果区。
- [ ] 确认 `playResult` 的失败回滚与世代号逻辑不变；自动推进失败不跳过。
- [ ] 确认视频/音频互斥仍由 `playResult` / `playVideoLine` 的既有 `stopOtherPlayback` 覆盖。

## 4. 全屏面板

- [ ] `NowPlayingOverlay` 增加 `queueMode` / `queueSource` props。
- [ ] `PlaybackQueueList` 按 mode 分支：
  - [ ] 命中模式保留现有分组卡片与滚动抑制。
  - [ ] 曲目模式四列表格、来源文案、当前行高亮、无移除按钮。
  - [ ] 两种模式共用同一 `suppressScrollForIndex` 与 `-1` 排除逻辑。
- [ ] 滚动 watcher 同时监听 `queueMode` / `queueSource.kind` / 首项身份，避免同长度换模式不落位。
- [ ] 曲目行点击 = 从 0 秒播放；命中行点击 = 从命中句播到曲末。

## 5. 底栏队列盒子

- [ ] `QueuePanel` 增加 `queueMode` / `queueSource` props。
- [ ] 命中模式保持现状。
- [ ] 曲目模式紧凑行（编号 + 标题/专辑 + 时长）、来源文案、当前行高亮、无移除按钮。
- [ ] 新增应用级 `PlaybackErrorToast`，App 绑定共享 `error`；两个呈现面之外的页面同样可见。
- [ ] 曲目模式点击行 = 从 0 秒播放；当前曲可重播。
- [ ] 曲目行必须是单层 `<button type="button">`，不得嵌套移除按钮或其他交互元素。

## 6. 文档

- [ ] 新增 `docs/adr/0049-playback-queue-modes-and-source-snapshots.md`。
- [ ] 更新 `CONTEXT.md`：播放队列上位定义、命中队列、曲目队列、队列来源。
- [ ] 更新 `DESIGN.md` §7 全屏面板与底栏队列盒子条款。
- [ ] 更新 `.trellis/spec/frontend/index.md` 的播放队列领域词与交互矩阵。
- [ ] 在 ADR-0023/0024/0025/0035 加修订指针（不重写历史正文）。
- [ ] 新增 `change-log/0.53.0.md`（行为变化 + 验证记录）。

## 7. 测试

- [ ] 新增 renderer 单测：`apps/desktop/tests/playback-queue-modes.test.mjs`
  - [ ] 命中模式游标按 `songId + time`。
  - [ ] 曲目模式游标按 `songId + index`。
  - [ ] 曲目模式移除 no-op，命中模式移除平移游标。
  - [ ] 替换后来源与 entries 同步。
- [ ] 新增/扩展结构测试：`apps/desktop/tests/song-list-play-payload.test.mjs`
  - [ ] `SongListPanel` 的 play payload 包含 `visibleSongs`。
  - [ ] 三个 View 都透传 payload，未退回只传 songId。
  - [ ] 两个队列呈现面都有 mode 分支。
- [ ] 若抽取纯函数（来源文案、曲目行映射、自动推进判定），为它们加环境无关单测。
- [ ] 为 `playable=false` 的入口守卫与迟到 `ended` 守卫加纯函数单测（不依赖真实媒体）。
- [ ] 不新增实机依赖到 `apps/desktop/tests`。

## 8. 验证命令

```bash
pnpm check:architecture
pnpm check:renderer
pnpm check:app-shell
pnpm --filter @okashi/desktop build
```

改完 App/View/组件后必须实机验证（`.vue` 不参与 typecheck/build 类型检查）：

1. 曲库页：未筛选点击 → 整库队列；筛选后点击 → 只含可见项；清空筛选不改队列。
2. 文件夹页：选中含子目录的目录，未筛选点击 → 递归列表快照；筛选后点击 → 可见项快照。
3. 在线歌单：未筛选/筛选点击；四列信息、专辑与时长占位。
4. 搜索「入队播放」与卡片 ▶ → 命中队列形态不变；上一条/下一条逐句。
5. 曲目队列自然播完自动下一首；最后一首停止；失败停住并报错。
6. 在线歌单含不可取源曲目：仍出现在队列中；点击/自动推进到它时停住并报错，不静默跳过。
7. 底栏队列盒子与全屏面板来源、高亮、无移除按钮/命中移除按钮。
8. 打开/关闭面板、切换页面不清空队列；重启后为空。
9. 单句试听、视频试听、全局播放之间无叠音。

## 9. 风险文件与回滚点

高风险文件：

- `apps/desktop/src/renderer/composables/usePlaybackQueue.ts`
- `apps/desktop/src/renderer/App.vue`
- `apps/desktop/src/renderer/components/SongListPanel.vue`
- `apps/desktop/src/renderer/components/PlaybackQueueList.vue`
- `apps/desktop/src/renderer/components/QueuePanel.vue`
- `apps/desktop/src/renderer/composables/useViewBindings.ts`

回滚顺序：

1. 先回滚两个呈现面与 `App.vue` 的 mode props/自动推进。
2. 再回滚列表入口 payload 与 `useViewBindings`。
3. 最后回滚队列 owner 类型。

不得只回滚其中一半。

## 10. 完成门禁

- [ ] PRD 全部 AC 有对应验证记录。
- [ ] 文档术语与代码类型一致，无“播放列表”新用法。
- [ ] `pnpm check:architecture` / `check:renderer` / `check:app-shell` / desktop build 全绿。
- [ ] 实机验证清单逐项通过或记录明确失败。
- [ ] 任务完成后归档并更新 change-log。

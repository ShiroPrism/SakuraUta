# 实施计划：全屏播放面板左栏 = 播放队列

## 验证命令（本仓口径）

```bash
# 编译门禁（唯一会真正编译 .vue 的命令）
pnpm --filter @okashi/desktop build

# 类型门禁（⚠️ 不检查 .vue 模板，见 MEMORY.md）
pnpm typecheck

# 残留取证
grep -rn "'cover'" apps/desktop/src || echo "OK: no cover union left"
grep -rn "AlbumCoverView" apps/desktop || echo "OK: album cover component gone"
grep -rn "播放列表" apps/desktop/src   # 只允许 mockData.ts 的 Apple/YouTube 外部专名
```

⚠️ **实机验收不可省**：`typecheck` 与 `build` 都不检查 `.vue` 模板类型，本仓已两次出现"两个门禁全绿、实机抛
`TypeError`"。必须启动 dev + CDP 走一遍（见「实机脚本」）。

## 执行顺序

### S1 类型收口（先做，后面都依赖它）

1. `types/ui.ts` 新增 `export type NowPlayingLeftTab = 'queue' | 'tokenization';`
2. 替换 4 处内联联合类型：`usePlaybackPanels.ts:19`、`useTokenizationSync.ts:15`、
   `NowPlayingOverlay.vue:175,246`（此时 `'cover'` 应只剩模板分支与 `LEFT_TABS`）。
3. 改 `usePlaybackPanels.ts:26` 默认值 `'cover'` → `'queue'`（逻辑保持 D7）。

**检查点**：`pnpm typecheck` 通过；`grep -rn "'cover'" apps/desktop/src` 命中只剩 `NowPlayingOverlay` 的模板/标签表。

### S2 抽出共用卡片 `SongHitsCard.vue`

4. 新建 `components/SongHitsCard.vue`：从 `SearchResultsPanel.vue:45-109` 搬入歌曲卡 + 命中行 markup，
   加 `activeHitTime` / `#hit-actions` / `setHitRowRef`（见 design §3.1）。
5. 改 `SearchResultsPanel.vue` 用 `<SongHitsCard>` + `#hit-actions` 插槽承载 `全局播放` / `Anki`。
6. **行为零变化验证**：搜索页点行仍试听、两个按钮仍工作（实机）。

**回滚点 R1**：S2 结束若搜索页有回归，单独 revert S2 不影响 S1。

### S3 新增面板队列列表 `PlaybackQueueList.vue`

7. 新建组件：分组 `computed`、空态、`ok-scroll` 容器、`Volume2` + `aria-current` 激活态、滚入视野（有界重试 0/140/380ms）。
8. 断言不变量：分组展平后的 `index` 序列严格递增（R2 验收 2）。

### S4 接线

9. `NowPlayingOverlay.vue`：`LEFT_TABS` 改 `queue/播放队列`；删 `AlbumCoverView` import/分支/`coverUrl` prop；
   左栏 `v-if="leftTab === 'queue'"` → `<PlaybackQueueList>`，`v-else` → `TokenizationPanel`。
10. `App.vue`：删 `:cover-url="currentCoverUrl"`；新增 `:playback-queue` / `:current-queue-index` /
    `:play-queue-entry` / `:open-anki-modal`（复用 `:160-162` 已绑给 `QueuePanel` 的同一批状态）。
11. ⚠️ 确认 `useNowPlaying.currentCoverUrl` 仍被 `App.vue:470-481` 的最近播放使用（不删）。
12. 删除 `components/AlbumCoverView.vue`。

**检查点**：`pnpm --filter @okashi/desktop build` 通过；`grep -rn "AlbumCoverView" apps/desktop` 零命中。

### S5 文案清理（R8）

13. `WordStatsView.vue:18,335`、`useWordStats.ts:105,153`：播放列表 → 播放队列。
14. `router.ts:28`、`useAppNavigation.ts:18`、`PlaylistListView.vue:10`、`PlaylistDetailView.vue:40`、
    `usePlaylists.ts:37`、`mockData.ts:102`：播放列表 → 歌单（保留 Apple/YouTube 专名）。

### S6 文档

15. `docs/adr/0024-playing-queue-in-now-playing-panel.md`（新）：三条决策 + **失效陈述扫描**。
16. `DESIGN.md`：§7 新增「全屏播放面板左栏（播放队列）」；§7「搜索结果」注明该卡片为搜索页与面板共用；
    §11 术语表补「播放队列」「歌单」。
17. `.trellis/spec/frontend/index.md`：Domain Terms 段（队列的两个呈现面 + 侧栏入口改名 + 面板内点行不属于新交叉边）。
18. `change-log/0.27.0.md`（新，功能重构 → 次版本）。

### S7 实机验收（不可省）

19. 启动：`pnpm dev:desktop`（后台常驻；先清 `ELECTRON_RUN_AS_NODE`、`ELECTRON_CLI_ARGS='["--no-sandbox","--disable-gpu"]'`），
    CDP `127.0.0.1:9222`。改 `main/**` 才需重启，本次只改 renderer → 但 composable 签名变更 **HMR 承不住**，
    必须 `location.reload()` 后再判定。
20. 逐项对验收标准取证（R1–R8），重点：
    - 左栏两页签文案、专辑图消失；
    - 从搜索点「全局播放」→ 面板打开（第一眼分词，符合 D7）→ 手点「播放队列」→ 列表出现该次搜索的全部命中、
      卡片顺序 = 搜索结果顺序；
    - 点某行 → `currentTime` ≈ 该行时间、播到曲末、游标 = 该项下标、`isShadowPlaying === false`；
    - 「Anki」在面板内可开（弹窗在面板之上）；
    - 空态（重启后直接开面板）；
    - 搜索页点行仍试听、仍有两个按钮；
    - `#/playlists` 显示「歌单」，功能与 `MockBadge` 不变。
21. 大结果集实测（R2 决策证据）：用一个命中 ≥ 500 的查询记录面板打开耗时与滚动流畅度，写进 change-log
    的「实测」节；若明显卡顿 → 记为已知遗留，单独立项（不在本任务内修）。
22. `task.py` 收尾：勾选 `prd.md` 验收标准 → `finish` / `archive`，交用户决定 commit。

## 回滚点

| 点 | 范围 | 方式 |
| --- | --- | --- |
| R1 | S2（共用卡片抽取） | revert S2，搜索页回到内联 markup |
| R2 | S3+S4（面板队列列表 + 接线） | revert 这两个步骤，左栏回到专辑图 |
| R3 | 全部 | 单次 commit revert（数据模型未动，无状态残留） |

## 风险与规避

1. **`.vue` 模板类型不被门禁覆盖** → 每个检查点后都要实机（S7 不可省）。
2. **`'cover'` 残留** → S1 的 grep 取证。
3. **`currentCoverUrl` 误删** → S4 步骤 11 显式确认。
4. **视觉顺序 ≠ 队列顺序** → S3 步骤 8 的不变量断言 + 实机比对"下一条"的落点。
5. **滚入视野在面板入场期失效** → 有界重试 + 实机采样 `scrollTop`。
6. **文档失效陈述** → S6 步骤 15 的失效扫描：`DESIGN.md` §7/§11、`frontend/index.md` Domain Terms、
   `change-log/0.26.0.md` 里关于"左栏 = 专辑图/分词"的旧表述。

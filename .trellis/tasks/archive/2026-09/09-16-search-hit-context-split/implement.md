# 执行计划：分离搜索命中上下文与播放上下文

验证命令约定（本机 bash PATH 残缺，长命令统一走 PowerShell；stdout 不回显时重定向到文件再读）：

```powershell
cd D:\other-project\Sakura_Uta
$env:PYTHONIOENCODING="utf-8"

# 唯一能真正编译 .vue 的门禁（typecheck 只跑 tsc，不检查 .vue）
pnpm --filter @okashi/desktop build

# 全量类型检查与单测（收尾时跑；packages/* 零改动）
pnpm typecheck
pnpm test
```

实机验证：dev 态渲染进程带 CDP `127.0.0.1:9222`，用 playwright-electron MCP 接管；渲染热更新。**本任务不动 `main/**`，因此全程不需要重启应用。**

固定回归素材（搜索词）：`可愛い`、`痛い`。

---

## 阶段 0：共享基础（纯新增，不接线，可独立验证）

- [ ] **S0.1** 新建 `apps/desktop/src/renderer/types/lyrics.ts`：`DisplayLyricLine`（design §4.1）。
- [ ] **S0.2** 新建 `apps/desktop/src/renderer/utils/audioUrl.ts`：`getSongAudioUrl(songId)`。
      `http://localhost:3001/api/audio-file?songId=${encodeURIComponent(songId)}`。
- [ ] **S0.3** 新建 `apps/desktop/src/renderer/utils/lyricLines.ts`：
      - `HIT_CONTEXT_RADIUS = 3`
      - `buildDisplayLyricLines(songLines)` —— **逐字搬移** `useLyricsTimeline.ts:41-76` 的合并逻辑（含 `containsKanaChars` / `KANA_CHAR_PATTERN` 假名启发式）与 `DisplaySongLine` 的字段映射，**不得改写条件**。
      - `findDisplayLineIndex(lines, time)` —— 按 `time` 精确匹配（命中 `time` 来自搜索结果，与 LRC 解析同源，无需容差）。
      - `getDisplayLineEndTime(lines, index)` —— 末行 `null`，否则 `Math.max(next.time - 0.2, 0)`。
      - `sliceHitContextWindow(lines, hitIndex, radius = HIT_CONTEXT_RADIUS)` —— 返回 `{ lines, hitIndex }`，`hitIndex < 0` 时返回 `{ lines: [], hitIndex: -1 }`。
      - `buildLinePlaybackKey(songId, time)` —— `` `${songId}@${time.toFixed(3)}` ``。

**验证门 0**：`pnpm --filter @okashi/desktop build` 通过（新文件未被引用，只验证语法与类型）。

---

## 阶段 1：播放侧改造（把"播放哪首歌的哪段"显式化 + 歌词行缓存化）

- [ ] **S1.1** `renderer/composables/useSongLyrics.ts` 重写为 songId 键缓存（design §4.5）：
      - `linesBySongId: Ref<Record<string, SongLine[]>>`、`pendingRequests: Map<string, Promise<SongLine[]>>`
      - `ensureSongLines(songId)`：空 songId 直接返回 `[]`；命中缓存即返回；命中 in-flight 返回同一 Promise；否则发请求并在 `finally` 清 pending
      - `getSongLines(songId)`：读缓存，无则 `[]`
      - **删除** `songLines` ref
      - 保留原有注释中"谁都不拥有它、谁都要读它"的定位说明，并补充"按 songId 归属"
- [ ] **S1.2** `renderer/composables/useShadowReading.ts`（design §D10）：
      - options：删 `activeAudioUrl`，加 `resolveAudioUrl: (songId: string) => string`
      - `startPlayback(rawSegments, loop, key, songId)`；四个播放入口各加**必填** `songId`
      - `:144-148` 的 `options.activeAudioUrl.value` 改为 `options.resolveAudioUrl(songId)`
      - **保留**：`mergeConsecutiveSegments`、同 key 再点即停（`:135`）、`pauseMainAudio`（`:125`）、兜底时长 5s、pause/resume
- [ ] **S1.3** `renderer/composables/useGojuuonLinePlayback.ts`：
      - 删 `gojuuonAudioUrl` ref（`:18`）与其赋值（`:49`）
      - `useShadowReading({ resolveAudioUrl: getSongAudioUrl, volume, pauseMainAudio })`
      - `:50` → `playSingleLine(payload.time, payload.end, payload.key, payload.songId)`
      - 状态机（同 key 暂停/继续）逐字不动
- [ ] **S1.4** `renderer/composables/useAudioPlayer.ts`：
      - options `fetchSongLines` → `ensureSongLines`（签名 `(songId) => Promise<SongLine[]>`）
      - `:62` 改用 `getSongAudioUrl(result.songId)`
      - **不得**触碰 `isPlaying`（`:27`）：它由 `App.vue:50-51` 模板写入（PRD R7.5）
- [ ] **S1.5** `renderer/composables/useLyricsTimeline.ts`：
      - 删本文件内的 `DisplaySongLine` interface（`:6-12`），改 import `DisplayLyricLine`
      - `displayedSongLines` 改为 `computed(() => buildDisplayLyricLines(options.songLines.value))`，删本文件内的分组/合并实现（`:41-76`）与 `containsKanaChars` / `KANA_CHAR_PATTERN`
      - options `songLines: Ref<SongLine[]>` → `Readonly<Ref<SongLine[]>>`（与 `useAudioPlayer.playbackQueue` 的既有写法一致，为接收 computed 做准备）
      - **对外返回字段名 `displayedSongLines` 不变**
- [ ] **S1.6** `App.vue` 装配调整（阶段 1 范围内只调整装配，不动搜索页）：
      - `songLineStore = useSongLyrics()`（改名局部变量）
      - `const playbackSongLines = computed(() => songLineStore.getSongLines(audio.playingSongId.value))`
      - `useLyricsTimeline({ songLines: playbackSongLines, ... })`
      - `useAudioPlayer({ ensureSongLines: songLineStore.ensureSongLines, ... })`
      - `shadow` / `gojuuonLine` 传 `resolveAudioUrl: getSongAudioUrl`
      - 四个影子播放包装函数注入 `audio.playingSongId.value`（design §D10）

**验证门 1**（改完必须实机跑，这是本任务回归面最大的一步）：

1. `pnpm --filter @okashi/desktop build` 通过。
2. 音乐库点歌 → 全屏面板实时歌词正常滚动、点歌词行 seek 正常。
3. 全屏面板「歌词元信息」页签：播放此句 / 循环此句 / 播放所选 / 循环所选 —— 行为与改动前一致。
4. 五十音页：展开单词 → 单句播放 / 暂停 / 继续 —— 行为与改动前一致。
5. 切歌 2 次以上 → 歌词与分词仍随新歌联动（验证 songId 缓存没有串味）。
6. 回到已播放过的歌 → 歌词立即出现（验证缓存命中）。

**门 1 未过不得进入阶段 2**（阶段 2/3 会把搜索页接到这套契约上，契约不稳会把问题掩盖成搜索页的问题）。

---

## 阶段 2：搜索上下文新增（仍不接线）

- [ ] **S2.1** 新建 `renderer/composables/useSearchHitContext.ts`（design §4.3）：
      - `selectedHit` / `isLoadingContext` / `contextError`
      - `displayLines = computed(() => buildDisplayLyricLines(getSongLines(selectedHit.songId)))`
      - `hitIndex = computed(() => findDisplayLineIndex(displayLines, selectedHit.time))`
      - `contextLines` / `hitLineIndex` = `sliceHitContextWindow(displayLines, hitIndex)`
      - `selectHit(hit)`：先写 `selectedHit`（含 `songTitle = parseSongIdFallback(songId).title`），再 `ensureSongLines(songId)`；请求失败写 `contextError`，`isLoadingContext` 在 `finally` 收口；**切歌竞态防护**：回写前比对 `selectedHit.songId` 是否仍是当次请求的 songId（照 `useLyricsMetadata.ts:65-77` 的既有写法）
      - `clearSelection()`：清 `selectedHit` / `contextError` / `isLoadingContext`
      - `watch(results, clearSelection)`
      - **输入里不得出现** `currentPlayTime` / `playingSongId` / `activeLyricIndex`
- [ ] **S2.2** 新建 `renderer/components/HitContextPanel.vue`（design §4.4）：
      - 头部：`sceneTitle` + `hitTimeLabel`；工具条右侧「全局播放」主按钮（品牌 CTA 样式，沿用设置页的主按钮档位）
      - 主体：`ok-scroll`，`v-for contextLines`；命中行（`index === hitLineIndex`）用**独立于播放行**的样式：左侧竖线 + `--ok-brand-text` 文字 + 浅底，**不使用** `LyricsDisplayPanel` 的 active 行样式
      - 每行结构：注音（`furiganaEnabled` → `v-html="line.rubyText || line.rawText"`，`span.furigana-line`）/ 原文、罗马音、译文三类副行（与 `SimpleLyricsPanel.vue:28-41` 同款排版参数）
      - 命中行内提供「试听这句」动作按钮；`activePlaybackKey === buildLinePlaybackKey(...)` 且有 `isPreviewPlaying` 时显示播放中状态
      - 空态：`!contextLines.length && !isLoading` → 「从左侧选择一个搜索命中」
      - 加载态：「正在载入命中上下文…」；错误态：`error` 文本
      - 点击行 → `playLine(line.time)`
      - `watch(() => [contextLines, hitLineIndex], () => { scroller.scrollTop = 0 })`（design §R2.9，无居中滚动逻辑）
      - **不引入**播放进度条 / 播放暂停 / 音量 / 倍速

**验证门 2**：`pnpm --filter @okashi/desktop build` 通过（组件尚未挂载，Vue 编译层面能抓出模板/script 错误）。

---

## 阶段 3：接线与删除（原子切换，一步到位）

> 本阶段内的改动必须**一起提交**：`SearchView` 换组件与 `SimpleLyricsPanel` 删除之间存在一个中间态会编译失败。

- [ ] **S3.1** `renderer/composables/useSearch.ts`：
      - 删 options 的 `onSearchCompleted`（`:15`）与其调用点（`:175`）
      - 其余（`isSearchLocked` / `setError` / `clearError` / `persistUiSettings`）不动
- [ ] **S3.2** `App.vue`：
      - `useSearch({ ... })` 不再传 `onSearchCompleted`
      - `queue` 的创建位置需在 `search` **之前**（`playSearchHitGlobally` 要用 `queue`）—— 检查现有顺序（`queue` 已在 `:270` 创建，`search` 在 `:280`，✅ 无需调整）
      - 新增 `const hitContext = useSearchHitContext({ results: search.results, ensureSongLines: songLineStore.ensureSongLines, getSongLines: songLineStore.getSongLines })`
      - 新增 `playSearchHit(hit)`：`hitContext.selectHit(hit)` + 单句播放该命中行（`shadow.playSingleLine(hit.time, endTime, key, hit.songId)`，`endTime` 用 `hitContext.displayLines` 经 `getDisplayLineEndTime` 求得）；**不碰全局状态、不记最近播放**
      - 新增 `playHitLine(time)`：单击播放上下文窗口里的某一行（同上，只是时间是该行自己的）
      - 新增 `playSearchHitGlobally()`：`queue.replaceFromResults(search.results.value)` → `playResult(hitContext.selectedHit.value)`
      - 新增 `stopHitPreview()`（如 UI 需要"停止试听"），复用 `shadow.stopShadowReading`
      - `useViewBindings({ ... })` 的上下文里补 `hitContext`、`playSearchHit`、`playHitLine`、`playSearchHitGlobally`、`shadow.shadowActiveKey`、`shadow.isShadowPlaying`
- [ ] **S3.3** `renderer/composables/useViewBindings.ts`：
      - `ViewBindingContext` 增 `hitContext`；`shell` 增 `playSearchHit` / `playHitLine` / `playSearchHitGlobally`
      - `case 'search'`：**删除** `displayedSongLines`（`:109`）、`activeLyricIndex`（`:110`）、`onLyricLineClick`（`:114`）、`isManualLyricScrollActive`（`:115`）、`onLyricsManualScroll`（`:116`）
      - `case 'search'`：**保留** `furiganaEnabled`、`showLyricTranslation`、`showLyricRomaji`（界面偏好，非播放状态）
      - `case 'search'`：**新增** `hitSceneTitle` / `hitTimeLabel` / `hitContextLines` / `hitLineIndex` / `isHitContextLoading` / `hitContextError` / `hitActivePlaybackKey` / `isHitPreviewPlaying` / `playHit` / `playLine` / `playGlobal`
- [ ] **S3.4** `renderer/views/SearchView.vue`：
      - Props 删 `displayedSongLines` / `activeLyricIndex` / `onLyricLineClick` / `isManualLyricScrollActive` / `onLyricsManualScroll` 与本地 `DisplaySongLine` interface
      - Props 增命中上下文那一组
      - 右栏：`SimpleLyricsPanel` → `HitContextPanel`
      - 头部文案：`当前歌词` / `跟随播放实时滚动` → `命中上下文`
      - 空态由 `HitContextPanel` 内部承担（`SearchView` 删除 `v-if="displayedSongLines.length === 0"` 分支与 `Music` 图标用法）
      - 保留左栏 `SearchInputHistoryPanel` / `SearchResultsPanel` 接线；`playResult` prop 改名为 `playHit` 并指向 `playSearchHit`
- [ ] **S3.5** 删除 `renderer/components/SimpleLyricsPanel.vue`（含其重复的居中滚动实现 `:96-114` 与 `onMounted`/`watch` 的 `centerActiveLine`）
- [ ] **S3.6** 类型去重收尾：
      - `renderer/components/LyricsDisplayPanel.vue:211-217` 删本地 interface，import `DisplayLyricLine`
      - `renderer/components/NowPlayingOverlay.vue:143-149` 同上
      - 全仓 `rg "interface DisplaySongLine"` 应为 0 命中
- [ ] **S3.7** `SearchResultsPanel.vue`：`playResult` prop 的语义注释更新为"单句播放命中"，**不新增按钮**（「全局播放」在右栏面板里）

**验证门 3**（PRD AC1–AC16 逐条实机验证）：

1. `pnpm --filter @okashi/desktop build` 通过。
2. **AC1/AC2**：音乐库点歌播放 → 切到搜索页 → 右栏是空态；等播放跨过 3 行歌词 → 右栏毫无变化。
3. **AC3**：点一个搜索命中 → 右栏出现 7 行窗口；底部播放条与队列游标**无变化**。
4. **AC4/AC11/AC12**：命中属于另一首歌时按命中行能出声；命中行有播放中反馈；播完自动停止；全局播放器保持暂停。
5. **AC6/AC7**：命中行居中；命中在首/末行时窗口截断。
6. **AC9**：点窗口内其它行 → 试听该行（不是全局 seek）。
7. **AC13/AC14/AC15**：点「全局播放」→ 底部条出现该歌并定位到命中行；队列面板当前项 = 该命中；"下一条"跳下一个命中；「最近播放」出现该歌。
8. **AC15 反面**：只点命中（不点全局播放）后 → 「最近播放」不含该歌。
9. **AC5**：改搜索词重搜 → 右栏回到空态。

---

## 阶段 4：文档与收尾

- [ ] **S4.1** `CONTEXT.md`：
      - 「歌词与播放」节补 **搜索结果命中（Search Hit）**、**命中上下文（Hit Context）**
      - **单句播放**词条：删除 `_Avoid_` 里的「局部播放」，改为标注界面文案「试听这句」与「全局播放」的区分
- [ ] **S4.2** 新增 `docs/adr/0023-search-hit-context-vs-playback-context.md`：决策、受影响的状态归属、两条受控交叉边、被删除的旧状态、被拒绝的替代方案（复用 `LyricsMetadataPanel` 本体 / 命中上下文自建歌词缓存 / 命名连带重命名）。
- [ ] **S4.3** 新增 `change-log/0.23.0.md`。
- [ ] **S4.4** `.trellis/spec/frontend/index.md` 的 "Domain Terms (Playback)" 节补一句搜索上下文/播放上下文的边界（该文件已有该节，属就近更新）。
- [ ] **S4.5** 全量门禁与回归：
      ```powershell
      pnpm typecheck
      pnpm test
      pnpm --filter @okashi/desktop build
      ```
- [ ] **S4.6** PRD AC17–AC29 逐条核对（AC17–AC23 实机；AC26–AC29 用 `rg` 断言）。

**验证门 4**：AC1–AC29 全绿。未绿项不得归档。

---

## 回滚点

| 阶段 | 回滚动作 |
|---|---|
| 0–2 | 删除本阶段新增文件即可（未接线） |
| 1 | `useSongLyrics` / `useShadowReading` / `useGojuuonLinePlayback` / `useAudioPlayer` / `useLyricsTimeline` / `App.vue` 恢复改动前版本 |
| 3 | 恢复 `App.vue` / `useViewBindings.ts` / `SearchView.vue` 并还原 `SimpleLyricsPanel.vue`；阶段 0–2 的产物可保留（未接线不影响运行） |
| 4 | 文档与代码解耦，可单独回滚文档 |

**禁止**使用 `git stash -u` / `git gc` / `git repack`（2026-09-14 事故后固化的仓库规则）。单文件回滚以 `.workbuddy/file-history/<会话uuid>/` 为恢复源。

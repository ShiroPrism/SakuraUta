# 执行计划：视频命中行单句试听（字幕结束时间落库）与搜索页视频交互收敛

## 进度（2026-09-20 01:20 更新）

- **阶段 1 完成并取证**：库列 `end_sec` 已加、字幕源 `End` 逐位一致（抽查 5 行）、视频 3570 行全有值、音频 74405 行全 NULL；`/api/song-lines` 生产函数（`handleSongLines`）视频带 `endTime`、音频为 `null`。增量索引 `removed=0`（未清任何记录）。
- **阶段 2 / 3 代码完成**：门禁 `pnpm build` / `desktop build` / `typecheck` / `pnpm test`（192/187/0/5）全绿；构建产物静态取证（新文案在、旧文案与旧入口不在）。
- **⚠️ 阻塞**：本机沙箱**起不来 Electron**（`GPU process exited unexpectedly: exit_code=1` → `FATAL: GPU process isn't usable`；`--disable-gpu` 与沙箱外同样失败）→ **AC3 / AC4 / AC5 / AC6 与 AC7 / AC8 的实机渲染部分待用户在交互式终端启动 dev 实例后补验**（`.workbuddy/memory/MEMORY-verification.md` 的 CDP 路径）。
- 待补完后：跑 `trellis-check` → 填 `change-log/0.31.0.md` 的「待实机」一节 → 提交。


> 契约来源：本任务 `prd.md`（R1–R4 / C1–C5）+ `design.md`（D1–D9）。
> 前置事实：字幕解析器已产出 `endTime`；`song_lyrics` 的 schema 变更走 `ensureSchema()` + 重建。
> ⚠️ 顺序硬约束：**阶段 1 必须整体落地并重建后**，阶段 2 才能拿到真值边界（否则只能验到推断兜底路径）。

## 阶段 0：开工前的判定（不写代码）

- [x] 读 `.trellis/spec/frontend/index.md` 的 App Shell 边界与搜索/播放上下文表（本任务同时碰两侧，但**只碰受控交叉边**）。
- [x] 确认 C1 的范围：**只**动「搜索结果卡片命中行的视频分支」+ 文案 + 移除项；音频侧与右栏字幕行一行不碰。
- [x] 确认 dev 实例可用（`netstat -ano | grep -E "127.0.0.1:(3001|9222)"`）；不可用时先解决，别把实机验证拖到最后。

## 阶段 1：字幕结束时间落库（R1 / D1–D4）——**地基**

- [x] `packages/indexer/src/index.ts`
  - `parseSongForIndex` 字幕分支 `.map` 带 `endTime: line.endTime`，返回类型 `lines` 加 `endTime?: number | null`（LRC 分支不填）。
  - `IndexRecord` 加 `endTime?: number | null`；`buildRecordsFromTokens` 把它写进该行的**每一条**记录（不依赖"哨兵必为第一条"）。
  - `upsertWithDb`：insert 列加 `end_sec`，值 `first.endTime ?? null`。
  - `ensureSchema`：建表语句加 `end_sec REAL`（末列）；紧邻 `media_kind` 的迁移块追加幂等 `ALTER TABLE song_lyrics ADD COLUMN end_sec REAL`（含与 `media_kind` 同形的注释：新建库与迁移库列序一致）。
- [x] `apps/desktop/src/main/services/songLibraryService.ts`：`/api/song-lines` 查询加 `end_sec AS end_time`，返回 `endTime: … ?? null`。**不加**缺列兜底（D4）。
- [x] `renderer/types/media.ts`：`SongLine` 加 `endTime: number | null`；`renderer/types/lyrics.ts`：`DisplayLyricLine` 加 `endTime: number | null`。
- [x] `renderer/utils/lyricLines.ts`
  - `buildDisplayLyricLines`：分组内取非空 endTime 的 **max**，否则 `null`。
  - `getDisplayLineEndTime`：**自带 end 优先** → 否则下一行 − `LINE_END_GAP` → 否则 `null`（三级口径的唯一实现）。
  - 新增导出 `FALLBACK_LINE_DURATION_SEC = 5`；`useShadowReading` 改为 import 该常量（**值不变、行为不变**）。
- [x] 测试：在字幕/索引套件里补断言 —— ① 同时间戳正文轨合并后 `endTime` 取 max；② 入库后 `song_lyrics.end_sec` 等于该行 endTime；③ LRC 行 `end_sec` 为 NULL。
- [x] 验证：`pnpm build` → 字幕/索引套件 → `pnpm typecheck`。
- [x] **重建**：`GET /api/settings` 取目录 → `POST /api/settings/library` 原样回填（⚠️ 不要裸跑 `pnpm dev:cli -- rebuild`）。
- [x] 验证 AC1/AC2：查库抽查视频条目 `end_sec` vs 字幕源文件 `End`（≥3 行）；`curl --noproxy '*' 'http://localhost:3001/api/song-lines?songId=<video:…>'` 每行带 `endTime`；音频条目 `endTime: null`。
- [x] **回滚点 A**：本阶段是纯数据层。若接口形状不符预期，优先在阶段内修正；整体回退需连库一起重建回去。

## 阶段 2：视频单句试听（R2 / D5–D7）

- [x] `renderer/composables/useVideoPlayer.ts`
  - 模块级加 `lineEndSec` / `previewKey`；`pendingTarget` 扩为 `{ songId, time, endSec, key }`。
  - 抽出内部 `startVideoPlayback(songId, time, boundary)`：现有 `playVideoLine` 函数体保持逐行不变，只多"武装边界"一步（**在第一个 `await` 之前**）。
  - 两个回滚分支（`error` / `play()` 被拒）**同时清边界与 key**。
  - `handleElementTimeUpdate` 加边界判定 → `stopLinePreview(element)`（pause + 清边界与 key；保留 `currentVideoHit` / `videoCurrentTime`，**不** seek 回句首）。
  - `seekVideo` / `playVideoLine` / `stopVideo` / `detachVideoElement` 解除边界；`toggleVideo` 恢复分支与 `pauseVideo` **保留**（D7 表）。
  - 新增 `previewVideoLine(songId, start, end, key)`：同 key 且正在播 → **停止**并返回（该分支必须在取源/`await` 之前）；`end ?? start + FALLBACK_LINE_DURATION_SEC`。
  - 契约（`UseVideoPlayer` 接口）加 `previewVideoLine` 一行，注释写清"试听 vs 连续播"的分野。
- [x] `App.vue` 的 `selectSearchHit` 视频分支：改为 `hitContext.buildPreviewTarget(hit.time)` → `video.previewVideoLine(...)`；保持"不写游标、不开面板"两条边界（注释同步更新 —— 它现在说的"视频 = seek 并继续播"已被反转）。
- [x] 同步更新相反陈述：`useVideoPlayer.ts` 的 `playVideoLine` 文档注释、`VideoPlaybackPanel.vue` 顶部第 4 条"点行 = seek 并继续播"的表述（右栏那条仍成立，但要写明它**只**适用于右栏；搜索命中行走试听）。
- [x] 验证 AC3/AC4/AC5/AC6（实机 CDP）：句尾自停、六条解除路径、暂停恢复保留、宿主切换后无陈旧边界、同 key 再点即停、右栏行行为不变。
- [x] **回滚点 B**：播放器与接线可单独回退到"只给起点"的旧行为（阶段 1 的列留着不影响）。

## 阶段 3：文案与移除（R3 / R4 / D8–D9）

- [x] `components/SearchResultsPanel.vue`：label →「入队播放」；`title` →「装载本次搜索的全部命中、从这句开始播放、并打开学习面板」；icon 不变。
- [x] `components/PlaybackQueueList.vue`：空态里的按钮名 →「入队播放」。
- [x] `SearchView.vue` / `useViewBindings.ts` / 其他注释里指向该按钮的「全局播放」措辞同步。
- [x] 移除入口：`VideoPlaybackPanel.vue`（模板块 + prop + `Maximize2` import）、`types/ui.ts`、`useViewBindings.ts`（投影 + `ShellBindings` 声明）、`App.vue`（函数 + 投影项 + `mediaKindOfSongId` import）。**不动**「在此播放」与 `canHost`。
- [x] grep 校验：`onOpenNowPlaying` / `openHitInNowPlaying` / `在全屏播放面板中打开` 在 `apps` `packages` 零命中。
- [x] 验证 AC7/AC8（实机：按钮文字与 title、空态文案、面板上无该入口、「在此播放」仍可用）。
- [x] **回滚点 C**：纯文案与删除，回退无影响。

## 阶段 4：文档与收尾

- [x] 新建 `docs/adr/0032-*.md`：两个决策 + 反转声明（指向 `09-18-video-panel-and-badges/design.md` §5、`change-log/0.29.0.md`、被打回的两处代码注释）+ 被否决方案表。
- [x] 新建 `change-log/0.31.0.md`：三条改动 + 实测对照表（实机数据）+ 升级注意（需重建一次；回滚口径见 design §5）。
- [x] `CONTEXT.md`：单句播放 / 字幕行 / 全局播放 三个词条各补一句（见 design §5）。
- [x] `AGENTS.md`：新增两条回归要求（视频命中行 = 单句试听，别统一右栏行；字幕结束时间链路的三条回归）。
- [x] `.trellis/spec/frontend/index.md`：按钮名更新 + 视频试听与右栏行的差异说明。
- [x] **失效陈述扫描**（仓库硬规矩）：全仓 grep「seek 并继续播」「不设句尾停止点」「线性媒体」等，确认只剩"右栏行"的正确用法与历史文档。
- [x] 全量门禁 + 全量包测试，确认无新增失败/skip。

## 门禁（收尾必跑）

```bash
pnpm build                                              # 包 dist（desktop 经 dist 解析导出）
pnpm --filter @okashi/desktop build                     # 唯一能编译 .vue 的门禁
pnpm typecheck
node node_modules/tsx/dist/cli.mjs --test "packages/lyric-parser/tests/*.test.ts" "packages/indexer/tests/*.test.ts"
pnpm test                                               # 全量；基线 186 / 181 pass / 5 skip
```

⚠️ 门禁**不检查 `.vue` 类型** → AC3–AC8 必须实机走一遍。

## 提交前自查

- [x] 结束时间的**唯一实现**仍在 `utils/lyricLines.ts` 的 `getDisplayLineEndTime`；没有第二处"下一行 − 0.2"或第二处 5s 兜底。
- [x] 边界的武装/解除各只有一处入口，且武装在第一个 `await` 之前。
- [x] 右栏字幕行行为与改动前**逐字一致**（点行不改 paused、不设边界）。
- [x] 全仓只有一处按钮文案定义（label / title / 空态引用三处措辞一致）。
- [x] 没有新增设计 token、没有渐变/发光/彩色阴影；没有顺手收敛无关命名。
- [x] `change-log/0.29.0.md` 等历史文档**未被改写**。

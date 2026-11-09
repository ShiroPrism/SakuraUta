# Design — Anki 音频切片自动定位与媒体注册

## 1. 边界与所有权

| 层 | 职责 | 本次变化 |
| --- | --- | --- |
| Renderer | 只传 `songId`、选中行与切片时间；不再持有/传递任何媒体目录 | 删 `ankiMediaPath` 设置链与 `mediaPath` payload 字段 |
| `ankiHandlers` | transport：形状校验 + `resolveAudioPath` 补全 + 委派 service | 校验字段删 `mediaPath` |
| `ankiService` | 制卡编排、ffmpeg 切片、AnkiConnect 媒体注册 | 切片改为临时文件；经 `storeMediaFile` 写入并取回实际文件名 |

媒体目录的唯一真相交还 Anki：应用不再知道、也不写 `collection.media`；`getMediaDirPath` 因此无需调用。

## 2. 对外契约

- `AnkiCardPayload`（`src/shared/types/anki.ts`）删除 `mediaPath: string`。
- 新增 service 内部函数：
  `storeMediaFile(url, filename, bytes: Buffer): Promise<string>` → `callAnkiConnect<string>(url, 'storeMediaFile', { filename, data: bytes.toString('base64') })`。
- 其余字段、`AnkiSubmitResult`、`AnkiCardPayload.audioFilePath`（服务端补全）不变。

## 3. 提交流程（`submitAnkiCard`）

1. `checkAnkiAvailable`（不变）。
2. `audioFilePath` 为空 → `status: 'error'`（沿用「未解析到歌曲音频路径…」文案）。
3. `findDuplicateNote`（不变）→ `ensureNoteTypeExists`（不变）。
4. 在 `os.tmpdir()` 下 `mkdtemp('okashi-anki-')`，`sliceAudio(...)` 输出 `okashi_<safeBase>_<timestamp>.mp3`。
5. 读取临时文件 → `storeMediaFile`；`audioFilename = 返回值 || 期望文件名`（Anki 可能规范化文件名，字段必须用返回值）。
6. `appendToExistingNote` / `addNewNote` 写入 `[sound:${audioFilename}]`。
7. `append/add` 抛错时 best-effort `deleteMediaFile(audioFilename)` 后 rethrow，避免孤儿媒体。
8. `finally` 删除临时目录（成功与失败都清理）。

顺序理由：先做 duplicate/noteType（纯 AnkiConnect 元数据操作），再做不可逆的媒体写入；媒体写入后的最后一步失败用 `deleteMediaFile` 回滚。

### 为何用 base64 `data` 而不是 `path`

`path` 只在 Anki 与 app 同机时成立；`ankiConnectUrl` 是用户可改的。`data` 对远程 AnkiConnect 同样成立，且不暴露应用侧路径。单条切片约百 KB 级，JSON 体积可接受。

### 为何不调用 `getMediaDirPath`

`storeMediaFile` 已完成「写入 + 登记」，路径由 Anki 决定；再读路径只会制造第二个真相和一个未使用的字段。

### 媒体模型与同步边界

- Anki 每个 profile 只有一个 `collection.media`（与 collection 同级），所有牌组 / 笔记共用；不存在「某个词 / 某张卡专属的媒体文件夹」。
- `storeMediaFile` → `MediaManager.write_data` / `add_file`：写入媒体目录、可能改写文件名（NFC / 去非法字符 / 长度上限 / 重名改名；大小写处理随版本而异）、写媒体库条目并置 `sync_required: true`，返回最终文件名。
- Anki 同步会自动合并媒体；下一次同步把该文件上传 AnkiWeb（或自建同步服务器），其他设备同步后即可播放。同步动作本身属于 Anki，不属于本应用；应用只保证「文件已登记进 Anki 媒体库」。
- 旧实现「直接写用户指定目录」不登记媒体库：只有路径恰好指向当前 profile 的 `collection.media` 且 Anki 之后做了媒体检查时才会被同步；指错目录 / 多 profile / 非法文件名都会静默丢同步。这是删除该设置的核心依据。

## 4. 删除清单（`ankiMediaPath` / `mediaPath`）

- `src/shared/types/anki.ts`
- `src/main/handlers/ankiHandlers.ts`（字符串字段列表 + 返回对象）
- `src/renderer/composables/useAnki.ts`（`toPlainAnkiPayload`）
- `src/renderer/components/AnkiCardModal.vue`（prop + payload）
- `src/renderer/App.vue`（`AnkiCardModal` prop、`useUiPreferences` options、`settings` 解构）
- `src/renderer/views/SettingsView.vue`（prop / emit / 透传）
- `src/renderer/components/SettingsPanel.vue`（输入框、浏览按钮、props / emits / `onBrowse`）
- `src/renderer/composables/useViewBindings.ts`（settings 投影 + update 回调）
- `src/renderer/composables/useSettings.ts`（`ankiMediaPath` ref、`browseAnkiMediaPath`、return）
- `src/renderer/composables/useUiPreferences.ts`（`StoredUiSettings`、persist、restore）
- `apps/desktop/tests/anki-handler.test.mjs`（`VALID_PAYLOAD`、非法 body 用例）

旧 localStorage 的 `ankiMediaPath` 键不迁移：restore 不再读取，下一次全量持久化自然丢弃。

## 5. 行为变化与取舍

| 变化 | 取舍 |
| --- | --- |
| 音频例句从「可选」变为「必经」 | 这是本 bug 的核心承诺；宁可显式失败，也不静默出无音频卡 |
| 视频条目 / ffmpeg 缺失 / 解析失败 → 阻断出卡 | 与旧版「mediaPath 已配置」时的行为一致；只删掉了「空 mediaPath」的静默分支 |
| 媒体写入改由 AnkiConnect 完成 | 消掉客户端传任意路径、main 直接写入的旧债（ADR-0039 债务条目 1 的 mediaPath 部分）；URL / 牌组等设置仍在 localStorage |

## 6. 验证策略

- 自动化：`pnpm typecheck`、`pnpm check:architecture`、`pnpm check:renderer`（含 handler 形状测试）、`pnpm --filter @okashi/desktop build`。
- 端到端（手动，真实 Anki）：不新增自动化测试（ADR-0039 决策 2/4，环境相关）。
  - 前置：Anki + AnkiConnect、ffmpeg、dev 应用、音频歌曲。
  - 步骤：建临时牌组 → 向本应用 `POST /api/anki/cards` 提交真实 payload → `notesInfo` 检查 `SentAudioN`、`getMediaFilesNames` 检查媒体 → 用临时牌组里的笔记播放/预览 → 删除笔记、媒体、牌组。
  - 该步骤会写入用户 Anki，执行前需用户确认。

## 7. 切片区间与影子跟读对齐（2026-11-09 修正）

旧实现的两处偏差叠加，导致 Anki 切片尾部比影子跟读长：

| 侧 | 旧口径 | 偏差 |
| --- | --- | --- |
| `AnkiCardModal` | 终点 = 下一行时间（`Math.min(next, last+4)`），末行 +2s | 比影子多 0.2s；长行被 4s 截断；末行比影子短 |
| `sliceAudio` | 起点 −0.2s、终点 +0.5s | 尾部再多 0.5s，头部提前 0.2s |

修正：

- 新增 `utils/ankiAudioRange.ts` 的 `getAnkiAudioRange(selectedLines, displayLines)`：终点调用**唯一实现** `getDisplayLineEndTime`（自带 end > 下一行 − 0.2s > null），末行用 `FALLBACK_LINE_DURATION_SEC`（5s）兜底 —— 与 `useShadowReading` / `useVideoPlayer` 同一口径。
- `AnkiCardModal` 在原有 `/api/lyrics-metadata` 之外并行请求 `/api/song-lines`（`apiClient.songLines`），用 `buildDisplayLyricLines` 构造展示行；选中行时间经 `findDisplayLineIndex`（5ms 容差）映射到展示行。在线 / 缓存曲目没有 song-lines 行时，用元信息条目构造仅含时间的展示行，仍走同一结束点规则。
- `sliceAudio` 直接使用 `[startSec, endSec]`，不再加 padding；`duration <= 0` 时报「结束时间必须晚于开始时间」。
- 回归测试：`apps/desktop/tests/anki-audio-range.test.mjs`（6 例）。

## 8. 切片按当前有效播放增益导出（2026-11-09 追加）

用户要求「所听即所得」：导出电平必须等于当前 APP 播放该歌曲时的有效增益。这**反转** ADR-0040 决策 8 第三条「不应用到 Anki 制卡的 ffmpeg 音频切片」；ADR-0040 末尾补带日期修订注记，正文不改。

- 有效增益的唯一实现是 `useAudioPlayer` 内的 `audio.songVolume = clamp(volume × dbToLinearGain(songVolumeTrimDb), 0, 1)`（ADR-0040 决策 5）。导出直接复用它，不在组合根或 main 再合成一次。
- 数据流：`audio.songVolume`（ComputedRef）→ `App.vue` 以 prop `songVolumeGain` 传给 `AnkiCardModal` → `AnkiCardPayload.songVolumeGain`（线性 0..1）→ handler 校验范围 → `submitAnkiCard` → `sliceAudio(..., songVolumeGain)`。
- ffmpeg：`volume=${songVolumeGain}`（线性系数）；`gain = 1` 不添加滤镜。gain ∈ [0,1] 只衰减不放大，不存在编码削波。
- 主控为 0（静音）时 `submitAnkiCard` 返回 `status: 'error'`，不生成整段静音的卡片。
- 原「与影子跟读片段逐秒一致」仍成立：增益只改电平，不改起止与时长。
- 中间稿（只传 `songVolumeTrimDb`）未发布，已由本口径取代。

## 9. 兼容 / 回滚

- 无数据库 schema 变化；已存在的媒体与笔记不受影响。
- 回滚 = revert 本次提交；旧设置键即使残留也会被忽略。
- 版本：0.64.1（root 与 `apps/desktop/package.json` 两处），新增 `change-log/0.64.1.md`。
- 文档：更新 `.agents/skills/project-verify/references/desktop-anki.md`；不新增 ADR（无新抽象，仅把 Anki 媒体写回 AnkiConnect 的既有能力）。

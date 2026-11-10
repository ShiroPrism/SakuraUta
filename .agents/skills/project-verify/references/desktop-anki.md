# Anki 制卡

> 来源：`apps/desktop/AGENTS.md`（2026-11-02 迁出）。本文件是该域验证的事实源；后续变更同步更新本文件与 change-log，勿回写 AGENTS 正文。
- 改 Anki 链路（`ankiHandlers.ts` / `ankiService.ts` / `useAnki.ts` / `AnkiCardModal.vue`）：领域结果一律 **200 + `AnkiSubmitResult`**（成功 / append / AnkiConnect 不可达 / 数据库未就绪都是 `status` 分支），只有 400（body 非法）/ 500（未预期）非 200；`apps/desktop/tests/anki-handler.test.mjs` 钉住形状（`pnpm check:renderer` 收集）。不做端到端测试是**决定**（需真实 Anki + AnkiConnect + ffmpeg，环境相关；ADR-0039 决策 2/4）。
- 音频例句是制卡的**必经步骤**（0.64.1 起）：切片先写 `os.tmpdir()` 下的 `okashi-anki-*` 临时目录 → 以 base64 `data` 经 AnkiConnect **`storeMediaFile`** 写入 Anki 媒体库（落盘 + 登记 + 待同步标记由 Anki 完成）→ `SentAudioN` 用其**返回的实际文件名**（Anki 可能改写文件名：NFC / 去非法字符 / 长度上限 / 重名改名，大小写处理随版本而异——不要假设期望文件名原样存在）。`audioFilePath` 解析失败（含视频条目，本版不支持）或源文件不可访问、ffmpeg 失败、`storeMediaFile` 失败一律 `status: 'error'` 且不出卡；append/add 失败时 best-effort `deleteMediaFile` 回滚，临时目录在 `finally` 清理。
- **制卡区间与影子跟读同口径**：起点 = 第一条选中行时间，终点由 `utils/ankiAudioRange.ts` 调用 `getDisplayLineEndTime`（自带 end > 下一行 − 0.2s > 末行 5s 兜底）；`AnkiCardModal` 用 `/api/song-lines` 的展示行做映射，`sliceAudio` 不再加前 / 后 padding。回归入口 `apps/desktop/tests/anki-audio-range.test.mjs`；改区间逻辑不要另写第二份「下一行 − 0.2」。
- **切片所听即所得**：`AnkiCardPayload.songVolumeGain` = `audio.songVolume`（`clamp(底栏主控 × 10^(歌曲补偿/20), 0, 1)`，ADR-0040 决策 5 的唯一合成）作为线性系数，ffmpeg `volume=<gain>`；`1` 不添加滤镜；`0`（静音）制卡明确报错。不要改成只传 trim 或只传主控；ADR-0040 决策 8 第三条已由 2026-11-09 修订注记反转。
- **不存在 `collection.media` 路径设置**：`AnkiCardPayload.mediaPath` 与设置项（0.64.1）已删除，旧 localStorage 键直接忽略、不迁移。媒体目录的唯一真相是 Anki —— 应用不调用 `getMediaDirPath`、不写媒体目录，也不再需要知道路径。「文件已落盘」的判据是 AnkiConnect `getMediaFilesNames` / `retrieveMediaFile` 能看到该文件；「媒体库已登记 + 待同步」由 `storeMediaFile` 保证（Anki 内部写 DB 并置 `sync_required`）。
- 验证分两层：形状回归在 `pnpm check:renderer`（stub service，不触网）；真实出卡 / 卡内可播放 / 媒体登记是**手动 E2E** —— 临时牌组 → `POST /api/anki/cards` → `notesInfo` 检查 `SentAudioN`、`getMediaFilesNames` 检查媒体 → 播放预览 → 删除笔记 / 媒体 / 牌组。该步骤写入用户真实 Anki，**执行前必须取得用户确认**（ADR-0039 决策 2/4：不做自动化 E2E）。

## 词卡制卡入口（0.65.0）

- 歌词元信息面板开启「分词」后，点词元打开词典弹窗；弹窗只有在具备 `songId + 行时间` 上下文时显示 `[Layers] 制卡`。分词调试页 / 词频统计页不显示。
- 点制卡：词卡 `dismissWordPopup()`（`abandonInterlude`，**不恢复播放**）→ `nextTick` → Anki 弹窗；Anki 弹窗预选词元所在行；关闭 Anki 后仍暂停，用户手动恢复。
- 搜索命中行 / 播放队列卡的旧 Anki 按钮保留，行为不变。
- 层级：词卡遮罩 `z-[60]`、面板 `z-[70]`，覆盖底栏；底栏中心 `elementFromPoint` 应命中遮罩。
- 自动化：`TSX_TSCONFIG_PATH=apps/desktop/tsconfig.json pnpm check:playback-interlude` 覆盖「制卡 = 第六条关闭路径」与 `canCreateCard` 三要素；`node node_modules/tsx/dist/cli.mjs --test "apps/desktop/tests/metadata-romaji.test.mjs"` 覆盖词元读取。
- 实机：搜索 → 本地命中「入队播放」→ 播放面板右栏「歌词元信息」→ 分词 → 点词 → 制卡；确认音频暂停、Anki 预选行、关闭不恢复。

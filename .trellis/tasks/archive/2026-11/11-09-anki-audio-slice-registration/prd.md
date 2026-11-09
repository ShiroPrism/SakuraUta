# Anki 音频切片自动定位与媒体注册

## Goal

制卡时音频例句必须随卡片写入并登记到 Anki 媒体库；不再依赖用户手填 `collection.media` 路径，也不再出现「弹窗成功但卡片没有音频」的静默降级。

## Background

- 现行为：`submitAnkiCard` 仅在 `AnkiCardPayload.mediaPath` 非空时才调用 ffmpeg 切片并直接写用户指定目录；为空时整段跳过并照常返回成功。设置默认值就是空，所以全新/清空设置后制卡必然无音频，且 UI 成功文案不提。
- 2026-11-09 实测：dev 实例 `ankiMediaPath: ""`；笔记 `SentKanji3` 已写入而 `SentAudio3` 为空；媒体目录无新切片。根因确认。
- AnkiConnect 已提供 `storeMediaFile`（写入 + 登记媒体库，返回实际文件名）与 `getMediaDirPath`。走 AnkiConnect 可让 Anki 自己成为媒体位置的唯一真相，同时消掉「客户端传任意路径、main 直接写入」的旧债（ADR-0039 债务条目 1 的 mediaPath 部分）。

## Requirements

- R1. 切片后经 AnkiConnect `storeMediaFile` 以 base64 `data` 写入；`SentAudioN` 必须使用 `storeMediaFile` 返回的**实际文件名**（Anki 可能规范化文件名）。
- R2. 删除 `AnkiCardPayload.mediaPath` 与设置项 `ankiMediaPath` 的整条链路：shared 类型、HTTP handler 校验、renderer 设置状态 / 持久化 / props / 设置页 UI、`useAnki` 整形、`AnkiCardModal` 与 `App.vue` 的传参。旧 localStorage 里的 `ankiMediaPath` 键直接忽略，不做迁移。
- R3. 音频成为制卡的必经步骤：音频源路径解析失败、ffmpeg 失败、`storeMediaFile` 失败时返回 `200 + { status: 'error', message }`，不得出卡；文案要可行动。
- R4. 切片临时文件在成功与失败路径都清理；`storeMediaFile` 成功但后续 append/add 失败时，best-effort `deleteMediaFile` 回滚已存媒体。
- R5. 同步更新域验证事实源 `.agents/skills/project-verify/references/desktop-anki.md` 与 change-log；版本号按小修升修订号（0.64.1）。
- R6. 制卡音频区间必须与影子跟读同口径：起点 = 第一条选中行时间；终点 = 最后一条选中行经 `getDisplayLineEndTime` 得到的结束时间（自带 end > 下一行 − 0.2s > 兜底 5s）；`sliceAudio` 不得再额外加前 / 后 padding。
- R7. 制卡切片按当前 APP 有效播放增益导出（所听即所得）：`songVolumeGain = clamp(底栏主控 × 10^(歌曲补偿/20), 0, 1)`，renderer 经 payload 传入；main 用 ffmpeg `volume=<gain>` 应用；`1` 不加滤镜；`0` 明确报错，不生成无声卡。

## Non-goals

- 不为视频条目新增音频提取链路（`resolveAudioPath` 仍只服务音频；视频条目制卡会按 R3 明确报错）。
- 不改变 note type 字段、去重口径、append 槽位规则。
- 不新增 Anki 端到端自动化测试（沿用 ADR-0039：真实 Anki + ffmpeg 环境相关，手动验证）。

## Acceptance Criteria

- [x] 未设置任何 `collection.media` 路径的配置下制卡：Anki 笔记 `SentAudio1`（或 append 到的槽位）含 `[sound:<实际文件名>]`；`getMediaFilesNames` 能看到该文件；卡片能播放。（E2E：`research/e2e-report-2026-11-09.json`）
- [x] 追加到已有笔记的槽位同样带音频，且原笔记其他字段不受影响。（E2E 第二次提交 → `SentKanji2` / `SentAudio2`，槽 1 不变）
- [x] 设置页不再出现 `collection.media 路径` 输入与浏览按钮；localStorage 全量持久化后不再包含 `ankiMediaPath`。（renderer dev server 实测 `#/settings` 无该输入/标签；持久化为整对象重写，代码路径已确认；运行中的旧实例需重启 main 后生效）
- [x] AnkiConnect 不可达 / 音频路径解析失败 / ffmpeg 失败 / `storeMediaFile` 失败均返回 `status: 'error'` 且不创建/不追加笔记。（已实测不可达 / 空路径 / 源文件缺失；ffmpeg 与 storeMediaFile 失败走同一 error 分支，代码审查确认）
- [x] `pnpm typecheck`、`pnpm check:architecture`、`pnpm check:renderer`（含 `apps/desktop/tests/anki-handler.test.mjs`）、`pnpm --filter @okashi/desktop build` 通过。
- [x] 手动实机验证（真实 Anki + AnkiConnect + 音频歌曲）完成，并在任务记录中留下证据；测试产生的临时笔记 / 媒体已清理。
- [x] Anki 切片区间与影子跟读一致：`getAnkiAudioRange` 单测覆盖「下一行 − 0.2s / 自带 end / 末行 5s 兜底 / 多选 / 5ms 容差」；`sliceAudio` 输出时长 = end − start，无额外 padding。
- [x] 切片按当前有效播放增益导出：handler 透传 `0.1`，字符串 / >1 → 400；ffmpeg volumedetect 实测 `gain=1` → −8.5 dB、`gain=0.1` → −28.5 dB（差 20.0 dB），时长一致；`gain=0` 明确报错。
- [ ] （可选，多设备）创建设备完成 Anki 同步后，另一设备同步可见同一媒体并可播放；同步动作由 Anki 执行，应用只负责把文件登记进媒体库。（未演练多设备；E2E 已证明媒体行 `dirty=1` 处于待同步状态）

## Notes

- 2026-11-09 用户确认选择「AnkiConnect 自动定位 + 注册媒体」方向，并同意创建本任务。
- 任务创建批准不等于实施批准；实施在 `task.py start` 后进行。

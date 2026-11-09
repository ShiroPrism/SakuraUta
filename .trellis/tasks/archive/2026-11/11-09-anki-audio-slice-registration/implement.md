# Implement — Anki 音频切片自动定位与媒体注册

## Pre-flight

- [x] 读取 `implement.jsonl` 中的规格与研究文件。
- [x] 确认工作区干净、`python ./.trellis/scripts/task.py current` 指向本任务。
- [x] 本任务无子任务；顺序执行下列步骤。

## 1. 核心链路（main）

- [x] `apps/desktop/src/shared/types/anki.ts`：删除 `AnkiCardPayload.mediaPath`。
- [x] `apps/desktop/src/main/services/ankiService.ts`
  - [x] 新增 `storeMediaFile(url, filename, bytes)`，走 `callAnkiConnect('storeMediaFile', { filename, data: base64 })`，返回实际文件名。
  - [x] `submitAnkiCard`：`mediaPath` 分支整体删除；改为「解析不到 `audioFilePath` → error」→ duplicate/noteType → 临时目录切片 → `storeMediaFile` → append/add。
  - [x] `append/add` 失败时 best-effort `deleteMediaFile(audioFilename)`；`finally` 清理临时目录。
  - [x] 保留 `sliceAudio` 的 ffmpeg 错误文案；`storeMediaFile` 失败包装为可行动文案。
- [x] `apps/desktop/src/main/handlers/ankiHandlers.ts`：`mediaPath` 移出字符串字段校验与返回对象；其余错误模型不动。
- [x] `apps/desktop/src/renderer/composables/useAnki.ts`：`toPlainAnkiPayload` 删除 `mediaPath`。

## 2. 设置链清理（renderer）

- [x] `AnkiCardModal.vue`：删 `ankiMediaPath` prop 与 payload 字段。
- [x] `App.vue`：删 `:anki-media-path` 绑定、`useUiPreferences` options 项、`settings` 解构项。
- [x] `SettingsView.vue`：删 prop、emit、模板透传与 `onBrowseAnkiMediaPath`。
- [x] `SettingsPanel.vue`：删 `collection.media 路径` 输入框、浏览按钮、props / emits / 默认值。
- [x] `useViewBindings.ts`：删 `settings.ankiMediaPath` 投影与 `onUpdate:ankiMediaPath` 回调。
- [x] `useSettings.ts`：删 `ankiMediaPath` ref、`browseAnkiMediaPath`、return 项。
- [x] `useUiPreferences.ts`：删 `StoredUiSettings.ankiMediaPath`、persist、restore。
- [x] 全仓 `grep -rn "ankiMediaPath\|AnkiMediaPath\|browseAnkiMediaPath" apps/desktop/src` 零命中（`.deploy-app` 构建产物除外）。

## 3. 测试与文档

- [x] `apps/desktop/tests/anki-handler.test.mjs`：`VALID_PAYLOAD` 删 `mediaPath`；非法 body 用例换成仍有效的非法形状（如缺 `audioStartSec` 或 `selectedLines` 非法）。
- [x] `.agents/skills/project-verify/references/desktop-anki.md`：改写为「媒体由 AnkiConnect `storeMediaFile` 注册；无 mediaPath 设置；E2E 手动」。
- [x] `change-log/0.64.1.md`：记录根因、行为变化（音频必经、设置项移除、旧键忽略）、验证证据。
- [x] 版本号：`package.json` 与 `apps/desktop/package.json` → `0.64.1`。

## 4. 自动化验证

> 构建机 C 盘空间紧张：构建 / 测试命令前设 `TEMP=F:/tmp TMP=F:/tmp`（先确认目录存在）。

- [x] `pnpm typecheck`
- [x] `pnpm check:architecture`
- [x] `pnpm check:renderer`
- [x] `node --test apps/desktop/tests/anki-handler.test.mjs`（定向；直跑缺 TS loader，实际用 `node node_modules/tsx/dist/cli.mjs --test ...`，与 `test:renderer` 同参数）
- [x] `pnpm --filter @okashi/desktop build`
- [x] `git diff` 自检：无 `.deploy-app`、无临时脚本、无 `outputs/`。

## 5. 手动端到端（写入真实 Anki，执行前必须征得用户确认）

> 实际执行方式：dev 应用的 main 进程仍是旧代码，重启会打断用户；因此 E2E 直接在 `apps/desktop` 下用 tsx 调用 `submitAnkiCard`（真实 ffmpeg + 真实 AnkiConnect），不经过 HTTP / UI。`POST /api/anki/cards` 与 renderer 形状由 `check:renderer` / build 覆盖。测试脚本为临时文件，执行后已删除。

- [x] 前置：Anki + AnkiConnect 运行；ffmpeg 可用；存在可切片的音频文件。
- [x] 建临时牌组（AnkiConnect `createDeck`），以真实音频文件与真实 payload 调用 `submitAnkiCard`。
- [x] 断言：返回 `status: added`；`notesInfo` 中 `SentAudio1` 为 `[sound:<实际文件名>]`；`retrieveMediaFile` 可读；`getMediaFilesNames` 可见；媒体库行 `dirty=1`。
- [x] 追加路径：对同一 `baseForm` 再提交一次，断言 `status: appended` 且 `SentAudio2` 非空。
- [x] 清理：`deleteNotes` 删除测试笔记；`deleteMediaFile` 删除两条媒体；`deleteDecks` 删除临时牌组；`media.trash` 中测试文件也已移除；确认无残留。
- [x] 记录证据到 `research/e2e-report-2026-11-09.json`。

## 6. Review Gate

- [x] 步骤 1–3 完成后暂停：检查 diff 无越界（不动搜索 / 索引 / 播放域）。
- [x] 步骤 4 全绿后再进入手动 E2E。
- [x] 手动 E2E 通过后更新 `implement.md` 勾选状态，再进入 Phase 3（spec 更新 / commit / 归档）。

## 7. 切片区间对齐（follow-up，2026-11-09）

- [x] 新增 `apps/desktop/src/renderer/utils/ankiAudioRange.ts`：`getAnkiAudioRange` 复用 `getDisplayLineEndTime`，末行用 `FALLBACK_LINE_DURATION_SEC`。
- [x] `AnkiCardModal.vue` 并行请求 `/api/song-lines` + `buildDisplayLyricLines`，用展示行计算区间（5ms 容差映射）。
- [x] `ankiService.sliceAudio` 移除 −0.2s / +0.5s padding；时长必须 > 0。
- [x] 新增 `apps/desktop/tests/anki-audio-range.test.mjs`（下一行 −0.2 / 自带 end / 末行 5s / 多选 / 容差 / 空选择）。
- [x] 用 ffprobe 验证 `sliceAudio` 输出时长 = end − start（无额外 padding）。

## 8. 切片按有效播放增益导出（follow-up，2026-11-09）

- [x] `AnkiCardPayload` 增加 `songVolumeGain: number`（线性 0..1）；handler 校验范围并透传；`useAnki` 整形。
- [x] `App.vue` 从 `useAudioPlayer` 取 `songVolume`（主控 × 歌曲补偿的唯一合成），作为 prop 传入 `AnkiCardModal`。
- [x] `sliceAudio` 增加线性增益参数，经 ffmpeg `volume=<gain>` 应用；`1` 不加滤镜；`submitAnkiCard` 对 `gain=0` 明确报错。
- [x] handler 测试：合法 payload 透传 `0.1`；字符串 / `>1` → 400。
- [x] ffmpeg volumedetect 对拍：`gain=1` → mean −8.5 dB、`gain=0.1` → −28.5 dB（差 20.0 dB），时长均 2.037551s。

## Rollback Points

- 只做本地文件编辑，无 schema / 数据迁移；回滚 = revert 本次改动。
- 手动 E2E 的清理失败时，先记录残留笔记 / 媒体文件名，再单独处理，不带入提交。

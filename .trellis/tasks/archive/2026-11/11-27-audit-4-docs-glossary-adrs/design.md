# 文档、术语表、Trellis 规范、ADR 与变更日志收口（Child 4 Design）

## 1. 根文档、应用文档与包文档收敛

1. **`PRODUCT.md`**：
   - 更新 `## Product Purpose`、`## Capabilities and Constraints` 与 `## Official Scope`，将官方完整学习能力由“仅日语”更新为 **日语（`ja`）+ 英语（`en`）**（与 ADR-0063/0064 一致；中韩保持词汇搜索不进学习面），同步去掉已退场的“无 preload 浏览器模式”描述。
2. **`README.md`**：
   - `L40-48` 包清单补入 `packages/music-import`（与 `L115`“9 个包”一致）；
   - `L65-73, 89` 删除已退场的 `pnpm dev:desktop:browser*` 教程；
   - `L159` 更新英语学习能力说明（支持词卡、词典、TTS、Anki 与词频统计）；
   - `L135-136` 移除或标注已退场的 `data/jmdict-eng-3.6.2.db` 脚注。
3. **`AGENTS.md` / `apps/desktop/AGENTS.md` / `apps/desktop/README.md` / `packages/AGENTS.md`**：
   - 全部删除 `dev:desktop:browser*`、`vite.config.ts` 浏览器联调条目（仅保留 Electron 桌面壳唯一运行环境陈述）；
   - `AGENTS.md`：`L56-57` 补全 `packages/music-import`；`usecases/*` 说明更正为当前实际存在 `wordStats.ts`（并同步 ADR-0038 注记）；删除过时的“0.30.0 改名自愈”描述或改为当前零历史兼容基线；
   - `apps/desktop/AGENTS.md`：`L10` 删除过时的“`wanakana` 仅在 renderer 直接引用”（现全仓仅 `@okashi/nlp` 使用）；`L18` 更正 `usecases/` 描述；`L38` 更新原生面清单（移除 `get-app-info`，仅余 `pick*` 2 / `window*` 8 / `on*` 3 共 13 个）；`L56` 若 Child 3 已将桌面测试接入 `test`，更新说明命令；
   - `apps/desktop/README.md`：`L24` 补全 `out/main/` 全部 5 个入口（`main.js`、`dictionaryImportWorker.js`、`indexWorker.js`、`edgeTtsWorker.js`、`wordStatsWorker.js`）；移除 `vite.config.ts` 浏览器联调段；
   - `packages/AGENTS.md`：`L15-24` 补入 `music-import` 职责；同步检查 **Token 预算**（目前 `AGENTS.md` 1484/1500、`packages/AGENTS.md` 988/1000 极紧，增补同时须精简冗余措辞保 `pnpm check:agents-budget` 通过）。

## 2. `CONTEXT.md` 与 `docs/glossary.md` 严格分治

- **原则**：`CONTEXT.md` 只写产品领域概念与边界（零列名、零文件名、零代码常量）；`docs/glossary.md` 只写架构/实现/运行时/协作术语，不重复抄写 `CONTEXT.md` 已有领域词条。
- **`CONTEXT.md` 整改**：
  - `L7` 首句补齐多语学习（`ja`/`en`）、音视频字幕、WebDAV、在线歌单与外链音源曲目；
  - `L87, L130, L183, L235, L239, L629-635` 剥离 `local_song_id`、`source_channel`、`song_lyrics.original_text`、`isWordStatsWordForLanguage`、`TOKEN_LEARNING_NLP_LANGUAGES`、`FULL_LEARNING_NLP_LANGUAGES` 等代码标识符为领域语言；更新「远程曲目」移除已删 `local_song_id` 历史描述。
- **`docs/glossary.md` 整改**：
  - 删除与 `CONTEXT.md` 重复的 15+ 领域词条（例如重复的「歌词语法分析文件」领域解释、「源文件时间轴编辑/整体偏移/行时间/同时间戳组/点击偏移」、「外链音源曲目」领域部分、「词形学习面/完整学习面」、「首字筛选/单次词/统计词语言归属」、「保存并索引/索引维护」领域描述等），保留交叉链接指向 `CONTEXT.md`；
  - 修正陈旧实现事实：
    - 清除或标为历史：`浏览器联调模式`、`local_song_id`、`schema-migration` 旧迁移；
    - `L67-68` 删除废除的 Sidecar v2 `songId + timeMs` 身份与 `LRC 原文投影哈希`（`exact`/`retimed`），统一指向 ADR-0078 v3 正文锚点；
    - `L70` `song_state` 列名改回实际 DDL（`text_mtime_ms` / `media_mtime_ms` / `file_size_bytes` / `duration_sec` / `meta_*`）；
    - `L72` 移除或注明已废除的 `JMDict` / `lookupGlosses`；
    - `L106` `ADR-004` → `ADR-0004`；
    - `L213` `out/main` 更正为 5 个当前入口（删除 `main-dev.js`）；
    - `L224` 原生面成员计数更正为 **13 个**（`pick*` 2 / `window*` 8 / `on*` 3，已删 `pickVvmModelFile` 与 `getAppInfo`）；
    - `L227-234` `工程审计` 表逐条标注 `[已闭环]` / `[历史]` 状态；
    - 更新 `用例层` 现状（当前 1 处 `wordStats.ts`）与 `ffmpegSlicer.ts` 单点白名单。

## 3. `.trellis/spec/` 清理与纠偏

1. **清除上游 Trellis 泄漏**：
   - `.trellis/spec/guides/code-reuse-thinking-guide.md`：删除 `L193-269`（Python `cli_adapter.py`、`src/templates/trellis/`、`rsync` 到 `packages/cli/src/templates/`）；
   - `.trellis/spec/guides/cross-layer-thinking-guide.md`：删除 `L166-299`（Trellis 多平台模板同步、`docs-site/beta`、`ThreadChannelEvent` 等）；
   - 检查两份文档剩余部分确认结构完整、与 SakuraUta 一致。
2. **修复指南索引与 placement 结语**：
   - `.trellis/spec/guides/index.md`：`Available Guides` 表补入 `doc-and-artifact-placement.md`；
   - `.trellis/spec/guides/doc-and-artifact-placement.md:55`：改写复制自 `AGENTS.md` 的自指错句（"本文件只放全仓硬约束…"）。
3. **修复 `.trellis/spec/frontend/` 8 份文档漂移**：
   - `type-safety.md`：`apps/desktop/src/types/` → `apps/desktop/src/shared/types/`（`@shared/types/*`）与 `apps/desktop/src/renderer/types/`；删除直接 `fetch('http://127.0.0.1:3001/...')` 示例，改为 `apiClient` 示例；
   - `hook-guidelines.md:29`：修正 `../../types/search.js` 为 `@shared/types/search.js`；
   - `quality-guidelines.md`：统一解决 `requestAnimationFrame` 自相矛盾（明确“在窗口可见 `document.hidden=false` 时允许用 rAF 合帧，不可见/遮挡时 Chromium 会暂停 rAF，不得用于后台轮询”）；将 `L43-54` 已退场的紫色调色板示例替换为当前 `DESIGN.md` 中性/SakuraUta token；
   - `directory-structure.md`：`views/` 补齐 `PlaylistView.vue`（7 个顶层视图）；删除 `App.vue` 已移除的 `provide()` 描述；补充搜索↔播放的第 3 条交叉边（歌级播放 ▶）；
   - `state-management.md`：补全 `data/settings.json` 承载的配置范围（含 `subtitleDirs`、WebDAV、词典、TTS、Anki、volumeTrim 等）；更新 `preload.ts` 原生面成员清单至 13 个（移除 `pickVvmModelFile` 与 `getAppInfo`）；
   - `library-list-contract.md`：清除 ADR-0050 前残留的“隐藏缓存列 / 44px row-action / download 任务 / 3 个 header action”过时描述，对齐 `SongListPanel.vue` 现状（2 个 header action、窄屏仅隐藏专辑列）；
   - `index.md:120`：将 Sidecar 契约更新为 ADR-0078 v3（`full | partial | unmatched`、100% 只读、废除时间轴写回）；
   - `lyrics-grammar-sidecar-contract.md:3`：移除机器绝对路径 `f:\make-skills\...`，改为语义描述或仓库相对引用。

## 4. ADR 修订注记、历史文档横幅与 `change-log/`

1. **追加修订/取代注记（只加注记，不重写正文）**：
   - `0006`（单 main 入口 + 4 worker，删除 `main-dev.ts` 与 `vite.config.ts`）
   - `0009`（ADR-0010 修订 `songPrimary === 'ja'` 路由覆写；标注失效相对路径 `../plan/...`）
   - `0012`（ADR-0014 修订决策 1、2）
   - `0018`（ADR-0048 移除 `useGojuuon`；双域 `revision` + `tokenRevision` + `impact` 演进）
   - `0021`（补记 `/home`、`/playlists/:playlistId` 与 `/gojuuon` 已移除，当前 7 路由）
   - `0030`（零历史兼容收口：移除 `migrateIndexSchemaIdentifiers` 与运行时兜底，现行 schema 一步建表）
   - `0032`（ADR-0061 替换视频单句试听实现）
   - `0038`（决策 1 追加 `ffmpegSlicer.ts` 为唯一显式外部工具白名单；决策 4 收紧 `handler-no-db`；记录当前 `usecases/` 实际落点与退场 `getAppInfo`）
   - `0039`（记录浏览器联调模式已随本治理批次退场，桌面壳为唯一开发与运行环境）
   - `0041`（补记 ADR-0042 / 0046 / 0050 演进）
   - `0049`（补记 2026-11-14 移除 `QueuePanel` 与命中队列移除项）
   - `0050`（补充 `remote_tracks.local_song_id` 历史守卫已按零存量用户基线清除）
   - `0054`（补记 ADR-0063 / 0064 / 0072：学习面已扩至 `ja + en`，支持 token 级混排语种）
   - `0057`（补记 ADR-0063 / 0064：学习面为 `ja + en`，中韩仍仅词汇搜索）
2. **3 份独立历史文档顶部加结案横幅**：
   - `docs/architecture-audit-2026-09-29.md`
   - `docs/video-naming-debt-audit-2026-09-19.md`
   - `docs/video-naming-refactor-plan-2026-09-19.md`
3. **`change-log/` 与版本号**：
   - 先核查 `git log e6bd262..HEAD` 的行为变化（`48ab794` Sidecar v3、`cb4d161` 进度条分点与详情优化）与本治理批次（Child 1–4），按仓库 semver 规则（小版本文件 + 仅更新根 `package.json` 与 `apps/desktop/package.json` 的 `version`）补齐完整 `change-log/` 文档。

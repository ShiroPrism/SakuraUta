# Implement: 多文件夹音乐库配置与扫描重构

## Implementation Checklist

### Phase A: Indexer 层（底层先行）

- [ ] A1. `packages/indexer/src/index.ts`：`SqliteIndexerOptions` 的 `audioDir`/`lyricsDir` 改为 `audioDirs`/`lyricsDirs`（`string[]`）。
- [ ] A2. `scanSongFiles()` 改为遍历 `audioDirs` 数组和 `lyricsDirs` 数组，合并收集文件列表。
- [ ] A3. baseKey 策略统一为 `relativePath within own dir + filename without extension`，不依赖 `audioDir === lyricsDir` 判断。
- [ ] A4. 冲突处理：同一 baseKey 多个来源时取第一个，`console.warn` 记录。
- [ ] A5. `packages/cli/src/cli.ts`：env `OKASHI_AUDIO_DIR`/`OKASHI_LYRICS_DIR` 读到后转 `[value]` 传入 indexer。
- [ ] A6. 运行 `pnpm --filter @okashi/indexer build` 确认编译通过。
- [ ] A7. 运行 indexer 单元测试确认通过。

### Phase B: Backend 层

- [ ] B1. `main-dev.ts`：新增 `loadSettings()` / `saveSettings()` 读写 `data/settings.json`。
- [ ] B2. `main-dev.ts`：`runtimeAudioDir`/`runtimeLyricsDir`/`runtimeSamePath` → `runtimeAudioDirs`/`runtimeLyricsDirs`（`string[]`）。
- [ ] B3. `main-dev.ts`：`getWorkspacePaths()` 返回 `{ audioDirs, lyricsDirs }`，优先 runtime 变量 → settings.json → env fallback → 空数组。
- [ ] B4. `main-dev.ts`：watcher 改为遍历数组，对每个文件夹开 `fs.watch(recursive:true)`。配置变更时先停旧 watcher 再启新的。
- [ ] B5. `main-dev.ts`：spawn CLI 时 env 传 `OKASHI_AUDIO_DIRS`（JSON 数组字符串）或保持 `OKASHI_AUDIO_DIR` 传第一个，CLI 侧兼容。—— **决策：保持传 `OKASHI_AUDIO_DIR` = `runtimeAudioDirs.join(path.delimiter)`，CLI 侧 split。**
- [ ] B6. `settingsHandlers.ts`：`POST /api/settings/library` 改为接受 `{ audioDirs, lyricsDirs }`，校验每个路径，写入 settings.json。
- [ ] B7. `settingsHandlers.ts`：`GET /api/settings` 返回 `{ audioDirs, lyricsDirs }`。
- [ ] B8. 运行 `pnpm --filter @okashi/desktop build:main` 确认编译通过。

### Phase C: Renderer 层

- [ ] C1. `useSettings.ts`：状态 `audioPath`/`lyricsPath`/`useSameLyricsPath` → `audioDirs`/`lyricsDirs`（`ref<string[]>`）。
- [ ] C2. `useSettings.ts`：`applyLibraryPath()` 发送 `{ audioDirs, lyricsDirs }`。
- [ ] C3. `SettingsPanel.vue`：音频文件夹列表 UI（勾选框 + 路径 + 删除按钮 + 添加按钮）。
- [ ] C4. `SettingsPanel.vue`：歌词文件夹列表 UI（同上）。
- [ ] C5. `SettingsPanel.vue`：去掉 samePath 切换 UI。
- [ ] C6. `App.vue`：localStorage 改存 `audioDirs`/`lyricsDirs`。
- [ ] C7. `App.vue`：迁移逻辑 — settings.json 不存在 + localStorage 有旧 `audioPath` → 组装数组 POST 后端。
- [ ] C8. `App.vue`：`pickLibraryDirectory()` 回调改为 push 到数组而非覆盖单值。
- [ ] C9. 运行 `pnpm --filter @okashi/desktop dev` 确认 UI 渲染正常。

### Phase D: 集成验证

- [ ] D1. 配置多文件夹 → 保存 → 检查 `data/settings.json` 内容正确。
- [ ] D2. 重启应用 → 配置恢复。
- [ ] D3. 多文件夹扫描配对正确（跨目录同名文件）。
- [ ] D4. watcher 增删文件触发增量索引。
- [ ] D5. 播放歌曲正常。
- [ ] D6. localStorage 迁移：旧单路径 → 数组。
- [ ] D7. env fallback：无 settings.json 时 env 仍工作。

## Validation Commands

```bash
# Indexer 编译 + 测试
pnpm --filter @okashi/indexer build
pnpm --filter @okashi/indexer test

# Desktop 编译
pnpm --filter @okashi/desktop build:main
pnpm --filter @okashi/desktop build:preload
pnpm --filter @okashi/desktop build:renderer

# CLI 编译
pnpm --filter @okashi/cli build

# 全量类型检查
pnpm -r typecheck

# Lint
pnpm -r lint
```

## Risky Files

- `apps/desktop/src/main-dev.ts` — 改动最大（runtime 变量、watcher、CLI 调度、settings 读写），是核心风险点。
- `packages/indexer/src/index.ts` — scanSongFiles 配对逻辑变更，可能影响现有歌曲的 songId（若 baseKey 策略变了导致 ID 变化，需要 rebuild）。
- `apps/desktop/src/renderer/App.vue` — localStorage 迁移逻辑，处理不当会丢用户配置。

## Rollback Points

- Phase A 完成后：indexer 可独立验证，不影响现有单文件夹流程（单元素列表等价）。
- Phase B 完成后：后端 API 契约变更，前后端需同步部署。
- Phase C 完成后：UI 全量替换，无中间状态。

## Notes

- baseKey 策略变更可能导致 songId 变化，首次 rebuild 后旧 DB 数据会被清除重建。用户需知悉 rebuild 是必须的。
- `path.delimiter` 在 Windows 是 `;`，在 macOS/Linux 是 `:`。CLI env 传值时需注意路径中不应包含 delimiter 字符（正常文件路径不会）。

# AnkiConnect 媒体 API 与本次取证（2026-11-09）

## 结论

- AnkiConnect（legacy action，`version: 6`）提供：
  - `getMediaDirPath()` → 返回 Anki 媒体目录绝对路径；本机实测返回 `C:\Users\lovelive\AppData\Roaming\Anki2\账户 1\collection.media`。
  - `storeMediaFile(filename, data=None, path=None, url=None, skipHash=None, deleteExisting=True)` → 返回**实际存储的文件名**（Anki 可能按平台 basename 规则清理非法字符并重命名）；`deleteExisting=true` 会替换同名文件。
  - `deleteMediaFile(filename)` → 删除媒体，缺失文件是 no-op。
- 因此应用不需要知道 `collection.media` 路径：把切片字节以 base64 `data` 传给 `storeMediaFile` 即可完成「写入 + 登记到 Anki 媒体库」。`data` 方式对远程 AnkiConnect 也成立，`path` 只在 Anki 与 app 同机时成立。

## 本机故障取证

- 运行中的 dev 实例（CDP `127.0.0.1:9222`）`okashi:desktop-settings` 中 `ankiMediaPath: ""`。
- 笔记 `1736762919612`（model `eggrolls-JLPT10k-v3`）有 `SentKanji3 = '(いいよね夢 恋の夢初めての ときめき?)'`，但 `SentAudio3` 为空。
- `collection.media` 中只有两条 4 月的 `okashi_*.mp3`；本次制卡无新文件。
- 结论：`ankiService.submitAnkiCard` 在 `mediaPath` 为空时整段跳过切片并照常返回成功，是本次「卡片无音频」的直接原因。

## Anki 媒体模型与同步（2026-11-09 补充）

### 媒体是 profile 级单一媒体库

- `anki/media.py:46-61`：`MediaManager.__init__` 用 `media_paths_from_col_path(self.col.path)[0]` 得到**唯一媒体目录**；同一 collection 的所有牌组 / 笔记共用，不存在按单词或牌组分文件夹。
- Anki 手册 `docs.ankiweb.net/media.html`：「Anki stores the sounds and images used in your notes in a folder next to the collection.」
- 文件名由 Anki 统一规范化（NFC、去非法字符、Windows 设备名处理、120 字节上限、冲突时追加 hash）。大小写处理**随版本而异**：源码 main 的 `add_data_to_folder_uniquely` 在大小写不一时会以 `to_lowercase()` 重试，但本机 Anki 26.02.16 的 E2E 返回值保留了 `E2E` 大写。唯一可靠规则：`storeMediaFile` 的返回值就是最终文件名，字段必须用它。

### 同步只认 Anki 自己的媒体库

- Anki 手册 `docs.ankiweb.net/syncing.html`：「Anki will synchronize any sounds and images used by your notes.」「One-way syncs ... have no influence over how media syncs - media changes are always merged.」
- Anki 手册 `docs.ankiweb.net/media.html`：手动往媒体文件夹放文件后「you should use Tools>Check Media afterwards」；跳过时「any filenames that are not compatible will be skipped when syncing」。
- 结论：指向 Anki 媒体目录**之外**的自定义路径，Anki 完全看不见，也不会同步；即使指向 `collection.media`，直接写文件也要等 Anki 的媒体检查登记后才会进入同步，且非法文件名会被跳过。

### `storeMediaFile` 的真实行为（本机 AnkiConnect + Anki 源码）

- AnkiConnect `__init__.py:691-713`：`storeMediaFile` 解码 base64 / 读 `path` → `media().writeData(filename, mediaData)`。
- `anki/media.py:97-101`：`write_data` → `col._backend.add_media_file(desired_name, data)`。
- Anki `rslib/src/media/mod.rs` 的 `MediaManager.add_file`：写入媒体目录（必要时改名）、计算 SHA1、写媒体库条目 `{ fname, sha1, mtime, sync_required: true }`、返回最终文件名。
- 因此 `storeMediaFile` = 落盘 + 登记媒体库 + 标记待同步；下一次 Anki 同步会把媒体上传 AnkiWeb（或自建同步服务器），其他设备同步时下载。

### 本机旁证

- `collection.media.db2` 的 `media` 表中存在两条 4 月的 `okashi_*.mp3`（`csum` 长度 40，`dirty=0`），说明旧版直接写目录的文件确实在某个时点被 Anki 媒体检查登记并同步过；但这是「事后被扫到」，不是写入即登记。

### 对旧「自定义 collection.media 路径」设置的判断

- 设置本身不必要：它只是让旧实现绕过 AnkiConnect 自己落盘；媒体目录归 Anki 所有，且 AnkiConnect 已能完成落盘 + 登记。
- 旧实现的风险：默认空 → 静默无音频（本次 bug）；指错目录 → Anki 永远看不见；多 profile 时可能指向非当前 profile，与 addNote 写入的 profile 不一致；直接写目录还需 Check Media；任意路径写入面（ADR-0039 债务）。
- 媒体目录本身仍然必要 —— 它是 Anki 的 `collection.media`，只是应用不再需要知道或写入它。

## 代码入口

- `apps/desktop/src/main/services/ankiService.ts`：`sliceAudio` 直接写入用户传入的 `mediaPath`；`submitAnkiCard` 仅在 `mediaPath` 非空时切片；`addNewNote` / `appendToExistingNote` 写 `SentAudioN`。
- `apps/desktop/src/main/handlers/ankiHandlers.ts`：形状校验含 `mediaPath`。
- 设置链：`useUiPreferences.ts` → `useSettings.ts` → `SettingsView.vue` / `SettingsPanel.vue` → `useViewBindings.ts` → `App.vue` → `AnkiCardModal.vue`。
- 约定：`docs/adr/0039-architecture-closure.md` 决策 2/4 与债务条目 1（Anki 设置留在 localStorage、mediaPath 由客户端逐请求传入）。

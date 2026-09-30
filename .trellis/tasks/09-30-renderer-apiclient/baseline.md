# 收口前基线（implement.md 步骤 0 产出）

记录时间：2026-09-30 · 分支 `main` · 起点 commit `fd88c57`

## 0.1 / 0.2 基线全绿

| 检查 | 结果 |
| --- | --- |
| `git status` | 干净（仅 `.trellis/tasks/09-30-*/` 未跟踪） |
| `pnpm typecheck` | ✅ 9 个 workspace project 全部 Done |
| `pnpm test` | ✅ 全绿（含 indexer 48 tests / 0 fail） |
| `pnpm check:architecture` | ✅ 8 tests 全过；四条门禁 `violations=0 exemptions=0`（`no-child-process` / `single-db-entry` / `no-ipc-business-search` / `handler-no-db`） |
| `pnpm --filter @okashi/desktop build` | ✅ `out/main/main.js` 142.00 kB、`out/preload/preload.cjs` 2.80 kB、renderer 2591 modules |

构建期既有告警（**非本次引入，不处理**）：
`[plugin:vite:resolve] Module "node:path" has been externalized for browser compatibility, imported by packages/core/dist/workspace-settings.js`

## 0.4 六条曲库路径错误文案（前端契约，逐字）

来源：`apps/desktop/src/main/services/workspaceConfig.ts` 的 `validateLibraryPaths`（`:262-309`）。
该函数 `:259` 自带注释：**「⚠️ 逐条错误文案是前端契约，不得改动。」**

| # | 文案（逐字） | 触发条件 | 位置 |
| --- | --- | --- | --- |
| 1 | `至少需要一个音频文件夹` | `audioDirs.length === 0` | `:270` |
| 2 | `至少需要一个歌词文件夹` | `lyricsDirs.length === 0` | `:273` |
| 3 | `音频路径必须是绝对路径: ${dir}` | 音频目录非绝对路径 | `:278` |
| 4 | `歌词路径必须是绝对路径: ${dir}` | 歌词目录非绝对路径 | `:284` |
| 5 | `歌词目录中未检测到 .lrc 歌词文件` | 全部歌词目录递归找不到 `.lrc` | `:297` |
| 6 | `视频路径必须是绝对路径: ${dir}` | 视频目录非绝对路径 | `:304` |

另有两条**客户端**前置校验（`useSettings.ts`，不经服务端，本次收敛不得触碰）：
- `请先添加至少一个音频文件夹`（`:184`）
- `请先添加至少一个歌词文件夹`（`:190`）

## 传递链路（收敛后必须逐字等价）

```
validateLibraryPaths → {ok:false, message}
  → settingsHandlers.ts:171-175   res.writeHead(400) + {error: validation.message}
  → useSettings.ts:212-215        payload = await response.json()
                                  if (!response.ok) throw new Error(payload.error || '更新路径失败')
  → useSettings.ts:227-228        catch → options.setError(`更新失败: ${err.message}`)
```

**最终显示**：`更新失败: 至少需要一个音频文件夹`（等六条同构）

`access()` 失败（目录不可访问）是**另一条路径**：`workspaceConfig.ts:260` 刻意向外抛 →
`settingsHandlers.ts:181-185` catch → **500** + `{error: error.message}`（Node 的 ENOENT/EACCES 原文）→
最终显示 `更新失败: ENOENT: no such file or directory, access '...'`。

## 收敛后等价性论证

`ApiError` 扩展为「有 `detail` 时 `message` **就是** `detail` 本身、不拼任何前缀」后：

- 400 分支：`ApiError.message === payload.error` ⇒ `:228` 产出 `更新失败: <六条文案之一>` —— **逐字相同**
- 500 分支：`ApiError.message === error.message` ⇒ 同上 —— **逐字相同**
- ⚠️ 唯一差异：今天 `useSettings.ts:212` 在检查 `response.ok` **之前**就 `await response.json()`，
  所以非 JSON 的错误体会抛 `SyntaxError`；收敛后 apiClient 对错误体做 best-effort 解析，
  非 JSON 时 `detail = null`、message 回落 `更新路径失败（HTTP n）`。
  所有 handler 都写 JSON，此路径实际不可达；差异记录在此备查。

## 0.3 / 步骤 7 实机验证记录（2026-09-30 回填）

验证对象：`pnpm dev:desktop` 起的 dev 实例（vite 从源码服务，含本次全部改动），CDP `127.0.0.1:9222`。

| 项 | 方法 | 结果 |
| --- | --- | --- |
| 七页导航 + 控制台零 error | `pnpm check:app-shell -- --cdp` | ✅ **15/15 通过**，含 `window.okashi` 存在断言、七个顶层视图各自渲染且有内容、控制台零 error |
| renderer 单测 | `pnpm check:renderer` | ✅ **27 tests / fail 0**（19 既有 + 8 新增契约测试） |
| 六条曲库路径文案（服务端源头） | `curl -X POST /api/settings/library`，**只用必然失败的输入**（空数组 / 相对路径），绝不碰真实曲库根 | ✅ ①②③④ 逐字返回 `至少需要一个音频文件夹` / `至少需要一个歌词文件夹` / `音频路径必须是绝对路径: relative-not-abs` / `歌词路径必须是绝对路径: relative-not-abs`，均为 **400 + `{error}`** ⇒ `ApiError.detail` 原样承载，经 `apiErrorMessage` 后显示 `更新失败: <文案>` 与收敛前逐字相同。⑤⑥ 因歌词校验先抛 EPERM 未走到，但出自同一段**未改动**的服务端代码、且 renderer 映射是统一的。所有探测输入都在校验阶段失败，**未触发任何重建**（`git status` 确认 `data/` 无改动） |
| 搜索 → 点击命中 → 单句播放 | CDP 驱动：点搜索历史「可愛い」→ 点命中行「@ 0:21 可愛いだけなのに罪の味」→ Network 域取证 | ✅ 结果渲染出 58 条命中与词性/读音；点击后发出 `GET http://127.0.0.1:3001/api/audio-file?songId=jp%2F25%E6%99%82…` + `Range: bytes=4784128-` → **206 Partial Content**、`audio/flac`、12,243,280 字节。**这同时证明**：新基址生效、songId 百分号编码正确、按命中时间戳的 Range 定位正确、影子播放起播 |
| 歌词联动（命中上下文） | 同上，读右栏文本 | ✅ 渲染出整首歌的带时间戳歌词行（`00:45.65 見ないで 理解出来ないでしょう？` …），走的正是收敛后的 `apiClient.songLines` + `useSongLyrics`（R3 那份重复实现被删掉后的运行时证据） |
| `coverUrl.ts` 收敛 | CDP 导航到 `/library`，读 `img.complete` / `naturalWidth` + Network 域 | ✅ **13/13 封面图全部加载**（`naturalWidth` 700 / 1417 等），全部来自 `http://127.0.0.1:3001/api/cover-file?songId=…` → **200 `image/jpeg`** |
| 媒体端点直连 | `curl` 带 Range | ✅ `audio-file` → 206 `audio/flac`；`cover-file` → 200 `image/jpeg` |
| 收网 grep | `grep -rn "localhost:3001" apps/desktop/src/renderer` | ✅ **零命中** |
| 例外清单核对 | `grep -rn "fetch(" apps/desktop/src/renderer` | ✅ 只剩 3 处，全部合法：`apiClient.ts:67`（唯一传输本体）、`useTtsPlayer.ts:118`（登记在案的媒体字节例外）、`useAnki.ts:42`（外部 AnkiConnect，子任务 2 会删） |
| 门禁豁免 | `grep -rn "arch-gate:allow-" apps/desktop/src packages` | ✅ 零命中 |
| 全仓验证 | `pnpm typecheck` / `pnpm test` / `pnpm check:architecture` / `pnpm --filter @okashi/desktop build` | ✅ 全绿；四条门禁 `violations=0 exemptions=0`；bundle 由 1315.16 kB 降到 **1310.95 kB**（重复代码被消掉的旁证） |

### 未能实机验证的项（如实记录）

- **`video-file`**：当前曲库**没有视频条目**（`/api/songs` 里无 `video:` 前缀的 songId），无法实机取 Range 流。改为间接验证：`mediaUrl.ts` 的改动与 `audioUrl.ts` 完全同形（都只是把字面量换成 `${API_BASE}`）、由新增契约测试钉住输出、且 `audio-file` 同一 handler 族在同一基址下已实测 206。
- **`useAppearance.ts:47` 的专辑封面 CSS 背景**：验证时没有处于「正在播放 + album-cover 模式」的状态，`cssBgWithCover` 为 0。该处与 `SongListPanel` 用的是同一个 `getSongCoverUrl`，后者已实测 13/13 加载成功。
- **写操作类端点**（词典导入 / 分词词典下载与切换 / TTS 引擎与模型动作 / 设置保存并重建）**未实机点击**：它们会改磁盘状态、触发重建或需要真实 VOICEVOX 与 zip 夹具。已用「typecheck + 逐点错误语义等价性人工核对 + 契约单测」覆盖，实机点击留给各自的功能回归。


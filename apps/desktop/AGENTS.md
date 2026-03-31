# AGENTS.md — @okashi/desktop

本文件定义桌面端子项目（Electron + Vue）的协作约定，供人类与 AI coding agents 使用。

## 1) 项目目标（当前阶段）

`apps/desktop` 是 okashi 的本地桌面应用壳，当前已具备：

- 日语歌词检索（通过本地 backend）
- 命中结果点击播放
- 音量控制与进度拖动
- 歌词时间轴联动高亮滚动
- 歌词区右键菜单（字号调节 / 时间偏移累加 / 注音开关）
- 播放器弹出控件（垂直音量、`0.5x~1.5x` 倍速）
- 歌词翻译与罗马音互斥显示（罗马音整句按可读分段空格展示）
- **歌曲列表**：新增"歌曲"Tab，展示曲库全部歌曲（封面/标题/歌手/专辑），点击直接播放
- Tailwind 样式体系（不再使用独立 `style.css`）
- **SQLite 兼容性**：SQLite 访问统一使用 `better-sqlite3`（兼容 Electron 内置 Node 20.x）

## 2) 目录与职责

- `src/main.ts`：Electron Main 进程（窗口、菜单、backend 子进程、IPC）
- `src/main-dev.ts`：本地 Node backend（HTTP API，端口 `3001`）
- `src/preload.ts`：安全暴露给 Renderer 的桥接 API（`window.okashi`）
- `src/renderer/App.vue`：桌面端主要 UI 与播放器/歌词联动逻辑
- `src/renderer/main.ts`：Vue 挂载入口
- `vite.config.ts`：Renderer Vite 配置（Vue + Tailwind）

## 3) 开发命令

在仓库根目录执行：

- `pnpm dev:desktop`：Electron + Vite 联调（推荐）
- `pnpm dev:desktop:browser`：仅浏览器调试 UI
- `pnpm dev:desktop:browser:clean`：浏览器调试（先重建 search + 清理 3001 旧进程，推荐）
- `pnpm --filter @okashi/desktop build`：构建 desktop 包

仅 desktop 子目录常用命令：

- `pnpm dev`：并发启动 vite 与 electron
- `pnpm dev:server`：仅启动 backend
- `pnpm build`：`tsc + vite build`

## 4) 运行与依赖前提

- 先完成 P2 数据准备（数据库与索引可用）
- 默认数据库路径：`data/okashi.sqlite`
- 默认媒体目录：`data/library`
- 可通过环境变量覆盖：
  - `OKASHI_DB_PATH`
  - `OKASHI_AUDIO_DIR`
  - `OKASHI_LYRICS_DIR`
  - `OKASHI_LIBRARY_DIR`（兼容旧配置，等价于 `OKASHI_AUDIO_DIR`）

## 5) API/IPC 契约（改动需兼容）

### Renderer 可用 API（`window.okashi`）

- `search(word: string)`
- `resolveAudioPath(songId: string)`
- `getAppInfo()`

其中 `search` 返回固定分组结构（与 backend `/api/search` 一致）：

```ts
Array<{
  songId: string;
  hits: Array<{
    songId: string;
    time: number;
    rawText?: string;
    tokens: Array<{
      surface: string;
      base: string;
      reading?: string;
      pos?: string;
      matched: boolean;
      glosses?: string[];
    }>;
  }>;
}>
```

### Backend HTTP API（`main-dev.ts`）

- `GET /api/search?word=...`
- `GET /api/audio-path?songId=...`
- `GET /api/audio-file?songId=...`（支持 `Range`）
- `GET /api/song-lines?songId=...`
- `GET /api/songs`（返回曲库所有歌曲列表）
- `GET /api/song-metadata?songId=...`（返回歌曲 ID3 元数据，含内嵌封面 Base64）
- `GET /api/info`

`GET /api/song-lines` 当前字段约定：

```ts
Array<{
  time: number;
  rawText: string;
  rubyText?: string;
  romajiText?: string;
}>
```

说明：`romajiText` 由 backend 生成，要求为整句罗马音并以空格分段，Renderer 不再自行从 `rubyText` 推导罗马音。

`GET /api/search` 当前约定：

- 每首歌只返回一次（按 `songId` 聚合）
- 命中行放在该歌曲的 `hits[]` 中
- 默认不再按固定 20 条截断结果
- `query` 元信息包含：`originalWord`、`word`、`normalizedByWanakana`、`candidates`、`tokens`
- 候选生成策略：
  - 罗马音输入先经 WanaKana 归一化；
  - 优先保留完整输入（`normalized word` + `hiragana`）并做一次“受控 JMDict 精确扩展”，恢复汉字/假名对称召回（如 `可愛い / かわいい`）；
  - 若 Kuromoji 将查询稳定解析为单个内容词，则再追加该内容词的 `base_form`；
  - 若 Kuromoji 将一个连续日语词误切成多个动词片段（如 `射しこむ -> 射す + こむ`），优先使用“完整输入 + 词典写法扩展”召回，只有整词完全无结果时才退回 token 级 `base_form` 扩展。
- 结果召回策略：
  - 召回主链路为 `lyric_tokens.base_form IN (...)`；
  - 不再依赖 `surface/reading` 并集匹配，也不再依赖辅助词性过滤。

`GET /api/songs` 当前字段约定：

```ts
Array<{
  songId: string;
  title?: string;
  artist?: string;
}>
```

`GET /api/song-metadata?songId=...` 当前字段约定：

```ts
{
  songId: string;
  title?: string;
  artist?: string;
  album?: string;
  coverBase64?: string;  // data:image/xxx;base64,... 格式
}
```

说明：`coverBase64` 优先从音频文件内嵌封面提取（使用 `music-metadata` 库），若音频无内嵌封面则返回 `undefined`。

新增接口时必须同步更新：

1. `src/main-dev.ts`（服务实现）
2. `src/main.ts` / `src/preload.ts`（如需通过 IPC 暴露）
3. `src/renderer/env.d.ts`（类型声明）

## 6) 代码改动边界

- 优先做最小改动，不重写无关模块
- 不随意修改端口：Vite `5173`、Backend `3001`
- 不引入新的全局样式文件；优先使用 Tailwind utility
- 不在 Renderer 中直接访问 Node 能力，必须经 preload
- 保持 TypeScript 类型完整，避免 `any` 扩散

## 7) 验证清单（每次改动后）

至少完成以下检查：

1. `pnpm --filter @okashi/desktop build`
2. `pnpm dev:desktop` 能启动窗口并可搜索
3. 点击命中后可播放，拖动进度时歌词仍正确联动

改搜索功能时，除上面通用检查外，必须验证以下词例：

1. `可愛い / かわいい`：结果需保持对称（不写死固定数量基线）
2. `痛い`：噪音词 `合いたい / 言いたい` 命中数应为 0
3. `押し寄せる`：应可命中含 `押し寄せた` 的歌词
4. `仕込む`：不得误命中 `射しこむ / 差し込む`

若只改 UI，可额外使用：

- `pnpm dev:desktop:browser`

改歌词交互/歌词显示时，需额外验证：

1. 右键菜单不会因自动滚动误关闭，字号调节不应导致歌词滚动位置抖动
2. 时间偏移支持连续 `±0.5s` 累加，且切歌后归零
3. 翻译与罗马音按钮互斥显示
4. 罗马音显示为带空格分段的整句（例如 `su ki wo mi te ...`），不应出现整串粘连

## 8) 常见问题处理

- 启动白屏：先确认 `vite.config.ts` 的 `root` 与 `renderer/index.html` 入口匹配
- 无法搜索：检查 backend 是否启动并监听 `3001`
- 无法播放：检查 `song_state.audio_path` 是否有效、`/api/audio-file` 是否返回 200/206
- 歌词不同步：优先核对 `/api/song-lines` 返回数据与秒级时间戳

## 10) 自动增量索引（新增）

- desktop backend 会监听已配置的音乐/歌词目录中的 `.lrc` 与音频文件变更（新增/修改/删除）
- 检测到变化后约 2 秒防抖触发一次 `index`（增量索引），无需手动重建
- `rebuild` 执行期间会暂停自动增量索引，完成后恢复监听
- 切换路径后会自动重建并重启监听到新目录

## 9) 提交与文档约定

- 改动涉及行为变化时，更新本文件或 `apps/desktop/README.md`
- 提交信息建议前缀：`desktop:`
- 一个提交聚焦一个目的（例如：播放修复、歌词联动修复、样式重构）

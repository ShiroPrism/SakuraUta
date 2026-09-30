# 技术设计：文件夹视图（按已入库目录浏览曲库）

配套 `prd.md`（R1–R12 / AC1–AC12）。本文件只写**技术设计**：边界、契约、数据流、算法、兼容与回滚。

## 1. 边界与落点

改动集中在三处，一处新增 `packages/*` 都不动：

| 层 | 文件 | 改动 |
| --- | --- | --- |
| 主进程（新增纯函数） | `apps/desktop/src/main/services/libraryRoots.ts` | **新增**：`normalizeRoot` / `resolveLibraryRoot`（路径 → 所属根 + 相对目录） |
| 主进程（服务） | `main/services/songLibraryService.ts` | `handleAllSongs(roots: string[])` 改为返回 `{ songs, roots }`；每条歌曲附加 `rootPath` / `relativeDir` / `dirPath` |
| 主进程（HTTP） | `main/handlers/mediaHandlers.ts`、`main/server/apiServer.ts` | `handleSongsRequest` 的取数回调改为返回 `{ songs, roots }`；`apiServer` 侧先 `getWorkspacePaths()` 再调服务（**同一次读取**供 `roots` 与匹配共用） |
| renderer（composable） | `composables/useSongList.ts` | `SongMeta` + `roots` 新增；响应字段做存在性兜底（见 §8） |
| renderer（composable，新增） | `composables/useLibraryFolders.ts` | **新增**：目录树构造、递归计数、展平行、选中回落 |
| renderer（composable） | `composables/useAppNavigation.ts` | `PAGE_TITLES` 加 `folders`；新增 `currentFolderId` / `navigateToFolder` |
| renderer（composable） | `composables/useViewBindings.ts` | 新增 `case 'folders'` |
| renderer（视图/组件，新增） | `views/FoldersView.vue`、`components/FolderTreePanel.vue` | **新增**：左右分栏容器 + 左栏树 |
| renderer（共享组件） | `components/SongListPanel.vue` | 三处可选扩展（`emptyHint` / 「文件路径」排序项 / `initialSortField`），**默认值不变** |
| 接线 | `types/ui.ts`、`router.ts` | `ViewId` 加 `'folders'`；`SIDEBAR_ITEMS` + 路由 `/folders` |

`App.vue` **模板一行不改**（`App.vue:35-37` 的 `<RouterView>` 已通用地把绑定表 `v-bind` 给当前路由组件）；
`App.vue` 只新增 `useLibraryFolders` 的装配与绑定表注入（ADR-0022）。

## 2. 数据流

```
settings.json (audioDirs)
        │  getWorkspacePaths()                ← 主进程，唯一读取点
        ▼
handleAllSongs(audioDirs)  ──►  { songs: [...+rootPath/relativeDir/dirPath], roots: string[] }
        │  GET /api/songs
        ▼
useSongList  ──►  { songs: Ref<SongMeta[]>, roots: Ref<string[]> }
        │  （曲库版本前进时由 useDerivedDataRefresh 触发 refreshSongs，无需新接线）
        ├──► useLibraryFolders ──► tree / rows / selectedNode / selectedSongs / selectedTotalSize
        └──► FoldersView ──► FolderTreePanel（左） + SongListPanel（右）
                                 │
                    点左栏目录 ──► onSelectFolder(dir) ──► router query `?dir=`
```

## 3. 契约

### 3.1 `GET /api/songs`（本次唯一契约变更，纯新增）

```jsonc
{
  "roots": ["F:\\Music"],                     // 新增：配置的音频扫描根，按配置顺序逐字返回
  "songs": [
    {
      "songId": "jp/AAA/song",                // 既有
      "audioPath": "F:\\Music\\jp\\AAA\\song.flac", // 既有
      "rootPath": "F:\\Music",                // 新增：所属根（与 roots 逐字相同）；无归属为 null
      "relativeDir": "jp/AAA",                // 新增：相对根、正斜杠、根下直存为 ""；无归属为 null
      "dirPath": "F:\\Music\\jp\\AAA",        // 新增：文件所在目录的绝对路径（节点身份 + 面包屑绝对部分）
      "title": "…",                           // 既有字段一律不动
      "artist": "…", "album": "…", "hasCover": true,
      "fileSize": 0, "modifiedAt": 0, "duration": 0
    }
  ]
}
```

- 既有字段语义**一行不改**（`library-list-contract.md` 的 `audioPath` 说明继续成立）。
- 不新增端点。`GET /api/settings` 的 `audioDirs` **不参与本视图** —— 那是设置页的**可编辑草稿态**
  （`useSettings.ts:59/134`，还可能由 `useUiPreferences` 从 localStorage 恢复），用它当根列表会显示未保存的目录。
- `dirPath` 与 `relativeDir` 有冗余（前者 = 后者拼在 `rootPath` 后），这是**刻意的**：让 renderer 不做任何
  路径拼接/分隔符判断，两处（路由 query 的身份、面包屑的绝对路径）都直接用主进程给的真值。

### 3.2 renderer 类型

```ts
// useSongList.ts
export interface SongMeta {
  songId: string; title: string; artist: string; album: string;
  hasCover: boolean; fileSize: number; modifiedAt: number; duration: number;
  rootPath: string | null;      // 新增
  relativeDir: string | null;   // 新增
  dirPath: string;              // 新增
}
// 返回值新增：roots: Ref<string[]>
```

### 3.3 `SongListPanel` 的 props（全部可选，默认值 = 既有行为）

```ts
interface Props {
  songs: …; totalFileSize: number; isLoading: boolean; error: string; playingSongId?: string;
  emptyHint?: string;               // 新增；缺省时沿用"请在设置中配置音乐文件路径"
  initialSortField?: SortField;     // 新增；缺省 'title'
}
type SortField = 'title' | 'artist' | 'duration' | 'fileSize' | 'modifiedAt' | 'path'; // 末尾新增
```

- `'path'` 的比较键 = `songId`，用**码点序**（`a < b ? -1 : a > b ? 1 : 0`）。
  理由：`songId` 恒等于音频文件的相对路径（配对要求两侧"去扩展名相对路径 key"相同，`scanner.ts:578-583`），
  且后端本来就是这条序（`ORDER BY song_id ASC`，SQLite BINARY 排序 = 码点序）；用 `localeCompare` 会与后端同数据不同序。
- `selectSort` 的双向切换逻辑无需改：`'path'` 走同一套 `sortField/sortOrder`。

## 4. 归属匹配算法（`libraryRoots.ts`，纯函数）

```ts
export function normalizeRoot(root: string): string;         // 比较用的长度归一（见规则 1）
export interface LibraryRootMatch { rootPath: string; relativeDir: string }
export function resolveLibraryRoot(mediaPath: string, roots: string[]): LibraryRootMatch | null;
export function dedupeRoots(roots: string[]): string[];      // 规则 4 的落点；roots 与逐条归属必须共用同一份
```

规则（逐条对应 AC2 与 R4 的前缀约束）：

1. **长度归一**：两侧都先过 `normalizeRoot()` —— `path.resolve` → **分隔符统一为 `/`** → 去尾部 `/`。
   ⚠️ 返回值**不是**一条可靠的磁盘路径（分隔符被改写，还可能带上 `process.cwd()` 前缀），
   **只用于比较**；对外的 `rootPath` / `dirPath` 一律用配置与 DB 里的**原始拼写**。
   Windows 下命中判定再 `.toLowerCase()`，但**绝不拿折叠后的串当结果**
   （`F:\Music\jp\AAA` 折叠成 `.../jp/aaa` 会改写真实目录名 —— 左栏显示小写、且节点身份不再等于 `dirPath`）：
   **折叠键只用于命中，切片取值用原始键**。
   为什么统一成分隔符 `/`：配置里手写 `/` 与 DB 里的 `\` 会混用，且 POSIX 上 `path.resolve/dirname`
   不认 `\` —— 不统一则这个纯函数测试不可能做到环境无关。
2. **目录边界**：比较的是**文件所在目录**的归一键（先 `path.dirname` 再归一），**不是文件本身** ——
   只有这样"根下直存"才能得到 `relativeDir === ''`。候选根必须与该目录键相等，
   或以「折叠根键 + `/`」开头 —— `F:\Music` 不得吞掉 `F:\Music2`。
3. **最长前缀优先**：允许多个根嵌套（`F:\Music` 与 `F:\Music\jp` 同时配置），命中最长的那个。
   后果（已接受）：`F:\Music` 的递归计数不含 `F:\Music\jp` 下的歌，**同一首歌永不被两个节点重复计入**。
4. **重复根**：规整后相同的根去重（保留首次拼写），`roots` 里也只出现一次。
5. **无归属**：返回 `null` → `rootPath = null`、`relativeDir = null`；`dirPath = path.dirname(mediaPath)` 照给。
6. 该模块**不 import Electron / DB / Vue**，只吃字符串，便于一个环境无关的脚本直接把上表钉住。

## 5. 目录树构造（`useLibraryFolders.ts`）

```ts
export interface LibraryFolderNode {
  id: string;              // 身份 = 绝对目录路径；根节点 = rootPath；未归属 = ORPHAN_NODE_ID
  name: string;            // 显示名 = id 的最后一段（根节点取其目录名；无段则整个字符串）
  absolutePath: string;    // 面包屑绝对部分
  relativePath: string;    // 相对所属根（正斜杠）；根节点 = ''
  songCount: number;       // 子树递归（= prd R5 的「含子目录 M 首」）
  directCount: number;     // 本层直接存放（= prd R5 的「本层 N 首」）
  children: LibraryFolderNode[];
}
```

算法（单趟、`O(歌曲数 × 深度)`；1900 首实测量级可忽略）：

1. 按 `rootPath` 把歌曲分桶；`rootPath === null` 进「未归属」桶。
2. 按 `roots` 顺序建立**顶层节点**（**0 首也建**，对应 AC2），把每个根的子节点表初始化为空 Map。
3. 每首歌按 `relativeDir.split('/')` 逐段在所属根的 Map 树上新建/命中子节点；
   **只**在叶子目录 `directCount++`（不沿路上加 `songCount`）。
4. 自底向上求 `songCount = directCount + Σ children.songCount`（避免多写一处累加即错）。
5. **剪枝**：`songCount === 0` 的**非根**节点删除（对应"磁盘上无歌的目录不出现"）；
   根节点无论几首都保留。
6. 同级 `children` 按 `name` **码点序**排序（与右栏「文件路径」序同族，树与列表读起来是一套序）。
7. 「未归属」桶非空时，追加一个**平铺**节点（不按绝对目录分层，`relativePath = ''`）。

派生输出：

| 输出 | 定义 | 用于 |
| --- | --- | --- |
| `tree` | 步骤 1–7 的结果 | 左栏 |
| `rows` | `tree` 按展开态的**展平**列表：`{ node, depth, hasChildren, isExpanded }` | 左栏渲染（**不用递归组件**，一个 `v-for` 搞定，也便于键盘导航） |
| `nodeIndex` | `Map<id, node>` | 选中判定 / 面包屑 |
| `selectedNode` | 见 §6 | 头部 + 空态文案 |
| `selectedSongs` | `selectedNode` 子树内全部歌曲（**递归**，R5） | 右栏 |
| `selectedTotalSize` | 上面这些歌的 `fileSize` 之和 | 右栏 `totalFileSize` |
| `directoryCount` | `nodeIndex.size`（含根、含「未归属」哨兵节点） | 左栏头部「N 个目录」 |
| `emptyHint` | 库空 → `undefined`（组件默认文案）；库非空但该目录 0 首 → 「此目录下暂无已入库歌曲」 | 右栏空态 |
| `toggleExpand(id)` / `resetExpansion()` | 展开态是组件内 `Set`；`resetExpansion` 复位到"只展开根" | 左栏；`resetExpansion` 由 `useViewEntryEffects` 在**进入 `/folders`** 时触发（见 §6） |

## 6. 选中态、展开态与回落

- **选中态 = 路由 query `?dir=<绝对目录路径>`**。理由见 prd Key Decisions。
  读写都封在 `useAppNavigation`（`currentFolderId` / `navigateToFolder`），组件不碰 router —— 与既有
  「导航属 shell」的边界一致（ADR-0021/0022）。
  ⚠️ **query 值原样交给 vue-router**（它自行 encode/decode）。手动 `encodeURIComponent` = **双重编码**，
  解码回来后是编码串、永远不等于节点 id ⇒ 选中态永久失效（已实测）。
- `navigateToFolder` 用 **`replace`**：`router.ts:114-120` 的 `afterEach` 会把 `to.fullPath` 写进
  `NAVIGATION_STORAGE_KEY`，所以"刷新 / 重启恢复选中"照样成立（AC7），而不必为浏览动作堆历史记录。
- **回落链**（AC7）：`route.query.dir` 命中 `nodeIndex` → 用它；否则用 `tree` 里**第一个 `songCount > 0`** 的节点；
  都没有（库空）→ `null`，右栏走组件默认空态。
  不把回落结果写回 URL：URL 表达的是"用户请求看的目录"，回落是显示层的兜底，写回会引入导航回环。
- **展开态**：`expandedIds: Set<string>`，初值 = 全部根节点 id（+ 未归属 id）→ 满足 AC8「默认只展开根」。
  曲库刷新 / 根配置变化时按顶层 id 集合重播种（保留仍存在的 id、补新出现的顶层节点）。
  **不持久化**：而树归组合根持有，所以由 `useViewEntryEffects` 在**进入 `/folders`** 时调
  `resetExpansion()` 复位。⚠️ 那是**独立的一个 watch** —— 并进既有的那个 watch 会让进入 folders 时
  跳过既有的 `stopGojuuonLine()`（`useViewEntryEffects.ts:24-36` 有明确注释不许合并）。
- 点目录 = **只切选中**，不动展开态；点箭头 = 只切展开态，不改选中（两者是分离的按钮，见 §7）。

## 7. 布局与组件边界

```
FoldersView.vue                          ← 只做布局与转发，零业务规则
├─ <aside>  FolderTreePanel.vue          ← 左栏（独立滚动）
│    ├─ 头部： 「文件夹」 + `N 个目录 · M 首`
│    └─ <ul role="tree"> 按 rows 展平渲染（<li role="treeitem" :aria-level :aria-expanded :aria-selected>）
└─ <section>
     ├─ 头部：面包屑（相对路径为主 + 绝对路径次级）+「本层 N 首 · 含子目录 M 首」
     └─ <SongListPanel :initial-sort-field="'path'" :empty-hint="…" … />
```

- 视图根：`flex h-full min-h-0 gap-4 p-4`（页面主内容外边距 16px，与其余 10 个路由页一致）；
  左右两栏各自 `min-h-0`，左栏固定宽（约 260px）+ 独立 `overflow-y-auto`。
- **不得用嵌套 `<button>`**：行是 `<li role="treeitem">`，内含两个并列按钮 ——
  箭头按钮（`hasChildren` 才渲染，切展开）+ 主体按钮（图标 + 名称 + 计数，切选中）。
- 选中态形制：`--ok-brand-subtle` 底 + `--ok-brand-text` 字 + `aria-selected`，
  **不要彩色侧边竖条**、不要渐变/彩色阴影（仓库 UI 契约）；缩进用 `padding-left: 8 + depth * 12`。
- **本视图没有品牌填充主操作**（「播放全部」已明确不做），头部只有文本与面包屑。

## 8. 兼容、迁移与回滚

| 场景 | 行为 |
| --- | --- |
| 旧索引库（无 `media_kind`/新列等） | **无影响**：本视图只读 `song_state` 既有列，schema 一行不动，**不需要重建索引库** |
| 新 renderer + 旧 main（`roots`/`relativeDir` 缺失） | `useSongList` 兜底：`roots` 非数组 → `[]`；`relativeDir` 非字符串 → `null` ⇒ 全部歌曲进「未归属」平铺节点，退化成一条平铺列表，**不崩** |
| 旧 renderer + 新 main | 响应纯新增字段，旧代码忽略 |
| 配置了重复 / 嵌套的根 | §4 规则 3/4；同一首歌只计入一个节点 |
| 改了根配置但**尚未重建** | 旧记录落在新根之外 → 进「未归属」（R9），不静默消失；重建后自动归位 |
| 回滚 | 纯代码回滚（revert 提交），无数据迁移、无 schema 变更要撤销。唯一持久化痕迹是路由 query 与 localStorage 的 nav hash，无害 |

## 9. 与既有决策的关系（不变量）

- **ADR-0021/0022**：新增视图走 `router.ts` + `useViewBindings`；命名规则落在新 composable，`App.vue` 只装配。
- **ADR-0018（曲库版本）**：`useDerivedDataRefresh` 已在 `onLibraryUpdated` 里 `refreshSongs()`
  （`useDerivedDataRefresh.ts:89-98`），目录树随 `songs` 自动重建 —— **本任务不新增订阅**。
- **ADR-0024/0026（队列与四路互斥）**：**一行不动**。播放复用 `playSongFromList`（不装队列），
  队列模型、游标、互斥、影子播放均不涉及。
- **ADR-0030/0032**：不碰 schema 与字幕链路。

## 10. 风险清单

| # | 风险 | 处置 |
| --- | --- | --- |
| 1 | `SongListPanel` 是「歌曲」页的共享组件，三处扩展可能回归它 | 三处**全部可选、默认值不变**；验收时实机走一遍「歌曲」页（排序默认仍是歌曲名、空态文案不变） |
| 2 | `.vue` **不被 `typecheck` / `build` 检查类型** | 唯一可信验收 = 实机走一遍 AC1–AC10（`pnpm dev:desktop`） |
| 3 | Windows 路径匹配的边界（大小写、目录边界、嵌套根、尾分隔符、UNC） | 落到 `libraryRoots.ts` 纯函数 + 一个新脚本 `tests/check-library-roots.mjs`（环境无关、纯字符串，登记根 `package.json` 的 `check:library-roots`）把它钉死 |
| 4 | 路由 query 里的 Windows 绝对路径编码/回环 | **不手动编码** —— vue-router 自己 encode/decode，预编码 = 双重编码 ⇒ 解码后永不等于节点 id。已用 `createMemoryHistory` 实测含非 ASCII、空格、`% & = + ? #` 的路径往返逐字无损 |
| 5 | 目录极多时左栏很长（无虚拟化） | 已接受（v1 不做树内搜索、不虚拟化）；展开态默认只到根，实际可见行数有限 |
| 6 | 右栏的「N 首歌曲」出现两处（组件自带 + 视图头部拆分） | 两处数字必须一致（AC3）；不为此改共享组件的既有信息行 |

## 11. 明确不做（与 prd Out of Scope 对齐）

音质徽标 / 收藏 / 播放全部与整目录连播 / 视频条目进树 / 树内搜索框 / 左栏虚拟化 /
`song_state` schema 与索引器改动 / `songId` 语义改动 / 「歌曲」页行为与视觉改动。

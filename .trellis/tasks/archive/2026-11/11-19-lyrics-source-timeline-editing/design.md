# 设计：歌词源文件时间轴编辑与段落解析同步

## 1. 数据流

```
LyricsMetadataPanel (fullscreen playback only)
  └─ 草稿：globalDeltaMs + lineEdits(groupRefs, targetTimeMs)
      └─ POST /api/lyrics-timeline
          └─ main/services/lyricsTimelineEditor
              ├─ lyric-parser：扫描时间戳 token、字节级替换
              ├─ core：before/after LRC 投影
              ├─ main/services/grammarSidecar：时间戳-only 重投影（可选）
              ├─ 原子写 LRC → 原子写 sidecar
              └─ libraryIndexer.scheduleAutoIndex('lyrics-edit', { immediate: true })
```

## 2. 契约

### LRC 时间戳 token

- 物理行索引 + 行内时间戳序号是稳定引用，作为 `LyricsEditTokenRef`。
- 时间戳 token 只匹配 ASCII `[mm:ss(.xxx)]`；替换只改 token 字节，不动正文、换行与 BOM。
- 每行保留原有小数位数；毫秒整数运算后按原精度取整。
- 全局偏移作用于所有歌词时间戳 token，并把 `[offset:*]` 的值置 0。

### API

`POST /api/lyrics-timeline`

```ts
{
  songId: string;
  sourceFingerprint: string;
  globalDeltaMs?: number;
  lineEdits?: Array<{ group: Array<{ lineIndex: number; tokenIndex: number }>; targetTimeMs: number }>;
}
```

响应：

```ts
{
  songId: string;
  sidecar: { status: 'retimed' | 'skipped' | 'failed'; message?: string };
  indexQueued: boolean;
  undoAvailable: boolean;
}
```

`POST /api/lyrics-timeline/undo` `{ songId }`：恢复保存前的 LRC 与 sidecar（若本次确实改写），
再触发增量索引。

### 段落解析重投影

- `@okashi/core` 新增纯函数：输入 `analysis + beforeProjection + afterProjection`。
- 严格前提：`analysis.source.lrcProjectionHash` 等于 before；before/after 的 `songId`、
  `lineCount`、`sourceOrder`、NFC 文本、fingerprint 序列完全一致；只有 `timeMs` 变化。
- 重算 `lines[].timeMs` / 可选 `endTimeMs`、`lineId`、`blocks[].lineIds`、
  `sourceSegments[].lineId`、块起止（成员行最小/最大）、`source.lrcProjectionHash`。
- 语义字段不动；块内时间倒序、引用断裂、文本/顺序变化均拒绝。

## 3. 单一真相与边界

- LRC 是唯一可写源文件；索引库仍是派生数据。不得为即时生效写第二份 DB 覆盖。
- token 扫描/格式化只在 `@okashi/lyric-parser` 一份；sidecar 重投影只在 `@okashi/core` 一份。
- handler 只解析 transport 与映射状态；文件读写、冲突检查、索引调度在 main service。
- renderer 唯一业务入口是 `apiClient.ts`；不得直接读 Node 文件或改写 sidecar。

## 4. 失败语义

- 指纹冲突 → 409，草稿保留，要求重新加载。
- 负数 / 超过可解析上限 / 空编辑 → 400，不写盘。
- LRC 写失败 → 不写 sidecar，草稿保留。
- LRC 写成功、sidecar 写失败 → 返回部分成功（`sidecar.status='failed'`），LRC 不回滚，
  旧 sidecar 保持并显示 `stale`，提供重试入口。
- 撤销指纹冲突 → 409，清空撤销快照，不覆盖外部修改。

## 5. 子任务边界

- sidecar 子任务先提供 core 重投影函数与 main 读取/校验/写入接口。
- LRC 子任务实现 token 扫描、编辑服务、API 与 renderer；保存链调用 sidecar 接口。
- 父任务负责最终集成检查：真实保存顺序、部分成功提示、索引刷新、搜索页只读与全屏可编辑。

## 6. 验证

- `@okashi/lyric-parser`：token 扫描、精度、BOM/CRLF/非 UTF-8 字节保持、负数拒绝。
- `@okashi/core`：重投影成功/拒绝、lineId 重映射、块起止、语义字段不变。
- `@okashi/desktop`：临时夹具上的 LRC + sidecar 写回、冲突、撤销、索引调度。
- renderer：编辑模式、草稿、保存/放弃、错误态、搜索页只读。
- 全仓门禁：`pnpm check:architecture`、`pnpm typecheck`、`pnpm test`、
  `pnpm check:lyrics-grammar`、`pnpm check:renderer`、desktop build。

# 歌词语法分析 Sidecar：总体设计

## Architecture

```text
用户（应用外）
  └─ 手动运行生成 Skill
       ├─ 读取本地 LRC，保持逐行翻译规范
       └─ 生成同目录同名 .json

SakuraUta main
  ├─ resolveTextPath(songId) → 仅 audio + .lrc
  ├─ deriveSidecarPath(textPath)
  ├─ read bounded UTF-8 JSON
  ├─ parse + validate schema
  ├─ build current LRC projection
  ├─ compare lrcProjectionHash and line references
  └─ return ready | missing | invalid | stale | unsupported

SakuraUta renderer
  ├─ existing LRC lyrics + translations (unchanged)
  └─ read-only grammar learning panel
       ├─ blocks
       ├─ phrases / clauses
       ├─ relations / grammar notes
       └─ current playback line emphasis
```

## Ownership

| Concern | Owner |
| --- | --- |
| 逐行翻译 | LRC 文件 |
| 原文行投影 | `@okashi/core` / main |
| Sidecar 文件 | 用户外部生成工作流 |
| Sidecar Schema | 共享契约（core 类型 + JSON Schema） |
| Sidecar 读取与校验 | `main/services/*` |
| Sidecar HTTP 读取 | `main/handlers/*` transport |
| 学习界面 | renderer |
| 派生数据索引 | 无；sidecar 不进 DB |

## Data Flow

1. 渲染层请求当前 `songId` 的语法分析。
2. main 通过现有路径解析取得 `text_path`。
3. 若不是本地音频 `.lrc`，返回 `unsupported`。
4. 由 `text_path` 推导同目录同 basename 的 `.json`。
5. 有大小上限地读取并 JSON 解析。
6. Schema 校验失败 → `invalid`。
7. 通过现有 LRC 解析与正文/译文分类构造原文投影。
8. 比较 projection hash 与 sidecar source hash。
9. 校验 `lineId`、`sourceOrder`、`timeMs`、文本、字符范围与引用完整性。
10. 返回结构化结果；renderer 只渲染，不重新解释契约。

## Sidecar Path

```ts
function deriveGrammarSidecarPath(textPath: string): string {
  const ext = path.extname(textPath);
  return path.join(path.dirname(textPath), `${path.basename(textPath, ext)}.json`);
}
```

约束：

- `textPath` 必须来自 `song_state.text_path`；
- `media_kind` 必须是 `audio`；
- 扩展名必须为 `.lrc`；
- 仅允许同目录文件，不允许 JSON 自己指定路径。

## Line Identity

Sidecar 行身份不使用 `song_lyrics.id`，因为它会随增量索引 / rebuild 变化。

建议的稳定键：

```text
songId
+ timeMs
+ sameTimestampOrdinal
+ role = text
+ NFC(text)
```

`lineId` 是上述内容的 SHA-256 截断值。sidecar 同时保留人类可校验字段：

```json
{
  "lineId": "l_...",
  "sourceOrder": 3,
  "timeMs": 12340,
  "text": "君がくれた",
  "fingerprint": "sha256:...",
  "role": "text",
  "language": "ja"
}
```

## Projection Hash

`lrcProjectionHash` 只覆盖：

- 正文行的有序集合；
- 每行的 `timeMs`；
- 同时间戳正文序号；
- NFC 后的原文；
- 解析器版本与规范化版本。

明确不覆盖：

- 译文行；
- 元数据标签；
- 署名行；
- 文件绝对路径；
- 音频元数据。

这样用户修改译文不会使分析失效，而修改原文或时间轴会显式 `stale`。

## HTTP Contract

建议入口：

```text
GET /api/lyric-grammar?songId=<songId>
```

响应：

```json
{
  "status": "ready",
  "sourceProjectionHash": "sha256:...",
  "sidecarPath": "relative-or-redacted",
  "analysis": {}
}
```

状态：

- `ready`
- `missing`
- `unsupported`
- `invalid`
- `stale`

响应不暴露绝对路径、不返回文件内容原文、不返回内部堆栈。

## Module Boundaries

- `packages/core`：Sidecar 类型、Schema 版本、标签与身份类型；不得依赖 Electron/UI。
- `packages/lyric-parser`：继续作为 LRC 解析入口；不新增语法分析职责。
- `apps/desktop/src/main/services/grammarSidecar.ts`：文件发现、读取、校验、投影比较。
- `apps/desktop/src/main/handlers/*`：仅做参数解析、状态码、响应。
- `apps/desktop/src/renderer/utils/apiClient.ts`：唯一 HTTP 业务入口。
- `apps/desktop/src/renderer/**`：只渲染已校验数据。

不得新增：

- 第二个 LRC 解析器；
- 第二个 sidecar 读取协议；
- 第二个 JSON 校验器；
- 分析结果 SQLite 表作为内容真源。

## Validation Boundary

确定性校验负责：

- JSON 语法；
- Schema；
- 大小与编码；
- hash；
- 行引用；
- 字符范围；
- 引用完整性；
- block/phrase/relation/note 交叉引用。

Agent 或人工负责：

- 块边界是否合理；
- 短语切分是否有教学价值；
- 语法解释是否正确；
- 学习释义是否与原文/译文一致；
- 不确定性是否诚实。

## Failure Semantics

| Condition | Status | UI |
| --- | --- | --- |
| 非本地音频 LRC | `unsupported` | 不展示入口 |
| 同名 JSON 不存在 | `missing` | 非阻断空态 |
| JSON 格式错误 / Schema 错误 | `invalid` | 非阻断错误提示 |
| 原文投影 hash 不一致 | `stale` | 提示重新生成 |
| 行/范围引用不一致 | `invalid` | 非阻断错误提示 |
| 合法且一致 | `ready` | 渲染学习面板 |

## Why Not Sidecar Tables

- `song_lyrics` / `song_state` 是派生数据，会随 rebuild 或增量索引重建；
- 分析文件由用户生成，不是索引产物；
- 直接在 SQLite 存内容会制造第二套权威；
- 首版无需查询分析内容，按当前歌曲按需读取即可；
- 若后续确有性能需求，只允许增加 manifest 索引表，不得把内容复制进数据库。

## Why Not Video

字幕通常是自然对白节奏切分，不是歌词的跨行修辞结构；用户已明确本能力只服务歌词。排除字幕也避免：

- 视频条目 `text_path` 其实是字幕；
- 字幕译文轨不入库；
- 同时间戳字幕正文合并；
- `.json` 与字幕文件命名/语义混淆。

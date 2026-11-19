# 设计：sidecar 时间戳-only 重投影

## 1. Core 契约

```ts
export type GrammarRetimeResult =
  | { status: 'retimed'; analysis: GrammarAnalysisV2; projectionHash: string }
  | {
      status: 'refused';
      reason:
        | 'not-v2'
        | 'before-hash-mismatch'
        | 'source-text-changed'
        | 'source-order-changed'
        | 'line-count-changed'
        | 'reference-invalid'
        | 'block-non-monotonic'
        | 'invalid-line-end';
    };

export function retimeGrammarAnalysisForTimelineEdit(input: {
  analysis: GrammarAnalysisV2;
  beforeProjection: GrammarSourceProjection;
  afterProjection: GrammarSourceProjection;
}): GrammarRetimeResult;
```

## 2. 算法

1. 校验 analysis 的 schema/version 与 `source.lrcProjectionHash === beforeProjection.lrcProjectionHash`。
2. 校验 before/after 的 `songId`、`lineCount` 一致；按 `sourceOrder` 对齐每一行：
   `sourceOrder`、NFC text、fingerprint 必须相同；`lineId` 与 `timeMs` 可变。
3. 建立 `oldLineId -> newLineId` 映射；若旧 ID 重复或新 ID 冲突，拒绝。
4. 深拷贝 analysis；更新每行 `timeMs` 与 `lineId`；若原行有 `endTimeMs`，按
   `newTimeMs + (oldEnd - oldTime)` 平移，并校验 `end >= time`。
5. 递归替换所有 `blocks[].lineIds` 与 `sourceSegments[].lineId`；引用必须能解析。
6. 每个 block 的成员行按 `lineIds` 顺序解析；时间必须非递减；`start = min(timeMs)`，
   `end = max(timeMs)`。
7. 更新 `source.lrcProjectionHash = afterProjection.lrcProjectionHash`；返回深拷贝。

## 3. Main 写入

- `grammarSidecar.ts` 抽出 `readGrammarSidecarDocument(textPath, projection)`：
  负责路径安全、大小/UTF-8/JSON/v2 校验与 against-projection 校验。
- 新增 `retimeGrammarSidecarForTimelineEdit({ textPath, beforeProjection, afterProjection })`：
  1. 读旧文档并校验 before；
  2. 调 core 重投影；
  3. 用 after 投影重新校验；
  4. 原子写回。
- JSON 序列化保留原键序与两空格缩进；写入后以 after 投影再读一次验证。

## 4. 失败与状态

- `missing` / `stale` / `invalid` → `{ status: 'skipped', reason }`，不写文件。
- `refused` → `{ status: 'skipped', reason }`，不写文件。
- 写失败 → `{ status: 'failed', message }`，旧文件保持。
- 调用方（LRC 编辑服务）只在 `retimed` 时报告 sidecar 已同步。

## 5. 测试

- 构造最小 v2 analysis + before/after 投影。
- 全局/单行时间变化：成功，lineId 与引用重写，块起止正确，语义字段 deep-equal。
- 文本/顺序变化、块倒序、旧 hash 不匹配、end < start：拒绝。
- 临时夹具：ready sidecar + 两个 projection → 写回后再次 `readGrammarSidecar` 为 ready。

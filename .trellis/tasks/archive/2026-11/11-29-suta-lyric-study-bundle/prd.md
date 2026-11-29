# `.suta` 歌词学习包（Lyric Study Bundle）

## 需求背景

将原本分离的 `<song>.lrc` 与 `<song>.json` 语法分析文件收敛为单一自包含的 `.suta` 歌词学习包，降低面向纯流媒体语言学习者的仓库分发与本地维护门槛；同时治理 `make-skills` 中 `[yt:...]` 音源标签泄露进翻译草稿的问题，并放宽带时间轴纯文本作为流水线输入。

## 核心约束

- **单一路径收口**：SakuraUta 仅识别普通 `.lrc` 与 `.suta` 两种音频歌词文件，完全移除同目录同名 `.json` Sidecar 的发现与读取路径。
- **领域配对与外链音源单一真相**：沿用本地音频优先 → 外链音源 → 无音源不入库的规则；`.lrc` 继续从首部 `[yt:...]`/`[youtube:...]` 解析外链音源，`.suta` 仅从顶层 `audioSources.youtube` 数组读取（严禁在 `.suta` 内嵌 `lrc` 中残留 `[yt:]`，两者互不交叉）。多条链接时索引选取首条有效、元信息面板展示全部有效链接；`songId` 不含扩展名，`.lrc` 切换为同名 `.suta` 时原位更新。
- **同目录优先级与故障隔离**：同目录同 basename 同时存在 `.suta` 与 `.lrc` 时，无条件优先使用 `.suta` 并忽略 `.lrc`。`.suta` 外层容器无效时不入库且绝不静默回退读 `.lrc`；外层与歌词有效但内嵌语法分析无效或失配时，歌曲正常入库播放，段落解析显式报错。
- **应用内时间轴编辑**：支持对 `.suta` 做整体偏移与行时间编辑并原子写回（仅更新内嵌歌词行，原样保留 `audioSources` 与语法分析，不触动外部 `.lrc`），保留一步撤销。
- **Skill 输入/输出规则**：
  - `lyrics-translator` 剥离 `[yt:...]`/`[youtube:...]` 不进翻译草稿，合并时原样保留。
  - 接受 `.lrc` 及任意带 `[mm:ss.xx]` 时间轴的纯文本文件；无时间轴文本明确报错中止；首期不支持 `.suta` 作为输入。
  - 最终 `finalize` 抽离 `[yt:...]`/`[youtube:...]` 行（及可选 `--youtube`）归一化为 `"https://youtu.be/<id>"` 写入顶层 `audioSources.youtube`（无外链时省略 `audioSources`），产出 `<song>.suta`，不保留孤立 `.json`。输入为 `.lrc` 时原地合入译文并默认保留含原 `[yt:...]` 的双语 `.lrc`（`--no-keep-lrc` 可删除）；输入为非 `.lrc` 带时间轴文件时，全套校验通过后删除原非 `.lrc` 文件且不额外留 `.lrc`。
- **存量迁移独立执行**：不将存量 `.lrc + .json` 迁移功能写入 skill；跨仓验证通过后由一次性临时脚本在用户指定目录执行。

## 验收标准

1. `@okashi/core` 提供 `.suta` 容器解析与序列化契约，外层校验故意放行内嵌 `grammar` 的内容校验以实现两层故障隔离。
2. `@okashi/indexer` 扫描优先 `.suta`、不回退损坏 `.suta`、支持 `.suta` 外链音源与 `batchWriter` 解析入库。
3. `apps/desktop` 仅从 `.suta` 读取并重锚语法分析（不再读取独立 `.json`），支持 `.suta` 元信息读取与时间轴原子编辑/撤销，监听与目录校验同步支持 `.suta`。
4. `f:\make-skills` 全套脚本与文档完成改造并通过 `selftest.py` 与 `npm run check:md`。
5. `f:\SakuraUta` 全量 `pnpm build`、`pnpm check`、`pnpm check:lyrics-grammar`、`pnpm test`、`pnpm --filter @okashi/desktop build` 全部通过。

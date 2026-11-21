# 标题行投影分叉取证（2026-11-21）

## 现象

`F:\Music\jp\花海咲季(CV.長月あおい)、葛城リーリヤ(CV.花岩香奈)、花海佑芽(CV.松田彩音) - Agitato.json`
在 App 中显示 `stale`，但 JSON 与同名 LRC 的正文看起来一致。

## 证据

- 当前 LRC：`F:\Music\jp\... - Agitato.lrc`
- 当前 JSON：`F:\Music\jp\... - Agitato.json`
- App 实际读取结果（`readGrammarSidecar`，dbPath=`F:/SakuraUta/data/okashi.sqlite`）：
  - `status: stale`
  - `expected: sha256:e0d641f240b5ae17f0248e4bf80095b466426287ec5596355e69e1aa425ba2db`
  - `actual: sha256:dea15f25c2b830ec2eafd1765448451d3801d685dcfb61d5d7c4c9fb92ab5bb5`
- 生成器 Python `source_projection_from_lrc`：57 行，`e0d641…`
- App TS `buildLrcTextProjection`：56 行，`dea15f…`
- 把 Python 的 57 行投影直接喂给 TS `buildLrcTextProjection`：得到 `e0d641…`，与 JSON 完全一致。
- 逐行 diff 只有一行：
  - Python 包含 `[00:00.00]Agitato - 初星学園`
  - TS `parseLrcWithStats` 通过 `isTitleArtistHeaderLine` 排除该行。

## 根因

两套投影的标题行口径不一致：

- `packages/lyric-parser/src/lrc.ts` 的 `parseLrcWithStats` 同时排除 timed 标题行与署名行。
- `F:\make-skills\skills\lyrics-grammar-sidecar\scripts\sidecarlib.py` 的 `parse_lrc_rows` 只排除署名行，保留 timed 标题行。

这不是 2026-11-21 token 优化提交造成的，也不是中断/重启翻译流程造成的；重启没有改写该 LRC 的正文或时间戳。

## 结论

语法投影应保留 timed 标题行以对齐生成器；显示/索引投影继续排除标题行。修复后 Agitato 可直接回到 `ready/exact`，不需要重新生成 JSON。

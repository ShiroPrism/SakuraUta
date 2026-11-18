# Implementation Plan

## 0. 前置约束

- 不在 `task.py start` 之前改产品代码。
- 本项目未发布，不做旧契约/旧索引兼容；验证时重建一次。
- 解析器仍是 `@okashi/lyric-parser` 唯一实现；不引入 libass/JASSUB/ass-compiler。
- 自动化测试只用合成夹具；真实 `F:\Videos` 审计单独运行，不作为必跑测试。

## 1. 先落文档与契约

- [x] 写 `docs/adr/0066-ass-subtitle-text-role-inference.md`：记录「不引入渲染器」「分层角色推断」「同事件拆行」「唯一小容差」「卡拉 OK 出范围」。
- [x] 在 ADR-0029、ADR-0033 顶部加一行 revision note，指向 ADR-0066；不改写历史正文。
- [x] 在 `CONTEXT.md` 媒体与字幕节补 `角色歧义（Role Ambiguity）`。
- [x] 在 `change-log/0.76.1.md` 记录行为变化。

## 2. 解析契约与类型

- [x] 改 `packages/lyric-parser/src/subtitle/types.ts`：
  - `SubtitleLanguageHint`、`SubtitleRoleSource`；
  - `SubtitleLine` 增加 `language` / `roleSource` / `ambiguous`；
  - `SubtitleParseResult.counts` 增加 `ambiguous`；
  - `parseSubtitle` 的 options 类型。
- [x] 同步 `packages/lyric-parser/src/index.ts` 的导出。
- [x] 全仓搜索 `SubtitleLine` / `SubtitleParseResult` / `parseSubtitle` 调用方，更新类型与参数（indexer、fileResolver、tests）。

## 3. 解码层

- [x] 新增 `packages/lyric-parser/src/subtitle/decode.ts`：
  - BOM 判定 UTF-8 / UTF-16LE / UTF-16BE；
  - strict UTF-8 → GB18030 → replacement 的兜底顺序；
  - GB18030 结果必须含 ASS 结构标记才接受；
  - 返回 `{ text, encoding, usedFallback }`。
- [x] 在 `packages/lyric-parser/src/index.ts` 导出 `decodeSubtitleBuffer`。
- [x] 单测：UTF-8 BOM、UTF-16LE、UTF-16BE、GB18030、坏字节 replacement。

## 4. ASS 结构与样式表

- [x] 在 `ass.ts` 中拆出样式/事件解析（同文件内完成）。
- [x] 支持 `[V4+ Styles]` 与 `[V4 Styles]`；样式 `Format:` 驱动。
- [x] 事件 `Name` / `Actor` 兼容；`Credit` 排除两条路径都覆盖。
- [x] 保持 `Text` 中间/末位、字段顺序打乱、畸形 Format 的既有测试行为；兼容 `Textext` / `Text打` 别名。
- [x] 新增样式表解析与 `Actor` 单测。

## 5. 样式 profile 与角色推断

- [x] 扩展 `style-role.ts`：
  - 显式中文/日文/英文词元；
  - 同族 `familyKey` 与补足规则；
  - 每个样式的 `eventCount` / `kanaEventCount` / `hanOnlyEventCount` / `mixedScript`；
  - 文件级 `hasJapaneseStyle` / `hasChineseStyle`。
- [x] 实现 `buildAssStyleContext` / `resolveAssStyleRole` 的单点结果，避免每个事件重复计算。
- [x] 单测：U149 `Dial-CH`、`OPCN`、`CHS/CHT/SC/TC/ZW`、`DefauJP/Defau`、`Ras - CN/JP`、`Chocola` 不误命中 `CH`。
- [x] 单测：纯汉字日文 `蟻!? 梨!?` 不被单行假名规则误判；ambiguous 可计数。

## 6. 同一事件拆行

- [x] 在 `text.ts` 增加 `splitAssTextSegments`。
- [x] 实现强边界判断：字体覆写 / 样式 mixed / 同族中文。
- [x] 在 `parseAss` 输出前拆成 `text` + `translation`，同 `time` / `endTime`；同角色多段用 `\n` 连接。
- [x] 单测：樱花庄 `*Default` 的 `日文\N{\fn...}中文`；日文歌词里的英文不误拆；证据不足不拆。

## 7. 同一样式混合与配对/合并

- [x] 实现同一样式同时间戳的 `script-pair` 兜底（仅 `mixedScript` 且重复模式）。
- [x] 实现时间轴配对：
  - 精确时间优先；
  - 唯一候选 + 区间重叠 + `SUBTITLE_TRANSLATION_MATCH_TOLERANCE_SEC`；
  - 多候选不配对；
  - `timedCandidates` 使用吸附时间，`lines` 保留原时间。
- [x] 改 `mergeSameTimestampTextLines`：同角色 + 同语言类；unknown 仅同样式合并；`text`/`translation` 永不合并。
- [x] 在组内规范化 unknown：保证一个时间戳最多一条正文；其余转 `translation` + fallback/ambiguous。
- [x] 单测：U149、SweetSub、同时间戳双人正文、未知双样式、偏移译文、多候选不配对。

## 8. 多译文轨与语言优先级

- [x] 英文/其他语言只在「与日文正文成对」时作 `translation`；不进入索引。
- [x] 展示候选优先级：中文 > 英文 > 其他。
- [x] 单测：Love Live Movie 的 `the cn` / `the en` / `JP` / `CN` 结构；英文不得作正文。
- [x] 中文单语文件（只有中文样式）仍全部作 `text`，可搜索；不得因为“非日文”被吞成译文。

## 9. 索引与桌面端接入

- [x] `packages/indexer/src/index.ts` 的 `parseSongForIndex` 视频分支改读 Buffer + `decodeSubtitleBuffer`，传 `{ sourcePath }`。
- [x] 音频 LRC 分支保持 utf8 读取不变。
- [x] `apps/desktop/src/main/services/fileResolver.ts`：先判媒体类型；视频分支 Buffer + decode；音频分支保持 utf8。
- [x] `apps/desktop/src/renderer/components/VideoPlaybackPanel.vue`：原文/译文 span 加 `whitespace-pre-line`，保留同角色内部换行。
- [x] 全仓搜索 `parseSubtitle(`，确认没有第三处调用或第二套解码。

## 10. 测试与夹具

- [x] `packages/lyric-parser/tests/`：
  - 新增 `subtitle-decode.test.ts`；
  - 扩展 `subtitle.test.ts` 或新增 `subtitle-role.test.ts`；
  - 保留现有真实 SweetSub 夹具测试（缺失时 skip）；
  - 增加 U149 合成夹具（Dial-JP/Dial-CH）；
  - 增加 Sakurasou 合成同事件夹具；
  - 增加 `Actor` / `[V4 Styles]` / 多译文轨 / ambiguous 夹具。
- [x] `packages/indexer/tests/subtitle-pairing.test.ts`：
  - 临时目录写 UTF-16LE ASS；
  - 同事件双语入库只写正文；
  - `song_lyrics.end_sec` 仍为字幕 End；
  - `song_subtitles` 行为不变。
- [x] `apps/desktop/tests/subtitle-translation-order.test.mjs`：
  - 增加 U149 `Dial-CH` 用例；
  - 增加同一事件拆行后 `buildLyricsEntries` 的 raw/translation 断言；
  - 保留 LRC 同时间戳口径不变。

## 11. 真实样本审计

- [x] 新增 `tests/check-subtitle-role-audit.mjs`：
  - `--root <dir>` 扫描 ASS；
  - 输出文件数、ambiguous 数、`text`/`translation` 计数；
  - 输出可疑混合行样本（同一条 `text` 同时含假名与中文译文特征）；
  - 默认无参数时使用合成夹具，避免 CI 依赖本机视频目录。
- [x] 对 `F:\Videos` 运行一次，把结果写入任务 `research/` 报告。
- [x] 重点核对：U149、SweetSub Oniichan、樱花庄 01、Ghost in the Shell、Love Live Movie。

## 12. 文档与收尾

- [x] 更新 `docs/adr/0029` / `docs/adr/0033` 的 revision note。
- [x] 更新 `CONTEXT.md` 的 `角色歧义`。
- [x] 写 `change-log/0.76.1.md`，记录解析行为、重建要求与已知限制（卡拉 OK、SRT、手动覆盖）。
- [x] 版本号按 ADR-0047 只改 root 与 `apps/desktop/package.json` 两处。

## 13. 验证命令

按从窄到宽执行，任一 FAIL 先修：

```bash
pnpm --filter @okashi/lyric-parser test
pnpm --filter @okashi/indexer test
pnpm typecheck
pnpm test
pnpm check:subtitle-pairing
pnpm check:architecture
pnpm check:renderer
pnpm build
pnpm --filter @okashi/desktop build
```

桌面端实机：

1. `pnpm dev:desktop` 启动。
2. 搜索 `ロリコン`，选中 U149 视频条目：
   - 搜索命中的正文只显示日文；
   - 视频字幕列表 13:00 行显示日文原文 + 中文译文两行；
   - 点字幕行定位、播放/暂停状态符合 ADR-0032。
3. 搜索并打开 SweetSub Oniichan：原文/译文仍分离，无回归。
4. 打开樱花庄 01：同一事件双语显示为两行，内部日文换行保留。
5. 重建一次索引后重复 2–4；确认搜索命中不再含中文译文。
6. 打包态：**用户明确要求跳过**（开发态通过即可）；不在本次验收范围。

证据要求：命令原文 + 退出码 + 关键输出；桌面端记录搜索命中、字幕行文本、DOM/截图路径；打包态记录增量/重建/取消结果。

## 14. 高风险文件与回滚点

高风险：

- `packages/lyric-parser/src/subtitle/ass.ts`
- `packages/lyric-parser/src/subtitle/style-role.ts`
- `packages/lyric-parser/src/subtitle/index.ts`
- `packages/indexer/src/index.ts`
- `apps/desktop/src/main/services/fileResolver.ts`
- `apps/desktop/src/renderer/components/VideoPlaybackPanel.vue`

回滚点：

1. 解码层与契约先落地并通过单测，再改角色推断。
2. 角色推断先过合成夹具，再接 indexer。
3. 索引接通后先跑 `pnpm check:subtitle-pairing`，再跑桌面 build。
4. 任何阶段失败可回退该阶段 commit；数据只需重建，无不可逆 schema 变更。

## 15. `task.py start` 前检查

- [x] `prd.md`、`design.md`、`implement.md` 已评审。
- [x] `implement.jsonl` / `check.jsonl` 有真实 spec/research 条目（非 `_example`）。
- [x] 用户已明确批准最新 planning summary。
- [x] 已加载实现步骤。

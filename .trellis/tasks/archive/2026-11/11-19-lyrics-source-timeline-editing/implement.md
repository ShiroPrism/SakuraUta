# 实施计划：歌词源文件时间轴编辑与段落解析同步

> 完成（2026-11-19）：父任务集成面与两个子任务均已实施；自动门禁全绿；
> 已在重启后的 dev 实例上完成实机点击验收。

## 阶段 0：基线与契约

- [x] 确认 `docs/adr/0069`、`CONTEXT.md`、`docs/glossary.md`、
      `.trellis/spec/frontend/lyrics-grammar-sidecar-contract.md` 已同步。
- [x] 最终门禁覆盖基线：`pnpm typecheck` / `pnpm test` / desktop build 全绿。

## 阶段 1：sidecar 时间戳-only 重投影（子任务 B）

- [x] 在 `packages/core/src/lyrics-grammar.ts` 增加重投影函数与结果类型，导出到
      `packages/core/src/index.ts`。
- [x] 在 `packages/core/tests` 增加成功/拒绝用例。
- [x] 重构 `apps/desktop/src/main/services/grammarSidecar.ts` 的读取/校验为可复用文档读取，
      增加时间戳-only 写入函数与原子写。
- [x] 用临时夹具验证：ready → retimed → ready；text/order 变化、块倒序、stale/invalid 不写。

## 阶段 2：LRC 时间戳编辑核心（子任务 A）

- [x] 在 `packages/lyric-parser/src` 增加时间戳 token 扫描与字节级替换函数；导出。
- [x] 支持整体偏移、同时间戳组行编辑、`[offset:*]` 置 0、原精度取整、负数/上限拒绝。
- [x] 保持 BOM、CRLF/LF、非 UTF-8 正文字节不变；补包级测试。

## 阶段 3：main 编辑服务与 API（子任务 A）

- [x] 新增 `lyricsTimelineFileEditor.ts` / `lyricsTimelineEditor.ts`：路径校验、指纹冲突、
      原子写 LRC、调用 sidecar 重投影、索引调度、一步撤销快照。
- [x] 新增 handler（transport only）与 `POST /api/lyrics-timeline`、
      `POST /api/lyrics-timeline/undo` 路由。
- [x] `readLyricsMetadataFile` 返回 `sourceFingerprint` 与每个条目的 `editGroup`；
      仅本地 LRC 填充。
- [x] 用临时夹具验证冲突、部分成功、撤销与索引入队。

## 阶段 4：renderer 编辑面（子任务 A）

- [x] `useLyricsMetadata` 增加强制刷新/应用到缓存的方法，保存后立即上屏。
- [x] `LyricsMetadataPanel.vue` 增加 `canEdit`、当前播放时间、保存/放弃/撤销回调；
      整体偏移输入 + 快捷、行时间内联输入、当前播放时间、脏状态与错误态。
- [x] 全屏播放面板传 `canEdit`；搜索页保持只读。切歌/切页签/关面板/关窗口的脏草稿提示
      接到组合根；不新增第二套播放上下文。
- [x] 编辑模式遵守现有组件契约与 `DESIGN.md` 形制。

## 阶段 5：集成验证

- [x] `pnpm --filter @okashi/lyric-parser test`
- [x] `pnpm --filter @okashi/core test`
- [x] `pnpm check:lyrics-grammar`
- [x] `pnpm check:renderer`：585 tests / 584 pass / 1 skip / 0 fail
- [x] `pnpm check:corpus-revision`
- [x] `pnpm typecheck`
- [x] `pnpm test`
- [x] `pnpm check:architecture`
- [x] `pnpm --filter @okashi/desktop build`
- [x] 实机（重启后的 dev 实例，真实曲库单曲）：整体偏移、行编辑、sidecar ready、撤销、
      搜索页只读、脏草稿拦截关闭。

## 实机反馈修订（2026-11-19）

- [x] 整体偏移输入改为累计值 spinbutton：快捷按钮与 `− / +` 更新输入框并即时预览，
      `↑ / ↓` 每步 0.1 秒；移除独立「应用」按钮。
- [x] 重排编辑工具栏：偏移 / 快捷在左，还原 / 保存固定在右；还原按钮统一图标 + 文字布局，
      移除与「退出编辑」重复的「放弃」动作。草稿状态文案移动到按钮组下方，避免与快捷步进
      挤在同一行。
- [x] 行时间内联输入改为右侧上下箭头的紧凑步进器，支持 `↑ / ↓` 每步 0.1 秒。
- [x] 编辑态默认与只读态一致，保持 72px 列宽和 12px 字号；点击某一行时间后，
      仅该行展开为 104px 输入框并把歌词向右推。
- [x] 点击行时间后输入框自动聚焦；失焦即关闭，有效值提交、无效值放弃本次输入。
- [x] 已修改时间戳只改品牌文字颜色，不加背景 / 边框，并同步 `aria-label`。
- [x] 「撤销本次保存」按当前播放歌曲判定；切歌时清空 `undoAvailableSongId`，切回旧歌
      不恢复按钮；搜索 / 只读面板不显示，撤销请求中按钮禁用，409 时同步收起。
- [x] 进入编辑时临时覆盖显示偏好为“仅时间轴”：翻译 / 罗马音 / 分词 / 多选关闭并禁用，
      时间轴强制显示；退出编辑恢复原偏好，多选选中项清空。
- [x] sidecar 为 `missing` 时保存提示改为“当前没有段落解析文件”，不再误报“将显示过期”。
- [x] 保存 / 撤销提示订阅 `catalogRevision`；增量索引完成推进曲库版本时自动清空提示。
- [x] “退出编辑”直接清空草稿并退出；其它离开路径继续使用未保存确认。
- [x] 新增 `apps/desktop/tests/lyrics-timeline-editor-ui.test.mjs`；
      `pnpm check:renderer` 594 tests / 593 pass / 1 skip。
- [x] 实机复验：快捷 `+0.5s` 后输入框显示 `0.500`；`↑ / ↓` 得到 `0.600 / 0.500`；
      行时间 `03:01.670` 步进后显示 `03:01.770`、行标记 `data-timeline-dirty=true`，
      提交后时间戳保持品牌高亮；还原后草稿归零。编辑态默认列宽 72px / 字号 12px，
      点击行后该行列宽 104px，歌词横坐标 `921 → 953`，其余行保持 72px。

## 回滚点

- 阶段 1 失败：保留文档与 ADR，不回退既有 sidecar 读取路径；LRC 子任务可先只写 LRC，
  sidecar 保持 `stale`。
- 阶段 3 失败：不启用 renderer 编辑入口；先修 main 写盘与冲突语义。
- 阶段 4 失败：保留 core/main 能力，renderer 退回只读；不删除已通过测试的写盘路径。

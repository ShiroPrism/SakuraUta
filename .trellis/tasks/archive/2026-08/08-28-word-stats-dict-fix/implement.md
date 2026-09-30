# implement.md — 歌词统计修正执行计划

## 执行顺序

### Step 1：packages/search 读音解析 + 单测

- [ ] `packages/search/src/index.ts`：新增私有 `readingsIndex`（懒加载、失败开放，结构见 design.md §1.2）与构建方法；`wordStats()` 归并后按 §1.3 规则修正 `reading`。
- [ ] `packages/search/tests/word-stats.test.ts` 追加 4 类用例（原型解析 / 众数保留 / 无匹配保留 / kana 专条），jmdict fixture 用临时库（含 `" | "` 多值单元格）。
- 验证：`pnpm --filter @okashi/search test`、`pnpm typecheck`。

### Step 2：前端列调整 + 搜词列

- [ ] `WordStatsView.vue`：表头「读音」→「平假名」；「罗马音」th 移到「词性」前；末列新增「搜词」th。
- [ ] `WordStatRow.vue`：单元格顺序同步；末列 `Search` 图标按钮（`lucide-vue-next`，`@click.stop` emit `select`，`title`/`aria-label`=搜词）；行 `@click` 改 emit `detail`（携带 stat 与事件）。
- 验证：`pnpm --filter @okashi/desktop build`、`pnpm typecheck`。

### Step 3：词典弹窗接线

- [ ] `useWordStats.ts`：新增弹窗状态与 `openWordDetail / closeWordDetail`（定位、TokenDetail 组装、`/api/word-detail` 直连 fetch，见 design.md §2.2）。
- [ ] `WordStatsView.vue`：新增 5 个弹窗 props + `open-detail`/`close-detail` emits；模板渲染 `WordDetailPopup`。
- [ ] `App.vue`：接线新 props/事件到 useWordStats；`select-word` 链路保持不变。
- 验证：`pnpm --filter @okashi/desktop build`、`pnpm typecheck`。

### Step 4：端到端回归（桌面端运行中，CDP :9222）

- [ ] 知る/行く/見る 等行读音 = しる/いく/みる、罗马音 = shiru/iku/miru；君 类保持语境众数；てる 类无匹配保持原值。
- [ ] 列序 #/单词/平假名/罗马音/词性/次数/占比/搜词；表头「平假名」。
- [ ] 行点击 → 词典弹窗（加载态→释义；「未找到词典释义」空态可另挑僻词验证）；Esc/遮罩/✕ 关闭。
- [ ] 搜词图标点击 → 搜词页自动搜索；不触发弹窗。
- [ ] 回归：范围/词性筛选、加载更多、侧边栏返回状态保留、既有搜索（可愛い/痛い）。
- 方式：`.playwright-mcp/cdp-probe.mjs`（activateTarget + optimizeForSpeed）。

### Step 5：文档与收尾

- [ ] `change-log/0.12.1.md`；`apps/desktop/package.json` 0.12.0 → 0.12.1。
- [ ] `docs/adr/0013-word-stats-content-words.md` 追加「读音修正」小节。
- [ ] `.trellis` journal；最终检查后 `task.py finish` + `task.py archive`。

## 最终检查清单（check 阶段）

- [ ] `pnpm typecheck` 全绿
- [ ] `pnpm test` 全绿（含新增读音解析用例）
- [ ] `pnpm --filter @okashi/desktop build` 成功
- [ ] 手工回归：读音/列序/弹窗/搜词列/既有行为（Step 4 全项）

## 回滚点

- Step 1 完成后为稳定点（后端读音已修正，前端未动）。
- 全程无 schema 变更、无数据迁移，`git revert` 即完整回滚。

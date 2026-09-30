# design.md — 歌词统计修正技术设计

## 1. 读音修复：JMdict 原型读音解析（`packages/search`）

### 1.1 数据事实（已实测）

- `lyric_tokens` 中「知る」家族：知ら(335) > 知っ(183) > 知り(114) > 知る(63)。众数读音取到的是活用形 `しら`——bug 根因。
- `data/jmdict-eng-3.6.2.db`：`jmdict` 表 215,611 行，列 `ent_seq, source_index, kanji, kana, gloss, json_text`；`kanji`/`kana` 为 `" | "` 分隔多值单元格（`知る | 識る`、`きっと | キッと`）。
- 性能实测（top-200 词）：等值查询 `kanji=? OR kana=?` 反而 ~3.3s（OR 不走索引且多值单元格大量漏配）；**单次全表 `SELECT kanji, kana` 迭代 ~1s 即可 100% 命中**。

### 1.2 方案：进程内懒加载读音索引

`SqliteSearchService` 新增私有读音索引，首次 `wordStats()` 调用时一次性构建，进程生命周期内复用：

```
private readingsIndex: Map<string, string> | null | undefined
// undefined=未构建; null=构建失败/词典缺失(失败开放); Map=就绪
// key: kanji/kana 单元格拆分后的单个词形; value: 候选读音(命中行 kana 拆分去重后 ' | ' 拼接)
```

- 构建：只读打开 `jmdictDbPath`，`SELECT kanji, kana FROM jmdict` 用 `.iterate()` 流式遍历；每个单元格按 `' | '` 拆分，每个词形 key 追加该行全部 kana 拆分值为候选（去重）。任何异常 → `null`（读音保持众数，功能降级不报错）。
- 词表静态（随安装包附带），无需失效策略。内存预估：数十万 key，约 30–60MB；实现后实测，若超 ~150MB 退化为每次请求全扫（仍 ~1s，缓存签名下可接受）。

### 1.3 选择规则（`wordStats()` 归并后应用）

对每个聚合条目（`word`, 众数 `reading`）：

1. 索引未就绪或无该词候选 → 保留众数读音。
2. 候选包含众数读音 → 保留众数（保护「君」くん/きみ 类多读音词的语境众数）。
3. 否则 → 取第一个候选（JMdict 行序）。

罗马音不改链路：桌面端 handler 继续对（修正后的）`reading` 调 `toRomajiFromKana`。词性不动。

### 1.4 契约不变

- `WordStatEntry / WordStatsResult` 形状不变；修正只改 `reading` 值。
- `handleWordStatsRequest`、IPC、`WordStatsApiEntry`、`/api/word-stats` 参数均不变。
- 无 schema 变更，无 `rebuild`。

## 2. 前端：列调整 + 词典弹窗 + 搜词列

### 2.1 列序（WordStatsView / WordStatRow）

```
# / 单词 / 平假名 / 罗马音 / 词性 / 次数 / 占比 / 搜词
```

- 表头「读音」→「平假名」；「罗马音」列移到「词性」前；末列新增「搜词」。

### 2.2 词典弹窗（复用，不新写组件）

状态放 `useWordStats`（与统计功能同源，避免 App.vue 再膨胀）：

```
新增: detailToken: Ref<TokenDetail|null>, wordDetail: Ref<WordDetailResponse|null>,
      isLoadingWordDetail, isWordDetailVisible, wordDetailPosition: Ref<{x,y}>
openWordDetail(stat: WordStat, event: MouseEvent):
  - 定位: 行元素 rect.left / rect.bottom + 8（同 useTokenization.openWordPopup）
  - detailToken = { surface: stat.word, base: stat.word, reading, pos, romaji }
  - isWordDetailVisible = true; fetch http://localhost:3001/api/word-detail?term=<word>
  - fetch 直连 HTTP（与 useTokenization.fetchWordDetail 一致，desktop/browser 双模式可用）
closeWordDetail(): 复位全部状态
```

- `WordStatsView` 模板内渲染现有 `WordDetailPopup`（Teleport 到 body，自带 Esc/遮罩/✕ 关闭与视口钳制）；新增 props（detailToken/wordDetail/isLoadingWordDetail/isWordDetailVisible/wordDetailPosition）与 emits（`open-detail` / `close-detail`），`App.vue` 接线 useWordStats 方法。

### 2.3 行交互拆分（WordStatRow）

- `<tr @click="$emit('detail', stat, $event)">`：打开词典弹窗。
- 末列 `<button @click.stop="$emit('select', stat.word)">`：`lucide-vue-next` 的 `Search` 图标，`title`/`aria-label` = 搜词；沿用既有 `select` → App.vue `onSelectStatWord`（runSearchFromHistory + navigateTo('search')）链路，**不改**。
- 样式：图标按钮沿用 `--ok-control-bg / hover` 圆角小按钮惯例。

## 3. 测试策略

- `packages/search/tests/word-stats.test.ts` 追加：临时 jmdict fixture（多值单元格）验证 ① 活用形词解析为原型读音（知る→しる）② 众数在候选中保留（君类）③ 无匹配保留（てる 类）④ kana 专条（する）。
- E2E（CDP :9222）：知る/行く/見る 读音与罗马音正确；列序与表头；行点击弹窗出释义并可关闭；搜词图标跳转不触发弹窗；筛选/加载更多/返回状态保留回归。

## 4. 版本与文档

- `change-log/0.12.1.md`（bug 修复 + 小增量 → 修订号）；`apps/desktop/package.json` 0.12.0 → 0.12.1。
- `docs/adr/0013-word-stats-content-words.md` 追加「读音修正」小节（决策：词典候选优先、众数保护规则）。

## 5. 风险与回滚

- 风险：jmdict DB 缺失/损坏 → 索引为 `null`，行为退化为 0.12.0（失败开放）。
- 回滚：纯查询时逻辑 + 前端展示层，`git revert` 完整回滚，无数据迁移。

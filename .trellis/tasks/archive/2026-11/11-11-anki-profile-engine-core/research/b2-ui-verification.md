# B2 设置页与通用 profile 实测记录

日期：2026-11-11
环境：Windows；Anki 桌面版 + AnkiConnect（`http://localhost:8765`）；Electron dev 主进程（API `127.0.0.1:3001`）；CDP 连 renderer（`http://localhost:5173`）。

## 设置页 UI

- 页面：`#/settings` → Anki 制卡区。
- 首次挂载自动刷新经一次重试成功；随后实测状态：
  - profile 下拉显示 `eggrolls JLPT10k v3（内置）`；
  - 默认牌组 `eggrolls-JLPT10k-v3`；
  - 笔记类型 `eggrolls-JLPT10k-v3`；
  - catalog 10 个 model；选中模型 36 字段；
  - `validation.ok=true`，无 warning / unresolved；
  - 字段映射：`单词=VocabKanji`、`单词读音=VocabFurigana`；`例句/例句注音/例句译文/例句音频` 为 4 槽只读（`SentKanji1..4` 等）；
  - 6 个映射 label、2 个单字段 Select、4 个多槽只读组；
  - `document.body.scrollWidth === clientWidth === 1536`（无横向溢出），Anki section 宽 1080；
  - profile trigger 36px 高、13px 字号、主题前景色。
- 初次自动刷新曾出现一次瞬时 `fetch failed`；已加 350ms 后单次重试，并改为设置页挂载时刷新。后续整页重载实测无需手点刷新即识别内置 profile。

## 通用路径（真实模型）

- `handleModelChange('Okashi')`：
  - activeProfile = `自定义：Okashi`；
  - 字段 `Word / Reading / Sentences / Source / Audio`；
  - roles：word=Word、wordReading=Reading、sentence=Sentences、sentenceAudio=Audio；
  - highlight=`{target:'sentence', syntax:'bold', wrap:'b'}`；duplicate=`{policy:'skip'}`；
  - `validation.ok=true`，无 unresolved。
- 切回真实 5mdld 模型：自动恢复 `eggrolls-jlpt10k-v3`，`validation.ok=true`。
- 真实写入（手动 E2E，临时牌组）：
  - 5mdld：`SentFurigana1=麻婆[まーぼー]<b>茄子[なす]</b>`；追加 `SentFurigana2=お<b>茄子[なす]</b>を食べた[たべた]`。
  - Okashi 单槽：`Word=茄子`、`Reading=なす`、`Sentences=麻婆<b>茄子</b>`、tags 含 `okashi`/`e2e`。
  - 结束删除笔记与临时牌组。证据：`.trellis/tasks/11-11-anki-5mdld-correctness/research/e2e-report.json`。

## 已知限制

- AnkiConnect 对本地化内置模型（中文「问答题」「填空题」等）的 `modelFieldNames` / `modelTemplates` / `modelFieldsOnTemplates` 返回 UTF-8 解码错误，catalog 字段为空。这是 AnkiConnect/Anki 侧问题；应用不因此修改用户模型字段。

## 门禁

- `pnpm typecheck` 通过。
- `pnpm test` 通过（packages 全绿）。
- `pnpm check:architecture`：8/8 gates，violations=0，exemptions=0。
- `pnpm --filter @okashi/desktop build` 通过。
- `pnpm check:renderer`：425 tests，424 pass，0 fail，1 skip。
- 手动 E2E：`apps/desktop/tests/manual-anki-e2e.mjs` 通过（5mdld + Okashi，清理成功）。

# Phase 1 设计方案：全仓文案治理、精简与术语归一化

## 1. Walküre 启动随机语录设计

- 新增轻量模块 `apps/desktop/src/renderer/utils/brandSlogan.ts`：
  - 定义 5 位 Walküre 角色常量数组 `WALKURE_SLOGANS`（`character`、`slogan`、`color`）：
    - 美雲・ギンヌメール / `歌は神秘。` / `#9B51E0`
    - フレイア・ヴィオン / `歌は元気！` / `#FF3366`
    - カナメ・バッカニア / `歌は命。` / `#F5A623`
    - マキナ・中島 / `歌は希望。` / `#FF6584`
    - レイナ・プラウラー / `歌は愛。` / `#2ED573`
  - 导出纯函数 `pickRandomBrandSlogan(random = Math.random)` 与模块级单次初始化常量 `STARTUP_BRAND_SLOGAN`（每次启动应用抽取一次，会话内稳定）。
- `App.vue` 挂载或初始化阶段通过 `STARTUP_BRAND_SLOGAN` 更新 `document.title = \`SakuraUta - \${STARTUP_BRAND_SLOGAN.slogan}\``（替换 `index.html` 静态英文 `<html lang="en">` 为 `zh-CN`，`<title>` 仅作首帧兜底 `SakuraUta`）。
- `SidebarNav.vue` 接收或直接读取 `STARTUP_BRAND_SLOGAN`，在品牌标题 `SakuraUta` 下方渲染 `<p :style="{ color: brandSlogan.color }" :title="brandSlogan.character">{{ brandSlogan.slogan }}</p>`（保留溢出裁切与折叠过渡类名）。

## 2. 单一事实源与重复映射收口

1. **导航标题收口（消除两份拷贝）**
   - `router.ts` 保留 `SIDEBAR_ITEMS`（其中 `tokenize` 标签改为 `'分词调试'`），`useAppNavigation.ts` 删除重复的 `PAGE_TITLES` 字典，直接由 `SIDEBAR_ITEMS` 派生 `pageTitle`。
2. **词性（POS）标签共享表**
   - 在 `utils/tokenDisplay.ts` 维护单一规范词性名称映射（并统一「感叹词」与「叹词」→「叹词」，「处所」与「地点」→「地点」等分叉），`utils/grammarPanel.ts` 复用基础词性表，仅保留语法角色/语体特有标签。
3. **时长与文件大小格式化收口**
   - 保留 `utils/playbackQueue.ts` 的 `formatQueueDuration`（`--:--`）与 `utils/playbackTime.ts` 的 `formatTime`（`0:00`），移除 `SongListPanel.vue` 内联重复实现。
   - 文件大小统一使用 1024 进制 + 带空格单位（如 `12.3 MB`），消除 `SongListPanel.vue` 与 `TokenizerDictionaryPanel.vue` 分叉。
4. **平台名称与网易云账号状态收口**
   - `utils/remotePlaylistDisplay.ts` 与 `composables/useImport.ts` 收敛为同一份平台显示表（`网易云 / QQ音乐 / 酷我 / 酷狗`），并提取共享的网易云会员等级判断函数（统一 `黑胶 VIP` / `黑胶 SVIP` 带空格格式与等级阈值）及一致的账号状态措辞（`网易云账号 / 连接账号 / 账号歌单 / 我喜欢的音乐`）。

## 3. 错误前缀去重与 `apiClient` 清理

- **消除双前缀**：`useDictionaries.ts`、`useSettings.ts`、`useSearchHitContext.ts`、`usePlaybackOrchestrator.ts` 中，当捕获到 `ApiError` 或内层错误消息本身已包含同义失败描述时，直接展示 `apiErrorMessage(err, fallback)`，不再外包 `` `导入失败: ${apiErrorMessage(err, '导入失败')}` ``。
- **`apiClient.ts` 清理**：
  - 删除零调用的 `remotePlaylists`、`remotePlaylistDetail`、`remotePlaylistSync` 三个具名方法。
  - 将 `apiGet` / `apiPost` / `apiDelete` / `request` 的 `label` 参数设为可选（或内部 debug tag）；当调用方完全吞错或自持 fallback 时不再要求传入面向用户的中文前缀。
- **死代码清理**：
  - 删除 `importRows.ts` 中未被读取的 `SOURCE_FAILURE_ROWS[].hint` 字段；删除零使用的 `remoteAudioLabel`（如仅测试引用则同步调整测试）；移除 `useTokenization.ts` 不可达的 `catch` 分支。

## 4. 文案规范与术语统一规则

- **格式标点**：进行态省略号统一中文 `…`；字段分隔统一中文冒号 `：`；空值占位统一 `—`；时间偏移与步进统一使用 `秒`；列表/弹窗短空态统一无句号，完整提示句统一句末标点。
- **内部术语替换**：
  - 彻底清除界面文案中的 `schema 回填`、`相对基名`、`相对电平`、`全路的共同基准`、`索引行`、`既有索引口径`、`normalized_form`、`UD Chinese GSD`、`Basic Auth WebDAV`、`MediaError`、`pnpm fetch:dicts`、`sha256 供回填`、`扫描根 / 根目录`。
- **核心领域术语对齐**：
  - `词典形`、`译文`、`分词调试`、`当前媒体`、`试听这句`（替换 `播放此句`/`跟读试听`）、`读音`（替换 `拼音注音`/`罗马字` 混用）、`点击偏移`（替换 `点击时间偏移`）、`设置 → 词典`（替换 `设置 → 分词词典`）。
  - 底栏上一条/下一条按钮依据队列模式动态取 `上一句 / 下一句`（`hits`）或 `上一首 / 下一首`（`tracks`）。
- **保持原样内容**：`TokenizerView.vue` 与 `useTokenizer.ts` 的特制日语梗样例文案不动。

## 5. 测试同步策略

- 先跑一遍受影响范围定位需要同步断言的测试（预计包括 `app-navigation-labels.test.mjs`、`settings-library-sections.test.mjs`、`playback-queue-modes.test.mjs`、`tokenizer-dictionary-*.test.mjs`、`lyrics-panel-states.test.mjs` 等）。
- 仅更新因本次文案修正/术语统一/死代码清理而变化的正文断言，不删除任何行为断言。

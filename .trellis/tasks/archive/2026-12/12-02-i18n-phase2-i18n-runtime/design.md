# Phase 2 设计方案：i18n 基础设施、后端结构化错误码与英文化

> 架构依据：[ADR-0083](../../../docs/adr/0083-i18n-architecture-and-copy-contract.md) 与 [CONTEXT.md](../../../CONTEXT.md)。

## 1. 前端 `vue-i18n` 架构（`apps/desktop/src/renderer/i18n/`）

- 依赖：在 `apps/desktop` 安装 `vue-i18n`（仅 Composition API 模式 `legacy: false`，`fallbackLocale: 'zh-CN'`）。
- 目录结构：
  - `apps/desktop/src/renderer/i18n/index.ts`：创建 i18n 实例、暴露 `useI18n` 封装、`setLocale`（同步更新 `i18n.global.locale.value` 与 `document.documentElement.lang`）。
  - `apps/desktop/src/renderer/i18n/locales/zh-CN.ts` 与 `en.ts`：按领域分节组织（`common`、`nav`、`settings`、`library`、`search`、`player`、`lyrics`、`grammar`、`wordStats`、`tokenizer`、`dictionary`、`anki`、`tts`、`playlists`、`webdav`、`pos`、`errors`、`backend`），保持两份文件结构与 key 严格镜像。
- 复用 Phase 1 收口后的单源映射（导航、平台、语种、四语学习面词性短标签 `pos.*`）。

## 2. Locale 持久化与主进程同步（零新增 IPC）

- 在 `apps/desktop/src/shared/types/` 定义 `UiLocale = 'zh-CN' | 'en'` 及归一化函数（`zh*` → `'zh-CN'`，其他 → `'en'`）。
- `data/settings.json` 增加可选字段（如 `locale?: UiLocale`）：
  - 主进程 `workspaceConfig.ts` 读取与写入；缺省时由 `main/index.ts` 通过 `app.getLocale()` 解析并落盘初始值，确保冷启动即确定。
  - `GET /api/settings` 随配置返回 `locale`；新增或复用设置更新端点（如 `POST /api/settings/ui`）接收 `{ locale }`，落盘后立即调用 `createMenu(locale)` 刷新 macOS 原生菜单并更新主进程内存当前 `locale`。
- 主进程原生壳词典 `apps/desktop/src/main/i18n.ts`：
  - 只维护 macOS 菜单项（退出/编辑/撤销/重做/剪切/复制/粘贴）与 2 个对话框（`pick-library-directory`、`pick-yomitan-zip-file` 标题与文件过滤名），`packages/*` 零接入。
- `App.vue` 首屏挂载读取后端返回的 `locale` 并切换 `vue-i18n`；设置页「通用 → 界面与搜索」切换时乐观更新前端 `locale` 并 POST 同步主进程。

## 3. HTTP 结构化错误与后端展示字段契约

1. **统一错误响应形状**
   - 后端非 2xx JSON 扩展为 `{ error: string, code?: string, params?: Record<string, string | number> }`。
   - `apiClient.ts` 的 `ApiError` 新增 `readonly code: string | null` 与 `readonly params: Record<string, string | number> | null`；新增辅助 `formatApiError(error, fallbackKey)`：若存在 `code` 且在 `errors.<code>` 存在翻译则用 `t('errors.' + code, params)`，否则安全回退 `detail` 或 `t(fallbackKey)`。
2. **需要结构化的后端展示字段**
   - 分词词典描述：`dict-catalog.ts` 保留英文或稳定 id，`TokenizerDictionaryPanel.vue` 按 `dictionary.catalog.<id>.description` 翻译；
   - 重建进度：`libraryIndexer.ts` / `indexer` 下发阶段枚举（`preparing` / `reprojecting` / `backfilling` / `enriching` / `done` / `cancelled`）+ 计数，由 `RebuildBanner.vue` 本地化；
   - LRC 元信息标签与在线来源路径：`fileResolver.ts` / `remoteLibraryService.ts` 传结构化 tag key 与 provider id；
   - Anki 制卡结果、profile 告警与路径校验：主进程附加 `code + params`；
   - TTS 声音分组：`ttsService.ts` 传结构化 language/locale 标识。
3. **粗粒度上游错误码收口**
   - `youtubePlaybackService.ts`、`youtubeSandbox.ts`、`youtube/botguard.ts`、`packages/music-import/src/providers/*`、`packages/indexer/src/webdav/client.ts` 的底层协议异常不再向 UI 直吐内部报错串，收口为约 20–30 个用户可理解错误码（如 `youtube_login_required`、`youtube_unplayable`、`youtube_stream_failed`、`remote_source_unavailable`、`remote_login_required`、`webdav_auth_failed`、`webdav_timeout`、`webdav_unreachable` 等），原始堆栈与协议详情写 `console.warn` / 日志。

## 4. 静态测试迁移与语言包一致性门禁

- **39 个源码扫描测试迁移**：将正则匹配源码硬编码中文的测试分批改造为：
  - 校验对应 Vue/TS 模块引用了预期的 i18n key 或共享导出符号；
  - 对涉及真实文案渲染的逻辑，改为引用 `zh-CN` / `en` 消息字典或纯结构断言。
- **新增门禁测试 `apps/desktop/tests/i18n-locales-parity.test.mjs`**：
  - 递归收集 `zh-CN` 与 `en` 全部叶子 key，断言集合完全相等（无漏翻、无孤儿 key）；
  - 提取每条消息里的 `{param}` 占位符集合，断言同一 key 在 `zh-CN` 与 `en` 的占位符完全一致；
  - 校验 Walküre 5 条语录未混入翻译表，保持原样导出。

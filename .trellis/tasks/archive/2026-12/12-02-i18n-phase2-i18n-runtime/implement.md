# Phase 2 实施清单：i18n 基础设施、后端结构化错误码与英文化

> **前置门禁**：必须确认 `12-02-i18n-phase1-copy-cleanup` 已完成并验收后再运行 `task.py start` 激活本任务。

## 执行批次

### Batch A — `vue-i18n` 基础设施、配置持久化与原生壳同步
1. 在 `apps/desktop` 安装 `vue-i18n`（仅 Composition API 模式）。
2. 在 `shared/types/` 与 `main/services/workspaceConfig.ts` 实现 `locale`（`'zh-CN' | 'en'`）读写与首次启动 OS 语言一次性初始化；扩展 `GET /api/settings` 与更新接口同步主进程。
3. 新增 `main/i18n.ts` 极小原生壳词典，改造 `mainWindow.ts` (`createMenu(locale)`) 与 `main/index.ts` 两个系统对话框。
4. 创建 `renderer/i18n/` 骨架及 `SettingsGeneralSection.vue` 顶部的「界面语言 / Language」（仅 `简体中文` / `English`）热切换控件。

### Batch B — 后端结构化 `{ code, params }` 契约与展示字段改造
1. 扩展 `apiClient.ts` 的 `ApiError` 支持 `code` 与 `params`，提供统一本地化错误渲染 helper。
2. 改造 HTTP handlers 与服务透传 `code + params`：曲库路径校验、分词词典目录与忙碌守卫、重建进度阶段、LRC 标签与在线来源、Anki 结果与 profile 校验、歌词时间轴、语法校验、词频与 TTS。
3. 将 YouTube / 外部音乐平台 / WebDAV 底层异常收口为约 20–30 个粗粒度用户错误码，原始细节留后端日志。

### Batch C — 渲染层全量抽 key、`en` 翻译与四语学习面 POS 本地化
1. 按模块逐块提取渲染层与 composables/utils 文案至 `zh-CN.ts` 与 `en.ts`（覆盖导航、设置、曲库、文件夹、歌单、搜索、播放控制、歌词/字幕、语法解析、词频、分词调试、Anki、TTS、WebDAV、错误提示）。
2. 迁移 `tokenDisplay.ts` 与 `grammarPanel.ts` 的四语学习面词性短标签至 `pos.*` key（调试页与 tooltip 保留引擎原始标签）。
3. 核验 Walküre 启动随机语录与分词调试特制日语梗样例在 `en` 模式下保持原文不变。

### Batch D — 静态测试迁移、语言包门禁与全仓验收
1. 迁移 39 个 `readFile` 源码扫描测试为 i18n key / 结构契约测试。
2. 新增 `apps/desktop/tests/i18n-locales-parity.test.mjs` 校验 `zh-CN` / `en` key 与占位符 100% 一致。
3. 运行全仓门禁与打包产物验证（含切换中英文实机/CDP 冒烟确认排版无溢出）。

## 验证命令

```bash
pnpm --filter @okashi/desktop test
pnpm check
pnpm test
pnpm --filter @okashi/desktop build
```

## 回滚点

- Batch A/B 完成后后端向后兼容保留 `error` 文本回退，渲染层未替换模块仍可正常运行；Batch C 按路由/域分批抽 key，每批跑 `typecheck` 与相关桌面单测后再推进下一批。

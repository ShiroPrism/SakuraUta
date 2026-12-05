# 实施计划

## 启动前

1. 读取本目录 prd/design/implement 及两份 JSONL 的全部 spec；阅读根和 desktop AGENTS、.trellis/workflow.md、ADR-0038/0083/0084 与 project-verify skill。确认工作区干净程度，不覆盖用户已有修改，确认 i18n Phase 2、SUTA V4 基线及当前实际接口。
2. 从仓库根运行 python ./.trellis/scripts/task.py validate .trellis/tasks/12-06-traditional-chinese-support，然后在用户要求执行时运行 python ./.trellis/scripts/task.py start .trellis/tasks/12-06-traditional-chinese-support。按当前 Trellis workflow 进入实现；不要调用已移除的 init-context。当前规划提交未执行本地脚本。

## Batch A — i18n 与持久化

- [ ] 扩展 shared/types/locale.ts、OS 语言映射与类型守卫；检索全仓 locale 二元分支。
- [ ] 完成 zh-TW 静态语言包、i18n 注册与原生壳词典；补齐错误 key、文案及插值；保护特殊日语原文。
- [ ] 扩展 SettingsJson、UiSettingsPatch、workspaceConfig、settingsHandlers、apiServer 与启动/菜单同步；验证独立 patch、旧配置、非法输入、并发保存。
- [ ] 扩展 useSettings 与根组合层、SettingsView、SettingsGeneralSection；使用已有 Select 和 Switch，条件显示、即时切换、保存回滚；测试快速切换和重启恢复。
- [ ] 更新 settings-ui-locale.test.mjs、i18n-locales-parity.test.mjs、受影响设置 handler/组件测试与静态断言。

## Batch B — 转换能力与 LRC

- [ ] 核实并添加 opencc-js 到 desktop 依赖，锁文件由 pnpm 生成；统一转换入口、缓存策略、纯函数测试。
- [ ] 追踪 SongLine/DisplayLyricLine 与来源、语种元数据及所有显示消费者，确定可靠译文语言判据、未知内容的回退策略。
- [ ] 只派生外置 LRC 中文译文显示，确保原始投影/文件、索引、编辑、搜索、Anki 和字幕保持原语义。
- [ ] 用临时夹具覆盖中文、繁中、英语、纯汉字日语、混合内容、同时间戳多轨/第三行及开关切换；验证不重载索引、不丢播放状态。

## Batch C — SUTA V4

- [ ] 实现 learnerLanguage 门禁、字段白名单、引用/原文片段保护；根据实际 grammarPanel presentation 路径处理 override、repetition、拼接 meaning、labels 和 alternatives。
- [ ] 保持 hydrated 原始对象不变，不修改 Schema/Skill/磁盘资源；接入响应式展示投影。
- [ ] 使用 tests/fixtures/lyrics-grammar/ja-cross-line/sidecar.json 与重复、unicode 等适用夹具，覆盖 zh-CN/zh-TW/en、开关关闭、日语纯汉字引用、无标记歧义、原始对象深比较、hash/偏移不变、播放同步。

## Batch D — 核验、文档与收尾

- [ ] 更新 ADR-0083、相关 spec 与 change-log；按照仓库版本规则执行必要版本调整，不修改无关功能。
- [ ] 每批跑受影响桌面测试、typecheck、架构门禁；收尾跑全仓检查及构建。命令以本地 package.json/验证 skill 为准：

```bash
pnpm --filter @okashi/desktop test
pnpm --filter @okashi/desktop typecheck
pnpm check:architecture
pnpm check
pnpm test
pnpm --filter @okashi/desktop build
```

- [ ] 按 project-verify 对 UI、原生壳、歌词/播放做 Electron 实机/CDP 验证：三语下拉、开关仅繁中显示、保存/重启/快速切换、当前 LRC/SUTA 热更新、原文/时间轴不受影响、打包后离线转换。main 变更后重启 dev 应用；只使用临时夹具，禁止修改真实音乐目录。无法执行的检查记录原因，不得宣称通过。
- [ ] 自查 git diff、无无关改动、无密钥/真实媒体文件，按 Trellis Phase 3 进行 spec 更新、验证、提交及归档；保留用户未提交文件。

## 回滚点

A 单独验证三语及持久化；B/C 在开关关闭时均返回原内容，失败可移除展示接线和依赖，不需要资源迁移/数据库回滚。禁止为回滚重置用户本地分支。任务归档只在验收后执行。

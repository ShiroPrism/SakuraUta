# Implement — TTS 引擎扩展：在线合成与 VOICEVOX 连接化

## 执行顺序

1. 审阅父任务与两个子任务的 `prd.md` / `design.md` / `implement.md`。
2. 启动子任务 A（`11-11-voicevox-connect-only`），完成 VOICEVOX 连接化与删除面。
3. A 质量检查通过后，再启动子任务 B（`11-11-multi-engine-edge-tts`），完成多引擎与 edge-tts。
4. 最后做父任务集成验收、ADR/术语/change-log 收口；父任务本身不直接改业务代码。

## 审查门

- Gate 1：A 的计划被用户确认，`task.py start` 后进入实现。
- Gate 2：A 的删除面 grep 干净、VOICEVOX 实机通过、类型/测试/架构门禁全绿。
- Gate 3：B 的计划被用户确认，`task.py start` 后进入实现。
- Gate 4：B 的 edge 实机通过、多引擎切换通过、打包产物通过。
- Gate 5：父任务交叉验收全绿，提交前检查 `git status` 与变更范围。

## 验证命令（两个子任务共用）

```bash
pnpm typecheck
pnpm test
pnpm check:architecture
pnpm --filter @okashi/desktop build
pnpm check:playback-interlude
```

按改动域追加：

```bash
pnpm dev:cli -- tts 食べる --engine voicevox --port 50021
pnpm dev:cli -- tts 食べる --engine edge
```

手动验证：

- VOICEVOX：启动官方客户端（默认或自定义端口），设置页只填端口即可连接；声线下拉出现全部风格；选择非ノーマル风格合成，音色变化；关闭 VOICEVOX 后显示未连接 + 引导。
- edge：全新设置启动，默认 edge；单词/整句朗读返回 MP3 并可播放；断网/403 显示可操作错误；切回 VOICEVOX 后声音选择仍在。
- 插曲：朗读时音乐暂停、读完恢复；词卡/分词两个入口不变。

删除面检查：

```bash
rg -n "vvm|Vvm|VVM|enginePath|OKASHI_TTS_ENGINE_PATH|pick-vvm|models/install|models/import|models/rollback|models/restart-engine|engine/start|spawnedByUs|not_installed" packages apps
```

预期：除历史 ADR/change-log 外无命中；新 ADR-0058 可提及旧术语，但产品代码与 UI 不得出现。

## 提交与文档

- 行为变化写 `change-log/0.68.0.md`；不要改历史 ADR-0037 正文，只在新 ADR 中声明 superseded。
- `CONTEXT.md` 术语一次性更新；不保留退役词条作为「历史别名」。
- 两个子任务分别提交；`tasks/*` 不入库。

## 回滚点

- A 完成后：还原 A 分支即可；无数据迁移。
- B 完成后：移除 edge 适配器与依赖、默认引擎改回 voicevox；VOICEVOX 连接化保留。
- 不在设置文件里写需要人工清理的迁移标记。

# 依赖瘦身、安装包减重与失效脚本清理（Child 1 PRD）

> 所属父任务：`.trellis/tasks/11-27-repo-audit-cleanup`  
> 执行顺序：**第 1 批（前置基线批次，无前置子任务依赖）**  
> 状态：`planning`

## 1. 需求目标

1. 清理冗余/错误归属的依赖声明，校正版本范围漂移，避免后续修改锁定不一致的版本。
2. 将误入 `apps/desktop` 生产 `dependencies` 的 9 个纯 renderer UI 包移入 `devDependencies`，消除 ~39.59 MB 的 `app.asar` 打包冗余。
3. 用单点 `execFile('ffmpeg', ...)` 封装（`ffmpegSlicer.ts`）替代上游已停更的 `fluent-ffmpeg` + `@types/fluent-ffmpeg`（再省 ~11.74 MB），同时在 `no-child-process` 架构门禁显式登记白名单并附自检夹具。
4. 彻底退场已损坏且非产品目标的浏览器联调模式（`dev:desktop:browser*`、`dev:browser`/`dev:vite`、`vite.config.ts`、`concurrently`）。
5. 修复损坏脚本（`bench:tokenize`、`ensure-electron.mjs`、`check-anon-playlist-import.mjs` → `probe:anon-playlist-import`）并清理根目录未跟踪残留 `.tmp-esm-test/`。

## 2. 明确边界与保留项

- **保留 `wanakana` 在 `packages/nlp/package.json`**：仅删除 `apps/desktop/package.json` 的冗余 `wanakana`（Lindera 无法提供 `toRomaji` / `toKana` IME / 长音转写）。
- **保留 `packages/music-import` 多平台匿名客户端与 `route-to-netease`**：`scripts/check-anon-playlist-import.mjs` 仅改用动态 ESM `import()` 并重命名为 `probe:anon-playlist-import`（`scripts/probe-anon-playlist-import.mjs`），不删除底层能力。
- **不改业务死代码与文档口径**：属于 Child 2 与 Child 4 的职责，本批仅动依赖、打包构建配置、脚本、`ffmpegSlicer` 及配套门禁/测试。

## 3. 验收标准

1. `apps/desktop/package.json` 中 `dependencies` 不再包含 `wanakana`、`node-edge-tts`、`fluent-ffmpeg` 及 9 个纯 renderer UI 包；`devDependencies` 不再包含 `@types/fluent-ffmpeg`；`vue` 下限 `^3.5.0`、`vite` 下限 `^5.2.0`。
2. `packages/tts/package.json` 精准锁定 `"node-edge-tts": "1.2.12"`；`packages/dictionary/package.json` 移除 `@okashi/core`；根 `package.json` 移除 `concurrently` 与 `dev:desktop:browser*`。
3. `apps/desktop/vite.config.ts` 与 `.tmp-esm-test/` 已删除，`eslint.config.mjs` 移除 `.tmp-esm-test/**` ignore。
4. `ankiService.ts` 经 `ffmpegSlicer.ts` 调用系统 `ffmpeg` 完成音频切片，参数行为、错误提示（`ffmpeg 未找到...`）与原 `fluent-ffmpeg` 等价，且有单测覆盖。
5. `pnpm check:architecture` 通过（含 `no-child-process` 对 `ffmpegSlicer.ts` 白名单的夹具自检）。
6. `pnpm install`、`pnpm build`、`pnpm check`、`pnpm --filter @okashi/dictionary test`、`pnpm --filter @okashi/tts test`、`pnpm --filter @okashi/desktop test:renderer` 全绿；`pnpm package:desktop`（或 `.deploy-app` + `app.asar` 体积检查）确认打包产物体积大幅下降且 `pnpm check:packaged-desktop` 通过。

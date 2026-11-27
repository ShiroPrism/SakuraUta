# 依赖瘦身、安装包减重与失效脚本清理（Child 1 Design）

## 1. 依赖清单与 `package.json` 调整设计

### 1.1 `apps/desktop/package.json`
- 从 `dependencies` 删除：
  - `"wanakana": "^5.3.1"`（桌面端 0 import；NLP 统一走 `@okashi/nlp`）
  - `"node-edge-tts": "1.2.12"`（桌面端 0 直接 import；走 `@okashi/tts`，且 `package-win.mjs` 已从 `@okashi/tts` 解析补丁目标）
  - `"fluent-ffmpeg": "^2.1.3"`（被 `ffmpegSlicer.ts` 替换）
- 从 `dependencies` 移入 `devDependencies`（纯 renderer 构建期消费，`out/renderer/` 已全量打包）：
  - `@lucide/vue`、`@vueuse/core`、`class-variance-authority`、`clsx`、`reka-ui`、`tailwind-merge`、`tw-animate-css`、`vue`（顺手升下限 `"^3.5.0"` 以匹配 `@vueuse/core@14.4.0` 与 `vue-router@4` peer）、`vue-router`。
- 从 `devDependencies` 删除：
  - `"@types/fluent-ffmpeg": "^2.1.28"`
- `devDependencies` 版本对齐：
  - `"vite": "^5.2.0"`（匹配 `@tailwindcss/vite@4.2.1` peer）。
  - `typescript` / `tsx`：保留或清理前须核验 `test:renderer`（当前写法 `node ./node_modules/tsx/dist/cli.mjs` 依赖 `apps/desktop/node_modules/tsx`；若保留 `tsx` 声明则确保不破坏打包前测试，若改 `tsx` 命令则可评估与根共用）。稳妥起见可保留 `tsx` 至 Child 3 统一调整测试脚本，或本批仅去重无副作用项。
- `scripts` 删除 `"dev:browser"` 与 `"dev:vite"`。

### 1.2 其它包与根 `package.json`
- `packages/tts/package.json`：`node-edge-tts` 从 `"^1.2.12"` 改为精确 `"1.2.12"`，匹配根 `pnpm.patchedDependencies["node-edge-tts@1.2.12"]` 与 `package-win.mjs` 补丁路径。
- `packages/dictionary/package.json`：删除无用的 `"@okashi/core": "workspace:*"`。
- 根 `package.json`：
  - 删除 `"dev:desktop:browser"`、`"dev:desktop:browser:clean"`、`"concurrently": "^8.2.2"`；
  - 将 `"check:anon-playlist-import"` 改名为 `"probe:anon-playlist-import": "node scripts/probe-anon-playlist-import.mjs"`（体现其真实网络探测性质，与 `tests/check-*.mjs` 离线门禁区分）。

## 2. `ffmpegSlicer.ts` 设计（替代 `fluent-ffmpeg`）

### 2.1 接口与边界
新建 `apps/desktop/src/main/services/ffmpegSlicer.ts`，只暴露单一异步函数：
```ts
export interface SliceAudioParams {
  inputPath: string;
  outputPath: string;
  startSec: number;
  durationSec: number;
  volumeGain?: number;
}
export async function runFfmpegAudioSlice(params: SliceAudioParams): Promise<void>
```
- 使用 `node:child_process` 的 `execFile('ffmpeg', args, { windowsHide: true })`（不经过 shell，避免路径空格与特殊字符注入）。
- 参数构造（已通过 `fluent-ffmpeg._getArguments()` 实测确认精确顺序，并在单测中锁定）：
  - `['-ss', String(startSec), '-i', inputPath, '-y', '-acodec', 'libmp3lame', '-b:a', '192k', ...(gainFilter ? ['-filter:a', `volume=${gain}`] : []), '-t', String(durationSec), outputPath]`（`-ss` 位于 `-i` 前做快速输入定位，行为与原 `fluent-ffmpeg` 一致）。
- 错误映射：
  - 若 `error.code === 'ENOENT'` 或错误消息显示未安装 `ffmpeg`，统一抛出 `new Error('ffmpeg 未找到，请先安装 ffmpeg 并确保其已添加到系统 PATH')`；
  - 其余错误保留 stderr 末尾关键诊断信息并抛出 `new Error(\`音频切片失败: ...\`)`。
- `apps/desktop/src/main/services/ankiService.ts`：`sliceAudio` 保留文件可访问校验、目录创建、`duration > 0` 校验，切片执行委派给 `runFfmpegAudioSlice`。

### 2.2 架构门禁联动（`tests/check-architecture.mjs`）
- 在 `GATES` 的 `no-child-process` 规则中，将 `'apps/desktop/src/main/services/ffmpegSlicer.ts'` 加入 `allowlist`（与 `single-db-entry` 放行 `indexDb.ts` 完全同构）。
- 补充夹具单测：证明 `ffmpegSlicer.ts` 被放行而 `main` 内任意其它文件调用 `execFile(` 或引入 `child_process` 仍会拦截失败。

## 3. 脚本与工作区清理

1. **删除 `apps/desktop/vite.config.ts`**：唯一消费者为已退场的 `dev:browser`/`dev:vite`；`electron.vite.config.ts` 继续作为桌面端三段唯一构建入口（顺便清理 `electron.vite.config.ts:20` 的过时注释）。
2. **删除根目录 `.tmp-esm-test/`**（未跟踪残留目录）并移除 `eslint.config.mjs:24` 的 `'.tmp-esm-test/**'` 忽略项。
3. **修复 `scripts/bench-tokenize.mjs`**：移除已删除 `sudachi` 的 `benchSudachi()` 默认路径及 `--lindera-only` 分支，保留 Lindera 基准（含 `--limit N` 用法）。
4. **修复 `scripts/ensure-electron.mjs`**：将 `import { createRequire }` 与 `const require = createRequire(import.meta.url)` 移至文件顶部模块导入区，并统一改用顶部已导入的 `readdirSync`（无需在 `findElectronPkg()` 内部 `require('node:fs')`）。
5. **迁移 `scripts/check-anon-playlist-import.mjs` → `scripts/probe-anon-playlist-import.mjs`**：使用 `git mv`，将 `createRequire` 加载改为 `await import('../packages/music-import/dist/index.js')`（兼容 Node 20.17+ ESM 加载），同步更新顶部用法注释。

## 4. 风险与回滚点

- **打包验证风险**：将 9 个 UI 包移入 `devDependencies` 后，若 main/preload 意外存在对其中某个包的隐式依赖，打包态会运行时报错。已审计 main/preload 对 9 包 0 import，仍需通过 `pnpm --filter @okashi/desktop build` 与 `pnpm package:desktop` + `pnpm check:packaged-desktop` 实测闭环。
- **回滚点**：所有依赖与配置改动均集中在 `package.json`、`pnpm-lock.yaml` 与 `ffmpegSlicer.ts`，若打包验证失败可按单文件回退。

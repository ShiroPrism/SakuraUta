import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { FIRST_LAUNCH_PREVIEW_API_PORT, FIRST_LAUNCH_PREVIEW_RENDERER_PORT } from './src/shared/firstLaunchPreview.js';

const firstLaunchPreview =
  process.env.NODE_ENV_ELECTRON_VITE === 'development' && process.env.OKASHI_DEV_FIRST_LAUNCH === '1';

/** linked workspace 的 dist 不在 pnpm lockfile 里，显式纳入 Vite 的依赖缓存键。 */
function coreBuildHash(): string {
  const source = readFileSync(path.resolve(__dirname, '../../packages/core/dist/index.js'));
  return createHash('sha256').update(source).digest('hex').slice(0, 12);
}

/**
 * electron-vite 统一配置（ADR-0006）：main / preload / renderer 三段由此编排。
 * - main 单一入口：index.ts（Electron 主进程），原 :3001 HTTP backend 已合并进主进程内运行，
 *   不再作为独立子进程（main-dev.ts）拉起；
 * - 所有 dependencies（含 better-sqlite3、@okashi/* 等）对 main/preload 保持 external；
 *   better-sqlite3 13.x 为 N-API prebuilt 二进制，Node/Electron 通用，无需 ABI 重建（ADR-0005）。
 */
export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: {
        '@shared': path.resolve(__dirname, './src/shared')
      }
    },
    build: {
      outDir: path.resolve(__dirname, 'out/main'),
      emptyOutDir: true,
      rollupOptions: {
        input: {
          main: path.resolve(__dirname, 'src/main/index.ts'),
          // 词典导入 worker（见 dictionaryImportWorker.ts）：CPU 密集的 SQLite
          // 同步写必须在主进程事件循环之外执行，否则导入期间 UI/IPC 冻结。
          dictionaryImportWorker: path.resolve(__dirname, 'src/main/services/dictionaryImportWorker.ts'),
          // 索引族 worker（ADR-0038 决策 1）：index/rebuild/backfill/enrich 在
          // worker_thread 内直调 @okashi/indexer，取代旧的 pnpm spawn CLI 链路。
          indexWorker: path.resolve(__dirname, 'src/main/workers/indexWorker.ts'),
          // edge TTS 合成 worker（ADR-0059）：主进程 Chromium 下 Edge WebSocket
          // 返回 200 + 空音频；worker_thread 内 Node 网络正常。单次请求，不是 JobRegistry。
          edgeTtsWorker: path.resolve(__dirname, 'src/main/workers/edgeTtsWorker.ts'),
          // 只读词频统计 worker：全库同步 SQLite 聚合不得占用主进程事件循环（ADR-0013 修订）。
          wordStatsWorker: path.resolve(__dirname, 'src/main/workers/wordStatsWorker.ts')
        }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: {
        '@shared': path.resolve(__dirname, './src/shared')
      }
    },
    build: {
      outDir: path.resolve(__dirname, 'out/preload'),
      emptyOutDir: true,
      rollupOptions: {
        input: {
          preload: path.resolve(__dirname, 'src/preload/preload.ts')
        },
        output: {
          // 沙箱 preload 必须是 CJS；package.json 为 type: module，故显式 .cjs 扩展名
          format: 'cjs',
          entryFileNames: '[name].cjs'
        }
      }
    }
  },
  renderer: {
    root: path.resolve(__dirname, 'src/renderer'),
    plugins: [vue(), tailwindcss()],
    define: {
      __OKASHI_PREVIEW_API_PORT__: JSON.stringify(firstLaunchPreview ? FIRST_LAUNCH_PREVIEW_API_PORT : null)
    },
    ...(firstLaunchPreview ? { cacheDir: path.resolve(__dirname, 'node_modules/.vite-first-launch') } : {}),
    // `@okashi/core` 是 workspace linked 包：Vite 默认不预构建 linked 依赖，直接对
    // `packages/core/dist/index.js`（含 `export … from './xxx.js'` 的 re-export 链）做 ESM 分析。
    // 实测该分析会得到**错误的导出集**（只有 default）——消费方全部报
    // "does not provide an export named 'stripMediaPrefix'" → renderer 挂载失败（黑屏）。
    // 强制预构建（esbuild 打包 + 导出分析）可稳定拿到完整导出。
    optimizeDeps: {
      include: ['@okashi/core'],
      // Vite 的依赖缓存键只包含 lockfile / 配置哈希，不包含 linked workspace
      // 的 dist 内容。把 core 构建产物哈希写进 rolldownOptions.transform.define（参与配置哈希），
      // 保证 core 变化时重新预构建并更换 browserHash，避免浏览器继续命中旧模块缓存。
      rolldownOptions: {
        transform: {
          define: {
            __OKASHI_CORE_BUILD_HASH__: JSON.stringify(coreBuildHash())
          }
        }
      }
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
        '@shared': path.resolve(__dirname, './src/shared')
      }
    },
    server: {
      host: '127.0.0.1',
      port: firstLaunchPreview ? FIRST_LAUNCH_PREVIEW_RENDERER_PORT : 5173,
      strictPort: firstLaunchPreview,
      middlewareMode: false
    },
    build: {
      outDir: path.resolve(__dirname, 'out/renderer'),
      emptyOutDir: true,
      target: 'esnext'
    }
  }
});

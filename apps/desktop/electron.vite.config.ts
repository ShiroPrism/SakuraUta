import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

/**
 * electron-vite 统一配置（ADR-0006）：main / preload / renderer 三段由此编排。
 * - main 单一入口：index.ts（Electron 主进程），原 :3001 HTTP backend 已合并进主进程内运行，
 *   不再作为独立子进程（main-dev.ts）拉起；
 * - 所有 dependencies（含 better-sqlite3、@okashi/* 等）对 main/preload 保持 external；
 *   better-sqlite3 13.x 为 N-API prebuilt 二进制，Node/Electron 通用，无需 ABI 重建（ADR-0005）；
 * - renderer 配置同时被 vite.config.ts 复用，供纯浏览器联调模式使用。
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
          indexWorker: path.resolve(__dirname, 'src/main/workers/indexWorker.ts')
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
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
        '@shared': path.resolve(__dirname, './src/shared')
      }
    },
    server: {
      host: '127.0.0.1',
      port: 5173,
      middlewareMode: false
    },
    build: {
      outDir: path.resolve(__dirname, 'out/renderer'),
      emptyOutDir: true,
      target: 'esnext'
    }
  }
});

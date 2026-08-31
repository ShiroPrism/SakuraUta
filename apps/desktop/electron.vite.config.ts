import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

/**
 * electron-vite 统一配置（ADR-0006）：main / preload / renderer 三段由此编排。
 * - main 构建两个入口：main.ts（Electron 主进程）与 main-dev.ts（:3001 HTTP backend，
 *   由主进程以 ELECTRON_RUN_AS_NODE 子进程方式拉起）；
 * - 所有 dependencies（含 better-sqlite3、@okashi/* 等）对 main/preload 保持 external；
 *   better-sqlite3 13.x 为 N-API prebuilt 二进制，Node/Electron 通用，无需 ABI 重建（ADR-0005）；
 * - renderer 配置同时被 vite.config.ts 复用，供纯浏览器联调模式使用。
 */
export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: path.resolve(__dirname, 'out/main'),
      emptyOutDir: true,
      rollupOptions: {
        input: {
          main: path.resolve(__dirname, 'src/main.ts'),
          'main-dev': path.resolve(__dirname, 'src/main-dev.ts')
        }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: path.resolve(__dirname, 'out/preload'),
      emptyOutDir: true,
      rollupOptions: {
        input: {
          preload: path.resolve(__dirname, 'src/preload.ts')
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
        '@': path.resolve(__dirname, './src')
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

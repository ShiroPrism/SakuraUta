import { defineConfig } from 'vite';
import electronViteConfig from './electron.vite.config';

/**
 * 纯浏览器联调模式（dev:browser / dev:desktop:browser）专用入口。
 * renderer 配置的唯一事实来源是 electron.vite.config.ts，本文件仅做复用，
 * 避免两份配置漂移。
 */
export default defineConfig(electronViteConfig.renderer);

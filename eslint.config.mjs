// @ts-check
/**
 * ESLint flat config — ADR-0011 Phase 1 接入。
 * 策略：recommended 起步、不做类型感知检查（保持 monorepo 下速度）、
 * 格式类冲突交给 Prettier（eslint-config-prettier 收尾）。
 */
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import pluginVue from 'eslint-plugin-vue';
import prettierConfig from 'eslint-config-prettier';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/out/**',
      '**/data/**',
      '**/.deploy-app/**',
      '**/release/**',
      '**/coverage/**',
      'assets/kanji-variants/**',
      '.tmp-esm-test/**',
      // 本地 AI / 工具资产（均不入库）：技能脚本与探针不属于产品源码，
      // 不应让 `pnpm lint` 被各平台安装副本的既有报错污染。
      '.agent/**',
      '.agents/**',
      '.codebuddy/**',
      '.codex/**',
      '.impeccable/**',
      '.playwright-mcp/**',
      '.qoder/**',
      '.serena/**',
      '.trae/**',
      '.workbuddy/**',
      // `.github` 的仓库配置仍按需 lint；只排除本地技能安装副本。
      '.github/skills/**'
    ]
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...pluginVue.configs['flat/essential'],
  {
    files: ['**/*.vue'],
    languageOptions: {
      parserOptions: {
        parser: tseslint.parser,
        extraFileExtensions: ['.vue']
      }
    }
  },
  {
    languageOptions: {
      globals: { ...globals.node }
    },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      // App.vue 等单名组件是既有事实，不强制多词命名
      'vue/multi-word-component-names': 'off'
    }
  },
  {
    // TS/Vue 的未定义标识符由 tsc --noEmit 把关（pnpm typecheck），
    // ESLint 不重复执法，避免与类型系统双轨漂移。
    files: ['**/*.ts', '**/*.vue'],
    rules: { 'no-undef': 'off' }
  },
  {
    // .d.ts 声明文件：Vue shim（DefineComponent<{}, {}, any>）等样板允许空对象与 any。
    files: ['**/*.d.ts'],
    rules: {
      '@typescript-eslint/no-empty-object-type': 'off',
      '@typescript-eslint/no-explicit-any': 'off'
    }
  },
  prettierConfig
);

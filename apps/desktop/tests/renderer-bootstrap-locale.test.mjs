import { test } from 'node:test';
import assert from 'node:assert/strict';

test('renderer 首帧按 navigator.language 选择系统归一化界面语言', async () => {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const cases = [
    { osLocale: 'zh-CN', expected: 'zh-CN' },
    { osLocale: 'zh-Hant-HK', expected: 'zh-TW' },
    { osLocale: 'en-US', expected: 'en' },
    { osLocale: 'ja-JP', expected: 'ja' },
    { osLocale: 'fr-FR', expected: 'en' }
  ];

  try {
    for (const { osLocale, expected } of cases) {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: { language: osLocale }
      });
      const { getUiLocale } = await import(`../src/renderer/i18n/index.ts?bootstrap=${osLocale}`);
      assert.equal(getUiLocale(), expected);
    }
  } finally {
    if (originalNavigator) {
      Object.defineProperty(globalThis, 'navigator', originalNavigator);
    } else {
      delete globalThis.navigator;
    }
  }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { appendInitialRouteHash } from '../src/main/windows/initialRoute.ts';

test('initial /settings hash appends to development HTTP URLs', () => {
  assert.equal(appendInitialRouteHash('http://127.0.0.1:5174/', '/settings'), 'http://127.0.0.1:5174/#/settings');
  assert.equal(
    appendInitialRouteHash('http://127.0.0.1:5173/?cache=1', '/settings'),
    'http://127.0.0.1:5173/?cache=1#/settings'
  );
});

test('initial /settings hash appends to packaged file URLs', () => {
  assert.equal(
    appendInitialRouteHash('file:///C:/SakuraUta/resources/app.asar/out/renderer/index.html', '/settings'),
    'file:///C:/SakuraUta/resources/app.asar/out/renderer/index.html#/settings'
  );
});

test('no initial route keeps the entry URL unchanged for normal restarts', () => {
  const entry = 'file:///C:/SakuraUta/resources/app.asar/out/renderer/index.html';
  assert.equal(appendInitialRouteHash(entry, undefined), entry);
  assert.equal(appendInitialRouteHash(entry, null), entry);
  assert.equal(appendInitialRouteHash(entry, ''), entry);
});

test('route without a leading slash is normalized', () => {
  assert.equal(appendInitialRouteHash('http://localhost:5173/', 'settings'), 'http://localhost:5173/#/settings');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const panel = fs.readFileSync(path.join(here, '..', 'src', 'renderer', 'components', 'WebDavSourcesPanel.vue'), 'utf8');
const settings = fs.readFileSync(path.join(here, '..', 'src', 'renderer', 'composables', 'useSettings.ts'), 'utf8');

test('未保存的 WebDAV 草案不会调用按 sourceId 的 preflight', () => {
  const guard = panel.indexOf('persistedSignature !== webDavSourceSignature(source)');
  const preflight = panel.indexOf("'/api/webdav/preflight'", guard);
  assert.ok(guard >= 0, 'checkSource 必须有 persisted signature guard');
  assert.ok(preflight > guard, 'preflight 必须在 draft guard 之后才可能出现');
  assert.match(panel, /status: 'draft'/);
  assert.match(panel, /尚未保存；点击下方「保存并重建」后生效/);
});

test('保存成功后持久化快照更新，已保存来源才会自动检测', () => {
  assert.match(settings, /persistedWebDavSources\.value = cloneWebDavSources\(settingsWebDavSources\.value\)/);
  assert.match(panel, /persistedSources: WebDavSourceView\[\]/);
  assert.match(panel, /statusById\[source\.id\]\?\.status === 'draft'/);
});

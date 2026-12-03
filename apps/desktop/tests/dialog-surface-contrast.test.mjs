import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dialogDir = path.join(here, '..', 'src', 'renderer', 'components', 'ui', 'dialog');
const scrollContent = fs.readFileSync(path.join(dialogDir, 'DialogScrollContent.vue'), 'utf8');
const content = fs.readFileSync(path.join(dialogDir, 'DialogContent.vue'), 'utf8');
const panel = fs.readFileSync(
  path.join(here, '..', 'src', 'renderer', 'components', 'WebDavConnectionsPanel.vue'),
  'utf8'
);
const design = fs.readFileSync(path.join(here, '..', '..', '..', 'DESIGN.md'), 'utf8');

function footerAt(start) {
  const end = panel.indexOf('</DialogFooter>', start);
  return panel.slice(start, end);
}

test('对话内容底使用 surface-1，控件使用 surface-2，避免同色消失', () => {
  for (const source of [scrollContent, content]) {
    assert.match(source, /bg-\[var\(--ok-surface-1\)\]/);
    assert.doesNotMatch(source, /bg-popover/);
  }
  assert.match(design, /The Control-Surface Contrast Rule/);
  assert.match(design, /对话框内容底是 `\{colors\.surface-1\}`/);
});

test('WebDAV 对话框 footer 的返回 / 取消 / 新建使用 secondary，不退回 ghost', () => {
  const mainFooter = footerAt(panel.indexOf('<DialogFooter'));
  assert.match(mainFooter, /variant="secondary"[\s\S]{0,240}webdav\.dialogs\.backToListButton/);
  assert.match(mainFooter, /variant="secondary"[\s\S]{0,240}common\.cancel/);
  assert.match(mainFooter, /variant="secondary"[\s\S]{0,240}webdav\.dialogs\.newConnectionButton/);
  assert.doesNotMatch(mainFooter, /variant="ghost"/);

  const deleteFooter = footerAt(panel.indexOf('<DialogFooter', panel.indexOf('</DialogFooter>')));
  assert.match(deleteFooter, /variant="secondary"[\s\S]{0,120}common\.cancel/);
  assert.doesNotMatch(deleteFooter, /variant="ghost"/);
});

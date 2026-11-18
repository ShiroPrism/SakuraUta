import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  emitLibraryUpdated,
  getLibraryRevisionSnapshot,
  onLibraryUpdated
} from '../src/main/services/libraryEvents.ts';

test('扫描根保存只发 view 事件：刷新列表，不推进 catalog / token 版本', () => {
  const before = getLibraryRevisionSnapshot();
  let received = null;
  const unsubscribe = onLibraryUpdated((payload) => {
    received = payload;
  });
  emitLibraryUpdated('library-roots');
  unsubscribe();

  assert.equal(received?.reason, 'library-roots');
  assert.equal(received?.impact, 'view');
  assert.deepEqual(getLibraryRevisionSnapshot(), before);
});

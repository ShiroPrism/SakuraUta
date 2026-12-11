/**
 * 在线歌单入口的锁恢复与浮层显隐契约（本轮用户反馈的回归守卫）。
 *
 * 背景：`useImport` 的轮询链只要遇到一次网络失败就会停掉，`status` 永久停在 `running`；
 * 渲染层若拿这个缓存当锁，就会把所有后续导入拒绝成「已有导入任务正在运行」。
 * 因此入口编排在拒绝之前**必须** await 一次后端状态；后端 `/api/import/start` 的 409
 * 仍是最终权威。本测试直接构造“本地缓存 stale=running、后端已 done”的场景。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computed, ref } from 'vue';
import { useOnlinePlaylistEntry } from '../src/renderer/composables/useOnlinePlaylistEntry.js';
import { setUiLocale } from '../src/renderer/i18n/index.ts';

setUiLocale('zh-CN');

const runningProgress = {
  state: 'running',
  total: 10,
  completed: 3,
  lyricOk: 2,
  lyricMissing: 1,
  sourceFailed: 0,
  sourceFailedByReason: { platform_marked: 0, no_match: 0, no_url: 0 },
  results: [],
  startedAt: 1,
  finishedAt: 0
};

const makeHarness = ({ backendState = 'done' } = {}) => {
  const account = {
    status: ref({ status: 'loggedIn', profile: { nickname: '测试账号' } }),
    refreshStatus: async () => {},
    cancelLogin: () => {}
  };
  const counters = { refresh: 0, preview: 0, start: 0 };
  const importer = {
    importError: ref(''),
    // 刻意模拟“本地缓存已过期”：后端早已结束，渲染层仍以为在跑。
    isImportRunning: computed(() => true),
    onlineProgress: computed(() => runningProgress),
    importMode: ref('landing'),
    url: ref('https://music.163.com/#/playlist?id=123456789'),
    previewPlaylist: async () => {
      counters.preview += 1;
    },
    startImport: async () => {
      counters.start += 1;
      return true;
    },
    resetImport: () => {},
    resetImportForm: () => {},
    syncStatusNow: () => {},
    refreshStatusNow: async () => {
      counters.refresh += 1;
      return backendState;
    }
  };
  const entry = useOnlinePlaylistEntry({
    isActive: ref(true),
    account,
    refreshPlaylists: async () => {},
    getPlaylists: () => [],
    selectPlaylist: () => {}
  });
  entry.setManualImporter(importer);
  return { entry, counters, importer };
};

test('锁恢复：本地缓存仍是 running 时，先取后端真值；后端 done 则允许继续导入', async () => {
  const { entry, counters } = makeHarness({ backendState: 'done' });

  await entry.requestStart();

  assert.equal(counters.refresh, 1, '拒绝之前必须先对齐一次后端状态');
  assert.equal(counters.preview, 1, '后端已结束 → 不得被本地缓存锁死');
  assert.equal(counters.start, 1);
  assert.equal(entry.requestHandled.value, true);
  assert.equal(entry.requestError.value, '');
});

test('锁恢复：后端确实 running 时才提示，且不发 preview / start', async () => {
  const { entry, counters } = makeHarness({ backendState: 'running' });

  await entry.requestStart();

  assert.equal(counters.refresh, 1);
  assert.equal(counters.preview, 0, '后端在跑就不要再发预览请求');
  assert.equal(counters.start, 0);
  assert.match(entry.requestError.value, /已有导入任务进行中/);
});

test('任务浮层：导入弹窗打开时只显示弹窗内进度，关闭后浮层接管', () => {
  const { entry } = makeHarness();

  assert.notEqual(entry.statusForView.value, null, '弹窗关闭时浮层应可见');
  assert.equal(entry.dialogProgress.value?.state, 'running', '弹窗内进度始终可取');

  entry.openImportDialog();
  assert.equal(entry.isImportDialogOpen.value, true);
  assert.equal(entry.statusForView.value, null, '弹窗打开时不得在外部叠加浮层');
  assert.equal(entry.dialogProgress.value?.state, 'running', '弹窗内进度不受浮层显隐影响');

  entry.closeImportDialog();
  assert.equal(entry.statusForView.value?.state, 'running', '关闭弹窗后浮层重新接管');
});

test('两个弹窗互斥：打开导入会关闭登录，打开登录会关闭导入', () => {
  const { entry } = makeHarness();

  entry.openLoginDialog();
  assert.equal(entry.isLoginDialogOpen.value, true);
  assert.equal(entry.isImportDialogOpen.value, false);

  entry.openImportDialog();
  assert.equal(entry.isImportDialogOpen.value, true);
  assert.equal(entry.isLoginDialogOpen.value, false, '不得叠开两个模态');

  entry.openLoginDialog();
  assert.equal(entry.isLoginDialogOpen.value, true);
  assert.equal(entry.isImportDialogOpen.value, false);
});

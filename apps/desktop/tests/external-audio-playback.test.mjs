import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';

import {
  openExternalAudioStream,
  openExternalCoverStream,
  resolveNeteaseCoverUrl
} from '../src/main/services/externalAudioPlaybackService.js';
import { RemoteMediaError } from '../src/main/services/remoteMediaError.js';

function fakeAudioStream(label) {
  const body = Readable.from([Buffer.from(label, 'utf8')]);
  return {
    status: 200,
    headers: { 'Content-Type': 'audio/mpeg', 'Accept-Ranges': 'bytes' },
    body,
    abort: () => body.destroy()
  };
}

function fakeCoverStream(label) {
  const body = Readable.from([Buffer.from(label, 'utf8')]);
  return {
    contentType: 'image/jpeg',
    contentLength: Buffer.byteLength(label),
    body,
    abort: () => body.destroy()
  };
}

test('openExternalAudioStream：严格跟随首选平台顺序并在全部候选失败后自动回退', async () => {
  const neteaseCalls = [];
  const youtubeCalls = [];

  // 1. 首选 netease：依次尝试全部 netease 候选后回退至 youtube
  const fallbackStream = await openExternalAudioStream(
    'unused.sqlite',
    'demo/song.suta',
    { netease: ['1001', '1002'], youtube: ['vidAAAAAAAA', 'vidBBBBBBBB'] },
    'bytes=0-127',
    {
      getPreference: async () => 'netease',
      openNetease: async (_dbPath, _songId, trackId, rangeHeader) => {
        neteaseCalls.push({ trackId, rangeHeader });
        throw new RemoteMediaError('resolve_failed', `blocked ${trackId}`);
      },
      openYoutube: async (_dbPath, _songId, videoId, rangeHeader) => {
        youtubeCalls.push({ videoId, rangeHeader });
        if (videoId === 'vidAAAAAAAA') {
          throw new RemoteMediaError('upstream_failed', 'yt unavailable');
        }
        return fakeAudioStream(`yt:${videoId}`);
      }
    }
  );

  assert.deepEqual(neteaseCalls, [
    { trackId: '1001', rangeHeader: 'bytes=0-127' },
    { trackId: '1002', rangeHeader: 'bytes=0-127' }
  ]);
  assert.deepEqual(youtubeCalls, [
    { videoId: 'vidAAAAAAAA', rangeHeader: 'bytes=0-127' },
    { videoId: 'vidBBBBBBBB', rangeHeader: 'bytes=0-127' }
  ]);
  fallbackStream.abort();

  // 2. 首选 youtube：即使 netease 候选可用，也先走 youtube，不因其他平台存在而跳过首选平台
  const callOrder = [];
  const ytPreferredStream = await openExternalAudioStream(
    'unused.sqlite',
    'demo/song.suta',
    { netease: ['2001'], youtube: ['vidCCCCCCCC'] },
    undefined,
    {
      getPreference: async () => 'youtube',
      openNetease: async (_dbPath, _songId, trackId) => {
        callOrder.push(`netease:${trackId}`);
        return fakeAudioStream(`netease:${trackId}`);
      },
      openYoutube: async (_dbPath, _songId, videoId) => {
        callOrder.push(`youtube:${videoId}`);
        return fakeAudioStream(`yt:${videoId}`);
      }
    }
  );
  assert.deepEqual(callOrder, ['youtube:vidCCCCCCCC']);
  ytPreferredStream.abort();
});

test('resolveNeteaseCoverUrl & openExternalCoverStream：将数字 picId 解析为真实 HTTPS URL，失败回退 YouTube 缩略图', async () => {
  const seenPicIds = [];
  const loadedUrls = [];
  const ytThumbCalls = [];

  // 1. resolveNeteaseCoverUrl 不把裸 picId 直接当作 URL 返回
  const resolved = await resolveNeteaseCoverUrl('2685917844', {
    getTrackDetail: async () => ({ picId: '109951170123456789' }),
    resolvePicUrl: async (picId) => {
      seenPicIds.push(picId);
      return 'https://p2.music.126.net/example/109951170123456789.jpg';
    }
  });
  assert.deepEqual(seenPicIds, ['109951170123456789']);
  assert.equal(resolved, 'https://p2.music.126.net/example/109951170123456789.jpg');

  // 2. 首选 netease 封面解析成功时直接返回代理流
  const neteaseCover = await openExternalCoverStream(
    'unused.sqlite',
    { netease: ['2685917844'], youtube: ['dQw4w9WgXcQ'] },
    {
      getPreference: async () => 'netease',
      getTrackDetail: async () => ({ picId: '109951170123456789' }),
      resolvePicUrl: async (picId) => `https://p2.music.126.net/example/${picId}.jpg`,
      loadCoverFromUrl: async (_dbPath, imageUrl) => {
        loadedUrls.push(imageUrl);
        return fakeCoverStream('netease-cover');
      },
      openYoutubeThumbnail: async (_dbPath, videoId) => {
        ytThumbCalls.push(videoId);
        return fakeCoverStream('yt-cover');
      }
    }
  );
  assert.ok(neteaseCover);
  assert.deepEqual(loadedUrls, ['https://p2.music.126.net/example/109951170123456789.jpg']);
  assert.deepEqual(ytThumbCalls, []);
  neteaseCover.abort();

  // 3. 网易云无 picId 或解析失败时自动回退 YouTube 缩略图
  const fallbackCover = await openExternalCoverStream(
    'unused.sqlite',
    { netease: ['999999'], youtube: ['dQw4w9WgXcQ'] },
    {
      getPreference: async () => 'netease',
      getTrackDetail: async () => ({ picId: null }),
      resolvePicUrl: async () => {
        throw new Error('should not be called when picId is null');
      },
      loadCoverFromUrl: async () => null,
      openYoutubeThumbnail: async (_dbPath, videoId) => {
        ytThumbCalls.push(videoId);
        return fakeCoverStream(`yt:${videoId}`);
      }
    }
  );
  assert.ok(fallbackCover);
  assert.deepEqual(ytThumbCalls, ['dQw4w9WgXcQ']);
  fallbackCover.abort();
});

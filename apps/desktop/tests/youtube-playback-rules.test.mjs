import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  ProgressiveAudioBuffer,
  buildYoutubeCoverCandidates,
  extractMusicAlbumCoverUrlFromNextPayload,
  extractSquareYoutubeThumbnailUrl,
  mapYoutubePlaybackError,
  normalizeGoogleAlbumCoverUrl,
  pickBestYoutubeAudioFormat
} from '../src/main/services/youtubePlaybackService.js';

function fmt(overrides) {
  return {
    itag: 251,
    mime_type: 'audio/webm; codecs="opus"',
    bitrate: 128_000,
    has_audio: true,
    has_video: false,
    ...overrides
  };
}

test('pickBestYoutubeAudioFormat：优先非会员原声 itag 251 Opus，其次高码率 Opus、itag 140', () => {
  const selected = pickBestYoutubeAudioFormat([
    fmt({ itag: 18, mime_type: 'video/mp4', has_audio: true, has_video: true, bitrate: 500_000 }),
    fmt({ itag: 140, mime_type: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 129_000 }),
    fmt({ itag: 250, bitrate: 64_000 }),
    fmt({ itag: 251, bitrate: 130_000 })
  ]);
  assert.equal(selected?.itag, 251);

  const without251 = pickBestYoutubeAudioFormat([
    fmt({ itag: 250, bitrate: 64_000 }),
    fmt({ itag: 140, mime_type: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 129_000 })
  ]);
  assert.equal(without251?.itag, 250);

  const onlyAac = pickBestYoutubeAudioFormat([
    fmt({ itag: 139, mime_type: 'audio/mp4', bitrate: 48_000 }),
    fmt({ itag: 140, mime_type: 'audio/mp4', bitrate: 129_000 })
  ]);
  assert.equal(onlyAac?.itag, 140);
});

test('pickBestYoutubeAudioFormat：过滤配音轨，保留原声轨', () => {
  const selected = pickBestYoutubeAudioFormat([
    fmt({ itag: 251, is_dubbed: true, audio_track: { audio_is_default: false, display_name: 'English' } }),
    fmt({
      itag: 140,
      mime_type: 'audio/mp4',
      audio_track: { audio_is_default: true, display_name: 'Japanese (original)' }
    })
  ]);
  assert.equal(selected?.itag, 140);
});

test('pickBestYoutubeAudioFormat：无纯音频轨时返回 null', () => {
  assert.equal(
    pickBestYoutubeAudioFormat([fmt({ itag: 137, mime_type: 'video/mp4', has_audio: false, has_video: true })]),
    null
  );
});

test('mapYoutubePlaybackError：正确映射 LOGIN_REQUIRED / UNPLAYABLE / 超时', () => {
  const loginErr = mapYoutubePlaybackError(new Error('LOGIN_REQUIRED: Sign in to confirm you are not a bot'));
  assert.equal(loginErr.code, 'youtube_login_required');
  assert.equal(loginErr.httpStatus, 403);

  const unplayableErr = mapYoutubePlaybackError(new Error('UNPLAYABLE: Video unavailable in your country'));
  assert.equal(unplayableErr.code, 'youtube_unplayable');
  assert.equal(unplayableErr.httpStatus, 404);

  const timeoutErr = mapYoutubePlaybackError(new Error('The operation was aborted due to timeout'));
  assert.equal(timeoutErr.code, 'upstream_failed');
  assert.equal(timeoutErr.httpStatus, 502);
});

async function readStreamToBuffer(stream) {
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

test('ProgressiveAudioBuffer：首分片到达即返回并支持边写边播全量与边下边拖 Range', async () => {
  const part1 = Buffer.from('0123456789');
  const part2 = Buffer.from('abcdefghij');
  const part3 = Buffer.from('KLMNOPQRST');
  const buf = new ProgressiveAudioBuffer(30, 'audio/webm');

  let firstChunkSettled = false;
  const firstWait = buf.waitForFirstChunk().then(() => {
    firstChunkSettled = true;
  });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(firstChunkSettled, false);

  buf.append(part1);
  await firstWait;
  assert.equal(firstChunkSettled, true);
  assert.equal(buf.isDone, false);

  // 同时打开 200 全量流与超出当前已写偏移（bytes=15-24）的 206 拖动流
  const fullStream = buf.createRangeStream();
  const seekStream = buf.createRangeStream('bytes=15-24');
  assert.equal(fullStream.status, 200);
  assert.equal(fullStream.headers['Content-Length'], '30');
  assert.equal(fullStream.headers['Accept-Ranges'], 'bytes');
  assert.equal(seekStream.status, 206);
  assert.equal(seekStream.headers['Content-Range'], 'bytes 15-24/30');
  assert.equal(seekStream.headers['Content-Length'], '10');

  const fullPromise = readStreamToBuffer(fullStream.body);
  const seekPromise = readStreamToBuffer(seekStream.body);

  setTimeout(() => buf.append(part2), 20);
  setTimeout(() => {
    buf.append(part3);
    buf.finish();
  }, 40);

  const [fullData, seekData] = await Promise.all([fullPromise, seekPromise]);
  assert.equal(fullData.toString(), '0123456789abcdefghijKLMNOPQRST');
  assert.equal(seekData.toString(), 'fghijKLMNO');
  assert.equal(buf.isDone, true);
});

test('ProgressiveAudioBuffer：非法 Range 返回 416，fail(err) 唤醒在途流并传播错误，abort 清理等待者', async () => {
  const buf = new ProgressiveAudioBuffer(20, 'audio/webm');
  buf.append(Buffer.from('01234'));

  const outOfRange = buf.createRangeStream('bytes=25-30');
  assert.equal(outOfRange.status, 416);
  assert.equal(outOfRange.headers['Content-Range'], 'bytes */20');

  const malformed = buf.createRangeStream('bytes=-');
  assert.equal(malformed.status, 416);

  // abort 等待中的后缀流不应阻塞后续写入或 finish
  const stalled = buf.createRangeStream('bytes=10-19');
  const abortedRead = readStreamToBuffer(stalled.body).catch(() => Buffer.alloc(0));
  await new Promise((r) => setTimeout(r, 15));
  stalled.abort();
  await abortedRead;

  // 另一个在途流遇到上游 fail 时立即结束并报错
  const tail = buf.createRangeStream('bytes=10-19');
  const tailPromise = readStreamToBuffer(tail.body);
  setTimeout(() => buf.fail(new Error('upstream dropped')), 15);
  await assert.rejects(tailPromise, /upstream dropped/);
  assert.equal(buf.isDone, true);
});

test('normalizeGoogleAlbumCoverUrl：统一将 Google 专辑封面 URL 规范化为 600×600 高清图', () => {
  const bare =
    'https://yt3.googleusercontent.com/rc6HBZS8XYF5R-4vhi0paQqJIaUAl7YkeUTLa2vT47hRqP4hg8empwtnfIFSOiRShr3595NSpd6EHevLkQ';
  assert.equal(normalizeGoogleAlbumCoverUrl(bare), `${bare}=w600-h600-l90-rj`);

  const small = 'https://lh3.googleusercontent.com/abcDEF=w120-h120-l90-rj';
  assert.equal(normalizeGoogleAlbumCoverUrl(small), 'https://lh3.googleusercontent.com/abcDEF=w600-h600-l90-rj');

  const avatar = 'https://yt3.googleusercontent.com/xyz=s120-c-k-c0x00ffffff-no-rj';
  assert.equal(normalizeGoogleAlbumCoverUrl(avatar, 600), 'https://yt3.googleusercontent.com/xyz=w600-h600-l90-rj');

  const ytimg = 'https://i.ytimg.com/vi/Ci_zad39Uhw/maxresdefault.jpg';
  assert.equal(normalizeGoogleAlbumCoverUrl(ytimg), ytimg);
});

test('extractMusicAlbumCoverUrlFromNextPayload：从 WEB /next Music 卡片提取方形专辑封面并忽略频道头像', () => {
  const payload = {
    engagementPanels: [
      {
        engagementPanelSectionListRenderer: {
          content: {
            structuredDescriptionContentRenderer: {
              items: [
                {
                  horizontalCardListRenderer: {
                    header: { richListHeaderRenderer: { title: { simpleText: 'Episodes' } } },
                    cards: [
                      {
                        videoAttributeViewModel: {
                          imageStyle: 'VIDEO_ATTRIBUTE_IMAGE_STYLE_SQUARE',
                          image: { sources: [{ url: 'https://yt3.googleusercontent.com/unrelated-card' }] }
                        }
                      }
                    ]
                  }
                },
                {
                  horizontalCardListRenderer: {
                    footerButton: {
                      buttonViewModel: {
                        iconName: 'MUSIC',
                        onTap: { innertubeCommand: { browseEndpoint: { browseId: 'UC-9-kyTW8ZkZNDHQJ6FgpwQ' } } }
                      }
                    },
                    cards: [
                      {
                        videoAttributeViewModel: {
                          imageStyle: 'VIDEO_ATTRIBUTE_IMAGE_STYLE_SQUARE',
                          image: { sources: [{ url: 'https://yt3.googleusercontent.com/album-art-123' }] }
                        }
                      }
                    ]
                  }
                }
              ]
            }
          }
        }
      }
    ]
  };
  assert.equal(extractMusicAlbumCoverUrlFromNextPayload(payload), 'https://yt3.googleusercontent.com/album-art-123');
  assert.equal(extractMusicAlbumCoverUrlFromNextPayload({}), null);
});

test('extractSquareYoutubeThumbnailUrl 与 buildYoutubeCoverCandidates：优先高清专辑封面并按序回退视频缩略图', () => {
  const thumb = extractSquareYoutubeThumbnailUrl([
    { url: 'https://i.ytimg.com/vi/ZFgnRanCh4I/hqdefault.jpg', width: 480, height: 360 },
    { url: 'https://yt3.googleusercontent.com/cover=w120-h120-l90-rj', width: 120, height: 120 },
    { url: 'https://lh3.googleusercontent.com/cover=w544-h544-l90-rj', width: 544, height: 544 }
  ]);
  assert.equal(thumb, 'https://lh3.googleusercontent.com/cover=w544-h544-l90-rj');

  const candidates = buildYoutubeCoverCandidates(
    'Ci_zad39Uhw',
    'https://yt3.googleusercontent.com/album-art-123=w226-h226-l90-rj'
  );
  assert.deepEqual(candidates, [
    'https://yt3.googleusercontent.com/album-art-123=w600-h600-l90-rj',
    'https://yt3.googleusercontent.com/album-art-123=w226-h226-l90-rj',
    'https://i.ytimg.com/vi/Ci_zad39Uhw/maxresdefault.jpg',
    'https://i.ytimg.com/vi/Ci_zad39Uhw/sddefault.jpg',
    'https://i.ytimg.com/vi/Ci_zad39Uhw/hqdefault.jpg'
  ]);

  assert.deepEqual(buildYoutubeCoverCandidates('jNQXAC9IVRw', null), [
    'https://i.ytimg.com/vi/jNQXAC9IVRw/maxresdefault.jpg',
    'https://i.ytimg.com/vi/jNQXAC9IVRw/sddefault.jpg',
    'https://i.ytimg.com/vi/jNQXAC9IVRw/hqdefault.jpg'
  ]);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { LrcTimelineEditError, applyLrcTimelineEdit, scanLrcTimeline } from '../src/lrc-timeline-editor.js';

function bufferFrom(parts: Array<string | Buffer>): Buffer {
  return Buffer.concat(parts.map((part) => (Buffer.isBuffer(part) ? part : Buffer.from(part, 'utf8'))));
}

test('scanLrcTimeline：行索引、token 序号、精度与多时间戳', () => {
  const buffer = bufferFrom([
    Buffer.from([0xef, 0xbb, 0xbf]),
    '[ti:Test]\r\n[offset:+500]\r\n[00:01.23][00:02.345]君がくれた\r\n[00:03.5]last\r\n'
  ]);
  const tokens = scanLrcTimeline(buffer);
  assert.deepEqual(
    tokens.map((token) => ({
      lineIndex: token.lineIndex,
      tokenIndex: token.tokenIndex,
      timeMs: token.timeMs,
      precision: token.precision
    })),
    [
      { lineIndex: 2, tokenIndex: 0, timeMs: 1230, precision: 2 },
      { lineIndex: 2, tokenIndex: 1, timeMs: 2345, precision: 3 },
      { lineIndex: 3, tokenIndex: 0, timeMs: 3500, precision: 1 }
    ]
  );
});

test('整体偏移：所有 token 平移、offset 归零，BOM/CRLF/非 UTF-8 字节保留', () => {
  const nonUtf8 = Buffer.from([0x82, 0xa0]);
  const buffer = bufferFrom([
    Buffer.from([0xef, 0xbb, 0xbf]),
    '[ti:Test]\r\n[offset:+500]\r\n[00:01.23]',
    nonUtf8,
    '\r\n[00:02.345]last\r\n'
  ]);
  const result = applyLrcTimelineEdit(buffer, { globalDeltaMs: 500 });
  const text = result.toString('latin1');
  assert.ok(text.startsWith('\u00ef\u00bb\u00bf[ti:Test]\r\n[offset:0]\r\n'));
  assert.ok(text.includes('[00:01.73]'));
  assert.ok(text.includes('[00:02.845]'));
  assert.ok(result.includes(nonUtf8), '正文中的非 UTF-8 字节必须原样保留');
  assert.ok(text.includes('\r\n'), 'CRLF 必须保留');
});

test('行编辑：同时间戳组一起移动，同一磁盘行其它时间戳不动', () => {
  const buffer = Buffer.from('[00:10.00]A\r\n[00:10.00]B\r\n[00:20.00][00:30.00]C\r\n', 'utf8');
  const result = applyLrcTimelineEdit(buffer, {
    lineEdits: [
      {
        group: [
          { lineIndex: 0, tokenIndex: 0 },
          { lineIndex: 1, tokenIndex: 0 }
        ],
        targetTimeMs: 12_000
      },
      {
        group: [{ lineIndex: 2, tokenIndex: 1 }],
        targetTimeMs: 33_000
      }
    ]
  });
  assert.equal(result.toString('utf8'), '[00:12.00]A\r\n[00:12.00]B\r\n[00:20.00][00:33.00]C\r\n');
});

test('行编辑：按原精度取整', () => {
  const buffer = Buffer.from('[00:01.23]A\r\n', 'utf8');
  const result = applyLrcTimelineEdit(buffer, {
    lineEdits: [{ group: [{ lineIndex: 0, tokenIndex: 0 }], targetTimeMs: 1235 }]
  });
  assert.equal(result.toString('utf8'), '[00:01.24]A\r\n');
});

test('拒绝：负数、超上限、组时间不一致、未知 token、重复覆盖', () => {
  const buffer = Buffer.from('[00:01.00]A\r\n[00:02.00]B\r\n[99:59.999]C\r\n', 'utf8');

  assert.throws(
    () =>
      applyLrcTimelineEdit(buffer, {
        lineEdits: [{ group: [{ lineIndex: 0, tokenIndex: 0 }], targetTimeMs: -1 }]
      }),
    (error: unknown) => error instanceof LrcTimelineEditError && error.code === 'negative-time'
  );

  assert.throws(
    () =>
      applyLrcTimelineEdit(buffer, {
        lineEdits: [{ group: [{ lineIndex: 2, tokenIndex: 0 }], targetTimeMs: 100 * 60 * 1000 }]
      }),
    (error: unknown) => error instanceof LrcTimelineEditError && error.code === 'time-out-of-range'
  );

  assert.throws(
    () =>
      applyLrcTimelineEdit(buffer, {
        lineEdits: [
          {
            group: [
              { lineIndex: 0, tokenIndex: 0 },
              { lineIndex: 1, tokenIndex: 0 }
            ],
            targetTimeMs: 5000
          }
        ]
      }),
    (error: unknown) => error instanceof LrcTimelineEditError && error.code === 'group-time-mismatch'
  );

  assert.throws(
    () =>
      applyLrcTimelineEdit(buffer, {
        lineEdits: [{ group: [{ lineIndex: 9, tokenIndex: 0 }], targetTimeMs: 5000 }]
      }),
    (error: unknown) => error instanceof LrcTimelineEditError && error.code === 'unknown-token'
  );

  assert.throws(
    () =>
      applyLrcTimelineEdit(buffer, {
        lineEdits: [
          { group: [{ lineIndex: 0, tokenIndex: 0 }], targetTimeMs: 5000 },
          { group: [{ lineIndex: 0, tokenIndex: 0 }], targetTimeMs: 6000 }
        ]
      }),
    (error: unknown) => error instanceof LrcTimelineEditError && error.code === 'duplicate-token'
  );
});

test('拒绝：空编辑与非整数时间', () => {
  const buffer = Buffer.from('[00:01.00]A\r\n', 'utf8');
  assert.throws(
    () => applyLrcTimelineEdit(buffer, {}),
    (error: unknown) => error instanceof LrcTimelineEditError && error.code === 'empty-edit'
  );
  assert.throws(
    () => applyLrcTimelineEdit(buffer, { globalDeltaMs: 1.5 }),
    (error: unknown) => error instanceof LrcTimelineEditError && error.code === 'invalid-target-time'
  );
});

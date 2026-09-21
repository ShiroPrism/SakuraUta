/* 直连 Electron 渲染进程 CDP 端口截图（MCP 截图超时时的兜底路径）
 * 用法：node scripts/cdp-shot.mjs <pageId> <outPath>
 */
import { writeFileSync } from 'node:fs';

const [, , pageId, outPath] = process.argv;
const url = `ws://127.0.0.1:9222/devtools/page/${pageId}`;

const ws = new WebSocket(url);
let id = 0;
const pending = new Map();

const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const msgId = ++id;
    pending.set(msgId, { resolve, reject });
    ws.send(JSON.stringify({ id: msgId, method, params }));
  });

ws.addEventListener('message', (event) => {
  const text = typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString('utf-8');
  const msg = JSON.parse(text);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error)));
    else resolve(msg.result);
  }
});

ws.addEventListener('open', async () => {
  try {
    await send('Page.enable');
    const { data } = await send('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: false
    });
    writeFileSync(outPath, Buffer.from(data, 'base64'));
    console.log('saved', outPath);
  } catch (err) {
    console.error('FAIL', err.message);
    process.exitCode = 1;
  } finally {
    ws.close();
  }
});

ws.addEventListener('error', (event) => {
  console.error('WS ERROR', event.message || String(event.error || event));
  process.exitCode = 1;
});

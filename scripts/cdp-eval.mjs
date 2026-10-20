// 直连 Electron 渲染进程 CDP 端口求值（无依赖）。
//
// 为什么需要它：沙箱内 Electron 起不来（2026-09-20 起），所以"改 `.vue` 之后的唯一可信验收"
// 只能靠 attach 到用户交互式终端里跑着的 dev 实例。`typecheck` / `build` **都不检查 `.vue` 类型**，
// 这个工具就是那条验收路径的执行器。
//
// ⚠️ 之前的同类工具（`cdp-eval.mjs` / `probe-14-*.mjs`）曾从磁盘上丢失，重构时请保留本文件。
//
// 用法：
//   node scripts/cdp-eval.mjs --list                     列出可 attach 的 page target
//   node scripts/cdp-eval.mjs --expr "document.title"     求值一个表达式
//   node scripts/cdp-eval.mjs --file <path>               求值文件内容（多语句断言用这个）
//   node scripts/cdp-eval.mjs --expr "..." --target <id>  指定 target
//   node scripts/cdp-eval.mjs --expr "..." --port 9222 --host 127.0.0.1
//
// 表达式会被包进 async IIFE 并 `awaitPromise`，所以可以直接 `return` 一个 Promise。
// 返回值按 JSON 打印；`undefined` 打印为 `<undefined>`。
// 求值抛错 → 打印 `✗ <错误>` 并置 exit code 1（便于在脚本里当断言用）。
import { request } from 'node:http';

const argv = process.argv.slice(2);
const flag = (name, fallback = undefined) => {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : fallback;
};
const has = (name) => argv.includes(name);

const host = flag('--host', '127.0.0.1');
const port = Number(flag('--port', process.env['OKASHI_DEBUG_PORT'] ?? 9222));

function getJson(path) {
  return new Promise((resolve, reject) => {
    const req = request({ host, port, path, method: 'GET' }, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (error) {
          reject(new Error(`无法解析 ${path} 的响应：${error.message}`));
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error('连接 CDP 端口超时')));
    req.end();
  });
}

/** 挑一个可 attach 的 page target：优先 SakuraUta 页面，其次任意非 devtools 的 http 页面。 */
function pickTarget(list) {
  const pages = list.filter((item) => item.type === 'page' && !String(item.url).startsWith('devtools://'));
  return pages.find((item) => /sakurauta/i.test(item.title ?? '')) ?? pages[0] ?? null;
}

async function main() {
  const list = await getJson('/json/list').catch((error) => {
    throw new Error(`${host}:${port} 不可达（${error.message}）—— dev 实例没起？`);
  });

  if (has('--list')) {
    for (const item of list) {
      console.log(`${item.type}\t${item.id}\t${item.title}\t${item.url}`);
    }
    return;
  }

  const targetId = flag('--target');
  const target = targetId ? list.find((item) => item.id === targetId) : pickTarget(list);
  if (!target) {
    throw new Error('没有可 attach 的 page target（用 --list 看看）');
  }

  const expr = has('--file')
    ? await import('node:fs').then((fs) => fs.readFileSync(flag('--file'), 'utf-8'))
    : flag('--expr');
  if (!expr) {
    throw new Error('需要 --expr 或 --file（或用 --list 列出 target）');
  }

  const ws = new WebSocket(`ws://${host}:${port}/devtools/page/${target.id}`);
  let messageId = 0;
  const pending = new Map();

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++messageId;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('WebSocket 连接失败')), { once: true });
  });

  ws.addEventListener('message', (event) => {
    const text = typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString('utf-8');
    const message = JSON.parse(text);
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    if (message.error) entry.reject(new Error(JSON.stringify(message.error)));
    else entry.resolve(message.result);
  });

  try {
    const result = await send('Runtime.evaluate', {
      expression: `(async () => { ${expr} })()`,
      awaitPromise: true,
      returnByValue: true
    });
    if (result.exceptionDetails) {
      const detail = result.exceptionDetails.exception?.description ?? result.exceptionDetails.text;
      console.error(`✗ ${detail}`);
      process.exitCode = 1;
      return;
    }
    const value = result.result?.value;
    console.log(value === undefined ? '<undefined>' : JSON.stringify(value, null, 2));
  } finally {
    ws.close();
  }
}

await main().catch((error) => {
  console.error(`✗ ${error.message}`);
  process.exitCode = 1;
});

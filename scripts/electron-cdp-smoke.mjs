// 无依赖的 Electron CDP 冒烟脚本
// 用途：验证 Electron 远程调试端口是否真正开启且可达，并确认存在可 attach 的 page target
//       （这正是 Playwright MCP --cdp-endpoint 接管 Electron 所依赖的底层协议）。
// 用法：
//   node scripts/electron-cdp-smoke.mjs [port=9222] [host=127.0.0.1]
//   OKASHI_DEBUG_PORT=9223 node scripts/electron-cdp-smoke.mjs
import { request } from 'node:http';

const host = process.argv[3] ?? '127.0.0.1';
const port = Number(process.argv[2] ?? process.env['OKASHI_DEBUG_PORT'] ?? 9222);

function get(path) {
  return new Promise((resolve, reject) => {
    const req = request({ host, port, path, method: 'GET' }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, body: JSON.parse(data) });
        } catch {
          resolve({ status: res.statusCode, body: data });
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(3000, () => req.destroy(new Error('连接超时')));
    req.end();
  });
}

function ok(msg) {
  console.log(`✓ ${msg}`);
}
function bad(msg) {
  console.error(`✗ ${msg}`);
}

try {
  const ver = await get('/json/version');
  ok(`/json/version 可达 (HTTP ${ver.status})`);
  console.log(`  Browser: ${ver.body.Browser ?? '(未知)'}`);
  console.log(`  Protocol: ${ver.body['Protocol-Version'] ?? '(未知)'}`);
  console.log(`  webSocketDebuggerUrl: ${ver.body.webSocketDebuggerUrl ?? '(无)'}`);

  const list = await get('/json/list');
  const targets = Array.isArray(list.body) ? list.body : [];
  const pages = targets.filter((t) => t.type === 'page');
  ok(`/json/list 返回 ${targets.length} 个 target，其中 page 类型 ${pages.length} 个`);

  for (const p of pages) {
    console.log(`  - [${p.type}] ${p.title || '(无标题)'}  ${p.url}`);
    console.log(`    webSocketDebuggerUrl: ${p.webSocketDebuggerUrl ?? '(无)'}`);
  }

  if (pages.length === 0) {
    bad('没有可用的 page target，Playwright MCP 无法 attach 到页面');
    process.exit(2);
  }

  console.log('\n✅ CDP 调试端口可用，Playwright MCP 可通过 --cdp-endpoint 接管 Electron。');
  process.exit(0);
} catch (e) {
  bad(`无法连接 CDP 端口 ${host}:${port} -> ${e.message}`);
  bad('确认 Electron 已以 dev 模式启动（main.ts 中 remote-debugging-port 已开启）。');
  process.exit(1);
}

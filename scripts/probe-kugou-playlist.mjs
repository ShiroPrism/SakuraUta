/**
 * 酷狗链路健康检查（ADR-0044 修订记录 #2 的复查工具）。
 *
 * 检查（全部零凭据、零写入）：
 * 1. **取页腿**：gcid → specialid 的两条页面路径各自是否仍为 SSR
 *    （2026-10-08 实测：`www` 页翻为反爬壳、`m.kugou.com` 移动页仍可用 ——
 *    两腿都可能再翻，本检查用来快速判定「翻的是哪一腿」）。
 * 2. **端点**：`mobiles` 端点（零签名）是否仍返回曲目，并打印前 3 条
 *    （`filename`「艺人 - 歌名」形态与 `duration` 秒级 —— 元数据形态变了要能一眼看出）。
 *
 * 用法：pnpm probe:kugou-playlist [gcid_or_specialid]
 */

const INPUT = process.argv[2] || 'gcid_3zo0k7swzjbz0f2';

const UA_IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1';

const gcid = /gcid_[\w]+/.exec(INPUT)?.[0] ?? null;
let specialId = /^\d+$/.test(INPUT) ? INPUT : null;

if (gcid) {
  for (const [label, url] of [
    ['移动页', `https://m.kugou.com/songlist/${gcid}/`],
    ['www 页', `https://www.kugou.com/songlist/${gcid}/`]
  ]) {
    try {
      const res = await fetch(url, { headers: { 'user-agent': UA_IPHONE }, redirect: 'follow' });
      const body = await res.text();
      const found = /"specialid"\s*:\s*"?(\d+)/.exec(body)?.[1] ?? null;
      // 打印最终 URL：www 页在移动 UA 下会**重定向到移动页**，不打印会把两次请求误读成「两腿都活」。
      console.log(
        `[取页腿·${label}] HTTP ${res.status} len=${body.length} specialid=${found ?? '未找到'} 最终URL=${res.url}`
      );
      if (specialId === null && found !== null) specialId = found;
    } catch (error) {
      console.log(`[取页腿·${label}] 请求失败: ${error.message}`);
    }
  }
}

if (specialId === null) {
  console.log('未取到 specialid（两条取页腿都不可用），端点检查跳过。');
  process.exitCode = 1;
} else {
  try {
    const url = `https://mobiles.kugou.com/api/v3/special/song?specialid=${specialId}&page=1&pagesize=3&version=8000&plat=0`;
    const res = await fetch(url, { headers: { 'user-agent': UA_IPHONE } });
    const payload = JSON.parse(await res.text());
    console.log(`[端点] errcode=${payload.errcode} status=${payload.status} total=${payload.data?.total ?? 'n/a'}`);
    for (const item of payload.data?.info ?? []) {
      console.log(`  - [${item.duration}s] ${item.filename}`);
    }
  } catch (error) {
    console.log(`[端点] 请求失败: ${error.message}`);
    process.exitCode = 1;
  }
}

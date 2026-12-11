import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const api = 'http://127.0.0.1:3002';
const cdp = 'http://127.0.0.1:9223';
const dictionaryRoute = '/api/tokenizer-dictionaries';
const req = async (path, body) => {
  const res = await fetch(api + path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  assert.ok(res.ok, path + ': ' + res.status + ' ' + (!res.ok ? await res.text() : ''));
  return res.json();
};
const status = await req(dictionaryRoute);
const ipadic = status.items.find((item) => item.id === 'ipadic');
assert.ok(ipadic.bundled && ipadic.usable && ipadic.effective, JSON.stringify(ipadic));
assert.deepEqual(status.items.filter((item) => item.bundled).map((item) => item.id), ['ipadic']);
assert.ok(status.items.filter((item) => item.id !== 'ipadic').every((item) => !item.installed));

const pages = await (await fetch(cdp + '/json/list')).json();
const page = pages.find((target) => target.type === 'page' && target.url.startsWith('http://127.0.0.1:5174/'));
assert.ok(page);
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve, { once: true });
  ws.addEventListener('error', reject, { once: true });
});
let messageId = 0;
const pending = new Map();
ws.addEventListener('message', ({ data }) => {
  const reply = JSON.parse(data);
  if (reply.id) {
    pending.get(reply.id)?.(reply);
    pending.delete(reply.id);
  }
});
async function cdpSend(method, params = {}) {
  const id = ++messageId;
  const reply = await new Promise((resolve) => {
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
  assert.ok(!reply.error, JSON.stringify(reply.error));
  return reply.result;
}
async function evaluate(expression) {
  const result = await cdpSend('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails));
  return result.result.value;
}
async function until(get, predicate, message) {
  for (let i = 0; i < 80; i++) {
    const result = await get();
    if (predicate(result)) return result;
    await delay(250);
  }
  assert.fail(message);
}
try {
  const initial = await until(
    () =>
      evaluate(`JSON.stringify({
        hash: location.hash,
        settings: Boolean(document.querySelector('[data-settings-view]')),
        activeSection: [...document.querySelectorAll('.settings-section-nav button')]
          .findIndex((button) => button.getAttribute('aria-current') === 'true')
      })`),
    (result) => {
      const state = JSON.parse(result ?? '{}');
      return state.hash === '#/settings' && state.settings && state.activeSection === 0;
    },
    'The first visible app surface was not the Settings Library section'
  );
  console.log('Initial Settings route:', initial);
  const applied = await req('/api/settings/library', { audioDirs: [resolve('data/.bundled-ipadic-smoke')] });
  assert.equal(applied.mode, 'index');
  const word = String.fromCodePoint(0x98DF, 0x3079, 0x308B);
  const searched = await until(
    () => req('/api/search?word=' + encodeURIComponent(word)),
    (result) => JSON.stringify(result).includes('ipadic-offline'),
    'The worker did not return the indexed song on a Japanese dictionary-form search'
  );
  console.log('Vocabulary search hit:', JSON.stringify(searched).slice(0, 360));
  await assert.rejects(stat(resolve('data/.first-launch-preview/workspace/data/dicts/lindera-ipadic')), { code: 'ENOENT' });
  const sectionCount = await evaluate(`(() => {
    const buttons = [...document.querySelectorAll('.settings-section-nav button')];
    buttons[1]?.click();
    return buttons.length;
  })()`);
  assert.equal(sectionCount, 5);
  const settingsText = await until(
    () => evaluate('location.hash === "#/settings" ? document.querySelector("main")?.innerText : ""'),
    (result) => result?.includes('IPADIC NEologd') && result.includes('CC-CEDICT'),
    'Dictionary settings did not open from the default Settings surface'
  );
  console.log('Dictionary Settings CTA:', settingsText.split('\n').filter(line => /IPADIC|NEologd|CC-CEDICT/.test(line)).slice(0, 10));
  await evaluate('window.okashi.windowClose(); true');
} finally {
  ws.close();
}

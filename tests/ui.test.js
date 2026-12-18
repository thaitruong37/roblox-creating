import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Minimal DOM for app event tests; browser rendering is checked separately.
class Element {
  constructor(id = '') {
    this.id = id;
    this.attributes = {};
    this.listeners = {};
    this.children = [];
    this.dataset = {};
    this.value = '';
    this.textContent = '';
    this.scrollTop = 0;
    this.scrollHeight = 400;
    this.clientHeight = 400;
  }
  setAttribute(key, value) { this.attributes[key] = value; }
  getAttribute(key) { return this.attributes[key]; }
  addEventListener(event, handler) { this.listeners[event] = handler; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children.flatMap(child => child.fragment ? child.children : [child]); }
  get lastElementChild() { return this.children.at(-1); }
  focus() { this.focused = true; }
  fire(event, properties = {}) {
    const e = { preventDefault() { this.prevented = true; }, ...properties };
    return { result: this.listeners[event]?.(e), event: e };
  }
}

async function until(predicate) {
  for (let i = 0; i < 50; i++) {
    if (predicate()) return;
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.fail('UI operation did not settle');
}

test('two-tab UI keeps form state, renders safe logs and supports keyboard navigation', async () => {
  const html = await readFile(new URL('../extension/index.html', import.meta.url), 'utf8');
  const elements = new Map();
  for (const match of html.matchAll(/<[^>]+\bid="([^"]+)"[^>]*>/g)) {
    const element = new Element(match[1]);
    for (const [, name, value] of match[0].matchAll(/([\w-]+)="([^"]*)"/g)) element.setAttribute(name, value);
    element.hidden = /\shidden[\s>]/.test(match[0]);
    element.disabled = /\sdisabled[\s>]/.test(match[0]);
    elements.set(element.id, element);
  }
  const get = id => { assert.ok(elements.has(id), `Missing element ${id}`); return elements.get(id); };
  const tabs = [get('tab-create'), get('tab-logs')];
  const saved = { document: globalThis.document, window: globalThis.window, fetch: globalThis.fetch, chrome: globalThis.chrome };
  let fetchCount = 0;
  globalThis.document = {
    getElementById: get,
    querySelectorAll: () => tabs,
    createElement: () => new Element(),
    createTextNode: text => ({ textContent: text }),
    createDocumentFragment: () => Object.assign(new Element(), { fragment: true }),
  };
  globalThis.window = { addEventListener() {} };
  const listeners = new Set();
  let officialRun, stopped = false;
  const sender = { id: 'ui-test', frameId: 0, tab: { id: 9 }, url: 'https://www.roblox.com/' };
  globalThis.chrome = {
    runtime: { id: 'ui-test', onMessage: { addListener: fn => listeners.add(fn), removeListener: fn => listeners.delete(fn) } },
    tabs: {
      create: async () => ({ id: 9 }),
      onRemoved: { addListener() {}, removeListener() {} },
      sendMessage: async (_id, message) => {
        if (message.type === 'official-ping') return { ready: true };
        if (message.type === 'official-stop') { stopped = true; return { stopped: true }; }
        officialRun = message.runId;
        queueMicrotask(() => {
          for (const listener of listeners) listener({ type: 'official-progress', runId: officialRun, event: 'official.response', status: 403, challenge: true, challengeType: 'captchav2' }, sender);
        });
        return { accepted: true };
      },
    },
  };
  globalThis.fetch = async url => {
    fetchCount++;
    if (url.includes('agreements-resolution')) return Response.json([{ id: 'ui-test', agreementType: 'TermsOfService', agreementBodyText: '<script>untrusted text</script>', displayUrl: 'https://en.help.roblox.com/hc/en-us/articles/test' }]);
    return Response.json({}, { status: 403, headers: { 'rblx-challenge-type': 'captchav2', 'rblx-challenge-id': 'ui-secret-challenge' } });
  };
  try {
    await import('../extension/app.js');
    assert.equal(get('panel-create').hidden, false);
    assert.equal(get('panel-logs').hidden, true);
    get('username').value = 'kept_user';
    get('password').value = 'ui-test-password';
    tabs[1].fire('click');
    assert.equal(get('panel-create').hidden, true);
    assert.equal(get('panel-logs').hidden, false);
    assert.equal(tabs[1].getAttribute('aria-selected'), 'true');
    assert.equal(tabs[0].tabIndex, -1);
    assert.equal(get('password').value, 'ui-test-password');
    assert.equal(fetchCount, 0);
    assert.equal(tabs[1].fire('keydown', { key: 'ArrowRight' }).event.prevented, true);
    assert.equal(get('panel-create').hidden, false);
    assert.equal(tabs[0].focused, true);
    tabs[0].fire('keydown', { key: 'End' });
    assert.equal(get('panel-logs').hidden, false);
    tabs[1].fire('keydown', { key: 'Home' });
    assert.equal(get('panel-create').hidden, false);
    tabs[0].fire('keydown', { key: 'ArrowLeft' });
    assert.equal(get('panel-logs').hidden, false);
    assert.equal(tabs[1].fire('keydown', { key: 'Tab' }).event.prevented, undefined);

    await get('load-agreements').fire('click').result;
    assert.equal(fetchCount, 1);
    assert.equal(get('status-box').dataset.state, 'success');
    assert.equal(get('submit').disabled, false);
    assert.equal(get('log-empty').hidden, true);
    assert.equal(Number(get('log-count').textContent), get('logs').children.length);
    assert.ok(get('logs').children.length > 0);
    assert.equal(get('logs').children[0].children.length, 5);
    assert.equal(get('agreements').children[0].children[1].textContent, ' — <script>untrusted text</script>');
    assert.equal(get('username').value, 'kept_user');

    get('password').value = 'ui-test-password';
    get('birthday').value = '2000-03-01';
    get('gender').value = '1';
    get('consent').checked = true;
    get('signup-form').fire('submit');
    assert.equal(get('status-box').dataset.state, 'busy');
    assert.equal(get('clear').disabled, true);
    // Switching tabs while a request runs must neither reset nor cancel it.
    tabs[0].fire('click');
    tabs[1].fire('click');
    await until(() => get('status').textContent.includes('Đang chờ xác minh'));
    assert.equal(get('status-box').dataset.state, 'busy');
    assert.match(get('status').textContent, /CAPTCHA/);
    assert.equal(get('cancel').disabled, false);
    for (const listener of listeners) listener({ type: 'official-progress', runId: officialRun, event: 'official.response', status: 200, userId: 456 }, sender);
    await until(() => !get('clear').disabled);
    assert.equal(get('status-box').dataset.state, 'success');
    assert.match(get('status').textContent, /456/);
    assert.equal(stopped, true);
    assert.equal(fetchCount, 1);
    assert.equal(get('password').value, '');
    assert.equal(get('cancel').disabled, true);
    assert.equal(get('panel-create').getAttribute('aria-busy'), 'false');
    const rendered = JSON.stringify(get('logs').children);
    assert.ok(rendered.includes('Loại: captchav2'));
    assert.ok(rendered.includes('WAITING_FOR_USER'));
    for (const secret of ['ui-test-password', 'ui-secret-challenge', 'kept_user']) assert.ok(!rendered.includes(secret));
    get('clear').fire('click');
    assert.equal(get('logs').children.length, 0);
    assert.equal(get('log-count').textContent, '0');
    assert.equal(get('log-empty').hidden, false);
  } finally {
    globalThis.document = saved.document;
    globalThis.window = saved.window;
    globalThis.fetch = saved.fetch;
    globalThis.chrome = saved.chrome;
  }
});

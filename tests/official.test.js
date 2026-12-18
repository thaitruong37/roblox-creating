import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { signupOnOfficialPage } from '../extension/official-client.js';

const input = () => ({ username: 'fixture_user', password: 'fixture-secret-123', birthday: '2000-02-29', gender: 1, consent: true });
const uuid = '12345678-abcd-1234-abcd-123456789abc';
function eventBus() {
  const handlers = new Set();
  return { handlers, addListener: fn => handlers.add(fn), removeListener: fn => handlers.delete(fn), emit: (...args) => { for (const fn of handlers) fn(...args); } };
}
function mockApi(responses) {
  const messages = eventBus(), removed = eventBus(), calls = [];
  const sender = { id: 'fixture-extension', frameId: 0, tab: { id: 7 }, url: 'https://www.roblox.com/' };
  const api = {
    runtime: { id: sender.id, onMessage: messages },
    tabs: {
      onRemoved: removed,
      create: async options => { calls.push(options); return { id: 7 }; },
      sendMessage: async (id, message) => {
        calls.push({ id, ...message });
        if (message.type === 'official-ping') return { ready: true };
        if (message.type === 'official-stop') return { stopped: true };
        for (const response of responses) queueMicrotask(() => messages.emit({ type: 'official-progress', runId: message.runId, ...response }, sender));
        return { accepted: true };
      },
    },
  };
  return { api, calls, messages, removed, sender };
}

test('official flow waits through CAPTCHA then accepts only explicit signup userId', async () => {
  const fixture = mockApi([
    { event: 'official.filled' }, { event: 'official.submitted' },
    { event: 'official.response', status: 403, csrfRetry: true },
    { event: 'official.response', status: 403, challenge: true, challengeType: 'captchav2', token: 'never-forward' },
    { event: 'official.response', status: 200, userId: 42 },
  ]);
  const progress = [];
  assert.deepEqual(await signupOnOfficialPage(input(), { api: fixture.api, onProgress: entry => progress.push(entry) }), { userId: 42 });
  assert.ok(progress.some(e => e.outcome === 'WAITING_FOR_USER'));
  assert.ok(progress.some(e => e.event === 'csrf.retry'));
  assert.ok(!JSON.stringify(progress).includes('never-forward'));
  assert.equal(fixture.calls.filter(c => c.type === 'official-fill').length, 1);
  assert.equal(fixture.calls.at(-1).type, 'official-stop');
  assert.equal(fixture.messages.handlers.size, 0);
  assert.equal(fixture.removed.handlers.size, 0);
});

test('official flow rejects unconfirmed success, rate limit and changed form', async () => {
  for (const [response, code] of [
    [{ event: 'official.response', status: 200 }, 'SIGNUP_RESPONSE_UNCONFIRMED'],
    [{ event: 'official.response', status: 429 }, 'RATE_LIMITED'],
    [{ event: 'official.failed', outcome: 'OFFICIAL_FORM_CHANGED' }, 'OFFICIAL_FORM_CHANGED'],
    [{ event: 'official.response', status: 0 }, 'NETWORK_OR_TIMEOUT'],
  ]) {
    const fixture = mockApi([response]);
    await assert.rejects(signupOnOfficialPage(input(), { api: fixture.api }), { code });
    assert.equal(fixture.calls.filter(c => c.type === 'official-fill').length, 1);
  }
});

test('official flow ignores foreign sender, wrong tab/frame and wrong run', async () => {
  const fixture = mockApi([]);
  fixture.api.tabs.sendMessage = async (_id, message) => {
    if (message.type === 'official-ping') return { ready: true };
    if (message.type === 'official-stop') return {};
    queueMicrotask(() => {
      const response = { type: 'official-progress', runId: message.runId, event: 'official.response', status: 200, userId: 99 };
      for (const patch of [{ id: 'other' }, { frameId: 1 }, { tab: { id: 8 } }, { url: 'https://attacker.invalid/' }]) fixture.messages.emit(response, { ...fixture.sender, ...patch });
      fixture.messages.emit({ ...response, runId: uuid }, fixture.sender);
      fixture.messages.emit({ ...response, userId: 5 }, fixture.sender);
    });
    return { accepted: true };
  };
  assert.deepEqual(await signupOnOfficialPage(input(), { api: fixture.api }), { userId: 5 });
});

test('official flow aborts while waiting for user, cleans listeners and does not close tab', async () => {
  const fixture = mockApi([{ event: 'official.response', status: 403, challenge: true }]);
  const controller = new AbortController();
  await assert.rejects(signupOnOfficialPage(input(), {
    api: fixture.api, signal: controller.signal,
    onProgress: entry => { if (entry.event === 'verification.required') controller.abort(); },
  }), { code: 'CANCELLED' });
  assert.equal(fixture.messages.handlers.size, 0);
  assert.equal(fixture.calls.at(-1).type, 'official-stop');
});

test('official page timeout/tab close are errors, not signup success', async () => {
  const unavailable = mockApi([]);
  unavailable.api.tabs.sendMessage = async () => { throw new Error('No receiver'); };
  await assert.rejects(signupOnOfficialPage(input(), { api: unavailable.api, readyTimeoutMs: 0 }), { code: 'OFFICIAL_PAGE_UNAVAILABLE' });
  const timed = mockApi([]);
  await assert.rejects(signupOnOfficialPage(input(), { api: timed.api, sessionTimeoutMs: 10 }), { code: 'OFFICIAL_TIMEOUT' });
  const closed = mockApi([]);
  await assert.rejects(signupOnOfficialPage(input(), {
    api: closed.api, onProgress: e => { if (e.event === 'official.opened') closed.removed.emit(7); },
  }), { code: 'OFFICIAL_TAB_CLOSED' });
});

async function source(name) { return readFile(new URL(`../extension/${name}`, import.meta.url), 'utf8'); }
function pageContext(extra = {}) {
  const callbacks = [], posted = [];
  const page = {
    addEventListener: (type, fn) => { if (type === 'message') callbacks.push(fn); },
    postMessage: data => { posted.push(data); for (const callback of callbacks) callback({ source: page, origin: 'https://www.roblox.com', data }); },
    ...extra,
  };
  page.top = page;
  const context = vm.createContext({ window: page, location: { origin: 'https://www.roblox.com', href: 'https://www.roblox.com/' }, URL, console, ...extra });
  return { context, page, posted };
}

test('MAIN observer preserves fetch response, emits only safe classification and success gate', async () => {
  class FakeXHR { open() {} send() {} }
  const responses = [
    Response.json({}, { status: 403, headers: { 'rblx-challenge-type': 'captchav2', 'rblx-challenge-id': 'secret-id' } }),
    Response.json({ userId: 34, token: 'secret-token' }),
  ];
  const originals = [...responses];
  const { context, page, posted } = pageContext({ XMLHttpRequest: FakeXHR });
  page.fetch = async () => responses.shift();
  vm.runInContext(await source('official-target.js'), context);
  vm.runInContext(await source('signup-observer.js'), context);
  page.postMessage({ channel: 'roblox-signup-lab-v1', type: 'arm', runId: uuid });
  const first = await page.fetch('https://auth.roblox.com/v2/signup', { method: 'POST' });
  assert.equal(first, originals[0]);
  await new Promise(resolve => setImmediate(resolve));
  const challenge = posted.find(e => e.type === 'signup-response');
  assert.equal(challenge.challenge, true);
  assert.equal(challenge.challengeType, 'captchav2');
  assert.ok(!JSON.stringify(posted).includes('secret-id'));
  const second = await page.fetch('https://auth.roblox.com/v2/signup', { method: 'POST' });
  assert.equal(second, originals[1]);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(posted.filter(e => e.type === 'signup-response').at(-1).userId, 34);
  assert.equal((await second.json()).token, 'secret-token');
  assert.ok(!JSON.stringify(posted).includes('secret-token'));
  page.postMessage({ channel: 'roblox-signup-lab-v1', type: 'disarm', runId: uuid });
});

test('MAIN XHR observer observes POST only and never reads request payload', async () => {
  class FakeXHR {
    open() {}
    addEventListener(type, fn) { this.listener = fn; }
    send(body) { this.sent = body; }
    getResponseHeader() { return null; }
  }
  const { context, page, posted } = pageContext({ XMLHttpRequest: FakeXHR });
  page.fetch = async () => Response.json({});
  vm.runInContext(await source('official-target.js'), context);
  vm.runInContext(await source('signup-observer.js'), context);
  page.postMessage({ channel: 'roblox-signup-lab-v1', type: 'arm', runId: uuid });
  const xhr = new FakeXHR();
  xhr.open('POST', 'https://auth.roblox.com/v2/signup?urlLocale=en_us');
  xhr.send('request-secret');
  xhr.status = 200;
  xhr.responseType = 'json';
  xhr.response = { userId: 77, token: 'response-secret' };
  xhr.listener();
  assert.equal(xhr.sent, 'request-secret');
  assert.equal(posted.at(-1).userId, 77);
  assert.ok(!JSON.stringify(posted).includes('secret'));
  const other = new FakeXHR();
  other.open('GET', 'https://auth.roblox.com/v2/signup');
  other.send();
  assert.equal(other.listener, undefined);
});

// Native input/select setter behavior is approximated here, not a React compatibility claim.
test('isolated script fills measured form, respects native disabled submit and sends no credentials to MAIN', async () => {
  class Input {
    constructor() { this._value = ''; this.disabled = false; this.type = 'text'; }
    get value() { return this._value; }
    set value(value) { this._value = value; }
    dispatchEvent() {}
    click() { this.checked = !this.checked; }
  }
  class Select extends Input {
    constructor(values) { super(); this.options = values.map(value => ({ value: String(value) })); }
    get value() { return super.value; }
    set value(value) { super.value = value; }
  }
  const controls = {
    '#signup-username': new Input(), '#signup-password': new Input(),
    '#YearDropdown': new Select([2000]), '#MonthDropdown': new Select(['Feb']), '#DayDropdown': new Select(['29']),
    '#signup-checkbox': Object.assign(new Input(), { type: 'checkbox', checked: false }),
    '#signup-button': { disabled: false, getAttribute: () => null, click() { this.clicked = true; } },
  };
  const listener = eventBus(), progress = [];
  const chrome = { runtime: { id: 'test', getURL: file => `chrome-extension://test/${file}`, onMessage: listener, sendMessage: async fields => { progress.push(fields); } } };
  const { context, page, posted } = pageContext({ chrome, HTMLInputElement: Input, HTMLSelectElement: Select, document: { querySelector: id => controls[id] }, Event, setTimeout, clearTimeout, Date });
  vm.runInContext(await source('official-target.js'), context);
  // Simulate only the observer handshake; do not simulate CAPTCHA completion.
  page.addEventListener('message', event => {
    if (event.data.type === 'arm') page.postMessage({ ...event.data, type: 'observer-ready' });
  });
  vm.runInContext(await source('signup-content.js'), context);
  let accepted;
  listener.emit({ type: 'official-fill', runId: uuid, input: input() }, { id: 'test', url: 'chrome-extension://test/index.html' }, value => { accepted = value; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(accepted.accepted, true);
  assert.equal(controls['#signup-username'].value, 'fixture_user');
  assert.equal(controls['#signup-password'].value, input().password);
  assert.equal(controls['#MonthDropdown'].value, 'Feb');
  assert.equal(controls['#signup-checkbox'].checked, true);
  assert.equal(controls['#signup-button'].clicked, true);
  assert.ok(progress.some(e => e.event === 'official.submitted'));
  assert.ok(!JSON.stringify(posted).includes(input().password));
  listener.emit({ type: 'official-stop', runId: uuid }, { id: 'test', url: 'chrome-extension://test/index.html' }, () => {});
  assert.equal(controls['#signup-password'].value, '');
  delete controls['#signup-button'].clicked;
  controls['#signup-button'].disabled = true;
  const countBefore = progress.filter(e => e.event === 'official.submitted').length;
  listener.emit({ type: 'official-fill', runId: uuid, input: input() }, { id: 'test', url: 'chrome-extension://test/index.html' }, () => {});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(controls['#signup-button'].clicked, undefined);
  listener.emit({ type: 'official-stop', runId: uuid }, { id: 'test', url: 'chrome-extension://test/index.html' }, () => {});
  await new Promise(resolve => setTimeout(resolve, 110));
  assert.equal(controls['#signup-button'].clicked, undefined);
  assert.equal(progress.filter(e => e.event === 'official.submitted').length, countBefore);
});

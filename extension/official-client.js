import { FlowError, validateInput } from './core.js';

// UI owns the job; closing/reloading it ends monitoring. No credentials are persisted.
export async function signupOnOfficialPage(input, { signal, onProgress = () => {}, api = globalThis.chrome, readyTimeoutMs = 45000, sessionTimeoutMs = 600000 } = {}) {
  validateInput(input);
  if (!api?.tabs || !api?.runtime) throw new FlowError('EXTENSION_REQUIRED');
  if (signal?.aborted) throw new FlowError('CANCELLED');
  const runId = crypto.randomUUID();
  let tabId, settled = false, timer, resolve, reject;
  const result = new Promise((yes, no) => { resolve = yes; reject = no; });
  // Attach a handler immediately: tab creation or a message may fail before result is awaited.
  result.catch(() => {});
  const finish = (error, value) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    if (error) reject(error); else resolve(value);
  };
  const fail = code => finish(new FlowError(code));
  const progress = (event, fields = {}) => onProgress({ event, step: 'signup', ...fields });
  const onMessage = (message, sender) => {
    if (settled || sender.id !== api.runtime.id || sender.frameId !== 0 || sender.tab?.id !== tabId || message?.type !== 'official-progress' || message.runId !== runId) return;
    try { if (new URL(sender.url).origin !== 'https://www.roblox.com') return; } catch { return; }
    if (message.event === 'official.filled' || message.event === 'official.submitted') {
      progress(message.event);
      return;
    }
    if (message.event === 'official.failed') {
      fail(['OFFICIAL_FORM_CHANGED', 'OFFICIAL_INVALID_INPUT'].includes(message.outcome) ? message.outcome : 'OFFICIAL_FORM_CHANGED');
      return;
    }
    if (message.event !== 'official.response' || !Number.isInteger(message.status) || message.status < 0 || message.status > 599) return;
    progress('official.response', { status: message.status });
    if (message.challenge === true) {
      progress('verification.required', { outcome: 'WAITING_FOR_USER', challengeType: ['captchav2', 'unknown', 'missing'].includes(message.challengeType) ? message.challengeType : 'unknown' });
      return;
    }
    if (message.csrfRetry === true && message.status === 403) { progress('csrf.retry'); return; }
    if (message.status >= 200 && message.status < 300) {
      if (!Number.isSafeInteger(message.userId) || message.userId <= 0) { fail('SIGNUP_RESPONSE_UNCONFIRMED'); return; }
      progress('signup.result', { outcome: 'API_REPORTED_SUCCESS' });
      finish(null, { userId: message.userId });
      return;
    }
    fail(message.status === 0 ? 'NETWORK_OR_TIMEOUT' : message.status === 429 ? 'RATE_LIMITED' : `HTTP_${message.status}`);
  };
  const onRemoved = id => { if (id === tabId) fail('OFFICIAL_TAB_CLOSED'); };
  const onAbort = () => fail('CANCELLED');
  api.runtime.onMessage.addListener(onMessage);
  api.tabs.onRemoved.addListener(onRemoved);
  signal?.addEventListener('abort', onAbort, { once: true });
  timer = setTimeout(() => fail('OFFICIAL_TIMEOUT'), sessionTimeoutMs);
  try {
    const tab = await api.tabs.create({ url: 'https://www.roblox.com/', active: true });
    tabId = tab.id;
    if (!Number.isInteger(tabId)) throw new FlowError('OFFICIAL_TAB_FAILED');
    if (signal?.aborted) fail('CANCELLED');
    progress('official.opened');
    const readyDeadline = Date.now() + readyTimeoutMs;
    let ready = false;
    while (!settled && Date.now() < readyDeadline) {
      try { ready = (await api.tabs.sendMessage(tabId, { type: 'official-ping' }, { frameId: 0 }))?.ready === true; }
      catch {}
      if (ready) break;
      await new Promise(done => setTimeout(done, 250));
    }
    if (!settled && !ready) fail('OFFICIAL_PAGE_UNAVAILABLE');
    if (!settled) {
      const accepted = await api.tabs.sendMessage(tabId, { type: 'official-fill', runId, input: { ...input } }, { frameId: 0 });
      if (accepted?.accepted !== true) fail('OFFICIAL_TAB_FAILED');
    }
    return await result;
  } catch (error) {
    finish(error instanceof FlowError ? error : new FlowError('OFFICIAL_TAB_FAILED'));
    return await result;
  } finally {
    clearTimeout(timer);
    api.runtime.onMessage.removeListener(onMessage);
    api.tabs.onRemoved.removeListener(onRemoved);
    signal?.removeEventListener('abort', onAbort);
    if (Number.isInteger(tabId)) {
      try { await api.tabs.sendMessage(tabId, { type: 'official-stop', runId }, { frameId: 0 }); } catch {}
    }
    // Do not close the official tab or log the user out; signup may have completed server-side.
  }
}

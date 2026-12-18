// ISOLATED world. Credentials arrive only through extension messaging, never window.postMessage.
(() => {
  const target = globalThis.RobloxSignupTarget;
  if (location.origin !== target.origin || window.top !== window) return;
  let activeRun = null;
  let observerRun = null;
  let expiry;
  function stop() {
    if (activeRun) arm('disarm', activeRun);
    activeRun = null;
    observerRun = null;
    clearTimeout(expiry);
    const password = document.querySelector(target.password);
    if (password instanceof HTMLInputElement && !password.disabled) setValue(password, '');
  }
  const validRun = value => typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value);
  const trusted = sender => sender.id === chrome.runtime.id && sender.url === chrome.runtime.getURL('index.html');
  const send = fields => chrome.runtime.sendMessage({ type: 'official-progress', runId: activeRun, ...fields }).catch(() => {});
  function arm(type, runId) { window.postMessage({ channel: target.channel, type, runId }, target.origin); }
  async function waitFor(check, runId, timeout) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (activeRun !== runId) throw new Error('CANCELLED');
      const result = check();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('OFFICIAL_FORM_CHANGED');
  }
  function setValue(element, value) {
    if (!element || element.disabled) throw new Error('OFFICIAL_FORM_CHANGED');
    const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
    element.dispatchEvent(new Event('blur', { bubbles: true }));
  }
  function setDate(selector, value) {
    const select = document.querySelector(selector);
    if (!(select instanceof HTMLSelectElement)) throw new Error('OFFICIAL_FORM_CHANGED');
    const option = [...select.options].find(option => !option.disabled && option.value !== '' &&
      (typeof value === 'number' ? Number(option.value) === value : option.value === value));
    if (!option) throw new Error('OFFICIAL_FORM_CHANGED');
    setValue(select, option.value);
  }
  async function fill(input, runId) {
    try {
      if (!input || !/^[A-Za-z0-9_]{3,20}$/.test(input.username) || typeof input.password !== 'string' || input.password.length < 8 || input.password.length > 1024 || !/^\d{4}-\d{2}-\d{2}$/.test(input.birthday) || ![1, 2, 3].includes(input.gender) || input.consent !== true) throw new Error('OFFICIAL_INVALID_INPUT');
      const date = new Date(`${input.birthday}T00:00:00.000Z`);
      if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== input.birthday || date > new Date() || date.getUTCFullYear() < 1900) throw new Error('OFFICIAL_INVALID_INPUT');
      await waitFor(() => [target.username, target.password, target.month, target.day, target.year, target.submit].every(selector => document.querySelector(selector)), runId, target.formTimeoutMs);
      arm('arm', runId);
      await waitFor(() => observerRun === runId, runId, 2000);
      setDate(target.year, date.getUTCFullYear());
      setDate(target.month, target.monthValues[date.getUTCMonth()]);
      setDate(target.day, date.getUTCDate());
      setValue(document.querySelector(target.username), input.username);
      setValue(document.querySelector(target.password), input.password);
      if (input.gender !== 1) {
        const button = document.querySelector(input.gender === 2 ? target.male : target.female);
        if (!button || button.disabled) throw new Error('OFFICIAL_FORM_CHANGED');
        button.click();
      }
      const consent = document.querySelector(target.consent);
      if (consent && (!(consent instanceof HTMLInputElement) || consent.type !== 'checkbox' || consent.disabled)) throw new Error('OFFICIAL_FORM_CHANGED');
      if (consent && !consent.checked) consent.click();
      send({ event: 'official.filled' });
      await waitFor(() => {
        const button = document.querySelector(target.submit);
        return button && !button.disabled && button.getAttribute('aria-disabled') !== 'true' && button;
      }, runId, target.validationTimeoutMs);
      if (activeRun !== runId) return;
      send({ event: 'official.submitted' });
      document.querySelector(target.submit).click();
    } catch (error) {
      if (activeRun === runId) {
        const outcome = ['OFFICIAL_INVALID_INPUT', 'OFFICIAL_FORM_CHANGED'].includes(error.message) ? error.message : 'OFFICIAL_FORM_CHANGED';
        send({ event: 'official.failed', outcome });
        stop();
      }
    } finally { if (input) input.password = ''; }
  }
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (!trusted(sender)) return;
    if (message?.type === 'official-ping') { respond({ ready: true }); return; }
    if (message?.type === 'official-stop' && message.runId === activeRun) {
      stop();
      respond({ stopped: true });
      return;
    }
    if (message?.type !== 'official-fill' || !validRun(message.runId)) return;
    if (activeRun) { respond({ accepted: false }); return; }
    activeRun = message.runId;
    observerRun = null;
    expiry = setTimeout(stop, target.sessionTimeoutMs);
    respond({ accepted: true });
    void fill(message.input, activeRun);
  });
  window.addEventListener('message', event => {
    if (event.source !== window || event.origin !== target.origin) return;
    const data = event.data;
    if (data?.channel !== target.channel || data.runId !== activeRun || !activeRun) return;
    if (data.type === 'observer-ready') { observerRun = activeRun; return; }
    if (data.type !== 'signup-response') return;
    if (!Number.isInteger(data.status) || data.status < 0 || data.status > 599 || typeof data.challenge !== 'boolean' || typeof data.csrfRetry !== 'boolean') return;
    const fields = { event: 'official.response', status: data.status, challenge: data.challenge, csrfRetry: data.csrfRetry,
      challengeType: ['captchav2', 'unknown', 'missing'].includes(data.challengeType) ? data.challengeType : 'unknown' };
    if (Number.isSafeInteger(data.userId) && data.userId > 0 && data.status >= 200 && data.status < 300) fields.userId = data.userId;
    send(fields);
  });
})();

// MAIN-world, read-only observation of signup responses. Never reads request bodies or changes challenges.
(() => {
  const target = globalThis.RobloxSignupTarget;
  if (location.origin !== target.origin || window.top !== window) return;
  let activeRun = null;
  const validRun = value => typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value);
  window.addEventListener('message', event => {
    if (event.source !== window || event.origin !== target.origin || event.data?.channel !== target.channel) return;
    if (event.data.type === 'arm' && validRun(event.data.runId)) {
      activeRun = event.data.runId;
      window.postMessage({ channel: target.channel, type: 'observer-ready', runId: activeRun }, target.origin);
    }
    if (event.data.type === 'disarm' && event.data.runId === activeRun) activeRun = null;
  });
  function isSignup(url, method) {
    try {
      const parsed = new URL(url, location.href);
      return String(method).toUpperCase() === 'POST' && parsed.origin === target.signupOrigin && parsed.pathname === target.signupPath;
    } catch { return false; }
  }
  function publish(runId, status, headers, body) {
    if (!runId || runId !== activeRun) return;
    const rawType = headers('rblx-challenge-type');
    const challenge = Boolean(rawType || headers('rblx-challenge-id') || headers('rblx-challenge-metadata'));
    const challengeType = rawType?.trim().toLowerCase() === 'captchav2' ? 'captchav2' : rawType ? 'unknown' : 'missing';
    const data = { channel: target.channel, type: 'signup-response', runId, status, challenge, challengeType,
      csrfRetry: status === 403 && !challenge && Boolean(headers('x-csrf-token')) };
    if (status >= 200 && status < 300 && Number.isSafeInteger(body?.userId) && body.userId > 0) data.userId = body.userId;
    window.postMessage(data, target.origin);
  }
  const originalFetch = window.fetch;
  window.fetch = function(resource, options) {
    const runId = activeRun;
    const matches = runId && isSignup(typeof resource === 'string' || resource instanceof URL ? String(resource) : resource?.url, options?.method ?? resource?.method ?? 'GET');
    const promise = originalFetch.apply(this, arguments);
    if (matches) promise.then(async response => {
      let body;
      if (response.ok) { try { body = await response.clone().json(); } catch {} }
      publish(runId, response.status, name => response.headers.get(name), body);
    }, () => publish(runId, 0, () => null)).catch(() => {});
    return promise;
  };
  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;
  const requests = new WeakMap();
  XMLHttpRequest.prototype.open = function(method, url) {
    requests.set(this, isSignup(url, method));
    return originalOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function() {
    const runId = activeRun;
    if (runId && requests.get(this)) this.addEventListener('loadend', () => {
      let body;
      try {
        if (this.status >= 200 && this.status < 300) body = this.responseType === 'json' ? this.response : JSON.parse(this.responseText);
        publish(runId, this.status, name => this.getResponseHeader(name), body);
      } catch {}
    }, { once: true });
    return originalSend.apply(this, arguments);
  };
})();

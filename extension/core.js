// Endpoint/schema observed in resources/roblox_har.har; see README for provenance.
export const TARGET = Object.freeze({
  username: 'https://auth.roblox.com/v1/usernames/validate?urlLocale=en_us',
  password: 'https://auth.roblox.com/v2/passwords/validate?urlLocale=en_us',
  signup: 'https://auth.roblox.com/v2/signup?urlLocale=en_us',
  agreements: 'https://apis.roblox.com/user-agreements/v1/agreements-resolution-signup/web',
  nonce: 'https://apis.roblox.com/hba-service/v1/getServerNonce',
  timeoutMs: 25000,
});

export class FlowError extends Error {
  constructor(code) { super(code); this.code = code; }
}

// Only explicitly allowed diagnostic fields can leave the flow. No raw bodies/headers.
export function createLog(onEntry = () => {}) {
  const entries = [];
  return {
    entries,
    add(event, fields = {}) {
      const row = { time: new Date().toISOString(), event };
      for (const key of ['step', 'status', 'durationMs', 'attempt', 'code', 'outcome']) {
        if (['string', 'number'].includes(typeof fields[key])) row[key] = fields[key];
      }
      if (['captchav2', 'unknown', 'missing'].includes(fields.challengeType)) row.challengeType = fields.challengeType;
      if (['complete', 'partial'].includes(fields.challengeHeaders)) row.challengeHeaders = fields.challengeHeaders;
      entries.push(row);
      if (entries.length > 500) entries.shift();
      onEntry(row);
    },
  };
}

export function validateInput(input, now = new Date()) {
  if (!/^[A-Za-z0-9_]{3,20}$/.test(input.username)) throw new FlowError('INVALID_USERNAME');
  if (typeof input.password !== 'string' || input.password.length < 8) throw new FlowError('INVALID_PASSWORD');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.birthday)) throw new FlowError('INVALID_BIRTHDAY');
  const date = new Date(`${input.birthday}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== input.birthday || date > now || date.getUTCFullYear() < 1900) throw new FlowError('INVALID_BIRTHDAY');
  if (![1, 2, 3].includes(input.gender)) throw new FlowError('INVALID_GENDER');
  if (input.consent !== true) throw new FlowError('CONSENT_REQUIRED');
  return date.toISOString();
}

const base64 = buffer => btoa(String.fromCharCode(...new Uint8Array(buffer)));
export async function makeIntent(nonce, cryptoApi = globalThis.crypto) {
  if (typeof nonce !== 'string' || !nonce || nonce.length > 16384) throw new FlowError('INVALID_NONCE');
  const keys = await cryptoApi.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const clientPublicKey = base64(await cryptoApi.subtle.exportKey('spki', keys.publicKey));
  const clientEpochTimestamp = Math.floor(Date.now() / 1000);
  const message = new TextEncoder().encode([clientPublicKey, clientEpochTimestamp, nonce].join('|'));
  const signature = await cryptoApi.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.privateKey, message);
  return { clientPublicKey, clientEpochTimestamp, serverNonce: nonce, saiSignature: base64(signature) };
}

export function createClient({ fetchImpl = globalThis.fetch, log, signal } = {}) {
  let csrf;
  async function request(step, body) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      const started = performance.now();
      log.add('request.start', { step, attempt });
      let response;
      try {
        const headers = { Accept: 'application/json' };
        if (body !== undefined) headers['Content-Type'] = 'application/json';
        if (csrf && body !== undefined) headers['x-csrf-token'] = csrf;
        response = await fetchImpl(TARGET[step], {
          method: body === undefined ? 'GET' : 'POST', headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          credentials: 'omit', cache: 'no-store', redirect: 'error',
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(TARGET.timeoutMs)]) : AbortSignal.timeout(TARGET.timeoutMs),
        });
      } catch {
        log.add('request.failed', { step, outcome: signal?.aborted ? 'CANCELLED' : 'NETWORK_OR_TIMEOUT' });
        throw new FlowError(signal?.aborted ? 'CANCELLED' : 'NETWORK_OR_TIMEOUT');
      }
      log.add('request.end', { step, status: response.status, durationMs: Math.round(performance.now() - started), attempt });
      if (response.headers.has('rblx-challenge-type') || response.headers.has('rblx-challenge-id') || response.headers.has('rblx-challenge-metadata')) {
        const type = response.headers.get('rblx-challenge-type')?.trim().toLowerCase();
        // Only the type observed in the supplied HAR is named; never log arbitrary header values.
        const challengeType = type === 'captchav2' ? 'captchav2' : type ? 'unknown' : 'missing';
        const complete = ['rblx-challenge-type', 'rblx-challenge-id', 'rblx-challenge-metadata']
          .every(name => Boolean(response.headers.get(name)?.trim()));
        log.add('verification.required', {
          step, outcome: 'CHALLENGE_REQUIRED', challengeType,
          challengeHeaders: complete ? 'complete' : 'partial',
        });
        const error = new FlowError('CHALLENGE_REQUIRED');
        error.challengeType = challengeType;
        throw error;
      }
      if (response.status === 429) throw new FlowError('RATE_LIMITED');
      const token = response.headers.get('x-csrf-token');
      if (response.status === 403 && token && attempt === 1 && body !== undefined) {
        csrf = token;
        log.add('csrf.retry', { step });
        continue;
      }
      if (!response.ok) throw new FlowError(`HTTP_${response.status}`);
      try { return await response.json(); }
      catch { throw new FlowError('INVALID_JSON'); }
    }
    throw new FlowError('CSRF_FAILED');
  }
  return {
    async agreements() {
      const data = await request('agreements');
      if (!Array.isArray(data) || !data.length || data.length > 30 || !data.every(a =>
        a && typeof a.id === 'string' && a.id.length > 0 && typeof a.agreementBodyText === 'string' &&
        typeof a.displayUrl === 'string' && a.displayUrl.startsWith('https://en.help.roblox.com/') &&
        typeof a.agreementType === 'string')) throw new FlowError('AGREEMENTS_SCHEMA_CHANGED');
      return data.map(({ id, agreementBodyText, displayUrl, agreementType }) => ({ id, agreementBodyText, displayUrl, agreementType }));
    },
    async signup(input, agreements) {
      const birthday = validateInput(input);
      if (!Array.isArray(agreements) || !agreements.length || !agreements.every(a => typeof a.id === 'string' && a.id)) throw new FlowError('AGREEMENTS_REQUIRED');
      for (const [step, body] of [
        ['username', { username: input.username, birthday, context: 'Signup' }],
        ['password', { username: input.username, password: input.password }],
      ]) {
        const result = await request(step, body);
        if (typeof result?.code !== 'number') throw new FlowError('VALIDATION_SCHEMA_CHANGED');
        log.add('validation.result', { step, code: result.code });
        if (result.code !== 0) throw new FlowError(step === 'username' ? 'USERNAME_REJECTED' : 'PASSWORD_REJECTED');
      }
      const intent = await makeIntent(await request('nonce'));
      log.add('intent.ready');
      const result = await request('signup', {
        username: input.username, password: input.password, birthday, gender: input.gender,
        isTosAgreementBoxChecked: true, agreementIds: agreements.map(a => a.id),
        // shortcut: official-page audit text is not replicated; validate acceptance against a live signup before release.
        auditSystemContent: { capturedAuditContent: {}, additionalAuditContent: {} },
        secureAuthenticationIntent: intent,
      });
      // No successful signup response exists in the supplied HAR; this is a strict, unverified success gate.
      if (!Number.isSafeInteger(result?.userId) || result.userId <= 0) throw new FlowError('SIGNUP_RESPONSE_UNCONFIRMED');
      log.add('signup.result', { outcome: 'API_REPORTED_SUCCESS' });
      return { userId: result.userId };
    },
  };
}

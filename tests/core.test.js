import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient, createLog, validateInput, makeIntent, TARGET } from '../extension/core.js';

const input = () => ({ username: 'example_user', password: 'secret-test-only-123', birthday: '2000-03-01', gender: 1, consent: true });
const agreements = [{ id: 'test-agreement' }];
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
function setup(replies) {
  const calls = [], log = createLog();
  const client = createClient({ log, fetchImpl: async (url, options) => {
    calls.push({ url, options });
    const next = replies.shift();
    if (next instanceof Error) throw next;
    assert.ok(next, 'Unexpected API request');
    return next;
  } });
  return { client, calls, log };
}
const beforeSignup = () => [json({ code: 0 }), json({ code: 0 }), json('fresh-test-nonce')];

test('valid input, leap dates, future date and required consent', () => {
  assert.equal(validateInput(input()), '2000-03-01T00:00:00.000Z');
  for (const patch of [{ birthday: '2025-02-29' }, { birthday: '9999-01-01' }, { consent: false }, { username: 'a' }, { gender: 0 }, { password: 'short' }]) {
    assert.throws(() => validateInput({ ...input(), ...patch }));
  }
});

test('fresh SAI signature verifies with exported public key', async () => {
  const intent = await makeIntent('nonce-for-crypto-test');
  const decode = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('spki', decode(intent.clientPublicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const data = new TextEncoder().encode([intent.clientPublicKey, intent.clientEpochTimestamp, intent.serverNonce].join('|'));
  assert.equal(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, decode(intent.saiSignature), data), true);
  await assert.rejects(makeIntent(''), { code: 'INVALID_NONCE' });
});

test('full mocked flow sends validated data and uses a strict success gate', async () => {
  const { client, calls, log } = setup([...beforeSignup(), json({ userId: 1234, token: 'do-not-log' })]);
  assert.deepEqual(await client.signup(input(), agreements), { userId: 1234 });
  const body = JSON.parse(calls.at(-1).options.body);
  assert.equal(body.password, input().password);
  assert.deepEqual(body.agreementIds, ['test-agreement']);
  assert.equal(body.secureAuthenticationIntent.serverNonce, 'fresh-test-nonce');
  assert.equal(calls.at(-1).url, TARGET.signup);
  assert.ok(calls.every(c => c.options.credentials === 'omit' && c.options.redirect === 'error'));
  const output = JSON.stringify(log.entries);
  for (const secret of [input().password, input().username, input().birthday, 'fresh-test-nonce', 'do-not-log', body.secureAuthenticationIntent.saiSignature]) assert.ok(!output.includes(secret));
});

test('CAPTCHA/challenge stops without retrying or logging challenge secrets', async () => {
  const { client, calls, log } = setup([...beforeSignup(), json({ errors: [{ message: 'private-response' }] }, 403, {
    'rblx-challenge-type': 'captchav2', 'rblx-challenge-id': 'private-challenge', 'rblx-challenge-metadata': 'private-metadata', 'x-csrf-token': 'private-csrf',
  })]);
  await assert.rejects(client.signup(input(), agreements), { code: 'CHALLENGE_REQUIRED' });
  assert.equal(calls.length, 4);
  assert.deepEqual(log.entries.find(e => e.event === 'verification.required'), {
    time: log.entries.find(e => e.event === 'verification.required').time,
    event: 'verification.required', step: 'signup', outcome: 'CHALLENGE_REQUIRED',
    challengeType: 'captchav2', challengeHeaders: 'complete',
  });
  assert.ok(!JSON.stringify(log.entries).includes('private-'));
});

test('unknown or incomplete challenge headers stop safely without leaking arbitrary values', async () => {
  for (const [headers, expectedType] of [
    [{ 'rblx-challenge-type': 'private-unrecognized-value' }, 'unknown'],
    [{ 'rblx-challenge-id': 'private-id-only' }, 'missing'],
    [{ 'rblx-challenge-type': 'captchav2', 'rblx-challenge-metadata': 'private-metadata-only' }, 'captchav2'],
  ]) {
    const { client, calls, log } = setup([json({}, 403, { ...headers, 'x-csrf-token': 'private-csrf' })]);
    await assert.rejects(client.signup(input(), agreements), { code: 'CHALLENGE_REQUIRED', challengeType: expectedType });
    const entry = log.entries.find(e => e.event === 'verification.required');
    assert.equal(entry.challengeType, expectedType);
    assert.equal(entry.challengeHeaders, 'partial');
    assert.equal(calls.length, 1);
    assert.ok(!JSON.stringify(log.entries).includes('private-'));
  }
});

test('challenge diagnostics log accepts only allowlisted classifications', () => {
  const log = createLog();
  log.add('verification.required', { challengeType: 'private-secret', challengeHeaders: 'private-secret' });
  assert.equal(log.entries[0].challengeType, undefined);
  assert.equal(log.entries[0].challengeHeaders, undefined);
});

test('CSRF retry is bounded and only retries the current POST', async () => {
  const { client, calls, log } = setup([json({}, 403, { 'x-csrf-token': 'csrf-secret' }), ...beforeSignup(), json({ userId: 7 })]);
  await client.signup(input(), agreements);
  assert.equal(calls.length, 5);
  assert.equal(calls[1].options.headers['x-csrf-token'], 'csrf-secret');
  assert.equal(log.entries.filter(e => e.event === 'csrf.retry').length, 1);
  assert.ok(!JSON.stringify(log.entries).includes('csrf-secret'));
});

test('repeated CSRF failure stops after two attempts', async () => {
  const { client, calls } = setup([json({}, 403, { 'x-csrf-token': 'x' }), json({}, 403, { 'x-csrf-token': 'y' })]);
  await assert.rejects(client.signup(input(), agreements), { code: 'HTTP_403' });
  assert.equal(calls.length, 2);
});

test('429 is not automatically retried', async () => {
  const { client, calls } = setup([json({}, 429)]);
  await assert.rejects(client.signup(input(), agreements), { code: 'RATE_LIMITED' });
  assert.equal(calls.length, 1);
});

test('network error is sanitized', async () => {
  const { client, log } = setup([new Error('secret-test-only-123')]);
  await assert.rejects(client.signup(input(), agreements), { code: 'NETWORK_OR_TIMEOUT' });
  assert.ok(!JSON.stringify(log.entries).includes(input().password));
});

test('invalid JSON and unknown successful signup response are not success', async () => {
  const invalid = setup([new Response('<html>gateway</html>')]);
  await assert.rejects(invalid.client.signup(input(), agreements), { code: 'INVALID_JSON' });
  const unknown = setup([...beforeSignup(), json({})]);
  await assert.rejects(unknown.client.signup(input(), agreements), { code: 'SIGNUP_RESPONSE_UNCONFIRMED' });
});

test('server validation rejection prevents signup', async () => {
  const { client, calls } = setup([json({ code: 4 })]);
  await assert.rejects(client.signup(input(), agreements), { code: 'USERNAME_REJECTED' });
  assert.equal(calls.length, 1);
});

test('agreements loaded from API and untrusted display URL rejected', async () => {
  const agreement = { id: 'current', agreementBodyText: 'Terms', displayUrl: 'https://en.help.roblox.com/hc/en-us/articles/example', agreementType: 'TermsOfService' };
  assert.deepEqual(await setup([json([agreement])]).client.agreements(), [agreement]);
  await assert.rejects(setup([json([{ ...agreement, displayUrl: 'javascript:alert(1)' }])]).client.agreements(), { code: 'AGREEMENTS_SCHEMA_CHANGED' });
});

test('cancelled operation logs cancellation without raw errors', async () => {
  const controller = new AbortController();
  controller.abort();
  const log = createLog();
  const client = createClient({ log, signal: controller.signal, fetchImpl: async (_url, options) => {
    options.signal.throwIfAborted();
  } });
  await assert.rejects(client.agreements(), { code: 'CANCELLED' });
});

test('log drops raw data and retains only last 500 entries', () => {
  const log = createLog();
  for (let i = 0; i < 510; i++) log.add('request.end', { status: 200, body: input(), headers: { token: 'secret' }, password: 'secret' });
  assert.equal(log.entries.length, 500);
  assert.ok(!JSON.stringify(log.entries).includes('secret'));
});

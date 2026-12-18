// Read-only evidence collection. Never executes downloaded code or submits signup/challenge requests.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const directory = 'resources/roblox-research';
await mkdir(directory, { recursive: true });
const harBytes = await readFile('resources/roblox_har.har');
const har = JSON.parse(harBytes);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const names = ['CoreUtilities', 'Challenge', 'ReactLanding'];
const files = [];
for (const name of names) {
  const entry = har.log.entries.find(e => {
    const url = new URL(e.request.url);
    return url.hostname === 'js.rbxcdn.com' && url.pathname.endsWith(`-${name}.js`) && e.response.content.text;
  });
  assert.ok(entry, `Missing captured ${name} source`);
  const url = new URL(entry.request.url);
  assert.equal(url.protocol, 'https:');
  const file = `${name}.har.js.txt`;
  const text = entry.response.content.encoding === 'base64'
    ? Buffer.from(entry.response.content.text, 'base64') : entry.response.content.text;
  await writeFile(`${directory}/${file}`, text);
  files.push({ name, url: url.href, capturedFile: file, capturedSha256: sha256(text), capturedTime: entry.startedDateTime });
}

const probes = [
  { name: 'homepage', url: 'https://www.roblox.com/' },
  { name: 'auth-metadata', url: 'https://auth.roblox.com/v2/metadata' },
  { name: 'signup-agreements', url: 'https://apis.roblox.com/user-agreements/v1/agreements-resolution-signup/web' },
  ...files.map(file => ({ name: file.name, url: file.url })),
];
const results = await Promise.all(probes.map(async probe => {
  const started = performance.now();
  try {
    const response = await fetch(probe.url, {
      method: 'GET', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(20000),
    });
    const bytes = Buffer.from(await response.arrayBuffer());
    const result = { ...probe, status: response.status, size: bytes.length, sha256: sha256(bytes), durationMs: Math.round(performance.now() - started) };
    if (response.ok && names.includes(probe.name)) {
      result.file = `${probe.name}.public.js.txt`;
      await writeFile(`${directory}/${result.file}`, bytes);
      result.matchesCapture = result.sha256 === files.find(file => file.name === probe.name).capturedSha256;
    }
    // HTML may contain ephemeral identifiers; do not persist it or raw response headers.
    return result;
  } catch (error) {
    return { ...probe, error: error.name, durationMs: Math.round(performance.now() - started) };
  }
}));
const report = { tool: `Node ${process.version} built-in fetch + SHA-256`, checkedAt: new Date().toISOString(), harSha256: sha256(harBytes), files, results };
await writeFile(`${directory}/evidence.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));

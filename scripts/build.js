import { cp, mkdir, readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

const files = ['manifest.json', 'background.js', 'index.html', 'style.css', 'app.js', 'core.js', 'official-client.js', 'official-target.js', 'signup-content.js', 'signup-observer.js'];
const manifest = JSON.parse(await readFile('extension/manifest.json', 'utf8'));
assert.equal(manifest.manifest_version, 3);
assert.equal(manifest.background.service_worker, 'background.js');
assert.deepEqual(manifest.host_permissions, ['https://auth.roblox.com/*', 'https://apis.roblox.com/*', 'https://www.roblox.com/*']);
assert.equal(manifest.permissions, undefined);
assert.deepEqual(manifest.content_scripts.map(script => script.world), ['MAIN', 'ISOLATED']);
for (const script of manifest.content_scripts) {
  assert.deepEqual(script.matches, ['https://www.roblox.com/*']);
  assert.equal(script.run_at, 'document_start');
  for (const file of script.js) assert.ok(files.includes(file), `Missing content script ${file}`);
}
const html = await readFile('extension/index.html', 'utf8');
for (const name of ['app.js', 'style.css']) assert.ok(html.includes(`"${name}"`));
const app = await readFile('extension/app.js', 'utf8');
for (const [, id] of app.matchAll(/\$\('([^']+)'\)/g)) assert.ok(html.includes(`id="${id}"`), `Missing DOM id: ${id}`);
for (const file of files.filter(f => f.endsWith('.js'))) execFileSync(process.execPath, ['--check', `extension/${file}`], { stdio: 'inherit' });
await mkdir('dist', { recursive: true });
for (const file of files) await cp(`extension/${file}`, `dist/${file}`);
console.log(`Built ${files.length} files into dist/ (no dependencies, no HAR/credentials included).`);

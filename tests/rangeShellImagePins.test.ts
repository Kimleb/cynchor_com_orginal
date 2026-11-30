// Static check: every package installed in the Red shell image is pinned exactly (no Docker needed).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const APK_PINS: Record<string, string> = {};
const dir = path.join(process.cwd(), 'range-target-shell');
const dockerfile = fs.readFileSync(path.join(dir, 'Dockerfile'), 'utf8');
test('the shell base image is pinned by digest', () => {
  assert.match(dockerfile, /^FROM python:3\.12-alpine@sha256:[0-9a-f]{64}$/m);
});
test('every apk package is pinned to an exact version-release', () => {
  const m = /apk add --no-cache((?:[^\n]*\\\n)*[^\n]*)/.exec(dockerfile);
  assert.ok(m, 'apk add line found');
  const words = m[1].replace(/\\\n/g, ' ').split(/\s*&&\s*/)[0].trim().split(/\s+/).filter(Boolean);
  assert.ok(words.length >= 11, `expected the full toolbox, got ${words.join(' ')}`);
  for (const w of words) {
    assert.match(w, /^[a-z0-9][a-z0-9+_.-]*=\d[\w.+~-]*-r\d+$/, `apk package "${w}" must be name=version-rN`);
    const [name, ver] = w.split('=');
    APK_PINS[name] = ver;
  }
  for (const need of ['nmap', 'hydra', 'ffuf', 'curl', 'netcat-openbsd', 'nano', 'bash', 'tini']) assert.ok(need in APK_PINS, `${need} installed`);
});
test('pip installs only from the exact-pinned requirements file', () => {
  assert.doesNotMatch(dockerfile, /pip install(?![^\n]*-r \/tmp\/requirements\.txt)/, 'no ad-hoc unpinned pip install');
  assert.match(dockerfile, /pip install --no-cache-dir -r \/tmp\/requirements\.txt/);
  const lines = fs.readFileSync(path.join(dir, 'requirements.txt'), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l !== '' && !l.startsWith('#'));
  const names = lines.map((l) => l.split('==')[0].toLowerCase());
  for (const l of lines) assert.match(l, /^[A-Za-z0-9_.-]+==\d+(\.\d+)*$/, `"${l}" must be name==exact.version`);
  for (const need of ['requests', 'scapy', 'sqlmap']) assert.ok(names.includes(need), `${need} pinned`);
});

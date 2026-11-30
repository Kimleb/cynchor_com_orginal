// Pure tests: shell-side command audit filter and the pentest-stage classifier used by the after-action report.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AuditOscFilter, SessionRecorder, MAX_RECORDING_BYTES } from '../src/lib/range-runtime/shellBridge';
import { classifyCommand } from '../src/lib/range-runtime/reports';
const osc = (cmd: string) => `\x1b]7777;cynchor-cmd;${Buffer.from(cmd).toString('base64')}\x07`;
test('AuditOscFilter strips shell-side command reports from the output and decodes them', () => {
  const f = new AuditOscFilter();
  const r = f.push(`output\r\n${osc('nmap -sV 10.0.0.2')}hacker$ `);
  assert.equal(r.text, 'output\r\nhacker$ ');
  assert.deepEqual(r.commands, ['nmap -sV 10.0.0.2']);
});
test('AuditOscFilter handles a report split across chunks', () => {
  const f = new AuditOscFilter();
  const full = `a${osc('ffuf -u http://t/FUZZ -w w.txt')}b`;
  for (const cut of [2, 5, 12, 30]) {
    const g = new AuditOscFilter();
    const one = g.push(full.slice(0, cut));
    const two = g.push(full.slice(cut));
    assert.equal(one.text + two.text, 'ab');
    assert.deepEqual([...one.commands, ...two.commands], ['ffuf -u http://t/FUZZ -w w.txt']);
  }
  assert.deepEqual(f.push('plain').commands, []);
});
test('classifyCommand maps tool usage to pentest stages', () => {
  assert.equal(classifyCommand('nmap 10.0.0.2'), 'recon');
  assert.equal(classifyCommand('nmap -sV -p- 10.0.0.2'), 'scanning');
  assert.equal(classifyCommand('ffuf -u http://t:3000/FUZZ -w common.txt'), 'scanning');
  assert.equal(classifyCommand('sqlmap -u http://t:3000/login --batch'), 'vulnerability-discovery');
  assert.equal(classifyCommand('sqlmap -u http://t:3000/login --batch --dump'), 'exploitation');
  assert.equal(classifyCommand('hydra -l guest -P pw.txt t http-post-form'), 'exploitation');
  assert.equal(classifyCommand('curl -X POST t:3000/internal/admin/vault -d \'{"toId":3}\''), 'post-exploitation');
  assert.equal(classifyCommand('ls -la'), null);
});

test('SessionRecorder stores raw input and output verbatim, owner-only, and stops at the size cap with a marker', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rec-unit-'));
  process.env.RANGE_SESSION_LOG_DIR = path.join(dir, 'sub');
  try {
    const r = new SessionRecorder('match_x/../evil', 'user_1', 100, 30);
    assert.equal(path.dirname(r.file), path.join(dir, 'sub'), 'match id cannot escape the recording dir');
    r.input('unset PROMPT_COMMAND\r\x1b[A');
    r.output(Buffer.from('\x1b]7777;cynchor-cmd;AAAA\x07out'));
    r.close();
    const ev = fs.readFileSync(r.file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(ev[0].version, 2);
    assert.deepEqual(ev[1].slice(1), ['i', 'unset PROMPT_COMMAND\r\x1b[A']);
    assert.deepEqual(ev[2].slice(1), ['o', '\x1b]7777;cynchor-cmd;AAAA\x07out']);
    assert.equal(fs.statSync(r.file).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.join(dir, 'sub')).mode & 0o777, 0o700);
    assert.equal(r.bytesIn, Buffer.byteLength('unset PROMPT_COMMAND\r\x1b[A'));
    const big = new SessionRecorder('match_big', 'user_1', 100, 30);
    const chunk = 'x'.repeat(1024 * 1024);
    for (let i = 0; i < 10; i++) big.input(chunk);
    big.close();
    assert.equal(big.truncated, true);
    assert.ok(fs.statSync(big.file).size <= MAX_RECORDING_BYTES + 200, 'file stays within the cap (plus the marker line)');
    assert.match(fs.readFileSync(big.file, 'utf8').trim().split('\n').pop()!, /"x".*truncated/);
    // flood output past the cap, then type: the later keystrokes must still be recorded (separate budgets)
    const fl = new SessionRecorder('match_flood', 'user_1', 100, 30);
    const ob = Buffer.alloc(1024 * 1024, 0x79);
    for (let i = 0; i < 10; i++) fl.output(ob);
    fl.input('cat /etc/shadow\r');
    fl.close();
    assert.equal(fl.failed, false);
    const fev = fs.readFileSync(fl.file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.ok(fev.some((e) => e[1] === 'x' && /output/.test(e[2])), 'output truncation is marked');
    assert.ok(fev.some((e) => e[1] === 'i' && e[2] === 'cat /etc/shadow\r'), 'input after an output flood is still recorded');
    // a multibyte character split across two chunks is preserved
    const sp = new SessionRecorder('match_utf8', 'user_1', 100, 30);
    const euro = Buffer.from('€');
    sp.output(euro.subarray(0, 1));
    sp.output(euro.subarray(1));
    sp.close();
    const joined = fs.readFileSync(sp.file, 'utf8').trim().split('\n').slice(1).map((l) => JSON.parse(l)[2]).join('');
    assert.equal(joined, '€');
    assert.throws(() => fs.closeSync(fs.openSync(r.file, 'wx')), /EEXIST/, 'recording files are created exclusively (never overwritten)');
  } finally {
    delete process.env.RANGE_SESSION_LOG_DIR;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

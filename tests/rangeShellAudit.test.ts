// Pure tests: shell-side command audit filter and the pentest-stage classifier used by the after-action report.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AuditOscFilter } from '../src/lib/range-runtime/shellBridge';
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

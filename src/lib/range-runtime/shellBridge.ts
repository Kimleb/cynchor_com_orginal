// WebSocket <-> docker exec PTY bridge. Authentication happens in the app-router ticket route (getCurrentUser +
// getMatchAccess, side RED); this module only honours single-use, short-lived tickets minted there.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { Server as HttpServer, IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import * as docker from './dockerClient';
import { recordRangeEvent } from './lobby';
import { isShellFrozen } from './presence';
export const SHELL_WS_PATH = '/api/range-shell-ws';
export const TICKET_TTL_MS = 30_000;
export const MAX_COMMAND_CHARS = 500;
type Ticket = { matchId: string; userId: string; containerId: string; expires: number };
const lg = globalThis as unknown as { __rangeShellTickets?: Map<string, Ticket>; __rangeShellWsServers?: WeakSet<HttpServer> };
const tickets: Map<string, Ticket> = (lg.__rangeShellTickets ??= new Map());
const armed: WeakSet<HttpServer> = (lg.__rangeShellWsServers ??= new WeakSet());
export function issueShellTicket(matchId: string, userId: string, containerId: string): string {
  const now = Date.now();
  tickets.forEach((v, t) => { if (v.expires <= now) tickets.delete(t); });
  const ticket = crypto.randomBytes(24).toString('hex');
  tickets.set(ticket, { matchId, userId, containerId, expires: now + TICKET_TTL_MS });
  return ticket;
}
function redeem(ticket: string | null): Ticket | null {
  if (ticket === null) return null;
  const t = tickets.get(ticket);
  tickets.delete(ticket); // single use
  return t !== undefined && t.expires > Date.now() ? t : null;
}
// Server-side session recording (asciicast v2, one JSON event per line) written by THIS process, outside the player's
// container: every byte the player sends to the PTY ('i') and every byte the PTY sends back ('o') is appended before any
// filtering, so nothing the player does inside the shell (unset PROMPT_COMMAND, disabling history, forged OSC markers,
// stty -echo, escape sequences, `bash --norc`, history recall, tab completion) can keep it out of the record.
// Residual gaps, exactly: (1) a recording is raw bytes, not parsed commands, so reading it needs a replay/human; the
// structured RANGE_SHELL_COMMAND rows below stay best-effort. (2) Input and output each have their own MAX_RECORDING_BYTES budget, so output flooding cannot hide later
// keystrokes; but a player can deliberately exhaust the INPUT budget (paste 8 MiB), after which later input is
// unrecorded, and history recall then also evades the typed-line rows. An 'x' event marks each exhausted direction
// and the close audit row reports truncated=1. Invalid UTF-8 bytes in output are still replaced by U+FFFD (JSON text);
// split multibyte characters are preserved. (2b) The file ends with an 'x' event saying so and the close audit row reports truncated=1. (3) Anything the
// player does without going through this WebSocket (nothing else reaches the container) is not covered; their traffic
// to the target is still in the target's own access log. (4) If the recording cannot be written (disk full) the session is ended, not run unrecorded. (5) Local disk only: no tamper-evidence beyond 0600/0700 modes
// and the audit row naming the file, and a process crash can lose the last unflushed bytes only if the OS does.
export const MAX_RECORDING_BYTES = 8 * 1024 * 1024;
export const recordingDir = () => process.env.RANGE_SESSION_LOG_DIR || path.join(process.cwd(), 'data', 'range-sessions');
// Retention: total size of recordingDir() is bounded by RANGE_SESSION_QUOTA_BYTES (default 512 MiB). Before each new
// recording is opened, the oldest finished .cast files (by mtime) are deleted until the directory fits. Files of
// sessions still being recorded by this process are never deleted. Audit rows naming a deleted file stay (append-only).
export const DEFAULT_SESSION_QUOTA_BYTES = 512 * 1024 * 1024;
export const sessionQuotaBytes = () => {
  const n = Number.parseInt(process.env.RANGE_SESSION_QUOTA_BYTES ?? '', 10);
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_SESSION_QUOTA_BYTES;
};
const gl = globalThis as unknown as { __rangeActiveRecordings?: Set<string> };
const activeRecordings: Set<string> = (gl.__rangeActiveRecordings ??= new Set());
// Returns the files it deleted.
export function pruneRecordings(dir = recordingDir(), quota = sessionQuotaBytes()): string[] {
  let entries: Array<{ file: string; size: number; mtime: number }>;
  try {
    // turbopackIgnore: the recordings dir is resolved at runtime (env-overridable) on the custom Node server; without
    // these, Turbopack's file tracer bundles the entire project into the serverless output (breaks Vercel deploys).
    entries = fs.readdirSync(/* turbopackIgnore: true */ dir).filter((f) => f.endsWith('.cast')).map((f) => {
      const full = path.join(/* turbopackIgnore: true */ dir, f);
      const st = fs.statSync(/* turbopackIgnore: true */ full);
      return { file: full, size: st.size, mtime: st.mtimeMs };
    });
  } catch {
    return []; // directory missing: nothing to prune
  }
  let total = entries.reduce((a, e) => a + e.size, 0);
  const removed: string[] = [];
  for (const e of entries.filter((x) => !activeRecordings.has(x.file)).sort((a, b) => a.mtime - b.mtime || a.file.localeCompare(b.file))) {
    if (total <= quota) break;
    try { fs.rmSync(e.file); total -= e.size; removed.push(e.file); } catch { /* keep going */ }
  }
  return removed;
}
export class SessionRecorder {
  readonly file: string;
  bytesIn = 0;
  bytesOut = 0;
  truncated = false;
  failed = false;
  private fd: number | null;
  private written = { i: 0, o: 0 };
  private truncatedKinds = { i: false, o: false };
  private readonly decoder = new StringDecoder('utf8');
  private readonly started = Date.now();
  constructor(matchId: string, userId: string, cols: number, rows: number, private readonly onTruncated?: (kind: 'input' | 'output') => void) {
    const dir = recordingDir();
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    pruneRecordings(dir);
    const safe = (x: string) => x.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
    const who = crypto.createHash('sha256').update(userId).digest('hex').slice(0, 12);
    this.file = path.join(dir, `${safe(matchId)}__${who}__${this.started}-${crypto.randomBytes(3).toString('hex')}.cast`);
    this.fd = fs.openSync(this.file, 'wx', 0o600);
    activeRecordings.add(this.file);
    this.append(JSON.stringify({ version: 2, width: cols, height: rows, timestamp: Math.floor(this.started / 1000), env: { TERM: 'xterm-256color' } }) + '\n', 'h');
  }
  // Input and output have separate budgets of MAX_RECORDING_BYTES each: a player who floods output cannot push later
  // keystrokes out of the record. The header is written unmetered.
  private append(line: string, kind: 'i' | 'o' | 'h'): void {
    if (this.fd === null || this.failed) return;
    const n = Buffer.byteLength(line);
    try {
      if (kind !== 'h') {
        if (this.written[kind] + n > MAX_RECORDING_BYTES) {
          if (!this.truncatedKinds[kind]) {
            this.truncatedKinds[kind] = true;
            this.truncated = true;
            fs.writeSync(this.fd, JSON.stringify([(Date.now() - this.started) / 1000, 'x', `recording truncated: ${kind === 'i' ? 'input' : 'output'} size cap reached`]) + '\n');
            try { this.onTruncated?.(kind === 'i' ? 'input' : 'output'); } catch { /* alerting must never break recording */ }
          }
          return;
        }
        this.written[kind] += n;
      }
      fs.writeSync(this.fd, line);
    } catch {
      this.failed = true; // disk full / file removed: the bridge ends the session rather than run it unrecorded
    }
  }
  input(data: string): void {
    this.bytesIn += Buffer.byteLength(data);
    this.append(JSON.stringify([(Date.now() - this.started) / 1000, 'i', data]) + '\n', 'i');
  }
  output(data: Buffer): void {
    this.bytesOut += data.length;
    // StringDecoder carries an incomplete multibyte sequence over to the next chunk instead of emitting U+FFFD.
    this.append(JSON.stringify([(Date.now() - this.started) / 1000, 'o', this.decoder.write(data)]) + '\n', 'o');
  }
  close(): void {
    if (this.fd === null) return;
    fs.closeSync(this.fd);
    this.fd = null;
    activeRecordings.delete(this.file);
  }
}
// A recorder whose budget exhaustion is surfaced to Blue as an alert (the same RANGE_ALERT_RAISED row the Python
// detectors produce, so it shows in the Blue AlertPanel and can be acknowledged) and, via the close row's truncated=1,
// in the after-action report. No player name in the Blue-visible row.
export function newAuditedRecorder(matchId: string, userId: string, cols: number, rows: number): SessionRecorder {
  return new SessionRecorder(matchId, userId, cols, rows, (kind) => {
    recordRangeEvent({
      matchId, scope: 'BLUE', action: 'RANGE_ALERT_RAISED',
      details: `recording-truncated: a Red shell session exhausted its ${kind} recording budget; ${kind === 'input' ? 'later keystrokes' : 'later output'} in that session are not recorded`,
    });
  });
}
// Turns raw keystrokes into completed command lines (handles backspace, strips escape sequences).
// This only sees what the client typed, so history recall (up-arrow, Ctrl-R) and tab completion are invisible to it.
// Those are covered by the shell-side hook (range-target-shell/cynchor-audit.sh, see AuditOscFilter below), which
// reports what bash actually ran. Both are best-effort parsed views; the SessionRecorder above is the authoritative record.
export class CommandLineBuffer {
  private buf = '';
  feed(data: string): string[] {
    const lines: string[] = [];
    for (let i = 0; i < data.length; i++) {
      const ch = data[i];
      if (ch === '\x1b') { // CSI/SS3 sequence: drop it
        const m = /^\x1b(?:\[[0-9;?]*[ -/]*[@-~]|O.|.)/.exec(data.slice(i));
        i += (m ? m[0].length : 1) - 1;
      } else if (ch === '\r' || ch === '\n') {
        if (this.buf.trim() !== '') lines.push(this.buf.trim());
        this.buf = '';
      } else if (ch === '\x7f' || ch === '\b') this.buf = this.buf.slice(0, -1);
      else if (ch === '\x15' || ch === '\x03') this.buf = '';
      else if (ch >= ' ' && this.buf.length < MAX_COMMAND_CHARS * 4) this.buf += ch;
    }
    return lines;
  }
}
// Shell-side audit channel. The shell's PROMPT_COMMAND prints `ESC ] 7777 ; cynchor-cmd ; <base64 command> BEL` after
// each command. This filter removes those sequences from the terminal output and returns the decoded commands.
const OSC_START = '\x1b]7777;cynchor-cmd;';
const OSC_END = '\x07';
export class AuditOscFilter {
  private carry = '';
  push(chunk: string): { text: string; commands: string[] } {
    let data = this.carry + chunk;
    this.carry = '';
    let text = '';
    const commands: string[] = [];
    for (;;) {
      const i = data.indexOf(OSC_START);
      if (i < 0) break;
      const end = data.indexOf(OSC_END, i + OSC_START.length);
      if (end < 0) { // sequence split across chunks: hold it back (bounded)
        if (data.length - i > 8192) { text += data.slice(0, i + OSC_START.length); data = data.slice(i + OSC_START.length); continue; }
        text += data.slice(0, i);
        this.carry = data.slice(i);
        return { text, commands };
      }
      text += data.slice(0, i);
      const cmd = Buffer.from(data.slice(i + OSC_START.length, end), 'base64').toString('utf8').trim();
      if (cmd !== '') commands.push(cmd);
      data = data.slice(end + 1);
    }
    // Hold back a trailing partial start marker.
    for (let k = Math.min(OSC_START.length - 1, data.length); k > 0; k--) {
      if (OSC_START.startsWith(data.slice(data.length - k))) { this.carry = data.slice(data.length - k); data = data.slice(0, data.length - k); break; }
    }
    return { text: text + data, commands };
  }
}
export function recordSessionClosed(matchId: string, userId: string, rec: SessionRecorder): void {
  recordRangeEvent({ matchId, scope: 'RED', action: 'RANGE_SHELL_SESSION_CLOSED', userId, details: `file=${path.basename(rec.file)} bytes_in=${rec.bytesIn} bytes_out=${rec.bytesOut} truncated=${rec.truncated ? 1 : 0}` });
}
export type ShellSession = { write: (data: string) => void; resize: (cols: number, rows: number) => void; close: () => void };
// Opens a bash PTY in the player's shell container; every completed input line is audited as RANGE_SHELL_COMMAND.
export async function openShellSession(
  t: { matchId: string; userId: string; containerId: string },
  onData: (d: Buffer) => void,
  onClose: () => void,
): Promise<ShellSession> {
  // The ticket may be redeemed well after it was issued (TICKET_TTL_MS), by which point the match could have ended
  // and the shell container been torn down; confirm it is still running right before handing over a PTY to it.
  const info = await docker.inspectContainer(t.containerId);
  if (info === null || !info.State.Running) throw new Error('shell container is no longer running');
  const exec = await docker.execTty(t.containerId, ['/bin/bash', '-l'], { user: 'hacker', env: ['TERM=xterm-256color', 'HOME=/home/hacker'], cols: 100, rows: 30 });
  let rec: SessionRecorder;
  try {
    rec = newAuditedRecorder(t.matchId, t.userId, 100, 30);
  } catch (e) {
    exec.socket.destroy(); // never hand out a shell that cannot be recorded
    throw e;
  }
  recordRangeEvent({ matchId: t.matchId, scope: 'RED', action: 'RANGE_SHELL_SESSION_RECORDED', userId: t.userId, details: `file=${path.basename(rec.file)}` });
  const lines = new CommandLineBuffer();
  const osc = new AuditOscFilter();
  // Keystroke-derived lines already audited; a shell-side report of the same line is not recorded twice.
  const typed: string[] = [];
  let closed = false;
  const finish = () => {
    if (closed) return;
    closed = true;
    rec.close();
    recordSessionClosed(t.matchId, t.userId, rec);
    exec.socket.destroy();
    onClose();
  };
  exec.socket.on('data', (d: Buffer) => {
    if (closed) return;
    rec.output(d); // raw, before the audit filter strips anything
    if (rec.failed) return finish();
    const out = osc.push(d.toString('utf8'));
    for (const cmd of out.commands) {
      const k = typed.indexOf(cmd);
      if (k >= 0) { typed.splice(k, 1); continue; }
      recordRangeEvent({ matchId: t.matchId, scope: 'RED', action: 'RANGE_SHELL_COMMAND', userId: t.userId, details: cmd.slice(0, MAX_COMMAND_CHARS) });
    }
    if (out.text !== '') onData(Buffer.from(out.text, 'utf8'));
  });
  exec.socket.on('close', finish);
  exec.socket.on('error', finish);
  return {
    write(data) {
      if (closed) return;
      // Freeze seam: a player who is disconnected (past the grace window) or permanently out of the match has their
      // keystrokes dropped — never forwarded to the container, never recorded, nobody takes the shell over for them.
      if (isShellFrozen(t.matchId, t.userId)) {
        onData(Buffer.from('\r\n[shell frozen: you are disconnected from the match]\r\n', 'utf8'));
        return;
      }
      rec.input(data); // raw, before any parsing
      if (rec.failed) return finish();
      for (const line of lines.feed(data)) {
        typed.push(line.slice(0, MAX_COMMAND_CHARS));
        if (typed.length > 50) typed.shift();
        recordRangeEvent({ matchId: t.matchId, scope: 'RED', action: 'RANGE_SHELL_COMMAND', userId: t.userId, details: line.slice(0, MAX_COMMAND_CHARS) });
      }
      exec.socket.write(data);
    },
    resize: (c, r) => void exec.resize(c, r),
    close: finish,
  };
}
function reject(socket: Duplex, status: string) {
  socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}
// Called once from server.ts. Idempotent per http.Server. Only upgrades on SHELL_WS_PATH are handled; every one needs a valid single-use ticket.
export function attachShellWebSocket(server: HttpServer): void {
  if (armed.has(server)) return;
  armed.add(server);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    let url: URL;
    try { url = new URL(req.url ?? '', 'http://localhost'); } catch { return; }
    if (url.pathname !== SHELL_WS_PATH) return; // not ours (e.g. Next's HMR socket)
    const t = redeem(url.searchParams.get('ticket'));
    let originOk = true;
    if (req.headers.origin !== undefined) {
      try { originOk = new URL(req.headers.origin).host === req.headers.host; } catch { originOk = false; }
    }
    if (t === null || !originOk) return reject(socket, '401 Unauthorized');
    wss.handleUpgrade(req, socket, head, (ws: WebSocket) => {
      openShellSession(t, (d) => ws.readyState === ws.OPEN && ws.send(d, { binary: true }), () => ws.close())
        .then((session) => {
          if (ws.readyState !== ws.OPEN) return session.close();
          ws.on('message', (data, isBinary) => {
            const text = data.toString();
            if (!isBinary && text.startsWith('{"resize":')) {
              try { const r = JSON.parse(text).resize; session.resize(Number(r.cols), Number(r.rows)); } catch { /* ignore malformed */ }
              return;
            }
            session.write(text);
          });
          ws.on('close', session.close);
          ws.on('error', session.close);
        })
        .catch(() => ws.close(1011, 'shell unavailable'));
    });
  });
}

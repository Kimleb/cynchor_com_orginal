// WebSocket <-> docker exec PTY bridge. Authentication happens in the app-router ticket route (getCurrentUser +
// getMatchAccess, side RED); this module only honours single-use, short-lived tickets minted there.
import crypto from 'node:crypto';
import type { Server as HttpServer, IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import * as docker from './dockerClient';
import { recordRangeEvent } from './lobby';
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
// Turns raw keystrokes into completed command lines (handles backspace, strips escape sequences).
// Known limit: this reconstructs commands from the keystrokes the client actually sent, not from the shell's own
// history. History recall (e.g. an up-arrow or Ctrl-R match) or multi-key tab completion can land here as a run of
// escape sequences with no printable text, so the resulting audit line is incomplete or empty even though bash did
// run a full command. See range-target/README.md's acceptance checklist for this as a documented, accepted limit.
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
  const lines = new CommandLineBuffer();
  let closed = false;
  const finish = () => {
    if (closed) return;
    closed = true;
    exec.socket.destroy();
    onClose();
  };
  exec.socket.on('data', (d: Buffer) => onData(d));
  exec.socket.on('close', finish);
  exec.socket.on('error', finish);
  return {
    write(data) {
      if (closed) return;
      for (const line of lines.feed(data)) {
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

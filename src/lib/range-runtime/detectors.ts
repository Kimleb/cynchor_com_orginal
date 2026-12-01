// One long-lived Python detector process per live match (range-runtime/detectors/log_detectors.py). The orchestrator
// pipes every freshly pumped target log line to its stdin; each JSON line it prints becomes a BLUE-scope audit row.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import path from 'node:path';
import { recordRangeEvent } from './lobby';
export const DETECTOR_SCRIPT = path.join(process.cwd(), 'range-runtime', 'detectors', 'log_detectors.py');
type Det = { child: ChildProcessWithoutNullStreams; sessionId: string; buf: string };
const g = globalThis as unknown as { __rangeDetectors?: Map<string, Det> };
const dets: Map<string, Det> = (g.__rangeDetectors ??= new Map());
// Raise one alert row. Details are capped so a hostile request string cannot bloat the audit log.
function raise(sessionId: string, line: string) {
  try {
    const a = JSON.parse(line) as { pattern?: unknown; detail?: unknown };
    if (typeof a.pattern !== 'string' || typeof a.detail !== 'string') return;
    recordRangeEvent({ matchId: sessionId, scope: 'BLUE', action: 'RANGE_ALERT_RAISED', details: `${a.pattern.slice(0, 40)}: ${a.detail.slice(0, 400)}` });
  } catch {
    // not a detector JSON line
  }
}
export function startDetector(rowId: string, sessionId: string): void {
  if (dets.has(rowId)) return;
  // turbopackIgnore: the interpreter and script path resolve at runtime on the custom Node server; without this,
  // Turbopack's file tracer would bundle the entire project into the serverless output (breaks Vercel deploys).
  const child = spawn(/* turbopackIgnore: true */ process.env.RANGE_DETECTOR_PYTHON || 'python3', ['-u', DETECTOR_SCRIPT], { stdio: ['pipe', 'pipe', 'pipe'] });
  const det: Det = { child, sessionId, buf: '' };
  // A detector must never keep the Node process alive (tests and shutdown): the child ends when its stdin closes.
  child.unref();
  (child.stdin as unknown as { unref?: () => void }).unref?.();
  (child.stdout as unknown as { unref?: () => void }).unref?.();
  (child.stderr as unknown as { unref?: () => void }).unref?.();
  child.stdout.on('data', (d: Buffer) => {
    det.buf += d.toString('utf8');
    let i: number;
    while ((i = det.buf.indexOf('\n')) >= 0) {
      raise(sessionId, det.buf.slice(0, i));
      det.buf = det.buf.slice(i + 1);
    }
  });
  child.stderr.on('data', (d: Buffer) => console.warn(`[range] detector ${rowId}: ${d.toString('utf8').slice(0, 300)}`));
  child.stdin.on('error', () => {});
  child.on('error', (e) => console.warn(`[range] detector ${rowId} failed to start: ${e.message}`));
  child.on('exit', () => {
    if (dets.get(rowId) === det) dets.delete(rowId);
  });
  dets.set(rowId, det);
}
export function feedDetector(rowId: string, lines: string[]): void {
  const det = dets.get(rowId);
  if (!det || det.child.stdin.destroyed) return;
  det.child.stdin.write(lines.map((l) => l.replace(/[\r\n]+/g, ' ')).join('\n') + '\n');
}
// Closes stdin so the script drains the last lines, then kills it if it has not exited shortly after.
export async function stopDetector(rowId: string): Promise<void> {
  const det = dets.get(rowId);
  if (!det) return;
  dets.delete(rowId);
  await new Promise<void>((resolve) => {
    const kill = setTimeout(() => { det.child.kill('SIGKILL'); resolve(); }, 1500);
    det.child.once('exit', () => { clearTimeout(kill); resolve(); });
    det.child.stdin.end();
  });
  if (det.buf.trim()) raise(det.sessionId, det.buf);
}
export function hasDetector(rowId: string): boolean {
  return dets.has(rowId);
}

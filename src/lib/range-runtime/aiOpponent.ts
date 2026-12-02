// External-AI integration seam. A solo match is a standard 1v1 RANGE match whose opposing side is played by a
// scripted AI that lives OUTSIDE this codebase. This module is the entire in-process contract between that AI and
// the platform: a typed driver the scorer calls once per tick and whose returned actions the scorer applies through
// the SAME patch/exploit mechanisms a human uses. There is deliberately NO HTTP route here, so the AI seam adds no
// new network surface; an AI is registered in process with registerAiDriver. Absent any registration,
// resolveAiDriver returns a no-op driver, so a solo match simply runs on its timer plus the human's actions.
import type { ExploitId } from './exploitChecks';
import type { PatchableFile } from './targetHttp';

export type AiDifficulty = 'EASY' | 'MEDIUM' | 'HARD';

// The match/target state exposed to the driver each tick. Enough to decide an action, nothing more: no identities,
// no cross-side feed, no raw audit log. `difficulty` and `aiSide` are persisted on the match and surfaced here;
// this scaffold does not itself act on difficulty (the external AI may).
export interface AiMatchState {
  matchId: string;
  aiSide: 'RED' | 'BLUE';
  difficulty: AiDifficulty;
  vaultCents: number | null;
  exploitsOpen: ExploitId[];
  patchableFiles: string[];
}

// What the AI may do. A Blue AI patches an allowlisted file; a Red AI sends one proxied request. These are exactly
// the two actions the human patch and attack consoles expose — the scorer validates and applies them identically.
export type AiAction =
  | { kind: 'patch'; file: PatchableFile; content: string }
  | { kind: 'exploit'; method: 'GET' | 'POST'; path: string; body?: unknown };

export interface AiOpponentDriver {
  act(state: AiMatchState): Promise<AiAction[]> | AiAction[];
}

// Safe default: does nothing, so an unscripted solo match is a plain timed 1v1 the human plays alone.
export const noopDriver: AiOpponentDriver = { act: () => [] };

// In-process registry, shared across route bundles like the scorer/orchestrator globals.
type DriverGlobal = Map<string, AiOpponentDriver>;
const g = globalThis as unknown as { __aiDrivers?: DriverGlobal };
const drivers: DriverGlobal = (g.__aiDrivers ??= new Map());

// The registration point. The externally-built AI (or a test) attaches its driver to one match id.
export function registerAiDriver(matchId: string, driver: AiOpponentDriver): void {
  drivers.set(matchId, driver);
}
export function unregisterAiDriver(matchId: string): void {
  drivers.delete(matchId);
}
// Always returns a driver: the registered one, or the no-op default when none is registered.
export function resolveAiDriver(matchId: string): AiOpponentDriver {
  return drivers.get(matchId) ?? noopDriver;
}

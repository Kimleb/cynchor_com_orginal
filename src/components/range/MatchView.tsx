'use client';
import React from 'react';
import Link from 'next/link';
import { useRangeEvents } from './useRangeEvents';
import { RangeFeed } from './RangeFeed';
import { VaultMeter } from './VaultMeter';
import { AttackConsole } from './AttackConsole';
import { PatchConsole } from './PatchConsole';
import { AlertPanel } from './AlertPanel';
import { ShellTerminal } from './ShellTerminal';
import { MatchTimer } from './MatchTimer';
import { PresenceDots } from './PresenceDots';
import { ReconnectBanner } from './ReconnectBanner';
import { CaptainBadge } from './CaptainBadge';
import { TeamChat } from './TeamChat';
import { ActivityFeed } from './ActivityFeed';
import { useHeartbeat } from './useHeartbeat';

// Side is resolved on the server from team/matchroom membership and passed in; the client never chooses it.
// Captain badge, team chat and the activity feed appear only for 2v2/3v3 (team_size >= 2); a 1v1 or solo match
// (team_size 1) shows the player's own shell/consoles plus the timer and presence only.
export function MatchView({
  matchId,
  side,
  sources,
  teamSize = 3,
  queueMode = 'RANDOM',
  isCaptain = false,
}: {
  matchId: string;
  side: 'RED' | 'BLUE';
  sources: Record<string, string>;
  teamSize?: number;
  queueMode?: string;
  isCaptain?: boolean;
}) {
  const { events, vault, timer, ended, connected } = useRangeEvents(matchId);
  // Keep presence alive while the match is live; stop once it ends.
  useHeartbeat(matchId, !ended);
  const showTeam = teamSize >= 2;
  return (
    <div className="min-h-[80vh] bg-bg text-text py-8 px-4 sm:px-6">
      <div className="max-w-6xl mx-auto space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h1 className="font-heading font-bold text-xl flex items-center gap-2">
            Live match <span className={side === 'RED' ? 'text-coral' : 'text-[#38BDF8]'} data-testid="side">{side}</span>
            {showTeam && isCaptain && <CaptainBadge />}
          </h1>
          <div className="flex items-center gap-3">
            {!ended && <MatchTimer timer={timer} />}
            <span className="text-[10px] font-mono text-muted">{ended ? 'MATCH ENDED' : connected ? 'STREAM CONNECTED' : 'CONNECTING...'}</span>
          </div>
        </div>
        {!ended && <ReconnectBanner matchId={matchId} />}
        {ended && (
          <div className="p-4 rounded-xl border border-teal bg-teal/10 text-xs">
            The match is over. <Link href={`/range/match/${matchId}/report`} className="text-teal underline">View the results and After Action Report</Link>
          </div>
        )}
        <div className="grid lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 space-y-4">
            {side === 'RED' ? <><ShellTerminal matchId={matchId} disabled={ended} /><AttackConsole matchId={matchId} disabled={ended} /></> : <><AlertPanel matchId={matchId} events={events} disabled={ended} /><PatchConsole matchId={matchId} initial={sources} disabled={ended} /></>}
          </div>
          <div className="space-y-4">
            <VaultMeter vault={vault} />
            <PresenceDots matchId={matchId} />
            {showTeam && <ActivityFeed matchId={matchId} />}
            {showTeam && <TeamChat matchId={matchId} isCaptain={isCaptain} disabled={ended} />}
            <RangeFeed events={events} title={side === 'RED' ? 'RED TEAM FEED' : 'BLUE TEAM FEED / LOG TAIL'} filterable={side === 'BLUE'} />
          </div>
        </div>
      </div>
    </div>
  );
}

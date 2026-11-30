'use client';

import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { TEAM_SIZE, RULES_VERSION, demoTeamPath } from '@/lib/demo-team';
import {
  Users2,
  Crosshair,
  ShieldCheck,
  Copy,
  UserPlus,
  LogOut,
  CheckCircle2,
  ArrowRight,
  AlertCircle,
} from 'lucide-react';

type Side = 'RED' | 'BLUE';
type RecruitingTeam = { id: string; name: string; side: Side; member_count: number };
type Team = Omit<RecruitingTeam, 'member_count'> & {
  status: string;
  roster: { id: string; member_id: string; username: string; accepted_at: string | null }[];
};
type TeamData = { myTeam: Team | null; availableTeams: RecruitingTeam[] };
type Action = 'CREATE' | 'JOIN' | 'AUTO_MATCH' | 'LEAVE' | 'ACCEPT_RULES';

const card = 'space-y-4 rounded-2xl border border-border bg-surface p-5 sm:p-6';
const field = 'mt-1.5 w-full rounded-xl border border-border bg-surface-2 px-3 py-2.5 text-sm text-text focus:border-teal focus:outline-none';
const button = 'inline-flex items-center justify-center gap-1.5 rounded-xl border border-border bg-surface-2 px-4 py-2 text-xs font-heading font-semibold text-text hover:border-teal/60 hover:bg-surface disabled:opacity-50 transition-colors';

export default function TeamRoster({ invite, memberId, lobby }: { invite?: string; memberId?: string; lobby?: string }) {
  const router = useRouter();
  const [data, setData] = useState<TeamData>();
  const [side, setSide] = useState<Side>('RED');
  const [teamId, setTeamId] = useState(invite ?? '');
  const [teamName, setTeamName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [inviteUrl, setInviteUrl] = useState('');

  const refresh = useCallback(async () => {
    const response = await fetch('/api/teams', { cache: 'no-store' });
    if (!response.ok) throw new Error('Could not load teams.');
    const next = await response.json();
    if (next.myTeam && !memberId) router.replace('/demo/fintech');
    else if (!next.myTeam && memberId) router.replace('/demo/team');
    else setData(next);
  }, [memberId, router]);

  useEffect(() => {
    refresh().catch(() => setError('Could not load teams.'));
    const timer = setInterval(() => { void refresh().catch(() => {}); }, 5000);
    return () => clearInterval(timer);
  }, [refresh]);

  async function update(action: Action, id?: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/teams', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, teamId: id, teamName, side, memberId, version: RULES_VERSION }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) setError(result.error || 'Could not update your team.');
      else {
        setInviteUrl('');
        if (action === 'LEAVE') router.replace('/demo/team');
        else if (action === 'ACCEPT_RULES') await refresh();
        else router.replace('/demo/fintech');
      }
    } catch {
      setError('Could not update your team. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function share(id: string) {
    const url = new URL(demoTeamPath(id), window.location.origin).href;
    setInviteUrl(url);
    try {
      await navigator.clipboard.writeText(url);
      setNotice('Invite link copied.');
    } catch {
      setNotice('Select and copy the invite link below.');
    }
  }

  const team = data?.myTeam;
  const full = team?.roster.length === TEAM_SIZE;
  const accepted = team?.roster.find((player) => player.member_id === memberId)?.accepted_at;
  const ready = full && team.roster.every((player) => player.accepted_at);

  return (
    <div className="space-y-6">
      <header className="rounded-2xl border border-border bg-surface p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-widestlabel text-muted">
            <Users2 className="w-3.5 h-3.5 text-teal" />
            <span>Squad Operations</span>
          </div>
          <h1 className="font-heading text-2xl font-bold text-text tracking-tightest">
            {memberId ? 'Squad Room & Lobby' : 'Create or join a team'}
          </h1>
          <p className="text-xs text-muted">
            {memberId
              ? 'Coordinate with your squad, accept rules of engagement, and launch into the live PvP lobby.'
              : 'Form a 3-player Red or Blue squad, or join an open recruiting roster.'}
          </p>
        </div>
      </header>

      {error && (
        <div role="alert" className="rounded-xl border border-coral/40 bg-coral/10 p-3.5 text-xs text-coral flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {!data && !error && (
        <div role="status" className="rounded-2xl border border-border bg-surface p-8 text-center text-xs font-mono text-muted">
          Loading squad telemetry…
        </div>
      )}

      {team && (
        <section className={card}>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2.5">
                <h2 className="font-heading text-xl font-bold text-text">{team.name}</h2>
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-mono font-semibold border ${
                    team.side === 'RED'
                      ? 'bg-danger/10 border-danger/30 text-danger'
                      : 'bg-teal/10 border-teal/30 text-teal'
                  }`}
                >
                  {team.side === 'RED' ? <Crosshair className="w-3 h-3" /> : <ShieldCheck className="w-3 h-3" />}
                  {team.side === 'RED' ? 'Red Team' : 'Blue Team'}
                </span>
              </div>
              <p className="mt-1 text-xs font-mono text-muted">
                {team.roster.length}/{TEAM_SIZE} operators · Team ID <code className="text-teal select-all">{team.id}</code>
              </p>
            </div>
          </div>

          <ul className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {team.roster.map((player) => (
              <li key={player.id} className="rounded-xl border border-border bg-surface-2 p-3.5 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-semibold text-text">@{player.username}</span>
                  {player.accepted_at ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-teal" />
                  ) : (
                    <span className="text-[10px] font-mono text-coral">Pending</span>
                  )}
                </div>
                <div className="text-[11px] font-mono text-muted truncate">
                  {player.accepted_at ? 'Rules accepted' : 'Awaiting acceptance'}
                </div>
              </li>
            ))}
          </ul>

          {!accepted && (
            <section className="space-y-3 rounded-xl border border-coral/30 bg-coral/5 p-4">
              <h3 className="font-heading text-sm font-semibold text-text">Rules of engagement</h3>
              <ul className="list-disc space-y-1 pl-5 text-xs text-muted">
                <li>Use only the systems assigned to your team for this exercise.</li>
                <li>Keep credentials and exercise data inside the range.</li>
                <li>Stop when the session ends and report unexpected access to the operator.</li>
              </ul>
              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-xl bg-coral px-4 py-2 text-xs font-heading font-semibold text-bg hover:shadow-glow-coral transition-all disabled:opacity-50"
                disabled={busy}
                onClick={() => void update('ACCEPT_RULES')}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                I accept the rules of engagement
              </button>
            </section>
          )}

          {team.status === 'RECRUITING' && team.roster.length < TEAM_SIZE && (
            <p className="text-xs text-muted">
              Invite teammates using the link below or keep the roster open while other operators search for a squad.
            </p>
          )}
          {team.roster.length > TEAM_SIZE && (
            <p className="text-xs text-coral">
              This older roster needs to return to three players before it can enter the range.
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            {team.status === 'RECRUITING' && team.roster.length < TEAM_SIZE && (
              <button type="button" className={button} onClick={() => void share(team.id)}>
                <Copy className="w-3.5 h-3.5 text-teal" />
                Copy invite link
              </button>
            )}
            {team.status !== 'MATCHED' && (
              <button type="button" className={button} disabled={busy} onClick={() => void update('LEAVE')}>
                <LogOut className="w-3.5 h-3.5 text-coral" />
                Leave team
              </button>
            )}
            {ready && (
              <Link className={button} href="/demo/ranges">
                Range progress
              </Link>
            )}
            {ready && lobby && (
              <Link
                className="inline-flex items-center gap-1.5 rounded-xl bg-teal px-4 py-2 text-xs font-heading font-semibold text-bg hover:shadow-glow-teal transition-all"
                href={lobby}
              >
                Fintech PvP lobby
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            )}
            {ready && !lobby && (
              <p className="self-center text-xs text-muted">The live range is unavailable on this deployment.</p>
            )}
          </div>

          {notice && <p role="status" className="text-xs font-mono text-teal">{notice}</p>}
          {inviteUrl && (
            <input
              aria-label="Team invite link"
              readOnly
              value={inviteUrl}
              className={field}
              onFocus={(event) => event.target.select()}
            />
          )}
        </section>
      )}

      {data && !team && (
        <>
          <div className="grid gap-6 md:grid-cols-2">
            {/* Create / Auto-match card */}
            <section className={card}>
              <div>
                <h2 className="font-heading text-lg font-bold text-text">Create or find a team</h2>
                <p className="text-xs text-muted mt-0.5">Choose your operational side and launch a squad.</p>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setSide('RED')}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    side === 'RED'
                      ? 'border-danger bg-danger/10 text-danger'
                      : 'border-border bg-surface-2 text-muted hover:text-text'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-heading font-semibold text-xs">
                    <Crosshair className="w-3.5 h-3.5" /> Red Team
                  </div>
                  <div className="text-[11px] opacity-80 mt-0.5">Offensive</div>
                </button>
                <button
                  type="button"
                  onClick={() => setSide('BLUE')}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    side === 'BLUE'
                      ? 'border-teal bg-teal/10 text-teal'
                      : 'border-border bg-surface-2 text-muted hover:text-text'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-heading font-semibold text-xs">
                    <ShieldCheck className="w-3.5 h-3.5" /> Blue Team
                  </div>
                  <div className="text-[11px] opacity-80 mt-0.5">Defensive</div>
                </button>
              </div>

              <form
                className="space-y-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  void update('CREATE');
                }}
              >
                <label className="block text-xs font-heading font-medium text-text">
                  Team name <span className="text-muted font-normal">(optional)</span>
                  <input
                    className={field}
                    maxLength={40}
                    placeholder="e.g. ZeroDay Sentinel"
                    value={teamName}
                    onChange={(event) => setTeamName(event.target.value)}
                  />
                </label>
                <div className="flex flex-wrap gap-2.5 pt-1">
                  <button
                    className="inline-flex items-center gap-1.5 rounded-xl bg-teal px-4 py-2 text-xs font-heading font-semibold text-bg hover:shadow-glow-teal disabled:opacity-50 transition-all"
                    disabled={busy}
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    Create team
                  </button>
                  <button
                    type="button"
                    className={button}
                    disabled={busy}
                    onClick={() => void update('AUTO_MATCH')}
                  >
                    Find teammates
                  </button>
                </div>
              </form>
              <p className="text-xs text-muted">
                If no team has room, you’ll get a recruiting team that other players can join.
              </p>
            </section>

            {/* Join by ID card */}
            <section className={card}>
              <div>
                <h2 className="font-heading text-lg font-bold text-text">
                  {invite ? 'Join from invite' : 'Join with a team ID'}
                </h2>
                <p className="text-xs text-muted mt-0.5">
                  Paste an existing squad identifier shared by a teammate.
                </p>
              </div>
              <form
                className="space-y-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  void update('JOIN', teamId);
                }}
              >
                <label className="block text-xs font-heading font-medium text-text">
                  Team ID
                  <input
                    required
                    className={field}
                    placeholder="Paste team ID…"
                    value={teamId}
                    onChange={(event) => setTeamId(event.target.value)}
                  />
                </label>
                <button className={button} disabled={busy}>
                  Join team
                </button>
              </form>
            </section>
          </div>

          {/* Open teams list */}
          <section className={card}>
            <div className="flex items-center justify-between">
              <h2 className="font-heading text-lg font-bold text-text">Open teams</h2>
              <span className="text-xs font-mono text-muted">{data.availableTeams.length} recruiting</span>
            </div>
            {data.availableTeams.length === 0 ? (
              <p className="text-xs text-muted py-4 text-center border border-dashed border-border rounded-xl">
                No teams have open slots right now. Create one above to start recruiting.
              </p>
            ) : (
              <ul className="space-y-2.5">
                {data.availableTeams.map((row) => (
                  <li
                    key={row.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-2 px-4 py-3 text-xs"
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className={`px-2 py-0.5 rounded font-mono text-[10px] font-semibold border ${
                          row.side === 'RED'
                            ? 'bg-danger/10 border-danger/30 text-danger'
                            : 'bg-teal/10 border-teal/30 text-teal'
                        }`}
                      >
                        {row.side}
                      </span>
                      <span className="font-heading font-semibold text-sm text-text">{row.name}</span>
                      <span className="font-mono text-muted">
                        {row.member_count}/{TEAM_SIZE}
                      </span>
                    </div>
                    <button
                      className={button}
                      type="button"
                      disabled={busy}
                      onClick={() => void update('JOIN', row.id)}
                    >
                      Join
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}

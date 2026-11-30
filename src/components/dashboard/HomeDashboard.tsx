'use client';

import React from 'react';
import Link from 'next/link';
import type { DashboardSummary } from '@/lib/dashboard-data';
import { PlayerAvatar } from '@/components/dashboard/PlayerAvatar';
import { RangeSkillMatrix } from '@/components/dashboard/RangeSkillMatrix';
import {
  Award,
  Flame,
  Zap,
  Target,
  ShieldCheck,
  Users2,
  ArrowRight,
  Radio,
  Lock,
  CheckCircle2,
  Crosshair,
} from 'lucide-react';

interface HomeDashboardProps {
  summary: DashboardSummary;
}

function formatRole(role: string | null): string {
  if (!role) return 'Unassigned';
  return role.replace(/_/g, ' ');
}

export function HomeDashboard({ summary }: HomeDashboardProps) {
  const { user, preferences, rank, stats, skills, achievements, team } = summary;
  const nextThreshold = rank.nextXp ?? rank.minXp;
  const prevThreshold = rank.minXp;
  const xpProgress =
    rank.nextXp === null
      ? 100
      : Math.min(100, Math.max(0, Math.round(((stats.totalXp - prevThreshold) / (nextThreshold - prevThreshold)) * 100)));

  const teamHref = team ? '/demo/fintech' : '/demo/team';
  const activeMatchHref = team?.activeMatchId
    ? team.activeMatchMode === 'RANGE'
      ? `/range/match/${team.activeMatchId}`
      : '/demo/incident'
    : null;

  return (
    <div className="space-y-6">
      {/* Top Row: Identity Card + Continue Panel */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Identity Card */}
        <section className="xl:col-span-7 rounded-2xl border border-border bg-surface p-6 space-y-5 relative overflow-hidden">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-center gap-4">
              <PlayerAvatar
                avatarId={preferences.avatarId}
                avatarData={preferences.avatarData}
                username={user.username}
                size="xl"
              />
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="font-heading font-bold text-2xl text-text tracking-tightest">
                    @{user.username}
                  </h1>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-mono font-semibold border ${
                      rank.accent === 'coral'
                        ? 'bg-coral/15 text-coral border-coral/30'
                        : rank.accent === 'teal'
                          ? 'bg-teal/15 text-teal border-teal/30'
                          : 'bg-surface-2 text-muted border-border'
                    }`}
                  >
                    {rank.label}
                  </span>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted font-mono">
                  <span>Role: <strong className="text-text">{formatRole(user.role)}</strong></span>
                  <span className="text-border">•</span>
                  <span>Tier: <strong className="text-text">{user.experienceLevel ?? 'Standard'}</strong></span>
                </div>
              </div>
            </div>

            {team && (
              <Link
                href={teamHref}
                className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-mono font-semibold transition-colors ${
                  team.side === 'RED'
                    ? 'bg-danger/10 border-danger/30 text-danger hover:bg-danger/15'
                    : 'bg-teal/10 border-teal/30 text-teal hover:bg-teal/15'
                }`}
              >
                {team.side === 'RED' ? <Crosshair className="w-3.5 h-3.5" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                <span>{team.name}</span>
                <span className="opacity-75">({team.memberCount}/{team.maxSize})</span>
              </Link>
            )}
          </div>

          {/* Rank & XP Bar */}
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="flex items-center gap-1.5 text-teal font-semibold">
                <Award className="w-3.5 h-3.5" />
                {rank.label} Progression
              </span>
              <span className="text-muted">
                <strong className="text-text">{stats.totalXp.toLocaleString()} XP</strong>
                {rank.nextXp !== null ? ` / ${rank.nextXp.toLocaleString()} XP` : ' (Max Tier)'}
              </span>
            </div>
            <div className="h-2.5 w-full bg-surface-2 rounded-full overflow-hidden border border-border p-0.5">
              <div
                className="h-full rounded-full bg-gradient-to-r from-teal to-coral transition-all duration-700 ease-out"
                style={{ width: `${xpProgress}%` }}
              />
            </div>
          </div>
        </section>

        {/* Continue / Operation Status Panel */}
        <section className="xl:col-span-5 rounded-2xl border border-border bg-surface p-6 flex flex-col justify-between space-y-5">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-mono uppercase tracking-widestlabel text-muted">
                Current Operation
              </span>
              {activeMatchHref ? (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-teal bg-teal/10 border border-teal/30 px-2.5 py-0.5 rounded-full">
                  <Radio className="w-3 h-3 animate-pulse" />
                  Live Match
                </span>
              ) : team ? (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-coral bg-coral/10 border border-coral/30 px-2.5 py-0.5 rounded-full">
                  {team.memberCount >= team.maxSize ? 'Squad Ready' : 'Recruiting'}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-muted bg-surface-2 border border-border px-2.5 py-0.5 rounded-full">
                  Standby
                </span>
              )}
            </div>

            {activeMatchHref ? (
              <>
                <h2 className="font-heading font-bold text-xl text-text">Active engagement in progress</h2>
                <p className="text-xs text-muted leading-relaxed">
                  Your squad <strong className="text-text">{team?.name}</strong> has an active match session. Rejoin the live workspace immediately.
                </p>
              </>
            ) : team ? (
              <>
                <h2 className="font-heading font-bold text-xl text-text">{team.name}</h2>
                <p className="text-xs text-muted leading-relaxed">
                  {team.memberCount < team.maxSize
                    ? `Your ${team.side === 'RED' ? 'Red' : 'Blue'} squad has ${team.memberCount} of ${team.maxSize} operators. Invite teammates or open the squad room.`
                    : `Full ${team.side === 'RED' ? 'Red' : 'Blue'} squad (${team.memberCount}/${team.maxSize}) assembled. Enter the range lobby to queue for a match.`}
                </p>
              </>
            ) : (
              <>
                <h2 className="font-heading font-bold text-xl text-text">No squad assigned</h2>
                <p className="text-xs text-muted leading-relaxed">
                  Form a 3-player Red or Blue squad, join an open roster, or explore available cyber-range levels first.
                </p>
              </>
            )}
          </div>

          <div className="flex flex-wrap gap-3">
            {activeMatchHref ? (
              <Link
                href={activeMatchHref}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-teal text-bg font-heading font-semibold text-xs hover:shadow-glow-teal transition-all"
              >
                Enter active match
                <ArrowRight className="w-4 h-4" />
              </Link>
            ) : team ? (
              <Link
                href={teamHref}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-teal text-bg font-heading font-semibold text-xs hover:shadow-glow-teal transition-all"
              >
                <Users2 className="w-4 h-4" />
                {team.memberCount >= team.maxSize ? 'Open squad & lobby' : 'Manage squad'}
              </Link>
            ) : (
              <>
                <Link
                  href="/demo/team"
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-teal text-bg font-heading font-semibold text-xs hover:shadow-glow-teal transition-all"
                >
                  <Users2 className="w-4 h-4" />
                  Create or join team
                </Link>
                <Link
                  href="/demo/ranges"
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl border border-border text-text font-heading font-medium text-xs hover:bg-surface-2 transition-colors"
                >
                  View ranges
                </Link>
              </>
            )}
          </div>
        </section>
      </div>

      {/* Quick Stats Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-border bg-surface p-5">
          <div className="flex items-center justify-between text-xs text-muted font-mono">
            <span>Matches Played</span>
            <Target className="w-4 h-4 text-teal" />
          </div>
          <div className="mt-2 font-heading font-bold text-2xl text-text">{stats.matchesPlayed}</div>
          <div className="mt-1 text-[11px] text-muted font-mono">
            {stats.exploitsLanded} exploits · {stats.patchesApplied} patches
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-surface p-5">
          <div className="flex items-center justify-between text-xs text-muted font-mono">
            <span>Win Rate</span>
            <ShieldCheck className="w-4 h-4 text-teal" />
          </div>
          <div className="mt-2 font-heading font-bold text-2xl text-text">
            {stats.winRate !== null ? `${stats.winRate}%` : '—'}
          </div>
          <div className="mt-1 text-[11px] text-muted font-mono">
            {stats.matchesPlayed > 0 ? `${stats.wins} of ${stats.matchesPlayed} won` : 'No finished matches'}
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-surface p-5">
          <div className="flex items-center justify-between text-xs text-muted font-mono">
            <span>Win Streak</span>
            <Flame className={`w-4 h-4 ${stats.currentStreak > 0 ? 'text-coral' : 'text-muted'}`} />
          </div>
          <div className="mt-2 font-heading font-bold text-2xl text-text">{stats.currentStreak}</div>
          <div className="mt-1 text-[11px] text-muted font-mono">
            {stats.currentStreak > 0 ? 'Active streak' : 'Win a match to start'}
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-surface p-5">
          <div className="flex items-center justify-between text-xs text-muted font-mono">
            <span>Total XP</span>
            <Zap className="w-4 h-4 text-coral" />
          </div>
          <div className="mt-2 font-heading font-bold text-2xl text-text">
            {stats.totalXp.toLocaleString()}
          </div>
          <div className="mt-1 text-[11px] text-muted font-mono">
            Rank: {rank.label}
          </div>
        </div>
      </div>

      {/* Skill Matrix */}
      <section className="rounded-2xl border border-border bg-surface p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-heading font-bold text-lg text-text">Technique & Skill Matrix</h2>
            <p className="text-xs text-muted">
              Derived directly from your verified range exploits, patches, and level completions.
            </p>
          </div>
          <span className="text-[11px] font-mono text-muted bg-surface-2 px-2.5 py-1 rounded-lg border border-border">
            6 Range Categories
          </span>
        </div>
        <RangeSkillMatrix skills={skills} />
      </section>

      {/* Named Range Achievements */}
      <section className="rounded-2xl border border-border bg-surface p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-heading font-bold text-lg text-text">Range Operations & Milestones</h2>
            <p className="text-xs text-muted">
              Earned by executing or defending real vulnerability classes in live range matches.
            </p>
          </div>
          <span className="text-xs font-mono text-teal">
            {achievements.filter((a) => a.unlocked).length} / {achievements.length} Unlocked
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {achievements.map((item) => {
            const borderColor = item.unlocked
              ? item.accent === 'teal'
                ? 'border-teal/40 bg-teal/5'
                : item.accent === 'danger'
                  ? 'border-danger/40 bg-danger/5'
                  : 'border-coral/40 bg-coral/5'
              : 'border-border bg-surface-2/60 opacity-75';
            return (
              <div key={item.id} className={`rounded-xl border p-4 space-y-2 transition-colors ${borderColor}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-mono uppercase tracking-wider text-muted">
                    {item.category}
                  </span>
                  {item.unlocked ? (
                    <span className="inline-flex items-center gap-1 text-[10px] font-mono text-teal">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {item.count > 0 ? `${item.count}x` : 'Unlocked'}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[10px] font-mono text-muted">
                      <Lock className="w-3 h-3" /> Locked
                    </span>
                  )}
                </div>
                <div className="font-heading font-semibold text-sm text-text">{item.title}</div>
                <p className="text-xs text-muted leading-snug">{item.description}</p>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

import { Badge } from '@/components/common/Badge';
import type { RangeLevelConfig } from '@/lib/range-levels';
import type { UserLevelStatus, LeaderboardEntry } from '@/lib/range-progress';
import {
  Lock,
  Unlock,
  Clock,
  DollarSign,
  Trophy,
  Award,
  Layers,
} from 'lucide-react';

interface RangesClientProps {
  handle: string;
  levels: RangeLevelConfig[];
  progress: UserLevelStatus[];
  leaderboards: Record<number, LeaderboardEntry[]>;
}

const difficultyColor: Record<RangeLevelConfig['difficulty'], string> = {
  Introductory: 'text-teal border-teal/30 bg-teal/10',
  Intermediate: 'text-teal-400 border-teal-400/30 bg-teal-400/10',
  Advanced: 'text-coral border-coral/30 bg-coral/10',
  Expert: 'text-danger border-danger/30 bg-danger/10',
};

export function RangesClient({ handle, levels, progress, leaderboards }: RangesClientProps) {
  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-surface p-6 rounded-2xl border border-border">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-teal" />
            <span className="text-[10px] font-mono uppercase tracking-widestlabel text-muted">
              Fintech Cyber Range
            </span>
            <Badge type="v1" size="sm" />
          </div>
          <h1 className="font-heading font-bold text-2xl text-text tracking-tightest">
            Ranges & Levels
          </h1>
          <p className="text-xs text-muted">
            Progressive vulnerability stages for <code className="font-mono text-teal">@{handle}</code>. Complete each stage to unlock the next tier.
          </p>
        </div>
      </div>

      {/* Levels Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {levels.map((lvl) => {
          const st = progress.find((p) => p.levelId === lvl.id) || {
            levelId: lvl.id,
            unlocked: lvl.id === 1,
            completed: false,
            bestScore: 0,
          };
          const lb = leaderboards[lvl.id] || [];

          return (
            <div
              key={lvl.id}
              className={`p-6 rounded-2xl border bg-surface flex flex-col justify-between space-y-5 transition-colors ${
                st.unlocked ? 'border-border hover:border-teal/40' : 'border-border/50 opacity-75'
              }`}
            >
              <div className="space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-mono uppercase px-2.5 py-0.5 rounded-md bg-surface-2 border border-border text-muted">
                      Level {lvl.id}
                    </span>
                    <span className={`text-[10px] font-mono uppercase px-2.5 py-0.5 rounded-md border ${difficultyColor[lvl.difficulty]}`}>
                      {lvl.difficulty}
                    </span>
                  </div>
                  {st.unlocked ? (
                    <span className="inline-flex items-center gap-1 text-[10px] font-mono text-teal bg-teal/10 px-2.5 py-0.5 rounded-md border border-teal/30">
                      <Unlock className="w-3 h-3" /> {st.completed ? 'Completed' : 'Unlocked'}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[10px] font-mono text-muted bg-surface-2 px-2.5 py-0.5 rounded-md border border-border">
                      <Lock className="w-3 h-3" /> Complete Level {lvl.id - 1}
                    </span>
                  )}
                </div>

                <div>
                  <h2 className="font-heading font-bold text-xl text-text">{lvl.name}</h2>
                  <div className="text-xs font-mono text-teal mt-0.5">{lvl.vulnClass}</div>
                  <p className="text-xs text-muted mt-2 leading-relaxed">{lvl.description}</p>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {lvl.enabledVulns.map((v) => (
                    <span
                      key={v}
                      className="text-[10px] font-mono px-2 py-0.5 rounded bg-surface-2 border border-border text-muted"
                    >
                      {v}
                    </span>
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-2 text-[11px] font-mono bg-surface-2 p-3 rounded-xl border border-border">
                  <div className="flex items-center gap-1.5 text-text">
                    <DollarSign className="w-3.5 h-3.5 text-teal shrink-0" />
                    <span>${(lvl.initialVaultCents / 100).toLocaleString()}</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-text">
                    <Clock className="w-3.5 h-3.5 text-muted shrink-0" />
                    <span>{Math.floor(lvl.durationSeconds / 60)} min</span>
                  </div>
                  <div className="text-right text-muted truncate" title={lvl.mitreTechniques.join(', ')}>
                    {lvl.mitreTechniques.join(', ')}
                  </div>
                </div>

                {/* Personal Best */}
                <div className="flex items-center justify-between text-xs font-mono px-3 py-2 rounded-xl bg-surface-2/70 border border-border">
                  <span className="flex items-center gap-1.5 text-muted">
                    <Award className="w-3.5 h-3.5 text-coral" />
                    Your best score
                  </span>
                  <span className={st.bestScore > 0 ? 'text-teal font-semibold' : 'text-muted'}>
                    {st.bestScore > 0 ? `${st.bestScore} pts` : 'Not attempted'}
                  </span>
                </div>

                {/* Per-level Leaderboard */}
                <div className="pt-1">
                  <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase text-muted mb-2">
                    <Trophy className="w-3 h-3 text-coral" /> Top Operators
                  </div>
                  {lb.length === 0 ? (
                    <div className="text-[11px] text-muted italic">No matches completed yet.</div>
                  ) : (
                    <div className="space-y-1.5">
                      {lb.map((entry, idx) => (
                        <div
                          key={`${entry.username}-${entry.side}-${idx}`}
                          className="flex items-center justify-between text-[11px] font-mono bg-surface-2 px-3 py-1.5 rounded-lg border border-border"
                        >
                          <span className="text-text">
                            #{idx + 1} @{entry.username}{' '}
                            <span className={entry.side === 'RED' ? 'text-danger' : 'text-teal'}>
                              ({entry.side})
                            </span>
                          </span>
                          <span className="text-teal font-semibold">{entry.best_score} pts</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

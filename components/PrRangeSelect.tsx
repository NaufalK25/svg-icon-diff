'use client';

import { GitCommitHorizontal, RotateCw } from 'lucide-react';

import { GITHUB_SIGN_IN_ENABLED } from '@/context/AppContext';
import type { PrHistory, PrRange } from '@/types/diff';
import { ALL_CHANGES, rangeKey } from '@/utils/githubPr';

import { RETRY_CLASS } from './AddedCard';
import { SELECT_CLASS } from './ui';

const short = (sha: string) => sha.slice(0, 7);
const MAX_MESSAGE = 72;

function when(date: string): string {
  const d = new Date(date);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function firstLine(message: string): string {
  const line = message.split('\n')[0].trim();
  return line.length > MAX_MESSAGE ? `${line.slice(0, MAX_MESSAGE - 1)}…` : line;
}

interface Option {
  range: PrRange | null;
  label: string;
}

function describe(range: PrRange): string {
  if (range.kind === 'commit') return `Commit ${short(range.sha)}`;
  if (range.kind === 'push') return `Force push ${short(range.before)} → ${short(range.after)}`;
  return 'All changes';
}

interface PrRangeSelectProps {
  range: PrRange;
  history: PrHistory | null;
  error: string | null;
  onRetry: () => void;
  onChange: (range: PrRange) => void;
}

export default function PrRangeSelect({ range, history, error, onRetry, onChange }: PrRangeSelectProps) {
  const commits: Option[] = (history?.commits ?? []).map(c => ({
    range: c.parent ? { kind: 'commit', sha: c.sha } : null,
    label: `${short(c.sha)} ${firstLine(c.message)}`,
  }));
  // Newest first; the history comes oldest first
  commits.reverse();
  const unknownBefore = GITHUB_SIGN_IN_ENABLED ? 'sign in to compare' : 'add a token to compare';
  const pushes: Option[] = (history?.pushes ?? []).map(p => {
    const by = `${when(p.date)} by @${p.actor}`;
    return p.before
      ? {
          range: { kind: 'push', before: p.before, after: p.after },
          label: `${by}: ${short(p.before)} → ${short(p.after)}`,
        }
      : { range: null, label: `${by}: → ${short(p.after)} (${unknownBefore})` };
  });
  pushes.reverse();

  const byKey = new Map<string, PrRange>([[rangeKey(ALL_CHANGES), ALL_CHANGES]]);
  for (const option of [...commits, ...pushes]) if (option.range) byKey.set(rangeKey(option.range), option.range);
  const current = rangeKey(range);
  // A shared link can name a range that isn't listed (yet): keep it selectable
  const unlisted = !byKey.has(current);
  if (unlisted) byKey.set(current, range);

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <label className="inline-flex min-w-0 max-w-full items-center gap-1.5">
        <GitCommitHorizontal className="h-3.5 w-3.5 shrink-0" />
        Changes
        <select
          value={current}
          onChange={e => onChange(byKey.get(e.target.value) ?? ALL_CHANGES)}
          className={`${SELECT_CLASS} min-w-0 max-w-full sm:max-w-md`}
        >
          <option value={rangeKey(ALL_CHANGES)}>All changes</option>
          {unlisted && <option value={current}>{describe(range)}</option>}
          {!history && !error && <option disabled>Loading commits…</option>}
          {commits.length > 0 && (
            <optgroup label={`Commits (${commits.length})`}>
              {commits.map((o, i) => (
                <option key={i} value={o.range ? rangeKey(o.range) : ''} disabled={!o.range}>
                  {o.label}
                </option>
              ))}
            </optgroup>
          )}
          {pushes.length > 0 && (
            <optgroup label={`Force pushes (${pushes.length})`}>
              {pushes.map((o, i) => (
                <option key={i} value={o.range ? rangeKey(o.range) : ''} disabled={!o.range}>
                  {o.label}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>
      {error && (
        <p className="inline-flex items-center gap-1 text-destructive" role="alert">
          Couldn&apos;t load commits: {error}
          <button onClick={onRetry} className={RETRY_CLASS} title="Try again" aria-label="Try again">
            <RotateCw className="h-3 w-3" />
          </button>
        </p>
      )}
    </div>
  );
}

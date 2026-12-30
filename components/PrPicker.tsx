'use client';

import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';

import { ChevronDown } from 'lucide-react';

import { usePrList } from '@/hooks/usePrList';
import type { PrListFilter } from '@/types/diff';
import { type PrRef, prUrl } from '@/utils/githubPr';

import ErrorState from './ErrorState';
import LoadingMessage from './LoadingMessage';
import { STATE_CLASS } from './PrSummary';
import SearchBar from './SearchBar';
import { BUTTON_SMALL, CHIP, EMPTY_STATE, SEGMENT_GROUP, segmentClass } from './ui';

const REPO = 'vscode-icons/vscode-icons';

const FILTERS: { value: PrListFilter; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'merged', label: 'Merged' },
  { value: 'closed', label: 'Closed' },
  { value: 'all', label: 'All' },
];

const FILTER_WORDS: Record<PrListFilter, string> = { open: 'open ', merged: 'merged ', closed: 'closed ', all: '' };

const day = (date: string) =>
  new Date(date).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

interface PrPickerProps {
  /** The PR being reviewed, marked in the list */
  current: PrRef | null;
  onPick: (ref: PrRef) => void;
}

/** Sits in a text field: the button and the panel are placed against the nearest positioned parent */
export default function PrPicker({ current, onPick }: PrPickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [filter, setFilter] = useState<PrListFilter>('open');
  const [query, setQuery] = useState('');
  const { list, error, hasMore, loadingMore, loadMore, retry } = usePrList(REPO, filter, query, isOpen);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const currentUrl = current && prUrl(current);

  useEffect(() => {
    if (!isOpen) return;
    const onPointer = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setIsOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    panelRef.current?.querySelector('input')?.focus();
    return () => document.removeEventListener('mousedown', onPointer);
  }, [isOpen]);

  const close = () => {
    setIsOpen(false);
    buttonRef.current?.focus();
  };

  const onPanelKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const rows = [...(panelRef.current?.querySelectorAll<HTMLButtonElement>('li > button') ?? [])];
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    e.preventDefault();
    if (e.key === 'ArrowUp' && at <= 0) panelRef.current?.querySelector('input')?.focus();
    else rows[Math.min(at + (e.key === 'ArrowDown' ? 1 : -1), rows.length - 1)]?.focus();
  };

  return (
    <div
      ref={rootRef}
      onBlur={e => {
        if (e.relatedTarget && !rootRef.current?.contains(e.relatedTarget)) setIsOpen(false);
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setIsOpen(o => !o)}
        className="absolute inset-y-px right-px inline-flex items-center gap-1.5 rounded-r-[3px] border-l border-border px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:-outline-offset-2 aria-expanded:bg-muted aria-expanded:text-foreground"
        title="Browse vscode-icons pull requests"
        aria-label="Browse vscode-icons pull requests"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls={isOpen ? panelId : undefined}
      >
        <span className="hidden sm:inline">Browse</span>
        <ChevronDown className="h-3.5 w-3.5" />
      </button>

      {isOpen && (
        <div
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-label="Pull requests in vscode-icons"
          onKeyDown={onPanelKey}
          className="absolute left-0 top-full z-50 mt-1 w-[calc(100vw-2rem)] rounded-md border border-border bg-card shadow-overlay sm:w-full"
        >
          <div className="flex flex-wrap items-center gap-2 border-b border-border p-2">
            <SearchBar
              value={query}
              onChange={setQuery}
              placeholder="Search vscode-icons PRs by title or number"
              label="Search vscode-icons pull requests"
              shortcut={false}
              className="min-w-48 flex-1"
            />
            <div className={SEGMENT_GROUP} role="group" aria-label="Pull request state">
              {FILTERS.map(f => (
                <button
                  key={f.value}
                  type="button"
                  onClick={() => setFilter(f.value)}
                  aria-pressed={filter === f.value}
                  className={segmentClass(filter === f.value)}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="max-h-96 overflow-y-auto">
            {list && list.prs.length > 0 && (
              <ul className="py-1">
                {list.prs.map(pr => {
                  const url = prUrl(pr.ref);
                  return (
                    <li key={url}>
                      <button
                        type="button"
                        onClick={() => {
                          close();
                          onPick(pr.ref);
                        }}
                        aria-current={url === currentUrl || undefined}
                        className={`flex w-full items-start gap-3 px-3 py-2 text-left transition-colors hover:bg-muted focus-visible:-outline-offset-2 ${
                          url === currentUrl ? 'bg-muted' : ''
                        }`}
                      >
                        <span className={`${CHIP} w-16 shrink-0 justify-center capitalize ${STATE_CLASS[pr.state]}`}>
                          {pr.state}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm text-foreground" title={pr.title}>
                            {pr.title}
                          </span>
                          <span className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                            <span className="font-mono">#{pr.ref.number}</span>
                            <span>@{pr.author}</span>
                            <span>{day(pr.createdAt)}</span>
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {error ? (
              <div className="px-3">
                <ErrorState title="Error loading pull requests" error={error} onRetry={retry} />
              </div>
            ) : !list ? (
              <div className="p-3">
                <LoadingMessage>Loading pull requests…</LoadingMessage>
              </div>
            ) : list.prs.length === 0 ? (
              <div className="p-3">
                <p className={EMPTY_STATE}>
                  No {FILTER_WORDS[filter]}pull requests{query.trim() && ` match “${query.trim()}”`}.
                </p>
              </div>
            ) : (
              <div className="flex items-center gap-3 border-t border-border p-2 text-xs tabular-nums text-muted-foreground">
                {hasMore && (
                  <button type="button" onClick={loadMore} disabled={loadingMore} className={BUTTON_SMALL}>
                    {loadingMore ? 'Loading…' : 'Show more'}
                  </button>
                )}
                Showing {list.prs.length} of {list.total}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

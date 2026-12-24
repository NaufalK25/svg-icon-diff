'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

import { TriangleExclamationPoint } from 'lucide-react';

import ErrorState from '@/components/ErrorState';
import Header from '@/components/Header';
import PrCaseTabs, { type PrCase, type PrSort } from '@/components/PrCaseTabs';
import PrFileGrid from '@/components/PrFileGrid';
import PrFileView from '@/components/PrFileView';
import PrPicker from '@/components/PrPicker';
import PrRangeSelect from '@/components/PrRangeSelect';
import PrSummary from '@/components/PrSummary';
import PrUrlInput from '@/components/PrUrlInput';
import SkeletonGrid from '@/components/SkeletonGrid';
import { EMPTY_STATE, NOTICE_WARNING } from '@/components/ui';
import { byteSize } from '@/components/UpdatedCard';
import { GITHUB_SIGN_IN_ENABLED, useAppContext } from '@/context/AppContext';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { usePullRequest } from '@/hooks/usePullRequest';
import type { PrRange, PrSvgChange } from '@/types/diff';
import {
  ALL_CHANGES,
  parseIssueUrl,
  parsePrUrl,
  prInputError,
  type PrRef,
  prUrl,
  rangeFromParams,
  rangeParam,
} from '@/utils/githubPr';

// Below this many API calls left (and no token), suggest adding one before reviews start failing
const LOW_RATE_LIMIT = 10;
// Stable empty list, so a hidden section doesn't change the memo dependencies every render
const NONE: PrSvgChange[] = [];

const CASE_WORDS: Record<PrCase, string> = { all: 'added or updated', added: 'added', updated: 'updated' };
const RANGE_WORDS: Record<PrRange['kind'], string> = { all: 'pull request', commit: 'commit', push: 'force push' };

/** Sort key; files whose numbers aren't known yet sort last */
function sortValue(change: PrSvgChange, sort: PrSort): number {
  if (sort === 'change') {
    if (change.kind === 'added') return Infinity;
    return change.diff ? -(change.diff.changed / change.diff.total) : Infinity;
  }
  if (change.kind === 'added') return change.after !== null ? -byteSize(change.after) : Infinity;
  if (change.before === null || change.after === null) return Infinity;
  return -Math.abs(byteSize(change.after) - byteSize(change.before));
}

// Shareable link: /pr/owner/repo/123?commit=<sha>&file=icons/file_type_x.svg
function prLocation(ref: PrRef, file: string | null, range: PrRange): string {
  const path = `/pr/${[ref.owner, ref.repo, String(ref.number)].map(encodeURIComponent).join('/')}`;
  const query = [rangeParam(range), file && `file=${encodeURIComponent(file).replaceAll('%2F', '/')}`].filter(Boolean);
  return query.length ? `${path}?${query.join('&')}` : path;
}

/** The PR named by the location: /pr/owner/repo/123, or the older /pr?url=… links */
function prFromLocation(): { url: string | null; ref: PrRef | null; file: string | null; range: PrRange } {
  const params = new URLSearchParams(window.location.search);
  const file = params.get('file');
  const range = rangeFromParams(params);
  const [owner, repo, number] = window.location.pathname.split('/').slice(2).map(decodeURIComponent);
  if (owner && repo && number) {
    const url = `https://github.com/${owner}/${repo}/pull/${number}`;
    return { url, ref: parsePrUrl(url), file, range };
  }
  const url = params.get('url');
  return { url, ref: url ? parsePrUrl(url) : null, file, range };
}

// Every word must appear in the path, in any order, so "arrow left" finds icons/arrow-left.svg
function matchesQuery(change: PrSvgChange, words: string[]): boolean {
  const path = change.path.toLowerCase();
  return words.every(word => path.includes(word));
}

function sortChanges(changes: PrSvgChange[], sort: PrSort): PrSvgChange[] {
  const byPath = (a: PrSvgChange, b: PrSvgChange) => a.path.localeCompare(b.path);
  if (sort === 'path') return [...changes].sort(byPath);
  if (sort === 'name') {
    const name = (c: PrSvgChange) => c.path.slice(c.path.lastIndexOf('/') + 1);
    return [...changes].sort((a, b) => name(a).localeCompare(name(b)) || byPath(a, b));
  }
  const values = new Map(changes.map(c => [c, sortValue(c, sort)]));
  return [...changes].sort((a, b) => {
    const [va, vb] = [values.get(a)!, values.get(b)!];
    return va === vb ? byPath(a, b) : va - vb;
  });
}

export default function PrReviewPage() {
  const { token, rateLimit } = useAppContext();
  const [input, setInput] = useState('');
  const [prRef, setPrRef] = useState<PrRef | null>(null);
  const [openPath, setOpenPath] = useState<string | null>(null);
  const [filter, setFilter] = useState<PrCase>('all');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<PrSort>('path');
  const [thumbSize, setThumbSize] = useLocalStorage<number>('prThumbSize', 32);
  const [tokenInputOpen, setTokenInputOpen] = useState(false);
  // Shown under the input; never together with the error box
  const [inputError, setInputError] = useState<string | null>(null);
  const [range, setRange] = useState<PrRange>(ALL_CHANGES);
  const pr = usePullRequest(prRef, range);

  // The input can't be reviewed: show why under it and drop whatever the page showed before,
  // so an old PR or error box never sits next to the new message
  const rejectInput = useCallback((message: string) => {
    setInputError(message);
    setPrRef(null);
    setOpenPath(null);
    setRange(ALL_CHANGES);
    history.replaceState(null, '', '/pr');
  }, []);

  const applyUrl = useCallback(() => {
    const { url, ref, file, range } = prFromLocation();
    setInput(url ?? '');
    setInputError(null);
    setPrRef(ref);
    setOpenPath(ref ? file : null);
    setRange(range);
    if (url && !ref) rejectInput(prInputError(parseIssueUrl(url)));
    // Older ?url= links switch to the short form
    else if (ref && new URLSearchParams(window.location.search).has('url')) {
      history.replaceState(history.state, '', prLocation(ref, file, range));
    }
  }, [rejectInput]);

  // Read after hydration, as the page is rendered the same for every PR
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    applyUrl();
    window.addEventListener('popstate', applyUrl);
    return () => window.removeEventListener('popstate', applyUrl);
  }, [applyUrl]);

  // Input problems only GitHub can spot, e.g. owner/repo#1234 is an issue
  useEffect(() => {
    if (pr.inputError) rejectInput(pr.inputError);
  }, [pr.inputError, rejectInput]);
  /* eslint-enable react-hooks/set-state-in-effect */

  useEffect(() => {
    const appTitle = document.title;
    if (!openPath) return;
    document.title = `${appTitle} | ${openPath.split('/').pop()}`;
    return () => {
      document.title = appTitle;
    };
  }, [openPath]);

  const submit = (ref: PrRef) => {
    setInputError(null);
    setOpenPath(null);
    setFilter('all');
    setQuery('');
    setRange(ALL_CHANGES);
    // Same PR again: reload it, e.g. after new commits were pushed
    if (prRef && prUrl(prRef) === prUrl(ref)) {
      pr.reload();
      history.replaceState(null, '', prLocation(ref, null, ALL_CHANGES));
    } else {
      setPrRef(ref);
      history.pushState(null, '', prLocation(ref, null, ALL_CHANGES));
    }
  };

  const changeRange = (next: PrRange) => {
    if (!prRef) return;
    setRange(next);
    history.replaceState(history.state, '', prLocation(prRef, null, next));
  };

  // Every file shown gets its own history entry. fileDepth counts the entries back to the grid;
  // it is absent when no grid lies behind them, as when the file came from a shared link.
  const showFile = useCallback(
    (path: string, fileDepth: number | undefined) => {
      if (!prRef) return;
      setOpenPath(path);
      history.pushState({ fileDepth }, '', prLocation(prRef, path, range));
    },
    [prRef, range],
  );
  const openFile = useCallback((path: string) => showFile(path, 1), [showFile]);
  const stepFile = useCallback(
    (path: string) => {
      const depth: number | undefined = history.state?.fileDepth;
      showFile(path, depth ? depth + 1 : undefined);
    },
    [showFile],
  );

  const trimmedQuery = query.trim();
  const matched = useMemo(() => {
    const words = trimmedQuery.toLowerCase().split(/\s+/).filter(Boolean);
    return words.length ? pr.changes.filter(c => matchesQuery(c, words)) : pr.changes;
  }, [pr.changes, trimmedQuery]);
  const added = useMemo(
    () =>
      sortChanges(
        matched.filter(c => c.kind === 'added'),
        sort,
      ),
    [matched, sort],
  );
  const updated = useMemo(
    () =>
      sortChanges(
        matched.filter(c => c.kind === 'updated'),
        sort,
      ),
    [matched, sort],
  );
  const shownAdded = filter === 'updated' ? NONE : added;
  const shownUpdated = filter === 'added' ? NONE : updated;
  // Order on screen, for [ and ] in the file view
  const navChanges = useMemo(() => [...shownAdded, ...shownUpdated], [shownAdded, shownUpdated]);

  // Go back to the grid's own entry, so Forward can reopen the files. Browsers keep a limited history
  // (50 entries in Chromium), so after many steps that entry may be gone and go() would do nothing
  const closeFile = useCallback(() => {
    const depth: number | undefined = history.state?.fileDepth;
    if (depth && depth < history.length) {
      history.go(-depth);
      return;
    }
    setOpenPath(null);
    if (prRef) history.replaceState(null, '', prLocation(prRef, null, range));
  }, [prRef, range]);

  const unchangedMessage =
    pr.changes.length > 0 || pr.otherCount > 0 || pr.truncated
      ? null
      : range.kind === 'push'
        ? 'This force push changed no SVG files. The branch may only have been rebased or had its commits edited.'
        : pr.isMerge
          ? 'This merge commit only brings in changes from another branch. The merge itself changed no SVG files.'
          : null;

  const lowRateLimit = !token && rateLimit !== null && rateLimit.remaining < LOW_RATE_LIMIT;

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <Header tokenInputOpen={tokenInputOpen} onTokenInputOpenChange={setTokenInputOpen} />

      <main className="mx-auto w-full max-w-6xl flex-1 space-y-6 px-4 py-8 sm:px-6 sm:py-10">
        {!prRef && (
          <div className="space-y-4">
            <h2 className="text-3xl font-bold tracking-[-0.02em] sm:text-[2.5rem] sm:leading-[1.1]">
              Review the icons in a pull request
            </h2>
            <p className="max-w-[60ch] text-base leading-relaxed text-muted-foreground">
              Paste a GitHub PR URL to preview its new SVGs and compare updated ones before and after. Files are read
              straight from GitHub in your browser.
            </p>
          </div>
        )}

        <div className="space-y-3">
          <PrUrlInput
            value={input}
            onChange={setInput}
            onSubmit={submit}
            onInvalid={rejectInput}
            error={inputError}
            loading={pr.loading}
          />
          <PrPicker
            current={prRef}
            onPick={ref => {
              setInput(prUrl(ref));
              submit(ref);
            }}
          />
        </div>

        {/* The error box explains the limit itself, so the banner steps aside while it shows */}
        {lowRateLimit && !(prRef && pr.error) && (
          <div className={`flex flex-wrap items-center gap-2 ${NOTICE_WARNING}`} role="status">
            <TriangleExclamationPoint className="h-4 w-4 text-warning" />
            Only {rateLimit.remaining} GitHub API requests left this hour (each PR needs 3 or more). Resets at{' '}
            {new Date(rateLimit.reset * 1000).toLocaleTimeString()}.
            <button
              onClick={() => setTokenInputOpen(true)}
              className="font-semibold underline decoration-input underline-offset-4 hover:decoration-foreground"
            >
              {GITHUB_SIGN_IN_ENABLED ? 'Sign in with GitHub or add a token' : 'Add a token'}
            </button>
          </div>
        )}

        {/* Results belong to the PR being shown: none while the input is rejected */}
        {!prRef || pr.inputError ? null : pr.error ? (
          <ErrorState
            title="Error loading pull request"
            error={pr.error}
            onRetry={pr.reload}
            onAddToken={() => setTokenInputOpen(true)}
          />
        ) : pr.loading ? (
          <SkeletonGrid message="Loading the pull request from GitHub…" />
        ) : (
          pr.pull && (
            <>
              <div className="space-y-3">
                <PrSummary info={pr.info ?? pr.pull} range={range} />
                <PrRangeSelect
                  range={range}
                  history={pr.history}
                  error={pr.historyError}
                  onRetry={pr.retryHistory}
                  onChange={changeRange}
                />
              </div>
              {pr.rangeError ? (
                <ErrorState
                  title={`Error loading the changes of this ${RANGE_WORDS[range.kind]}`}
                  error={pr.rangeError}
                  onRetry={pr.retryRange}
                  onAddToken={() => setTokenInputOpen(true)}
                />
              ) : pr.rangeLoading ? (
                <SkeletonGrid message={`Loading the changes of this ${RANGE_WORDS[range.kind]}…`} />
              ) : (
                <>
                  <PrCaseTabs
                    active={filter}
                    counts={{ all: matched.length, added: added.length, updated: updated.length }}
                    onChange={setFilter}
                    query={query}
                    onQueryChange={setQuery}
                    searchShortcut={!openPath}
                    sort={sort}
                    onSortChange={setSort}
                    thumbSize={thumbSize}
                    onThumbSizeChange={setThumbSize}
                  />
                  {pr.truncated && (
                    <p className={NOTICE_WARNING}>
                      This {RANGE_WORDS[range.kind]} changes more files than GitHub could list, so some SVGs may be
                      missing.
                    </p>
                  )}
                  {navChanges.length === 0 && (
                    <p className={EMPTY_STATE}>
                      {trimmedQuery
                        ? `No ${CASE_WORDS[filter]} SVG files match “${trimmedQuery}” in this ${RANGE_WORDS[range.kind]}.`
                        : (unchangedMessage ??
                          `No ${CASE_WORDS[filter]} SVG files in this ${RANGE_WORDS[range.kind]}.`)}
                    </p>
                  )}
                  <PrFileGrid
                    title="Added"
                    changes={shownAdded}
                    thumbSize={thumbSize}
                    fileErrors={pr.fileErrors}
                    loadFile={pr.loadFile}
                    onOpen={openFile}
                  />
                  <PrFileGrid
                    title="Updated"
                    changes={shownUpdated}
                    thumbSize={thumbSize}
                    fileErrors={pr.fileErrors}
                    loadFile={pr.loadFile}
                    onOpen={openFile}
                  />
                  {pr.otherCount > 0 && (
                    <p className="border-t border-border pt-4 text-xs text-muted-foreground">
                      {pr.otherCount} other SVG change{pr.otherCount === 1 ? '' : 's'} not shown (removed or renamed
                      without changes)
                    </p>
                  )}
                </>
              )}
            </>
          )
        )}
      </main>

      {pr.info && openPath && (
        <PrFileView
          info={pr.info}
          changes={navChanges}
          allChanges={pr.changes}
          path={openPath}
          fileErrors={pr.fileErrors}
          loadFile={pr.loadFile}
          fetchBaseFile={pr.fetchBaseFile}
          onNavigate={stepFile}
          onClose={closeFile}
        />
      )}
    </div>
  );
}

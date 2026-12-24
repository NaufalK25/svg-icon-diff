'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { useAppContext } from '@/context/AppContext';
import type { PrHistory, PrRange, PrSvgChange, PullRequestInfo } from '@/types/diff';
import { folderVariantPath } from '@/utils/folderLint';
import {
  createLimiter,
  fetchFile,
  fetchPrHistory,
  fetchPullRequest,
  fetchRangeChanges,
  FileNotFoundError,
  GitHubAuthError,
  PrInputError,
  type PrRef,
  type PullRequestData,
  rangeKey,
} from '@/utils/githubPr';
import { DEFAULT_THRESHOLD, diffPixels } from '@/utils/pixelDiff';
import { rasterize } from '@/utils/rasterize';

/** Size the card badges' changed-pixel share is measured at: the explorer's native icon size */
export const BADGE_DIFF_SIZE = 32;

// Shared by every card so a large PR never has more than 6 downloads in flight
const limit = createLimiter(6);

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export interface PullRequestState {
  /** The PR itself, once loaded */
  pull: PullRequestInfo | null;
  /** The PR with the Before and After sides of the range shown; null while that range loads */
  info: PullRequestInfo | null;
  changes: PrSvgChange[];
  otherCount: number;
  truncated: boolean;
  /** The range is a merge commit: `changes` has only what the merge itself changed */
  isMerge: boolean;
  loading: boolean;
  /** Retrying may fix it */
  error: string | null;
  /** Retrying won't help: an issue, or no such PR */
  inputError: string | null;
  rangeLoading: boolean;
  rangeError: string | null;
  retryRange: () => void;
  /** Commits and force pushes, to pick a range from; null while loading */
  history: PrHistory | null;
  historyError: string | null;
  retryHistory: () => void;
  /** Per-path download errors */
  fileErrors: Record<string, string>;
  /** Fetch a file's contents (and its pixel diff) if not fetched yet; cards call this once visible.
   *  `retry` fetches again after a failure. */
  loadFile: (path: string, retry?: boolean) => void;
  /** A file from the Before side, e.g. to compare a new icon with an existing one */
  fetchBaseFile: (path: string) => Promise<string>;
  reload: () => void;
}

export function usePullRequest(ref: PrRef | null, range: PrRange): PullRequestState {
  const { token, authReady, renewToken, setRateLimit } = useAppContext();
  const [pr, setPr] = useState<PullRequestData | null>(null);
  const [view, setView] = useState<PullRequestData | null>(null);
  const [changes, setChanges] = useState<PrSvgChange[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inputError, setInputError] = useState<string | null>(null);
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [history, setHistory] = useState<PrHistory | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [fileErrors, setFileErrors] = useState<Record<string, string>>({});
  const [reloadKey, setReloadKey] = useState(0);
  const [rangeReloadKey, setRangeReloadKey] = useState(0);
  const [historyReloadKey, setHistoryReloadKey] = useState(0);
  const requested = useRef(new Set<string>());
  const refKey = ref ? `${ref.owner}/${ref.repo}#${ref.number}` : null;
  const shownRange = rangeKey(range);

  // Read the token through a ref: a token saved mid-review applies to the next
  // request without reloading the whole PR
  const tokenRef = useRef(token);
  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  // A token GitHub turns down is renewed once and the request sent again with the new one
  const withToken = useCallback(
    <T>(run: (token: string | undefined) => Promise<T>): Promise<T> =>
      run(tokenRef.current || undefined).catch(async err => {
        if (!(err instanceof GitHubAuthError)) throw err;
        return run((await renewToken()) || undefined);
      }),
    [renewToken],
  );

  // Loading state is reset before the request starts
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    // No PR selected: back to idle. Without this, a run cancelled because the PR was cleared
    // would leave `loading` on forever, and its error would still be there when the same
    // PR is asked for again
    setError(null);
    setInputError(null);
    setPr(null);
    setHistory(null);
    setHistoryError(null);
    if (!ref) {
      setLoading(false);
      return;
    }
    setLoading(true);
    if (!authReady) return;
    let cancelled = false;

    withToken(t => fetchPullRequest(ref, t, setRateLimit))
      .then(data => {
        if (!cancelled) setPr(data);
      })
      .catch(err => {
        if (cancelled) return;
        if (err instanceof PrInputError) setInputError(err.message);
        else setError(message(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [refKey, reloadKey, authReady]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    requested.current = new Set();
    setFileErrors({});
    setRangeError(null);
    if (!pr || range.kind === 'all') {
      setView(pr);
      setChanges(pr?.changes ?? []);
      return;
    }
    let cancelled = false;
    setView(null);
    setChanges([]);
    withToken(t => fetchRangeChanges(pr.info, range, t, setRateLimit))
      .then(data => {
        if (cancelled) return;
        setView(data);
        setChanges(data.changes);
      })
      .catch(err => {
        if (!cancelled) setRangeError(message(err));
      });
    return () => {
      cancelled = true;
    };
  }, [pr, shownRange, rangeReloadKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!ref || !pr) return;
    let cancelled = false;
    setHistoryError(null);
    withToken(t => fetchPrHistory(ref, t, setRateLimit))
      .then(data => {
        if (!cancelled) setHistory(data);
      })
      .catch(err => {
        if (!cancelled) setHistoryError(message(err));
      });
    return () => {
      cancelled = true;
    };
  }, [pr, historyReloadKey]); // eslint-disable-line react-hooks/exhaustive-deps
  /* eslint-enable react-hooks/set-state-in-effect */

  const info = view?.info ?? null;

  const loadFile = useCallback(
    (path: string, retry = false) => {
      if (!view || (requested.current.has(path) && !retry)) return;
      const change = view.changes.find(c => c.path === path);
      if (!change) return;
      const { info } = view;
      // Replaced when another range or PR is shown; the same path may have other contents there
      const batch = requested.current;
      const isStale = () => batch !== requested.current;
      batch.add(path);
      if (retry) {
        setFileErrors(({ [path]: _old, ...rest }) => rest);
      }

      const baseRepo = `${info.owner}/${info.repo}`;
      const get = (repo: string, sha: string, p: string) =>
        limit(async () => {
          if (isStale()) throw new Error('No longer shown');
          return withToken(t => fetchFile(repo, sha, p, t, setRateLimit));
        });
      const update = (patch: Partial<PrSvgChange>) => {
        if (isStale()) return;
        setChanges(prev => prev.map(c => (c.path === path ? ({ ...c, ...patch } as PrSvgChange) : c)));
      };

      // A folder icon's other variant, for the overlay check; it may be outside the PR. Never rejects
      const variantOf = (repo: string, sha: string, p: string): Promise<string | null | undefined> => {
        const variantPath = folderVariantPath(p);
        if (!variantPath) return Promise.resolve(undefined);
        return get(repo, sha, variantPath).catch(err => (err instanceof FileNotFoundError ? null : undefined));
      };

      const work = async () => {
        const afterSide = [
          get(info.headRepo, info.headSha, path),
          variantOf(info.headRepo, info.headSha, path),
        ] as const;
        if (change.kind === 'added') {
          const [after, afterVariant] = await Promise.all(afterSide);
          update({ after, afterVariant });
          return;
        }
        const beforePath = change.previousPath ?? path;
        const [after, afterVariant, before, beforeVariant] = await Promise.all([
          ...afterSide,
          get(baseRepo, info.mergeBaseSha, beforePath),
          variantOf(baseRepo, info.mergeBaseSha, beforePath),
        ]);
        update({ before, after, beforeVariant, afterVariant });
        if (isStale()) return;
        try {
          const [a, b] = await Promise.all([rasterize(before, BADGE_DIFF_SIZE), rasterize(after, BADGE_DIFF_SIZE)]);
          update({ diff: diffPixels(a, b, DEFAULT_THRESHOLD) });
        } catch (err) {
          console.warn(`[usePullRequest] no pixel diff for ${path}: ${message(err)}`);
        }
      };

      // Stays requested: only an explicit retry tries again, so a missing file isn't fetched in a loop
      work().catch(err => {
        if (!isStale()) setFileErrors(prev => ({ ...prev, [path]: message(err) }));
      });
    },
    [view, setRateLimit, withToken],
  );

  const fetchBaseFile = useCallback(
    (path: string) => {
      if (!info) return Promise.reject(new Error('Pull request not loaded'));
      return limit(() =>
        withToken(t => fetchFile(`${info.owner}/${info.repo}`, info.mergeBaseSha, path, t, setRateLimit)),
      );
    },
    [info, setRateLimit, withToken],
  );

  const reload = useCallback(() => setReloadKey(k => k + 1), []);
  const retryRange = useCallback(() => setRangeReloadKey(k => k + 1), []);
  const retryHistory = useCallback(() => setHistoryReloadKey(k => k + 1), []);

  return {
    pull: pr?.info ?? null,
    info,
    changes,
    otherCount: view?.otherCount ?? 0,
    truncated: view?.truncated ?? false,
    isMerge: view?.isMerge ?? false,
    loading,
    error,
    inputError,
    rangeLoading: !!pr && !view && !rangeError,
    rangeError,
    retryRange,
    history,
    historyError,
    retryHistory,
    fileErrors,
    loadFile,
    fetchBaseFile,
    reload,
  };
}

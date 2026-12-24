'use client';

import { useCallback, useEffect, useState } from 'react';

import { useAppContext } from '@/context/AppContext';
import { useDebounce } from '@/hooks/useDebounce';
import { useWithToken } from '@/hooks/useWithToken';
import type { PrListFilter, PrListItem } from '@/types/diff';
import { MAX_SEARCH_RESULTS, prUrl, SEARCH_PAGE_SIZE, searchPullRequests } from '@/utils/githubPr';

const SEARCH_DELAY = 400;

interface PrList {
  prs: PrListItem[];
  total: number;
  page: number;
}

export interface PrListState {
  /** null while loading */
  list: PrList | null;
  error: string | null;
  hasMore: boolean;
  loadingMore: boolean;
  loadMore: () => void;
  retry: () => void;
}

/** Pull requests of a repo, newest first; nothing is requested until `enabled` */
export function usePrList(repo: string, filter: PrListFilter, query: string, enabled: boolean): PrListState {
  const { authReady } = useAppContext();
  const withToken = useWithToken();
  const text = useDebounce(query.trim(), SEARCH_DELAY);
  const key = JSON.stringify([repo, filter, text]);
  const [result, setResult] = useState<{ key: string; list: PrList | null; error: string | null } | null>(null);
  const [page, setPage] = useState({ key, number: 1 });
  const [reloadKey, setReloadKey] = useState(0);
  // Another filter or search starts from the first page again
  const wanted = page.key === key ? page.number : 1;

  useEffect(() => {
    if (!enabled || !authReady) return;
    let cancelled = false;
    withToken(t => searchPullRequests(repo, filter, text, wanted, t))
      .then(({ prs, total }) => {
        if (cancelled) return;
        setResult(prev => {
          const shown = wanted > 1 && prev?.key === key ? (prev.list?.prs ?? []) : [];
          // A PR opened in the meantime shifts the pages, so one can come back twice
          const known = new Set(shown.map(pr => prUrl(pr.ref)));
          const list = { prs: [...shown, ...prs.filter(pr => !known.has(prUrl(pr.ref)))], total, page: wanted };
          return { key, list, error: null };
        });
      })
      .catch(err => {
        if (cancelled) return;
        const error = err instanceof Error ? err.message : String(err);
        setResult(prev => ({ key, list: wanted > 1 && prev?.key === key ? prev.list : null, error }));
      });
    return () => {
      cancelled = true;
    };
  }, [repo, filter, text, key, wanted, enabled, authReady, reloadKey, withToken]);

  const current = result?.key === key ? result : null;
  const list = current?.list ?? null;
  const error = current?.error ?? null;

  const retry = useCallback(() => {
    setResult(prev => prev && { ...prev, error: null });
    setReloadKey(k => k + 1);
  }, []);

  return {
    list,
    error,
    hasMore: !!list && list.page * SEARCH_PAGE_SIZE < Math.min(list.total, MAX_SEARCH_RESULTS),
    loadingMore: !!list && list.page < wanted && !error,
    loadMore: () => setPage({ key, number: wanted + 1 }),
    retry,
  };
}

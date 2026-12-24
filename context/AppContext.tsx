'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

import type { AppContextType, GitHubUser, SvgItem } from '@/types/diff';
import type { GitHubRateLimit } from '@/types/icon';
import { GitHubAuthError } from '@/utils/githubPr';

/** GitHub sign-in needs an OAuth app; without its client id only pasted tokens are offered */
export const GITHUB_SIGN_IN_ENABLED = !!process.env.NEXT_PUBLIC_GITHUB_CLIENT_ID;

const AppContext = createContext<AppContextType | undefined>(undefined);

const EXPIRES_KEY = 'tokenExpiresAt';
const PRIVATE_KEY = 'authPrivate';
const REAUTH_KEY = 'authRetriedAt';
/** Renew this long before GitHub's expiry, so no request goes out with a token about to lapse */
const RENEW_EARLY = 5 * 60_000;
/** One quiet trip to GitHub per minute at most, so a failing sign-in can't loop */
const REAUTH_GAP = 60_000;

async function fetchUser(token: string): Promise<GitHubUser> {
  const res = await fetch('https://api.github.com/user', {
    headers: { Accept: 'application/vnd.github.v3+json', Authorization: `token ${token}` },
  });
  if (!res.ok) throw new (res.status === 401 ? GitHubAuthError : Error)(`GitHub ${res.status}`);
  const user: { login: string; avatar_url: string } = await res.json();
  return { login: user.login, avatarUrl: user.avatar_url };
}

const expiryOf = (seconds: number | null | undefined) => (seconds ? Date.now() + seconds * 1000 : null);

/** A new access token from the refresh token cookie; null when there is none or GitHub refuses it */
async function refreshToken(): Promise<{ token: string; expiresAt: number | null } | null> {
  try {
    const res = await fetch('/api/auth/refresh', { method: 'POST' });
    if (!res.ok) return null;
    const data: { token: string; expiresIn: number | null } = await res.json();
    return { token: data.token, expiresAt: expiryOf(data.expiresIn) };
  } catch (err) {
    console.warn(`[AppContext] token not refreshed: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

function goSignIn(includePrivate: boolean) {
  localStorage.setItem(PRIVATE_KEY, includePrivate ? '1' : '');
  const back = window.location.pathname + window.location.search;
  const params = new URLSearchParams({ return: back });
  if (includePrivate) params.set('private', '1');
  // An API route that redirects to github.com, which the router can't follow
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.href = `/api/auth/login?${params.toString()}`;
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [token, setTokenState] = useState<string>('');
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [authUser, setAuthUser] = useState<GitHubUser | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const authUserRef = useRef(authUser);
  const renewing = useRef<Promise<string> | null>(null);
  const hasItems = useRef(false);
  const [rateLimit, setRateLimit] = useState<GitHubRateLimit | null>(null);
  const [items, setItems] = useState<SvgItem[]>([]);
  const [baseId, setBaseIdState] = useState<string | null>(null);
  const [compareId, setCompareIdState] = useState<string | null>(null);
  const [compareMode, setCompareMode] = useState<'compare' | 'new'>('compare');
  const nextId = useRef(0);

  // A token from sign-in is refreshed, or failing that fetched again from GitHub;
  // a pasted one can only be replaced by the user
  // One at a time: GitHub accepts each refresh token only once
  const renew = useCallback((viaSignIn: boolean, quiet = false): Promise<string> => {
    renewing.current ??= (async () => {
      const fresh = viaSignIn ? await refreshToken() : null;
      if (fresh) {
        setTokenState(fresh.token);
        setExpiresAt(fresh.expiresAt);
        return fresh.token;
      }
      if (quiet) return localStorage.getItem('token') || '';
      const lastTry = Number(sessionStorage.getItem(REAUTH_KEY) || 0);
      // Leaving the page would lose uploaded icons, which live only in memory
      if (viaSignIn && GITHUB_SIGN_IN_ENABLED && !hasItems.current && Date.now() - lastTry > REAUTH_GAP) {
        // GitHub sends a user who already allowed the app straight back, so this is a quick round trip
        sessionStorage.setItem(REAUTH_KEY, String(Date.now()));
        goSignIn(localStorage.getItem(PRIVATE_KEY) === '1');
        return new Promise<string>(() => {});
      }
      setTokenState('');
      setExpiresAt(null);
      setAuthUser(null);
      setAuthError(
        viaSignIn
          ? 'Your GitHub sign-in has ended. Sign in again.'
          : `GitHub no longer accepts the saved token. ${GITHUB_SIGN_IN_ENABLED ? 'Sign in or paste a new one.' : 'Paste a new one.'}`,
      );
      return '';
    })().finally(() => {
      renewing.current = null;
    });
    return renewing.current;
  }, []);

  const renewToken = useCallback(() => renew(!!authUserRef.current), [renew]);

  // localStorage only exists in the browser, so saved values load after hydration
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    const savedTheme = localStorage.getItem('theme') as 'dark' | 'light' | null;
    if (savedTheme) setTheme(savedTheme);

    // Back from GitHub sign-in: the callback route puts the result in the URL fragment
    const hash = new URLSearchParams(window.location.hash.slice(1));
    const signedIn = hash.get('gh_token');
    const failed = hash.get('gh_auth_error');
    if (signedIn || failed) {
      // Drop the token from the address bar and history right away
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    if (signedIn) {
      setTokenState(signedIn);
      setExpiresAt(expiryOf(Number(hash.get('gh_expires_in'))));
      setAuthReady(true);
      fetchUser(signedIn)
        .then(setAuthUser)
        .catch(err => {
          console.warn(`[AppContext] signed in, but no user info: ${err instanceof Error ? err.message : String(err)}`);
          setAuthUser({ login: 'GitHub user', avatarUrl: '' });
        });
      return;
    }
    if (failed) setAuthError(`GitHub sign-in failed: ${failed}`);

    const savedToken = localStorage.getItem('token') || '';
    if (!savedToken) {
      setAuthReady(true);
      return;
    }
    let savedUser: GitHubUser | null = null;
    try {
      savedUser = JSON.parse(localStorage.getItem('authUser') || 'null') as GitHubUser | null;
    } catch {
      localStorage.removeItem('authUser');
    }
    const savedExpiry = Number(localStorage.getItem(EXPIRES_KEY)) || null;
    setTokenState(savedToken);
    setExpiresAt(savedExpiry);
    setAuthUser(savedUser);

    // Check the saved token before any page uses it: hours later GitHub may have expired it
    const check = async () => {
      if (savedExpiry && savedExpiry - Date.now() < RENEW_EARLY) {
        await renew(!!savedUser);
        return;
      }
      try {
        const user = await fetchUser(savedToken);
        if (savedUser) setAuthUser(user);
      } catch (err) {
        if (err instanceof GitHubAuthError) await renew(!!savedUser);
        else console.warn(`[AppContext] saved token not checked: ${err instanceof Error ? err.message : String(err)}`);
      }
    };
    void check().finally(() => setAuthReady(true));
  }, [renew]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // Refresh ahead of expiry while the page stays open. Only a quiet refresh: a trip to GitHub
  // would leave the page, so that waits until a request is actually turned down
  const signedIn = !!authUser;
  useEffect(() => {
    if (!authReady || !expiresAt || !signedIn) return;
    const delay = Math.min(Math.max(0, expiresAt - Date.now() - RENEW_EARLY), 2 ** 31 - 1);
    const timer = setTimeout(() => void renew(true, true), delay);
    return () => clearTimeout(timer);
  }, [authReady, expiresAt, signedIn, renew]);

  useEffect(() => {
    authUserRef.current = authUser;
  }, [authUser]);

  useEffect(() => {
    hasItems.current = items.length > 0;
  }, [items]);

  useEffect(() => {
    if (expiresAt) localStorage.setItem(EXPIRES_KEY, String(expiresAt));
    else localStorage.removeItem(EXPIRES_KEY);
  }, [expiresAt]);

  useEffect(() => {
    localStorage.setItem('theme', theme);
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  useEffect(() => {
    localStorage.setItem('token', token);
  }, [token]);

  useEffect(() => {
    if (authUser) localStorage.setItem('authUser', JSON.stringify(authUser));
    else localStorage.removeItem('authUser');
  }, [authUser]);

  const setToken = (next: string) => {
    setTokenState(next);
    setExpiresAt(null);
    setAuthUser(null);
  };

  const signIn = ({ includePrivate = false }: { includePrivate?: boolean } = {}) => goSignIn(includePrivate);

  const signOut = () => {
    if (authUser && token) {
      // keepalive: the request finishes even if the page navigates away right after
      void fetch('/api/auth/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
        keepalive: true,
      }).catch(err =>
        console.warn(`[AppContext] token not revoked: ${err instanceof Error ? err.message : String(err)}`),
      );
    }
    setToken('');
  };

  // A and B are filled in as icons arrive: the first becomes A, the next B
  useEffect(() => {
    const ids = items.map(i => i.id);
    const base = baseId && ids.includes(baseId) ? baseId : (ids[0] ?? null);
    const compare =
      compareId && ids.includes(compareId) && compareId !== base ? compareId : (ids.find(id => id !== base) ?? null);
    /* eslint-disable react-hooks/set-state-in-effect */
    if (base !== baseId) setBaseIdState(base);
    if (compare !== compareId) setCompareIdState(compare);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [items, baseId, compareId]);

  const addItems = (added: Omit<SvgItem, 'id'>[]) => {
    setItems(prev => {
      const next = [...prev];
      for (const item of added) {
        // Re-dropping a fixed file updates it in place, so it stays A or B
        const existing = next.findIndex(p => p.name === item.name);
        if (existing !== -1) next[existing] = { ...item, id: next[existing].id };
        else next.push({ ...item, id: `svg-${++nextId.current}` });
      }
      return next;
    });
  };

  const removeItem = (id: string) => setItems(prev => prev.filter(i => i.id !== id));

  const clearItems = () => setItems([]);

  // Picking the other side's icon swaps A and B instead of comparing an icon with itself
  const setBaseId = (id: string) => {
    if (id === compareId) setCompareIdState(baseId);
    setBaseIdState(id);
  };

  const setCompareId = (id: string) => {
    if (id === baseId) setBaseIdState(compareId);
    setCompareIdState(id);
  };

  const compareItems = (aId: string, bId: string) => {
    setBaseIdState(aId);
    setCompareIdState(bId);
    setCompareMode('compare');
  };

  const swap = () => {
    setBaseIdState(compareId);
    setCompareIdState(baseId);
  };

  const value: AppContextType = {
    theme,
    token,
    authUser,
    authError,
    authReady,
    renewToken,
    rateLimit,
    items,
    baseId,
    compareId,
    compareMode,
    setCompareMode,
    setTheme,
    setToken,
    signIn,
    signOut,
    clearAuthError: () => setAuthError(null),
    setRateLimit,
    addItems,
    removeItem,
    clearItems,
    setBaseId,
    setCompareId,
    compareItems,
    swap,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useAppContext() {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useAppContext must be used within AppProvider');
  }
  return context;
}

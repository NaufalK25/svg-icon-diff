import type { GitHubRateLimit, SVGMetadata } from '@/types/icon';

export type SvgSource =
  { kind: 'upload'; fileName: string } | { kind: 'paste' } | { kind: 'pr'; repo: string; ref: string; path: string };

export interface SvgItem {
  id: string;
  name: string;
  content: string;
  source: SvgSource;
  metadata?: SVGMetadata;
  /** The other folder variant's content (closed ↔ opened), for the overlay check:
   *  null when it doesn't exist, undefined when it isn't known */
  variant?: string | null;
}

export type CompareMode = 'swipe' | 'difference' | 'onion' | 'blink' | 'side' | 'overprint';
export type Background = 'dark' | 'light' | 'checker';
/** Pixel size the icon is rasterized at, or 'fit' to draw the vector at the stage size */
export type RenderSize = 16 | 24 | 32 | 64 | 'fit';

export interface PixelDiffResult {
  changed: number;
  total: number;
  /** Bounding box of changed pixels in canvas px; null when nothing changed */
  bbox: { x: number; y: number; width: number; height: number } | null;
  image: ImageData;
}

/** The two PR cases. Content fields are null until fetched. The variant fields hold a folder icon's
 *  other variant (closed ↔ opened) on the same side, as in SvgItem.variant. */
export type PrSvgChange =
  | {
      kind: 'added';
      path: string;
      after: string | null;
      afterVariant?: string | null;
    }
  | {
      kind: 'updated';
      path: string;
      /** Set when GitHub reports a rename with content changes */
      previousPath?: string;
      before: string | null;
      after: string | null;
      beforeVariant?: string | null;
      afterVariant?: string | null;
      diff?: PixelDiffResult;
    };

/** What a PR review shows: every change (merge base → head), one commit (parent → commit), or one force push
 *  (head before → head after) */
export type PrRange =
  { kind: 'all' } | { kind: 'commit'; sha: string } | { kind: 'push'; before: string; after: string };

export interface PrCommit {
  sha: string;
  parent: string | null;
  message: string;
  date: string;
}

export interface PrForcePush {
  /** The head before the push; null when GitHub doesn't say (no token, or the commit is gone) */
  before: string | null;
  after: string;
  date: string;
  actor: string;
}

export interface PrHistory {
  commits: PrCommit[];
  pushes: PrForcePush[];
}

export interface PullRequestInfo {
  owner: string;
  repo: string;
  number: number;
  title: string;
  author: string;
  state: 'open' | 'closed' | 'merged';
  baseSha: string;
  /** The Before side: the merge base, or the start of the range shown */
  mergeBaseSha: string;
  /** The After side: the head, or the end of the range shown */
  headSha: string;
  /** "owner/repo" of the head branch, which differs from the base repo for forks */
  headRepo: string;
}

export type PrListFilter = 'open' | 'merged' | 'closed' | 'all';

export interface PrListItem {
  ref: { owner: string; repo: string; number: number };
  title: string;
  author: string;
  state: PullRequestInfo['state'];
  createdAt: string;
}

/** The account behind a token from GitHub sign-in */
export interface GitHubUser {
  login: string;
  avatarUrl: string;
}

export interface AppContextType {
  theme: 'dark' | 'light';
  token: string;
  /** Set when the token came from GitHub sign-in rather than being pasted */
  authUser: GitHubUser | null;
  /** Why the last sign-in failed or ended, until dismissed */
  authError: string | null;
  /** False until a saved token has been checked (and renewed if GitHub turns it down) */
  authReady: boolean;
  /** Get a working token after GitHub turned the current one down; '' when there is none */
  renewToken: () => Promise<string>;
  rateLimit: GitHubRateLimit | null;
  /** Uploaded and pasted icons, in tray order */
  items: SvgItem[];
  /** The base icon (A) */
  baseId: string | null;
  /** The icon compared against the base (B) */
  compareId: string | null;
  /** Compare icons with each other, or check each as a new icon (the one shown is the base) */
  compareMode: 'compare' | 'new';
  setCompareMode: (mode: 'compare' | 'new') => void;
  setTheme: (theme: 'dark' | 'light') => void;
  /** A pasted personal access token; replaces any signed-in session */
  setToken: (token: string) => void;
  /** Go to GitHub to sign in, then come back to the current page */
  signIn: (options?: { includePrivate?: boolean }) => void;
  /** Forget the token (and revoke it on GitHub when it came from sign-in) */
  signOut: () => void;
  clearAuthError: () => void;
  setRateLimit: (limit: GitHubRateLimit | null) => void;
  /** Add icons; one with the same name as an existing icon replaces it and keeps its id */
  addItems: (items: Omit<SvgItem, 'id'>[]) => void;
  removeItem: (id: string) => void;
  clearItems: () => void;
  setBaseId: (id: string) => void;
  setCompareId: (id: string) => void;
  /** Switch to Compare mode with these icons as A and B */
  compareItems: (aId: string, bId: string) => void;
  swap: () => void;
}

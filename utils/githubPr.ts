import type {
  PrForcePush,
  PrHistory,
  PrListFilter,
  PrListItem,
  PrRange,
  PrSvgChange,
  PullRequestInfo,
} from '@/types/diff';
import type { GitHubRateLimit } from '@/types/icon';

const API = 'https://api.github.com';
const RAW = 'https://raw.githubusercontent.com';
const PER_PAGE = 100;
/** GitHub's /pulls/{n}/files lists at most this many files */
const MAX_PR_FILES = 3000;
/** A commit or a comparison lists at most this many files; completeFiles finds the rest */
const MAX_LISTED_FILES = 300;
const MAX_TIMELINE_PAGES = 10;
const MAX_CACHED_FILES = 5000;
const MAX_CACHED_LISTS = 50;
const MAX_CACHED_TREES = 10;

export const ALL_CHANGES: PrRange = { kind: 'all' };

/** A stable key for a range, e.g. for a <select> value */
export function rangeKey(range: PrRange): string {
  if (range.kind === 'commit') return `commit:${range.sha}`;
  if (range.kind === 'push') return `push:${range.before}..${range.after}`;
  return 'all';
}

const SHA = /^[0-9a-f]{7,40}$/i;

/** The range in a review link: ?commit=<sha> or ?push=<before>..<after>; every change otherwise */
export function rangeFromParams(params: URLSearchParams): PrRange {
  const commit = params.get('commit');
  if (commit && SHA.test(commit)) return { kind: 'commit', sha: commit };
  const [before, after, ...rest] = params.get('push')?.split('..') ?? [];
  if (before && after && !rest.length && SHA.test(before) && SHA.test(after)) return { kind: 'push', before, after };
  return ALL_CHANGES;
}

export function rangeParam(range: PrRange): string | null {
  if (range.kind === 'commit') return `commit=${range.sha}`;
  if (range.kind === 'push') return `push=${range.before}..${range.after}`;
  return null;
}

export interface PrRef {
  owner: string;
  repo: string;
  number: number;
}

/**
 * Accepts https://github.com/owner/repo/pull/1234 (with or without the scheme, and with
 * a trailing /files, #fragment or ?query) and the short form owner/repo#1234.
 */
export function parsePrUrl(input: string): PrRef | null {
  const text = input.trim();
  const url = text.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)(?:[/?#].*)?$/i);
  const short = text.match(/^([\w.-]+)\/([\w.-]+)#(\d+)$/);
  const m = url ?? short;
  if (!m) return null;
  return { owner: m[1], repo: m[2], number: Number(m[3]) };
}

/** An issue link (https://github.com/owner/repo/issues/1234), so the input can say it's not a pull request */
export function parseIssueUrl(input: string): PrRef | null {
  const m = input
    .trim()
    .match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)\/issues\/(\d+)(?:[/?#].*)?$/i);
  return m ? { owner: m[1], repo: m[2], number: Number(m[3]) } : null;
}

/** Error text for a number that is an issue, shared by the input check and the API check */
export const notAPullRequest = ({ owner, repo, number }: PrRef) =>
  `${owner}/${repo}#${number} is an issue, not a pull request.`;

const FORMATS = 'Use https://github.com/owner/repo/pull/1234 or owner/repo#1234.';

export function prInputError(issue: PrRef | null): string {
  return `${issue ? notAPullRequest(issue) : 'Not a pull request URL.'} ${FORMATS}`;
}

/** Retrying won't help, so the page shows it under the input */
export class PrInputError extends Error {}

/** GitHub turned the token down (401): it expired or was revoked, so it needs renewing, not a retry */
export class GitHubAuthError extends Error {}

export function prUrl({ owner, repo, number }: PrRef): string {
  return `https://github.com/${owner}/${repo}/pull/${number}`;
}

function headersFor(token?: string, accept = 'application/vnd.github.v3+json'): Record<string, string> {
  const headers: Record<string, string> = { Accept: accept };
  if (token) headers['Authorization'] = `token ${token}`;
  return headers;
}

function rateLimitOf(res: Response): GitHubRateLimit | null {
  const remaining = res.headers.get('x-ratelimit-remaining');
  if (remaining === null) return null;
  return {
    remaining: parseInt(remaining, 10),
    reset: parseInt(res.headers.get('x-ratelimit-reset') || '0', 10),
  };
}

type OnRateLimit = (limit: GitHubRateLimit) => void;

/** Shares requests whose answer can't change, i.e. anything named by a commit SHA. Failures aren't kept. */
function createCache<T>(max: number) {
  const entries = new Map<string, Promise<T>>();
  return (key: string, load: () => Promise<T>): Promise<T> => {
    const hit = entries.get(key);
    if (hit) return hit;
    const promise = load();
    if (entries.size >= max) entries.delete(entries.keys().next().value!);
    entries.set(key, promise);
    promise.catch(() => {
      if (entries.get(key) === promise) entries.delete(key);
    });
    return promise;
  };
}

const cachedFile = createCache<string>(MAX_CACHED_FILES);
const cachedCommit = createCache<{ parents: string[]; files: GhFile[] }>(MAX_CACHED_LISTS);
const cachedComparison = createCache<{ mergeBase: string; files: GhFile[] }>(MAX_CACHED_LISTS);
const cachedTree = createCache<SvgTree>(MAX_CACHED_TREES);
const pageLimit = createLimiter(6);

/** Whether each repo seen in a PR is private, so fetchFile asks only the host that can answer */
const repoIsPrivate = new Map<string, boolean>();

async function api<T>(path: string, token: string | undefined, onRateLimit: OnRateLimit): Promise<T> {
  const res = await fetch(`${API}${path}`, { headers: headersFor(token) });
  const limit = rateLimitOf(res);
  if (limit) onRateLimit(limit);
  if (!res.ok) {
    // ErrorState looks for "403" / "rate limit" to explain the limit and the token
    const body: { message?: string } = await res.json().catch(() => ({}));
    const hint = res.status === 404 && !token ? ' (a private repository needs a token)' : '';
    const Kind = res.status === 401 && token ? GitHubAuthError : Error;
    throw new Kind(`GitHub ${res.status}: ${body.message || res.statusText}${hint}`);
  }
  return res.json() as Promise<T>;
}

interface GhRepo {
  full_name: string;
  private: boolean;
}

interface GhPull {
  title: string;
  state: 'open' | 'closed';
  merged_at: string | null;
  user: { login: string } | null;
  changed_files: number;
  base: { sha: string; repo: GhRepo };
  head: { sha: string; repo: GhRepo | null };
}

interface GhFile {
  filename: string;
  status: 'added' | 'removed' | 'modified' | 'renamed' | 'copied' | 'changed' | 'unchanged';
  changes: number;
  previous_filename?: string;
  /** Blob SHA of the file's new content */
  sha?: string;
}

export interface PullRequestData {
  info: PullRequestInfo;
  changes: PrSvgChange[];
  /** SVG changes with nothing to preview: removed, renamed without changes, … */
  otherCount: number;
  /** Some files are missing: there are more than GitHub lists, and the file trees didn't give the rest */
  truncated: boolean;
  /** A merge commit, where only what the merge itself changed is listed */
  isMerge?: boolean;
}

/** Without the patches GitHub includes, which can be large */
const slimFiles = (files: GhFile[] = []): GhFile[] =>
  files.map(({ filename, status, changes, previous_filename, sha }) => ({
    filename,
    status,
    changes,
    previous_filename,
    sha,
  }));

const isSvg = (path: string) => path.toLowerCase().endsWith('.svg');

interface SvgTree {
  /** Blob SHA by path */
  svgs: Map<string, string>;
  truncated: boolean;
}

/** Every SVG in the repo at a commit, in one request */
function fetchSvgTree(base: string, sha: string, token: string | undefined, onRateLimit: OnRateLimit) {
  const path = `${base}/git/trees/${sha}?recursive=1`;
  return cachedTree(path, async () => {
    const { tree, truncated } = await api<{ tree: { path: string; type: string; sha: string }[]; truncated: boolean }>(
      path,
      token,
      onRateLimit,
    );
    const svgs = tree.filter(e => e.type === 'blob' && isSvg(e.path));
    return { svgs: new Map(svgs.map(e => [e.path, e.sha])), truncated };
  });
}

/** The SVGs that differ between two trees. Only renames that keep the content are recognized. */
function treeChanges(before: Map<string, string>, after: Map<string, string>): GhFile[] {
  const files: GhFile[] = [];
  const removed = new Map<string, string>();
  for (const [path, sha] of before) if (!after.has(path)) removed.set(sha, path);
  for (const [filename, sha] of after) {
    const old = before.get(filename);
    if (old === sha) continue;
    const previous = old ? undefined : removed.get(sha);
    if (previous) {
      removed.delete(sha);
      files.push({ filename, status: 'renamed', changes: 0, previous_filename: previous, sha });
    } else {
      files.push({ filename, status: old ? 'modified' : 'added', changes: 1, sha });
    }
  }
  const renamed = new Set(files.map(f => f.previous_filename));
  for (const [path, sha] of before) {
    if (!after.has(path) && !renamed.has(path)) files.push({ filename: path, status: 'removed', changes: 1, sha });
  }
  return files;
}

/** Add the SVGs GitHub left out of a file list that reached its limit, from the full trees of both commits */
async function completeFiles(
  base: string,
  from: string,
  to: string,
  listed: GhFile[],
  token: string | undefined,
  onRateLimit: OnRateLimit,
): Promise<{ files: GhFile[]; truncated: boolean }> {
  try {
    const [before, after] = await Promise.all([from, to].map(sha => fetchSvgTree(base, sha, token, onRateLimit)));
    const known = new Set(listed.flatMap(f => [f.filename, f.previous_filename]));
    const missing = treeChanges(before.svgs, after.svgs).filter(f => !known.has(f.filename));
    return { files: [...listed, ...missing], truncated: before.truncated || after.truncated };
  } catch (err) {
    if (err instanceof GitHubAuthError) throw err;
    console.warn(`[completeFiles] file list stays incomplete: ${err instanceof Error ? err.message : String(err)}`);
    return { files: listed, truncated: true };
  }
}

/** The files of a merge commit that match none of the merged branches, e.g. a resolved conflict. The rest was
 *  only brought in by the merge. `files` is the commit's diff with its first parent. */
async function changedInMerge(
  base: string,
  mergedParents: string[],
  files: GhFile[],
  token: string | undefined,
  onRateLimit: OnRateLimit,
): Promise<{ files: GhFile[]; truncated: boolean }> {
  const svgs = files.filter(f => isSvg(f.filename));
  if (svgs.length === 0) return { files: [], truncated: false };
  const trees = await Promise.all(mergedParents.map(sha => fetchSvgTree(base, sha, token, onRateLimit)));
  return {
    files: svgs.filter(f => {
      const result = f.status === 'removed' ? undefined : f.sha;
      return trees.every(tree => tree.svgs.get(f.filename) !== result);
    }),
    truncated: trees.some(tree => tree.truncated),
  };
}

/** Sort a PR file into the added or updated case, or null when there is nothing to preview */
function toChange(file: GhFile): PrSvgChange | null {
  if (file.status === 'added') return { kind: 'added', path: file.filename, after: null };
  if (file.status === 'modified') return { kind: 'updated', path: file.filename, before: null, after: null };
  if (file.status === 'renamed' && file.changes > 0) {
    return { kind: 'updated', path: file.filename, previousPath: file.previous_filename, before: null, after: null };
  }
  return null;
}

/**
 * Load a PR's metadata and its SVG files (without their contents): the PR, then
 * its merge base and every page of the file list at once, i.e. 3+ API calls.
 */
export async function fetchPullRequest(
  ref: PrRef,
  token: string | undefined,
  onRateLimit: OnRateLimit,
): Promise<PullRequestData> {
  const base = `/repos/${ref.owner}/${ref.repo}`;
  let pull: GhPull;
  try {
    pull = await api<GhPull>(`${base}/pulls/${ref.number}`, token, onRateLimit);
  } catch (err) {
    // Issues and pull requests share numbers: a 404 here may just mean the number is an issue
    // (owner/repo#1234 can be either). One more call tells them apart
    if (err instanceof Error && err.message.startsWith('GitHub 404')) {
      const issue = await api<{ pull_request?: unknown }>(`${base}/issues/${ref.number}`, token, onRateLimit).catch(
        (e: unknown) => (e instanceof Error && e.message.startsWith('GitHub 404') ? 'missing' : null),
      );
      if (issue && issue !== 'missing' && !issue.pull_request) throw new PrInputError(prInputError(ref));
      if (issue === 'missing') {
        const hint = token ? '' : ' A private repository needs a token.';
        throw new PrInputError(
          `No pull request ${ref.owner}/${ref.repo}#${ref.number}. Check the repository and number.${hint}`,
        );
      }
    }
    throw err;
  }

  for (const repo of [pull.base.repo, pull.head.repo]) {
    if (repo) repoIsPrivate.set(repo.full_name.toLowerCase(), repo.private);
  }

  // "Files changed" diffs against the merge base, not the base branch tip, so
  // later commits on the base branch stay out of the review. Only page 1 of a comparison
  // lists files and patches, so page 2 gives the merge base without them
  const comparison = api<{ merge_base_commit: { sha: string } }>(
    `${base}/compare/${pull.base.sha}...${pull.head.sha}?per_page=1&page=2`,
    token,
    onRateLimit,
  );
  const pageCount = Math.max(1, Math.ceil(Math.min(pull.changed_files, MAX_PR_FILES) / PER_PAGE));
  const pages = Array.from({ length: pageCount }, (_, i) =>
    pageLimit(() =>
      api<GhFile[]>(`${base}/pulls/${ref.number}/files?per_page=${PER_PAGE}&page=${i + 1}`, token, onRateLimit),
    ),
  );
  const [compare, ...batches] = await Promise.all([comparison, ...pages]);
  const listed = batches.flat();
  const mergeBaseSha = compare.merge_base_commit.sha;
  const { files, truncated } =
    pull.changed_files > listed.length
      ? await completeFiles(base, mergeBaseSha, pull.head.sha, listed, token, onRateLimit)
      : { files: listed, truncated: false };

  return {
    info: {
      owner: ref.owner,
      repo: ref.repo,
      number: ref.number,
      title: pull.title,
      author: pull.user?.login ?? 'ghost',
      state: pull.merged_at ? 'merged' : pull.state,
      baseSha: pull.base.sha,
      mergeBaseSha,
      headSha: pull.head.sha,
      // A deleted fork has no head repo; its commits stay reachable by SHA in the base repo
      headRepo: pull.head.repo?.full_name ?? pull.base.repo.full_name,
    },
    ...svgChanges(files),
    truncated,
  };
}

function svgChanges(files: GhFile[]): Pick<PullRequestData, 'changes' | 'otherCount'> {
  const svgs = files.filter(f => isSvg(f.filename));
  const changes = svgs.map(toChange).filter((c): c is PrSvgChange => c !== null);
  return { changes, otherCount: svgs.length - changes.length };
}

/**
 * The files that differ between two heads, from each head's comparison with the PR's base. The API can't
 * compare two commits directly (only through their merge base), which is wrong after a rebase.
 */
function filesBetween(before: GhFile[], after: GhFile[]): GhFile[] {
  const was = new Map(before.map(f => [f.filename, f]));
  const now = new Map(after.map(f => [f.filename, f]));
  // A path missing from one list is there as the base has it
  const inBase = (f: GhFile) => f.status !== 'added' && f.status !== 'renamed';
  const files: GhFile[] = [];
  for (const path of new Set([...was.keys(), ...now.keys()])) {
    const a = was.get(path);
    const b = now.get(path);
    const existedBefore = a ? a.status !== 'removed' : inBase(b!);
    const existsAfter = b ? b.status !== 'removed' : inBase(a!);
    if (existedBefore === existsAfter && (a?.sha ?? null) === (b?.sha ?? null)) continue;
    if (!existedBefore && !existsAfter) continue;
    if (!existedBefore && b?.status === 'renamed' && !a) {
      files.push({ filename: path, status: 'renamed', changes: 1, previous_filename: b.previous_filename });
    } else {
      const status = !existedBefore ? 'added' : existsAfter ? 'modified' : 'removed';
      files.push({ filename: path, status, changes: 1 });
    }
  }
  return files;
}

/** Check a force push's files against both heads. A change the PR no longer has may have landed in the base,
 *  so the file is the same after a rebase although only one head's comparison lists it. */
async function dropUnchanged(
  base: string,
  from: string,
  to: string,
  files: GhFile[],
  token: string | undefined,
  onRateLimit: OnRateLimit,
): Promise<GhFile[]> {
  try {
    const [before, after] = await Promise.all([from, to].map(sha => fetchSvgTree(base, sha, token, onRateLimit)));
    if (before.truncated || after.truncated) return files;
    return files.flatMap(file => {
      const was = before.svgs.get(file.filename);
      const now = after.svgs.get(file.filename);
      if (was === now) return [];
      if (was && now) return [{ ...file, status: 'modified' as const }];
      return [file];
    });
  } catch (err) {
    if (err instanceof GitHubAuthError) throw err;
    console.warn(`[dropUnchanged] force push not checked: ${err instanceof Error ? err.message : String(err)}`);
    return files;
  }
}

/** The changes of one commit or one force push. Both sides are read from the base repo, which keeps every
 *  commit a PR has had, even force-pushed ones. */
export async function fetchRangeChanges(
  info: PullRequestInfo,
  range: Exclude<PrRange, { kind: 'all' }>,
  token: string | undefined,
  onRateLimit: OnRateLimit,
): Promise<PullRequestData> {
  const repo = `${info.owner}/${info.repo}`;
  const base = `/repos/${repo}`;
  const complete = async (from: string, to: string, files: GhFile[]) =>
    files.length >= MAX_LISTED_FILES
      ? completeFiles(base, from, to, files, token, onRateLimit)
      : { files, truncated: false };

  if (range.kind === 'commit') {
    const path = `${base}/commits/${range.sha}`;
    const { parents, files: listed } = await cachedCommit(path, async () => {
      const commit = await api<{ parents: { sha: string }[]; files?: GhFile[] }>(path, token, onRateLimit);
      return { parents: commit.parents.map(p => p.sha), files: slimFiles(commit.files) };
    });
    const [parent, ...mergedParents] = parents;
    if (!parent) throw new Error(`Commit ${range.sha.slice(0, 7)} has no parent to compare with`);
    const all = await complete(parent, range.sha, listed);
    const isMerge = mergedParents.length > 0;
    const own = isMerge ? await changedInMerge(base, mergedParents, all.files, token, onRateLimit) : all;
    return {
      info: { ...info, mergeBaseSha: parent, headSha: range.sha, headRepo: repo },
      ...svgChanges(own.files),
      truncated: all.truncated || own.truncated,
      isMerge,
    };
  }

  const [before, after] = await Promise.all(
    [range.before, range.after].map(async sha => {
      const path = `${base}/compare/${info.baseSha}...${sha}`;
      const { mergeBase, files } = await cachedComparison(path, async () => {
        const comparison = await api<{ merge_base_commit: { sha: string }; files?: GhFile[] }>(
          path,
          token,
          onRateLimit,
        );
        return { mergeBase: comparison.merge_base_commit.sha, files: slimFiles(comparison.files) };
      });
      return complete(mergeBase, sha, files);
    }),
  );
  let files = filesBetween(before.files, after.files).filter(f => isSvg(f.filename));
  const listedAfter = new Set(after.files.map(f => f.filename));
  const listedBefore = new Set(before.files.map(f => f.filename));
  if (files.some(f => listedBefore.has(f.filename) && !listedAfter.has(f.filename))) {
    files = await dropUnchanged(base, range.before, range.after, files, token, onRateLimit);
  }
  return {
    info: { ...info, mergeBaseSha: range.before, headSha: range.after, headRepo: repo },
    ...svgChanges(files),
    truncated: before.truncated || after.truncated,
  };
}

export const SEARCH_PAGE_SIZE = 30;
/** GitHub's search returns at most this many results, over all pages */
export const MAX_SEARCH_RESULTS = 1000;
const SEARCH_CACHE_MS = 60_000;

const FILTER_QUERY: Record<PrListFilter, string> = {
  open: 'is:open',
  merged: 'is:merged',
  closed: 'is:closed is:unmerged',
  all: '',
};

interface GhSearchItem {
  html_url: string;
  title: string;
  state: 'open' | 'closed';
  created_at: string;
  user: { login: string } | null;
  pull_request: { merged_at: string | null };
}

const cachedSearch = createCache<{ prs: PrListItem[]; total: number }>(MAX_CACHED_LISTS);

/** One page of a repo's pull requests, newest first. Search has its own limit (10 requests a minute without a
 *  token), so it isn't reported as the rate limit reviews use, and results are kept for a minute. */
export function searchPullRequests(
  repo: string,
  filter: PrListFilter,
  text: string,
  page: number,
  token: string | undefined,
): Promise<{ prs: PrListItem[]; total: number }> {
  const params = new URLSearchParams({
    q: ['is:pr', `repo:${repo}`, FILTER_QUERY[filter], text.replace(/^#(?=\d+$)/, '')].filter(Boolean).join(' '),
    sort: 'created',
    order: 'desc',
    per_page: String(SEARCH_PAGE_SIZE),
    page: String(page),
  });
  const path = `/search/issues?${params}`;
  return cachedSearch(`${Math.floor(Date.now() / SEARCH_CACHE_MS)}:${path}`, async () => {
    const body = await api<{ total_count: number; items: GhSearchItem[] }>(path, token, () => {}).catch(err => {
      // ErrorState would explain the hourly limit, which isn't the one reached here
      if (err instanceof Error && /^GitHub (403|429)/.test(err.message)) {
        throw new Error('Too many searches in a short time. Wait a minute, then try again.');
      }
      throw err;
    });
    const prs = body.items.flatMap(item => {
      const ref = parsePrUrl(item.html_url);
      return ref
        ? [
            {
              ref,
              title: item.title,
              author: item.user?.login ?? 'ghost',
              state: item.pull_request.merged_at ? ('merged' as const) : item.state,
              createdAt: item.created_at,
            },
          ]
        : [];
    });
    return { prs, total: body.total_count };
  });
}

interface GhTimelineEvent {
  event: string;
  sha?: string;
  message?: string;
  parents?: { sha: string }[];
  committer?: { date: string };
  commit_id?: string | null;
  created_at?: string;
  actor?: { login: string } | null;
}

const FORCE_PUSHES_QUERY = `query($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $number) {
      timelineItems(itemTypes: [HEAD_REF_FORCE_PUSHED_EVENT], last: 100) {
        nodes { ... on HeadRefForcePushedEvent { createdAt actor { login } beforeCommit { oid } afterCommit { oid } } }
      }
    }
  }
}`;

interface GqlForcePush {
  createdAt: string;
  actor: { login: string } | null;
  beforeCommit: { oid: string } | null;
  afterCommit: { oid: string } | null;
}

// GraphQL needs a token, and has its own rate limit, so it isn't reported to onRateLimit
async function fetchForcePushes({ owner, repo, number }: PrRef, token: string): Promise<PrForcePush[]> {
  const res = await fetch(`${API}/graphql`, {
    method: 'POST',
    headers: { ...headersFor(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: FORCE_PUSHES_QUERY, variables: { owner, repo, number } }),
  });
  if (!res.ok) throw new Error(`GitHub ${res.status}`);
  const body: {
    data?: { repository?: { pullRequest?: { timelineItems: { nodes: GqlForcePush[] } } } };
    errors?: { message: string }[];
  } = await res.json();
  const nodes = body.data?.repository?.pullRequest?.timelineItems.nodes;
  if (!nodes) throw new Error(body.errors?.[0]?.message ?? 'No force pushes in the response');
  return nodes.flatMap(n =>
    n.afterCommit
      ? [
          {
            before: n.beforeCommit?.oid ?? null,
            after: n.afterCommit.oid,
            date: n.createdAt,
            actor: n.actor?.login ?? 'ghost',
          },
        ]
      : [],
  );
}

/** The PR's commits and force pushes, oldest first */
export async function fetchPrHistory(
  ref: PrRef,
  token: string | undefined,
  onRateLimit: OnRateLimit,
): Promise<PrHistory> {
  const events: GhTimelineEvent[] = [];
  for (let page = 1; page <= MAX_TIMELINE_PAGES; page++) {
    const batch = await api<GhTimelineEvent[]>(
      `/repos/${ref.owner}/${ref.repo}/issues/${ref.number}/timeline?per_page=${PER_PAGE}&page=${page}`,
      token,
      onRateLimit,
    );
    events.push(...batch);
    if (batch.length < PER_PAGE) break;
  }

  const commits = events.flatMap(e =>
    e.event === 'committed' && e.sha
      ? [{ sha: e.sha, parent: e.parents?.[0]?.sha ?? null, message: e.message ?? '', date: e.committer?.date ?? '' }]
      : [],
  );
  // REST names only the head after each force push, so the one before is the previous force push's head:
  // exact unless commits were pushed in between. GraphQL knows it, but needs a token
  const restPushes = events.filter(e => e.event === 'head_ref_force_pushed' && e.commit_id);
  let pushes: PrForcePush[] = restPushes.map((e, i) => ({
    before: i > 0 ? restPushes[i - 1].commit_id! : null,
    after: e.commit_id!,
    date: e.created_at ?? '',
    actor: e.actor?.login ?? 'ghost',
  }));
  if (token && pushes.length > 0) {
    pushes = await fetchForcePushes(ref, token).catch(err => {
      console.warn(`[fetchPrHistory] force pushes from GraphQL failed: ${err instanceof Error ? err.message : err}`);
      return pushes;
    });
  }
  return { commits, pushes };
}

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');

/** raw.githubusercontent URL of a file at a commit: CORS-enabled and outside the API rate limit */
export function rawUrl(repo: string, sha: string, path: string): string {
  return `${RAW}/${repo}/${sha}/${encodePath(path)}`;
}

export function blobUrl(repo: string, sha: string, path: string): string {
  return `https://github.com/${repo}/blob/${sha}/${encodePath(path)}`;
}

/** The file isn't at that commit (or, without a token, the repo is private) */
export class FileNotFoundError extends Error {}

/** A file's content at a commit, downloaded once per session */
export function fetchFile(
  repo: string,
  sha: string,
  path: string,
  token: string | undefined,
  onRateLimit: OnRateLimit,
): Promise<string> {
  return cachedFile(`${repo}@${sha}:${path}`, () => downloadFile(repo, sha, path, token, onRateLimit));
}

/**
 * Public repos are read from raw.githubusercontent (free). Private ones always 404 there, so with a
 * token they go straight to the contents API, which is also the fallback when raw fails.
 */
async function downloadFile(
  repo: string,
  sha: string,
  path: string,
  token: string | undefined,
  onRateLimit: OnRateLimit,
): Promise<string> {
  const isPrivate = repoIsPrivate.get(repo.toLowerCase());
  if (!token || !isPrivate) {
    const res = await fetch(rawUrl(repo, sha, path));
    if (res.ok) return res.text();
    const missing = res.status === 404;
    if (!token || (missing && isPrivate === false)) {
      throw new (missing ? FileNotFoundError : Error)(`Failed to fetch ${path}: HTTP ${res.status}`);
    }
    console.warn(`[fetchFile] raw ${res.status} for ${path}, falling back to the contents API`);
  }

  const api = await fetch(`${API}/repos/${repo}/contents/${encodePath(path)}?ref=${sha}`, {
    headers: headersFor(token, 'application/vnd.github.raw'),
  });
  const limit = rateLimitOf(api);
  if (limit) onRateLimit(limit);
  if (!api.ok) {
    const Kind = api.status === 404 ? FileNotFoundError : api.status === 401 ? GitHubAuthError : Error;
    throw new Kind(`Failed to fetch ${path}: GitHub ${api.status}`);
  }
  return api.text();
}

/** Run at most `max` tasks at once; the rest wait their turn in order */
export function createLimiter(max: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  const next = () => {
    if (active >= max) return;
    const start = queue.shift();
    if (start) start();
  };
  return function limit<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      queue.push(() => {
        active++;
        task()
          .then(resolve, reject)
          .finally(() => {
            active--;
            next();
          });
      });
      next();
    });
  };
}

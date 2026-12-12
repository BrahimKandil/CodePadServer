import { Buffer } from 'node:buffer';
import { config } from '../config.js';

// The Git tab has no git binary and no repository on the server: it speaks the
// GitHub REST API directly, which is what lets the same code work from a browser
// tab and from a phone. Three things shape everything below.
//
// 1. The token belongs to the student, not to CodePad. It arrives in a request
//    header, is handed to `fetch` as a header, and is never written to a
//    collection, never echoed in a response, and never part of a URL - so it
//    cannot end up in an access log, a driver error or a stack trace either.
// 2. Only `api.github.com` is ever dialed, and only through the fixed paths
//    below. A repository name is validated before it is interpolated, because an
//    unvalidated name is a way to make this server call somebody else's API with
//    a borrowed token.
// 3. Redirects are refused rather than followed: an HTTP client that follows a
//    redirect keeps sending the Authorization header, and the token would leave
//    the building with it.

export class GitError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = 'GitError';
    this.status = status;
  }
}

const REPO = /^[A-Za-z0-9._-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,243}$/;
const DIR = /^[A-Za-z0-9._-]{1,60}$/;

// The extensions the editor can open and the sandbox can run, mapped exactly like
// `languageForPath` in the app's project model (`.h` counts as C++ there, and a
// repository has to land in the same language or the file opens wrong). Anything
// else is skipped on an import rather than guessed at: a logo, a lockfile and a
// compiled object are not projects.
const BY_EXT = {
  py: 'python', js: 'javascript', mjs: 'javascript',
  html: 'html', htm: 'html', css: 'css', java: 'java',
  h: 'cpp', hh: 'cpp', hpp: 'cpp', hxx: 'cpp', cpp: 'cpp', cc: 'cpp', cxx: 'cpp',
  c: 'c',
};

export const languageFor = (path) => {
  const base = String(path).split('/').pop() || '';
  const dot = base.lastIndexOf('.');
  return dot < 0 ? null : (BY_EXT[base.slice(dot + 1).toLowerCase()] ?? null);
};

/// `owner/repo`, validated. A pasted `https://github.com/owner/repo` is accepted
/// because that is what the browser's address bar hands back, and it is reduced to
/// the name here rather than at the fetch: only the name is ever interpolated into
/// a URL, so an address pointing somewhere else is refused instead of dialed.
export function repoName(raw) {
  let name = String(raw ?? '').trim();
  if (/^https?:\/\//i.test(name)) {
    let where;
    try {
      where = new URL(name);
    } catch {
      throw new GitError('give a repository as owner/name', 400);
    }
    if (where.hostname !== 'github.com' && where.hostname !== 'www.github.com') {
      throw new GitError('only a github.com repository can be used here', 400);
    }
    name = where.pathname;
  }
  name = name.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '');
  if (!REPO.test(name)) throw new GitError('give a repository as owner/name', 400);
  return name;
}

/// A branch may contain slashes (`feature/td3`), so each segment is encoded and the
/// separators are kept - an encoded `/` would not match GitHub's ref route.
function branchPath(raw) {
  const branch = String(raw ?? '').trim();
  if (!BRANCH.test(branch) || branch.includes('..') || branch.endsWith('/')) {
    throw new GitError('that is not a usable branch name', 400);
  }
  return branch.split('/').map(encodeURIComponent).join('/');
}

/// A path crosses a boundary in both directions - in from a repository, out into a
/// commit - and either way it has to stay inside the tree. A segment that climbs
/// (`..`, `.`, empty) is refused rather than resolved away: silently renaming a file
/// would hand back a tree that no longer matches the repository it came from, which
/// is the same all-or-nothing rule `projects.js` applies on a save.
function safePath(raw) {
  const segments = String(raw ?? '').split('/');
  if (segments.length === 0 || segments.some((s) => !s || s === '.' || s === '..')) return null;
  return segments.join('/');
}

/// The folder inside the repository the project is pushed to, or ''.
function dirPrefix(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return '';
  const segments = String(raw).trim().replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
  if (segments.length === 0) return '';
  if (segments.some((s) => s === '.' || s === '..' || !DIR.test(s))) {
    throw new GitError('that folder name cannot be used on github', 400);
  }
  return `${segments.join('/')}/`;
}

const decoded = (base64) => {
  const text = Buffer.from(base64, 'base64').toString('utf8');
  // A NUL means the "text" is a binary blob the extension lied about.
  return text.includes('\u0000') ? null : text;
};

export function createGitHub(options = {}) {
  const limits = { ...config.git, ...(options.limits || {}) };
  // Resolved per call so a test can point the client at a scripted GitHub.
  const send = options.fetchImpl || ((url, init) => fetch(url, init));

  async function api(token, method, path, body, { missingOk = false } = {}) {
    if (!token) throw new GitError('paste your github token first', 400);
    let signal;
    try {
      signal = AbortSignal.timeout(limits.fetchTimeoutMs);
    } catch {
      signal = AbortSignal.abort();
    }
    let res;
    try {
      res = await send(`https://${limits.host}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/vnd.github+json',
          'x-github-api-version': '2022-11-28',
          'user-agent': 'codepad-server',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal,
        redirect: 'manual',
      });
    } catch (err) {
      if (err?.name === 'TimeoutError') {
        throw new GitError(`github did not answer in ${limits.fetchTimeoutMs} ms`, 504);
      }
      throw new GitError(`cannot reach github (${err?.message || 'network error'})`, 502);
    }
    if (res.status >= 300 && res.status < 400) {
      throw new GitError('github answered with a redirect, and a token is not forwarded to another host', 502);
    }
    if (res.status === 404) {
      if (missingOk) return null;
      throw new GitError('github has no such repository, branch or file for that token', 404);
    }
    if (res.status === 401) throw new GitError('github does not accept that token', 401);
    if (res.status === 403 || res.status === 429) {
      throw new GitError('github is limiting that token right now - try again in a few minutes', 429);
    }
    if (res.status === 409) {
      throw new GitError('the branch moved while this commit was being built; push again', 409);
    }
    if (!res.ok) {
      let detail = '';
      try {
        detail = String(await (res.text?.() ?? ''));
      } catch {
        detail = '';
      }
      const said = /"message"\s*:\s*"([^"]{1,160})/.exec(detail)?.[1];
      throw new GitError(said ? `github refused: ${said}` : `github refused the request (${res.status})`, 502);
    }
    if (res.status === 204) return {};
    try {
      return await res.json();
    } catch {
      throw new GitError('github returned something unreadable', 502);
    }
  }

  /// What the picker lists: repositories the token can see, newest push first.
  /// `can_push` comes from GitHub's own permission object, so the app can hide the
  /// button on a repository the token may only read instead of letting it fail.
  async function listRepos(token) {
    const rows = await api(token, 'GET',
      '/user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator,organization_member');
    const items = (Array.isArray(rows) ? rows : []).slice(0, limits.maxRepos).map((r) => ({
      full_name: r.full_name,
      private: !!r.private,
      default_branch: r.default_branch || '',
      pushed_at: r.pushed_at || '',
      can_push: r.permissions?.push === true,
    }));
    return { items };
  }

  async function listBranches(token, repo) {
    const rows = await api(token, 'GET', `/repos/${repoName(repo)}/branches?per_page=100`);
    return {
      repo: repoName(repo),
      items: (Array.isArray(rows) ? rows : []).map((b) => ({ name: b.name, sha: b.commit?.sha || '' })),
    };
  }

  /// The whole tree in one commit. GitHub's data API takes every file in a single
  /// `trees` call, so a 20-file project costs six calls instead of forty, and
  /// either all of it lands or none of it does - which is what makes a
  /// half-pushed exercise sheet impossible.
  ///
  /// `files` is `[{path,content}]` as the caller's editor holds it. The student
  /// authorises this with a token of their own, so the promise made here is not
  /// "you cannot write what you like" - it is that nothing can be **destroyed**:
  /// one commit on top of the branch tip, never a force, never a deletion.
  async function push(token, { repo, branch = '', message, files, dir = '' }) {
    const name = repoName(repo);
    const prefix = dirPrefix(dir);
    if (!Array.isArray(files) || files.length === 0) throw new GitError('the project has no files to push', 400);
    if (files.length > limits.maxPushFiles) {
      throw new GitError(`too many files for one push (${files.length}, max ${limits.maxPushFiles})`, 413);
    }
    const chars = files.reduce((n, f) => n + String(f.content).length, 0);
    if (chars > limits.maxPushChars) {
      throw new GitError(`the project is too large for one push (${chars} characters, max ${limits.maxPushChars})`, 413);
    }

    const info = await api(token, 'GET', `/repos/${name}`);
    const wanted = String(branch || info.default_branch || 'main').trim();
    // Checked before anything is built, so a read-only token does not pay for a
    // tree and a commit that the branch update would then refuse.
    if (info.permissions?.push !== true) throw new GitError('that token cannot write to this repository', 403);

    // A branch that does not exist yet (and a repository with no commit at all)
    // has nothing to build on: that is a first push, not a failure.
    const ref = await api(token, 'GET', `/repos/${name}/git/ref/heads/${branchPath(wanted)}`, undefined, { missingOk: true });
    let baseTree = null;
    let parents = [];
    if (ref?.object?.sha) {
      const commit = await api(token, 'GET', `/repos/${name}/git/commits/${ref.object.sha}`);
      baseTree = commit.tree?.sha || null;
      parents = [ref.object.sha];
    }

    const entries = files.map((f) => {
      // A path arrives from a request, so it is rebuilt the same way an imported
      // one is: `../` in a file list would otherwise write outside the folder.
      const path = safePath(f.path);
      if (!path) throw new GitError('every file needs a path inside the project', 400);
      return { path: `${prefix}${path}`, mode: '100644', type: 'blob', content: String(f.content ?? '') };
    });
    if (new Set(entries.map((e) => e.path)).size !== entries.length) {
      throw new GitError('two files would land on the same path', 400);
    }

    const made = await api(token, 'POST', `/repos/${name}/git/trees`, {
      ...(baseTree ? { base_tree: baseTree } : {}),
      tree: entries,
    });
    // `truncated` is GitHub saying it dropped part of the list: landing that
    // silently would leave a repository that looks pushed and is not.
    if (made.truncated) throw new GitError('github cut the file list short; push a smaller project', 413);
    if (!made.sha) throw new GitError('github did not build the commit tree', 502);

    const commit = await api(token, 'POST', `/repos/${name}/git/commits`, {
      message: String(message || `Push ${files.length} file${files.length === 1 ? '' : 's'} from CodePad`).slice(0, 500),
      tree: made.sha,
      parents,
    });

    if (parents.length) {
      // `force: false` is the whole safety story: a commit that is not the direct
      // child of the branch tip comes back 409 instead of burying a teammate's
      // work, and CodePad never rewrites history.
      await api(token, 'PATCH', `/repos/${name}/git/refs/heads/${branchPath(wanted)}`, { sha: commit.sha, force: false });
    } else {
      await api(token, 'POST', `/repos/${name}/git/refs`, { ref: `refs/heads/${wanted}`, sha: commit.sha });
    }

    return {
      repo: info.full_name || name,
      branch: wanted,
      created_branch: parents.length === 0,
      commit: commit.sha,
      url: commit.html_url || '',
      files: files.length,
      characters: chars,
    };
  }

  /// Read a repository back as a CodePad project. The recursive tree arrives in one
  /// call carrying each blob's size, so the files that would be refused anyway
  /// (wrong extension, oversized, past the count) are dropped **before** anything
  /// is downloaded, and the request budget goes to files the editor can open.
  async function readRepo(token, { repo, branch = '' }) {
    const name = repoName(repo);
    const info = await api(token, 'GET', `/repos/${name}`);
    const wanted = String(branch || info.default_branch || '').trim();
    if (!wanted) throw new GitError('that repository has no branch to read', 404);

    const tree = await api(token, 'GET', `/repos/${name}/git/trees/${branchPath(wanted)}?recursive=1`)
      .catch((err) => {
        if (err instanceof GitError && err.status === 404) throw new GitError('that branch has no commits yet', 404);
        throw err;
      });

    const skipped = [];
    const take = [];
    let chars = 0;
    for (const blob of (tree.tree || []).filter((t) => t.type === 'blob').sort((a, b) => (a.path < b.path ? -1 : 1))) {
      const path = safePath(blob.path);
      const language = path && languageFor(path);
      if (!path) {
        skipped.push({ path: blob.path, reason: 'a path no repository should have' });
        continue;
      }
      if (!language) {
        skipped.push({ path, reason: 'not a language CodePad opens' });
        continue;
      }
      const size = Number(blob.size || 0);
      if (size > limits.maxFileChars) {
        skipped.push({ path, reason: `bigger than ${Math.round(limits.maxFileChars / 1000)} kB` });
        continue;
      }
      if (take.length >= limits.maxImportFiles) {
        skipped.push({ path, reason: `only the first ${limits.maxImportFiles} files are imported` });
        continue;
      }
      if (chars + size > limits.maxImportChars) {
        skipped.push({ path, reason: 'the import budget is full' });
        continue;
      }
      chars += size;
      take.push({ path, language, sha: blob.sha });
    }

    const files = [];
    for (const entry of take) {
      const blob = await api(token, 'GET', `/repos/${name}/git/blobs/${entry.sha}`);
      const text = blob.encoding === 'base64' ? decoded(blob.content) : String(blob.content ?? '');
      if (text === null) {
        skipped.push({ path: entry.path, reason: 'binary content' });
        continue;
      }
      if (text.length > limits.maxFileChars) {
        skipped.push({ path: entry.path, reason: `bigger than ${Math.round(limits.maxFileChars / 1000)} kB` });
        continue;
      }
      files.push({ path: entry.path, language: entry.language, content: text });
    }

    // A recursive tree is capped by GitHub itself, so an import can honestly be
    // partial - and a project that looks complete when it is not is worse.
    return {
      repo: info.full_name || name,
      branch: wanted,
      name: (info.full_name || name).split('/').pop(),
      files,
      skipped,
      truncated: !!tree.truncated,
    };
  }

  return { listRepos, listBranches, push, readRepo };
}

export const github = createGitHub();

import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { GitError, github, repoName } from '../services/github.js';

const router = Router();

/// Same contract as every other module: a GitError carries the status the caller
/// has to act on (401 wrong token, 403 read-only, 413 too big, 429 throttled), and
/// anything unexpected is a 500 whose message names no repository detail.
function call(fn) {
  return async (req, res) => {
    try {
      const body = await fn(req, res);
      if (!res.headersSent) res.status(body?.status || 200).json(body?.data ?? body);
    } catch (err) {
      if (err instanceof GitError) return res.status(err.status).json({ error: err.message });
      console.error(err);
      res.status(500).json({ error: 'github request failed' });
    }
  };
}

/// The GitHub token is read from its own header and lives for this request only.
/// It is deliberately **not** the CodePad bearer token: the two authorise different
/// things, and merging them would put a student's GitHub credentials inside a JWT
/// that gets replayed on every call for a week.
///
/// Nothing here stores it: this file never touches a collection, no response
/// echoes it, and the client builds its URL from a path rather than from the
/// token, so it cannot leak into a log line, an access record or an error either.
function tokenOf(req) {
  const raw = String(req.headers['x-github-token'] ?? '').trim();
  if (!raw) throw new GitError('paste your github token first', 400);
  // Shape-checked before it is put in an outbound header: a value carrying a space
  // or a newline is a header-injection attempt whatever the caller meant by it.
  if (raw.length > 255 || !/^[A-Za-z0-9_.-]+$/.test(raw)) {
    throw new GitError('that is not a github token', 400);
  }
  return raw;
}

/// The tree comes from the request, and that is a design decision rather than a
/// shortcut: the Git surface owns no table, so it cannot reach into the Editor's
/// `projects` collection, and what lands in the repository is exactly what the
/// student is looking at. The Editor saves the buffer before it pushes, so the two
/// are the same text by the time this route runs.
function readFiles(body) {
  const raw = Array.isArray(body?.files) ? body.files : null;
  if (!raw) throw new GitError('files must be a list', 400);
  return raw.map((f) => {
    if (typeof f?.path !== 'string' || typeof f?.content !== 'string') {
      throw new GitError('every file needs a path and text content', 400);
    }
    return { path: f.path, content: f.content };
  });
}

router.get('/repos', requireAuth, call((req) => github.listRepos(tokenOf(req))));

router.get('/branches', requireAuth, call((req) => github.listBranches(tokenOf(req), req.query.repo)));

router.post('/push', requireAuth, call(async (req) => {
  const token = tokenOf(req);
  const repo = repoName(req.body?.repo);
  return github.push(token, {
    repo,
    branch: String(req.body?.branch ?? ''),
    dir: String(req.body?.dir ?? ''),
    message: String(req.body?.message ?? '').slice(0, 500),
    files: readFiles(req.body),
  });
}));

/// Import answers with a tree instead of writing one: creating the project stays
/// the Editor module's job, so an import takes the caller's own id, passes the same
/// validation as any save, and collides with an existing project the same 409.
router.post('/import', requireAuth, call(async (req) => {
  const data = await github.readRepo(tokenOf(req), {
    repo: repoName(req.body?.repo),
    branch: String(req.body?.branch ?? ''),
  });
  if (data.files.length === 0) {
    throw new GitError(data.skipped.length
      ? 'that repository has no file codepad can open'
      : 'that branch has no files yet', 422);
  }
  return data;
}));

export default router;

import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

const LANGUAGES = new Set(['python', 'javascript', 'html', 'css', 'java', 'cpp', 'c']);
const MAX_FILES = 200;
const MAX_TOTAL_BYTES = 2_000_000;

/// A stored path is only ever replayed into the editor and never written to
/// disk, but a tree that comes back pointing outside itself would still be a
/// broken project, so the check belongs at the boundary.
function cleanPath(raw) {
  if (typeof raw !== 'string') return null;
  const path = raw.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (path.length === 0 || path.length > 200) return null;
  const segments = path.split('/').filter((s) => s.length > 0);
  if (segments.length === 0) return null;
  if (segments.some((s) => s === '.' || s === '..')) return null;
  return segments.join('/');
}

/// Validates a whole project in one pass. A partial save would leave a tree
/// the sandbox cannot bundle, so every file has to be acceptable or none is.
function readProject(body) {
  const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 60) : '';
  if (!name) return { error: 'project name is required' };
  const rawFiles = Array.isArray(body?.files) ? body.files : null;
  if (!rawFiles) return { error: 'files must be a list' };
  if (rawFiles.length > MAX_FILES) return { error: `too many files (max ${MAX_FILES})` };

  const seen = new Set();
  const files = [];
  let total = 0;
  for (const f of rawFiles) {
    const path = cleanPath(f?.path);
    if (!path) return { error: 'every file needs a relative path' };
    if (seen.has(path)) return { error: `${path} appears twice` };
    seen.add(path);

    const language = String(f?.language ?? '').toLowerCase();
    if (!LANGUAGES.has(language)) {
      return { error: `unsupported language: ${language || '(empty)'}` };
    }
    if (typeof f?.content !== 'string') return { error: `${path} has no content` };
    total += f.content.length;
    if (total > MAX_TOTAL_BYTES) return { error: 'project too large' };

    files.push({
      path,
      language,
      content: f.content,
      stdin: typeof f.stdin === 'string' ? f.stdin.slice(0, 50_000) : '',
    });
  }

  const folders = Array.isArray(body?.folders)
    ? [...new Set(body.folders.map(cleanPath).filter(Boolean))]
    : [];
  return { name, files, folders };
}

const owned = (req) =>
  db.prepare('SELECT * FROM projects WHERE id = ? AND owner_id = ?')
    .get(req.params.id, req.user.sub);

/// Replaces the whole file set in one transaction: the client pushes the tree
/// it is showing, so the stored tree must never sit halfway between two pushes.
function writeFiles(projectId, { files, folders }) {
  const run = db.transaction(() => {
    db.prepare('DELETE FROM project_files WHERE project_id = ?').run(projectId);
    const insert = db.prepare(
      'INSERT INTO project_files (project_id, path, language, content, stdin) VALUES (?, ?, ?, ?, ?)');
    for (const f of files) insert.run(projectId, f.path, f.language, f.content, f.stdin);
    db.prepare(
      "UPDATE projects SET folders = ?, updated_at = datetime('now') WHERE id = ?")
      .run(JSON.stringify(folders), projectId);
  });
  run();
}

router.get('/', requireAuth, (req, res) => {
  const rows = db.prepare(`
    SELECT p.id, p.name, p.updated_at,
           (SELECT COUNT(*) FROM project_files f WHERE f.project_id = p.id) AS files
    FROM projects p WHERE p.owner_id = ? ORDER BY p.updated_at DESC`).all(req.user.sub);
  res.json({ items: rows });
});

router.get('/:id', requireAuth, (req, res) => {
  const project = owned(req);
  if (!project) return res.status(404).json({ error: 'project not found' });
  const files = db.prepare(
    'SELECT path, language, content, stdin FROM project_files WHERE project_id = ? ORDER BY path')
    .all(project.id);
  let folders = [];
  try { folders = JSON.parse(project.folders) ?? []; } catch { folders = []; }
  res.json({
    id: project.id,
    name: project.name,
    updated_at: project.updated_at,
    folders,
    files,
  });
});

router.post('/', requireAuth, (req, res) => {
  const parsed = readProject(req.body);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  const clash = db.prepare('SELECT id FROM projects WHERE owner_id = ? AND name = ?')
    .get(req.user.sub, parsed.name);
  if (clash) return res.status(409).json({ error: 'you already have a project with that name' });

  const info = db.prepare('INSERT INTO projects (owner_id, name, folders) VALUES (?, ?, ?)')
    .run(req.user.sub, parsed.name, JSON.stringify(parsed.folders));
  writeFiles(info.lastInsertRowid, parsed);
  res.status(201).json({ id: info.lastInsertRowid, name: parsed.name, files: parsed.files.length });
});

/// One endpoint for both rename and replace: the body carries the whole tree,
/// so a client can PUT the project it holds under the id it remembers.
router.put('/:id', requireAuth, (req, res) => {
  const project = owned(req);
  if (!project) return res.status(404).json({ error: 'project not found' });
  const parsed = readProject(req.body);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  const clash = db.prepare('SELECT id FROM projects WHERE owner_id = ? AND name = ? AND id != ?')
    .get(req.user.sub, parsed.name, project.id);
  if (clash) return res.status(409).json({ error: 'another project already uses that name' });

  db.prepare("UPDATE projects SET name = ?, updated_at = datetime('now') WHERE id = ?")
    .run(parsed.name, project.id);
  writeFiles(project.id, parsed);
  res.json({ id: project.id, name: parsed.name, files: parsed.files.length });
});

router.delete('/:id', requireAuth, (req, res) => {
  const project = owned(req);
  if (!project) return res.status(404).json({ error: 'project not found' });
  db.prepare('DELETE FROM projects WHERE id = ?').run(project.id);
  res.json({ deleted: project.id });
});

export default router;

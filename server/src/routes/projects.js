import { Router } from 'express';
import { col, nextId, nowStamp, row } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { dropProjectShares } from './shares.js';

const router = Router();

const projects = () => col('projects');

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

/// The caller's own project, with `_id` renamed back to `id` so the response
/// shape the Flutter client hard-casts against is unchanged.
const owned = async (req) =>
  row(await projects().findOne({ _id: Number(req.params.id), owner_id: req.user.sub }));

/// The embedded file set: each entry carries the columns the old `project_files`
/// row did, plus the stamp that replaces its `updated_at` column.
const embedFiles = (files, stamp) =>
  files.map((f) => ({
    path: f.path, language: f.language, content: f.content, stdin: f.stdin, updated_at: stamp,
  }));

router.get('/', requireAuth, async (req, res) => {
  // One aggregation for the list: `files` is reported as a $size count so a
  // project's whole tree never leaves the cluster for a screen of rows.
  const items = await projects().aggregate([
    { $match: { owner_id: req.user.sub } },
    { $sort: { updated_at: -1 } },
    { $project: {
      _id: 0, id: '$_id', name: 1, updated_at: 1,
      files: { $size: { $ifNull: ['$files', []] } },
    } },
  ]).toArray();
  res.json({ items });
});

router.get('/:id', requireAuth, async (req, res) => {
  const project = await owned(req);
  if (!project) return res.status(404).json({ error: 'project not found' });
  const files = (project.files || [])
    .slice()
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((f) => ({ path: f.path, language: f.language, content: f.content, stdin: f.stdin }));
  res.json({
    id: project.id,
    name: project.name,
    updated_at: project.updated_at,
    folders: Array.isArray(project.folders) ? project.folders : [],
    files,
  });
});

router.post('/', requireAuth, async (req, res) => {
  const parsed = readProject(req.body);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  const clash = await projects().findOne(
    { owner_id: req.user.sub, name: parsed.name }, { projection: { _id: 1 } });
  if (clash) return res.status(409).json({ error: 'you already have a project with that name' });

  const id = await nextId('projects');
  const stamp = nowStamp();
  await projects().insertOne({
    _id: id,
    owner_id: req.user.sub,
    name: parsed.name,
    folders: parsed.folders,
    files: embedFiles(parsed.files, stamp),
    created_at: stamp,
    updated_at: stamp,
  });
  res.status(201).json({ id, name: parsed.name, files: parsed.files.length });
});

/// One endpoint for both rename and replace: the body carries the whole tree,
/// so a client can PUT the project it holds under the id it remembers.
router.put('/:id', requireAuth, async (req, res) => {
  const project = await owned(req);
  if (!project) return res.status(404).json({ error: 'project not found' });
  const parsed = readProject(req.body);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  const clash = await projects().findOne(
    { owner_id: req.user.sub, name: parsed.name, _id: { $ne: project.id } }, { projection: { _id: 1 } });
  if (clash) return res.status(409).json({ error: 'another project already uses that name' });

  // The whole tree moves in a single updateOne. A project is saved or not saved
  // as a unit, which is exactly what the old DELETE + INSERT + UPDATE
  // `db.transaction` guaranteed, and the files no longer need their own table.
  const stamp = nowStamp();
  await projects().updateOne({ _id: project.id }, { $set: {
    name: parsed.name,
    folders: parsed.folders,
    files: embedFiles(parsed.files, stamp),
    updated_at: stamp,
  } });
  res.json({ id: project.id, name: parsed.name, files: parsed.files.length });
});

router.delete('/:id', requireAuth, async (req, res) => {
  const project = await owned(req);
  if (!project) return res.status(404).json({ error: 'project not found' });
  // The files live inside this document now, so deleting the project deletes them.
  await projects().deleteOne({ _id: project.id });
  // ...but the invitations and their comment threads live in their own collections
  // and would otherwise keep a dead project id forever.
  await dropProjectShares(project.id);
  res.json({ deleted: project.id });
});

export default router;

import { Router } from 'express';
import { col, nextId, nowStamp, row, rows } from '../db.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

const shares = () => col('shares');
const comments = () => col('comments');
const projects = () => col('projects');
const users = () => col('users');

const MAX_COMMENT = 2000;

// The project tree is the owner's document; a path inside it is the only thing
// a reader can be given, because an embedded file has no id of its own.
function cleanPath(raw) {
  if (typeof raw !== 'string') return null;
  const path = raw.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (path.length === 0 || path.length > 200) return null;
  const segments = path.split('/').filter((s) => s.length > 0);
  if (segments.length === 0) return null;
  if (segments.some((s) => s === '.' || s === '..')) return null;
  return segments.join('/');
}

const escapeRx = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/// The file as the owner last saved it, or null. `path` is matched exactly:
/// a renamed file loses its shares rather than silently pointing at other code,
/// which is the safe direction for a permission.
async function findFile(projectId, path) {
  const project = await projects().findOne({ _id: projectId },
    { projection: { _id: 1, name: 1, owner_id: 1, files: 1 } });
  if (!project) return null;
  const file = (project.files || []).find((f) => f.path === path);
  if (!file) return null;
  return { project, file };
}

/// Who may open a file: its owner, or someone who accepted an invitation.
/// A stranger gets a 404 rather than a 403, so this endpoint cannot be used to
/// discover which projects exist.
async function access(req, projectId, path) {
  const found = await findFile(projectId, path);
  if (!found) return null;
  if (found.project.owner_id === req.user.sub) return { ...found, role: 'owner' };
  const share = await shares().findOne({ project_id: projectId, path, invitee_id: req.user.sub });
  if (!share || share.status !== 'accepted') return null;
  return { ...found, role: 'reader', share: row(share) };
}

const thread = async (projectId, path) => rows(await comments()
  .find({ project_id: projectId, path }).sort({ created_at: 1, _id: 1 }).limit(500).toArray());

/// Comments carry the author's name because a reader looking at a file needs to
/// know who wrote "this loop never ends" without a second round trip.
const withAuthors = async (list) => {
  const ids = [...new Set(list.map((c) => c.author_id).filter(Boolean))];
  if (ids.length === 0) return list;
  const people = await users().find({ _id: { $in: ids } },
    { projection: { _id: 1, username: 1 } }).toArray();
  const byId = new Map(people.map((p) => [p._id, p.username]));
  return list.map((c) => ({ ...c, author: byId.get(c.author_id) || 'unknown' }));
};

router.post('/', requireAuth, async (req, res) => {
  const projectId = Number(req.body?.project_id);
  const path = cleanPath(req.body?.path);
  if (!Number.isInteger(projectId) || !path) {
    return res.status(400).json({ error: 'project_id and path are required' });
  }
  const found = await findFile(projectId, path);
  if (!found || found.project.owner_id !== req.user.sub) {
    return res.status(404).json({ error: 'file not found' });
  }

  const wanted = String(req.body?.to ?? '').trim().toLowerCase();
  if (!wanted) return res.status(400).json({ error: 'who to invite is required' });
  const invitee = await users().findOne({
    $or: [{ username: { $regex: `^${escapeRx(wanted)}$`, $options: 'i' } },
      { email: { $regex: `^${escapeRx(wanted)}$`, $options: 'i' } }],
  }, { projection: { _id: 1, username: 1 } });
  if (!invitee) {
    // No mail is ever sent: the invitation lives in the app, so an address that
    // has no account here has nowhere to be delivered.
    return res.status(404).json({ error: 'no account with that name or email' });
  }
  if (invitee._id === req.user.sub) {
    return res.status(400).json({ error: 'you already own that file' });
  }

  const stamp = nowStamp();
  const existing = await shares().findOne({ project_id: projectId, path, invitee_id: invitee._id });
  if (existing && existing.status === 'accepted') {
    return res.json({ id: existing._id, status: 'accepted', note: 'already a reader' });
  }
  if (existing) {
    // Re-inviting replaces the old answer, which is what "send it again" means.
    await shares().updateOne({ _id: existing._id }, { $set: {
      status: 'invited', created_at: stamp, answered_at: '',
    } });
    return res.json({ id: existing._id, status: 'invited', note: 'invitation sent again' });
  }

  const id = await nextId('shares');
  await shares().insertOne({
    _id: id,
    project_id: projectId,
    path,
    owner_id: req.user.sub,
    invitee_id: invitee._id,
    status: 'invited',
    created_at: stamp,
    answered_at: '',
  });
  res.status(201).json({ id, status: 'invited', invitee: { id: invitee._id, username: invitee.username } });
});

/// The bell. One call answers both "what should I be told about" and "what can I
/// already open", because the answer to an invitation is just its status.
router.get('/inbox', requireAuth, async (req, res) => {
  const mine = await shares().find({ invitee_id: req.user.sub })
    .sort({ created_at: -1 }).limit(50).toArray();
  const items = await Promise.all(mine.map(async (s) => {
    const project = await projects().findOne({ _id: s.project_id },
      { projection: { name: 1, owner_id: 1, files: 1 } });
    const owner = project
      ? await users().findOne({ _id: project.owner_id }, { projection: { username: 1 } })
      : null;
    const file = project?.files?.find((f) => f.path === s.path);
    return {
      id: s._id,
      project_id: s.project_id,
      project_name: project ? project.name : '(deleted project)',
      path: s.path,
      language: file?.language || '',
      owner: owner ? { id: project.owner_id, username: owner.username } : null,
      status: s.status,
      created_at: s.created_at,
      answered_at: s.answered_at,
      // The owner may have deleted the file after inviting; the reader then sees
      // the invitation but cannot open it, and says so instead of failing.
      available: Boolean(file),
    };
  }));
  // An invitation whose file the owner deleted cannot be answered any more, so it
  // must not keep the badge lit.
  res.json({ items, unread: items.filter((i) => i.status === 'invited' && i.available).length });
});

router.post('/:id/answer', requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(404).json({ error: 'invitation not found' });
  const accept = req.body?.accept === true || req.body?.accept === 'true';
  const share = await shares().findOne({ _id: id, invitee_id: req.user.sub });
  if (!share) return res.status(404).json({ error: 'invitation not found' });
  const status = accept ? 'accepted' : 'declined';
  await shares().updateOne({ _id: id }, { $set: { status, answered_at: nowStamp() } });
  res.json({ id, status });
});

/// Only the owner can take a permission back, and the row goes with it: a reader
/// who is revoked should not still find the file in their list.
router.delete('/:id', requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(404).json({ error: 'invitation not found' });
  const gone = await shares().deleteOne({ _id: id, owner_id: req.user.sub });
  if (gone.deletedCount === 0) return res.status(404).json({ error: 'invitation not found' });
  res.status(204).end();
});

router.get('/sent', requireAuth, async (req, res) => {
  const mine = await shares().find({ owner_id: req.user.sub })
    .sort({ created_at: -1 }).limit(100).toArray();
  const people = mine.length === 0 ? [] : await users().find(
    { _id: { $in: [...new Set(mine.map((s) => s.invitee_id))] } },
    { projection: { _id: 1, username: 1 } }).toArray();
  const nameOf = new Map(people.map((p) => [p._id, p.username]));
  const items = [];
  for (const s of mine) {
    items.push({
      id: s._id, project_id: s.project_id, path: s.path,
      invitee: { id: s.invitee_id, username: nameOf.get(s.invitee_id) || 'unknown' },
      status: s.status, created_at: s.created_at,
      comments: await comments().countDocuments({ project_id: s.project_id, path: s.path }),
    });
  }
  res.json({ items });
});

/// One endpoint for opening a shared file. The editor calls it for both roles,
/// so a reader and an owner see the same shape and only `role` differs.
router.get('/file', requireAuth, async (req, res) => {
  const projectId = Number(req.query.project_id);
  const path = cleanPath(req.query.path);
  if (!Number.isInteger(projectId) || !path) {
    return res.status(400).json({ error: 'project_id and path are required' });
  }
  const seen = await access(req, projectId, path);
  if (!seen) return res.status(404).json({ error: 'file not found' });

  const list = await withAuthors(await thread(projectId, path));
  const out = {
    project_id: projectId,
    project_name: seen.project.name,
    path: seen.file.path,
    language: seen.file.language,
    content: seen.file.content,
    updated_at: seen.file.updated_at || seen.project.updated_at || '',
    role: seen.role,
    comments: list,
  };
  if (seen.role === 'owner') {
    const invited = await shares().find({ project_id: projectId, path }).toArray();
    const people = invited.length === 0 ? [] : await users().find(
      { _id: { $in: invited.map((s) => s.invitee_id) } }, { projection: { _id: 1, username: 1 } }).toArray();
    const nameOf = new Map(people.map((p) => [p._id, p.username]));
    out.readers = invited.map((s) => ({
      id: s._id, username: nameOf.get(s.invitee_id) || 'unknown', status: s.status,
    }));
  }
  res.json(out);
});

router.post('/file/comments', requireAuth, async (req, res) => {
  const projectId = Number(req.body?.project_id);
  const path = cleanPath(req.body?.path);
  if (!Number.isInteger(projectId) || !path) {
    return res.status(400).json({ error: 'project_id and path are required' });
  }
  const seen = await access(req, projectId, path);
  if (!seen) return res.status(404).json({ error: 'file not found' });

  const body = String(req.body?.body ?? '').trim().slice(0, MAX_COMMENT);
  if (!body) return res.status(400).json({ error: 'a comment needs text' });
  const line = Math.max(1, Math.min(Number(req.body?.line) || 1, 1_000_000));

  const id = await nextId('comments');
  const stamp = nowStamp();
  const comment = {
    _id: id, project_id: projectId, path, author_id: req.user.sub,
    line, body, resolved: false, created_at: stamp,
  };
  await comments().insertOne(comment);
  res.status(201).json({ ...row(comment), author: (await users().findOne({ _id: req.user.sub },
    { projection: { username: 1 } }))?.username || 'unknown' });
});

/// A thread is closed by whoever raised it or by the file's owner; nobody else
/// decides that a note is done.
router.patch('/file/comments/:id', requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const comment = await comments().findOne({ _id: id });
  if (!comment) return res.status(404).json({ error: 'comment not found' });
  const seen = await findFile(comment.project_id, comment.path);
  const allowed = comment.author_id === req.user.sub || seen?.project.owner_id === req.user.sub;
  if (!allowed) return res.status(403).json({ error: 'Forbidden' });
  const resolved = req.body?.resolved === true;
  await comments().updateOne({ _id: id }, { $set: { resolved } });
  res.json({ id, resolved });
});

router.delete('/file/comments/:id', requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const comment = await comments().findOne({ _id: id });
  if (!comment) return res.status(404).json({ error: 'comment not found' });
  const seen = await findFile(comment.project_id, comment.path);
  const allowed = comment.author_id === req.user.sub
    || seen?.project.owner_id === req.user.sub || req.user.role === 'admin';
  if (!allowed) return res.status(403).json({ error: 'Forbidden' });
  await comments().deleteOne({ _id: id });
  res.status(204).end();
});

/// Deleting a project must not leave invitations pointing at a phantom tree.
/// Called by projects.js, which is the only place a project dies.
export async function dropProjectShares(projectId) {
  await Promise.all([
    shares().deleteMany({ project_id: projectId }),
    comments().deleteMany({ project_id: projectId }),
  ]);
}

export default router;

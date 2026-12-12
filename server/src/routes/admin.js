import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { col, nowStamp, row, rows } from '../db.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { sandboxGate } from '../services/sandboxGate.js';
import { dropProjectShares } from './shares.js';

const router = Router();

// This file is the one route module allowed to reach into another module's
// collection, and only for two things: reading a total the monitor screen shows,
// and deleting what an account owns when the account goes. A per-module route
// cannot do the second at all, because removing a student has to touch projects,
// forum posts and library leases at once or their ids are left pointing nowhere.
// Everything here is gated twice: `requireAuth` then `requireAdmin`, so a
// student's token cannot read a single row of it.

const users = () => col('users');
const projects = () => col('projects');
const count = (name, filter = {}) => col(name).countDocuments(filter);
const idList = async (collection, filter) =>
  (await col(collection).find(filter, { projection: { _id: 1 } }).toArray()).map((d) => d._id);

const nameMap = async (ids) => {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const people = await users().find({ _id: { $in: unique } },
    { projection: { _id: 1, username: 1 } }).toArray();
  return new Map(people.map((p) => [p._id, p.username]));
};

/// Totals come from `$group`, never from a loop over rows: the cluster is in
/// Frankfurt, and a monitor screen that made one round trip per student would be
/// the slowest page in the app on the day it is demonstrated.
router.get('/overview', requireAuth, requireAdmin, async (req, res) => {
  const [
    accounts, admins, projectDocs, fileSum, runs, failedRuns, docs, threads, replies,
    votes, attempts, invites, readers, commentCount, leases, installs, langs, recentRuns, newAccounts,
  ] = await Promise.all([
    count('users'),
    count('users', { role: 'admin' }),
    count('projects'),
    projects().aggregate([
      { $project: { n: { $size: { $ifNull: ['$files', []] } } } },
      { $group: { _id: null, t: { $sum: '$n' } } },
    ]).toArray(),
    count('executions'),
    count('executions', { exit_code: { $ne: 0 } }),
    count('docs'),
    count('threads'),
    count('replies'),
    count('votes'),
    count('quiz_attempts'),
    count('shares', { status: 'invited' }),
    count('shares', { status: 'accepted' }),
    count('comments'),
    count('user_libs', { expires_at: { $gt: nowStamp() } }),
    count('lib_installs'),
    col('executions').aggregate([
      { $group: { _id: '$language', n: { $sum: 1 } } },
      { $sort: { n: -1 } },
      { $limit: 8 },
    ]).toArray(),
    col('executions').aggregate([
      { $sort: { _id: -1 } },
      { $limit: 8 },
      { $project: { _id: 0, id: '$_id', user_id: 1, language: 1, filename: 1, exit_code: 1, created_at: 1 } },
    ]).toArray(),
    users().find({}, { projection: { username: 1, email: 1, role: 1, created_at: 1 } })
      .sort({ _id: -1 }).limit(5).toArray(),
  ]);

  const names = await nameMap(recentRuns.map((r) => r.user_id));
  res.json({
    counts: {
      users: accounts,
      admins,
      projects: projectDocs,
      files: fileSum[0]?.t ?? 0,
      runs,
      failed_runs: failedRuns,
      docs,
      threads,
      replies,
      votes,
      quiz_attempts: attempts,
      invitations_waiting: invites,
      readers_active: readers,
      comments: commentCount,
      library_leases: leases,
      library_installs: installs,
    },
    languages: langs.map((l) => ({ language: l._id, runs: l.n })),
    recent_runs: recentRuns.map((r) => ({ ...r, author: names.get(r.user_id) || 'unknown' })),
    // `_id` is renamed by `row()` like every other response, so the page can
    // build a link to `/api/admin/users/<id>` without knowing about Mongo.
    new_accounts: rows(newAccounts),
    queue: sandboxGate.stats(),
  });
});

/// Every project, not the caller's own. `files` is again a `$size`, because the
/// monitor screen lists trees and must not pull their content across the network.
router.get('/projects', requireAuth, requireAdmin, async (req, res) => {
  const list = await projects().aggregate([
    { $sort: { updated_at: -1 } },
    { $limit: 200 },
    { $project: {
      _id: 0, id: '$_id', owner_id: 1, name: 1, updated_at: 1, created_at: 1,
      files: { $size: { $ifNull: ['$files', []] } },
    } },
  ]).toArray();
  const names = await nameMap(list.map((p) => p.owner_id));
  res.json({ items: list.map((p) => ({ ...p, owner: names.get(p.owner_id) || 'unknown' })) });
});

/// The whole tree of someone else's project, with its invitations and notes, so
/// an admin can answer "my file disappeared" without asking for a screenshot.
router.get('/projects/:id', requireAuth, requireAdmin, async (req, res) => {
  const project = row(await projects().findOne({ _id: Number(req.params.id) }));
  if (!project) return res.status(404).json({ error: 'project not found' });
  const [owner, invites, notes] = await Promise.all([
    users().findOne({ _id: project.owner_id }, { projection: { username: 1 } }),
    col('shares').find({ project_id: project.id }).sort({ created_at: -1 }).limit(100).toArray(),
    col('comments').find({ project_id: project.id }).sort({ created_at: -1 }).limit(200).toArray(),
  ]);
  const names = await nameMap([
    ...invites.map((s) => s.invitee_id), ...notes.map((c) => c.author_id),
  ]);
  res.json({
    id: project.id,
    name: project.name,
    owner: { id: project.owner_id, username: owner?.username || 'unknown' },
    folders: project.folders || [],
    updated_at: project.updated_at,
    files: (project.files || []).map((f) => ({
      path: f.path, language: f.language, content: f.content, stdin: f.stdin, updated_at: f.updated_at,
    })),
    readers: invites.map((s) => ({
      id: s._id, path: s.path, username: names.get(s.invitee_id) || 'unknown', status: s.status,
    })),
    comments: rows(notes).map((c) => ({ ...c, author: names.get(c.author_id) || 'unknown' })),
  });
});

/// Deleting a project the caller does not own is the admin-only twin of
/// `DELETE /api/projects/:id`, and it cascades the same two collections.
router.delete('/projects/:id', requireAuth, requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const gone = await projects().deleteOne({ _id: id });
  if (gone.deletedCount === 0) return res.status(404).json({ error: 'project not found' });
  await dropProjectShares(id);
  res.json({ deleted: id });
});

/// One account as the teacher needs it: what they own, what they ran, who they
/// invited. The password hash is projected out, so this route can never answer
/// with a credential even by accident.
router.get('/users/:id', requireAuth, requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const user = row(await users().findOne({ _id: id }, { projection: { password_hash: 0 } }));
  if (!user) return res.status(404).json({ error: 'User not found' });

  const [trees, runs, attempts, threads, replies, given, received, libs, runTotal] = await Promise.all([
    projects().aggregate([
      { $match: { owner_id: id } },
      { $sort: { updated_at: -1 } },
      { $project: {
        _id: 0, id: '$_id', name: 1, updated_at: 1,
        files: { $size: { $ifNull: ['$files', []] } },
      } },
    ]).toArray(),
    col('executions').find({ user_id: id },
      { projection: { language: 1, filename: 1, exit_code: 1, created_at: 1 } })
      .sort({ _id: -1 }).limit(15).toArray(),
    col('quiz_attempts').aggregate([
      { $match: { user_id: id } },
      { $group: {
        _id: '$doc_id', attempts: { $sum: 1 }, best: { $max: '$score' }, total: { $max: '$total' },
      } },
    ]).toArray(),
    count('threads', { author_id: id }),
    count('replies', { author_id: id }),
    col('shares').find({ owner_id: id }).sort({ created_at: -1 }).limit(50).toArray(),
    col('shares').find({ invitee_id: id }).sort({ created_at: -1 }).limit(50).toArray(),
    col('user_libs').find({ user_id: id }, { projection: { name: 1, language: 1, expires_at: 1 } }).toArray(),
    count('executions', { user_id: id }),
  ]);

  const names = await nameMap([
    ...given.map((s) => s.invitee_id), ...received.map((s) => s.owner_id),
  ]);
  const of = (id) => names.get(id) || 'unknown';
  res.json({
    user,
    counts: {
      projects: trees.length,
      files: trees.reduce((n, t) => n + t.files, 0),
      runs: runTotal,
      threads,
      replies,
      libraries: libs.length,
    },
    projects: trees,
    recent_runs: rows(runs),
    quizzes: attempts.map((a) => ({ doc_id: a._id, attempts: a.attempts, best: a.best, total: a.total })),
    // An invitation is a permission, so the account view shows both directions:
    // what this person handed out, and what is still waiting for their answer.
    shared_by_them: given.map((s) => ({ id: s._id, path: s.path, status: s.status, to: of(s.invitee_id) })),
    shared_with_them: received.map((s) => ({ id: s._id, path: s.path, status: s.status, from: of(s.owner_id) })),
    libraries: rows(libs),
  });
});

/// A reset, not a reveal: there is no way to read the old hash out of here, so
/// the teacher types a temporary password and tells the student in the room.
router.post('/users/:id/password', requireAuth, requireAdmin, async (req, res) => {
  const next = String(req.body?.password ?? '');
  if (next.length < 6) return res.status(400).json({ error: 'password must be at least 6 characters' });
  const changed = await users().updateOne({ _id: Number(req.params.id) },
    { $set: { password_hash: bcrypt.hashSync(next, 10) } });
  if (changed.matchedCount === 0) return res.status(404).json({ error: 'User not found' });
  res.json({ ok: true });
});

/// The irreversible one. It refuses the caller's own account, because signing out
/// of an account you just deleted is a way to lose the server. There is no
/// last-admin guard: `requireAdmin` re-reads the role, so whoever can reach this
/// line is an admin in the database, and two admins necessarily exist once their
/// target is somebody else.
router.delete('/users/:id', requireAuth, requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (id === req.user.sub) return res.status(400).json({ error: 'you cannot delete your own account here' });
  const target = await users().findOne({ _id: id }, { projection: { role: 1 } });
  if (!target) return res.status(404).json({ error: 'User not found' });

  // The project ids are read first because the shares hang on the project, not
  // on the person: without this the invitations to a dead account would still
  // appear in someone else's inbox.
  const [projectIds, threadIds] = await Promise.all([
    idList('projects', { owner_id: id }),
    idList('threads', { author_id: id }),
  ]);
  await Promise.all([
    col('comments').deleteMany({ project_id: { $in: projectIds } }),
    col('shares').deleteMany({ $or: [{ project_id: { $in: projectIds } }, { owner_id: id }, { invitee_id: id }] }),
    projects().deleteMany({ owner_id: id }),
    col('user_libs').deleteMany({ user_id: id }),
    col('lib_installs').deleteMany({ user_id: id }),
    col('executions').deleteMany({ user_id: id }),
    col('quiz_attempts').deleteMany({ user_id: id }),
    col('votes').deleteMany({ user_id: id }),
    col('replies').deleteMany({ author_id: id }),
    col('threads').deleteMany({ author_id: id }),
    col('replies').deleteMany({ thread_id: { $in: threadIds } }),
    col('votes').deleteMany({ thread_id: { $in: threadIds } }),
  ]);
  await users().deleteOne({ _id: id });
  res.json({ deleted: id, projects: projectIds.length, threads: threadIds.length });
});

export default router;

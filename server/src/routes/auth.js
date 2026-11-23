import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { db } from '../db.js';
import { config, roleFor } from '../config.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

const publicUser = (u) => ({ id: u.id, username: u.username, email: u.email, role: u.role });
const sign = (u) => jwt.sign({ sub: u.id, role: u.role }, config.jwtSecret, { expiresIn: config.jwtExpires });
const byId = (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id);

router.post('/register', (req, res) => {
  const { username, email, password } = req.body || {};
  if (!username || !email || !password) {
    return res.status(400).json({ error: 'username, email and password are required' });
  }
  if (String(password).length < 6) {
    return res.status(400).json({ error: 'password must be at least 6 characters' });
  }
  const exists = db.prepare('SELECT id FROM users WHERE username = ? OR email = ?').get(username, email);
  if (exists) return res.status(409).json({ error: 'username or email already taken' });

  const hash = bcrypt.hashSync(String(password), 10);
  const info = db.prepare('INSERT INTO users (username, email, password_hash, role) VALUES (?, ?, ?, ?)')
    .run(username, email, hash, roleFor(username));
  const user = byId(info.lastInsertRowid);
  res.status(201).json({ token: sign(user), user: publicUser(user) });
});

router.post('/login', (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: 'username and password are required' });
  const user = db.prepare('SELECT * FROM users WHERE username = ? OR email = ?').get(username, username);
  if (!user || !bcrypt.compareSync(String(password), user.password_hash)) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }
  // Re-derived on every login, so naming an account in ADMIN_USERNAMES promotes
  // it the next time that person signs in rather than only at creation.
  const wanted = roleFor(user.username);
  if (wanted !== user.role) {
    db.prepare('UPDATE users SET role = ? WHERE id = ?').run(wanted, user.id);
    user.role = wanted;
  }
  res.json({ token: sign(user), user: publicUser(user) });
});

router.get('/me', requireAuth, (req, res) => {
  const user = byId(req.user.sub);
  if (!user) return res.status(404).json({ error: 'User not found' });
  res.json({ user: publicUser(user) });
});

/// A fresh token for a session that is still valid. Without this, the week-old
/// token a student kept in their app simply stops working mid-exercise.
router.post('/refresh', requireAuth, (req, res) => {
  const user = byId(req.user.sub);
  if (!user) return res.status(404).json({ error: 'User not found' });
  res.json({ token: sign(user), user: publicUser(user) });
});

router.patch('/me', requireAuth, (req, res) => {
  const { username, email } = req.body || {};
  const user = byId(req.user.sub);
  if (!user) return res.status(404).json({ error: 'User not found' });

  const nextName = username === undefined ? user.username : String(username).trim();
  const nextEmail = email === undefined ? user.email : String(email).trim().toLowerCase();
  if (!nextName) return res.status(400).json({ error: 'username cannot be empty' });
  if (nextEmail && !nextEmail.includes('@')) return res.status(400).json({ error: 'email looks invalid' });

  const taken = db.prepare('SELECT id FROM users WHERE id != ? AND (username = ? OR email = ?)')
    .get(user.id, nextName, nextEmail || user.email);
  if (taken) return res.status(409).json({ error: 'username or email already taken' });

  db.prepare('UPDATE users SET username = ?, email = ? WHERE id = ?').run(nextName, nextEmail, user.id);
  const updated = byId(user.id);
  // The username can be the admin marker, so the role is re-derived with it.
  const wanted = roleFor(updated.username);
  if (wanted !== updated.role) {
    db.prepare('UPDATE users SET role = ? WHERE id = ?').run(wanted, updated.id);
    updated.role = wanted;
  }
  res.json({ token: sign(updated), user: publicUser(updated) });
});

router.post('/password', requireAuth, (req, res) => {
  const { current, next } = req.body || {};
  const user = byId(req.user.sub);
  if (!user) return res.status(404).json({ error: 'User not found' });
  if (!current || !next) return res.status(400).json({ error: 'current and next password are required' });
  if (String(next).length < 6) return res.status(400).json({ error: 'password must be at least 6 characters' });
  if (!bcrypt.compareSync(String(current), user.password_hash)) {
    return res.status(401).json({ error: 'Current password is wrong' });
  }
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?')
    .run(bcrypt.hashSync(String(next), 10), user.id);
  res.json({ ok: true });
});

/// Admin only: who is on the account, with their quiz and run counts. The
/// list is what makes the role worth having in a school demo.
router.get('/users', requireAuth, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
  const rows = db.prepare(`
    SELECT u.id, u.username, u.email, u.role, u.created_at,
           (SELECT COUNT(*) FROM executions e WHERE e.user_id = u.id) AS runs,
           (SELECT COUNT(*) FROM quiz_attempts a WHERE a.user_id = u.id) AS quizzes
    FROM users u ORDER BY u.username`).all();
  res.json({ items: rows });
});

/// Admin only: change a role by hand, in case the env list is not enough for
/// the demo. Refuses to demote the last admin, which would lock everyone out.
router.patch('/users/:id/role', requireAuth, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
  const { role } = req.body || {};
  if (!['admin', 'student'].includes(role)) return res.status(400).json({ error: 'role must be admin or student' });
  const target = byId(Number(req.params.id));
  if (!target) return res.status(404).json({ error: 'User not found' });
  if (target.role === 'admin' && role !== 'admin') {
    const admins = db.prepare("SELECT COUNT(*) c FROM users WHERE role = 'admin'").get().c;
    if (admins <= 1) return res.status(409).json({ error: 'cannot demote the last admin' });
  }
  db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, target.id);
  res.json({ user: publicUser(byId(target.id)) });
});

export default router;

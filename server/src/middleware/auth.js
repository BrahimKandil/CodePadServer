import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { col } from '../db.js';

export function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) {
    return res.status(401).json({ error: 'Missing Bearer token' });
  }
  try {
    req.user = jwt.verify(token, config.jwtSecret);
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

/// A token carries the role it was signed with, which is a copy of the account as
/// it looked at that moment. For a student reading their own rows that is enough.
/// It is not enough for a route that reaches into somebody else's data: demote an
/// admin, or delete their account, and the token they already hold keeps saying
/// `admin` for the rest of its week. So the admin surface asks the database, one
/// extra round trip on calls a teacher makes a handful of times per session.
export async function isFreshAdmin(req) {
  if (req.user?.role !== 'admin') return false;
  const found = await col('users').findOne({ _id: req.user.sub }, { projection: { role: 1 } });
  return found?.role === 'admin';
}

export async function requireAdmin(req, res, next) {
  if (!(await isFreshAdmin(req))) return res.status(403).json({ error: 'Forbidden' });
  next();
}

/// Reads a token when one is present and carries on without one. Used by the
/// public documentation routes, where a signed-in visitor additionally gets
/// their own quiz progress.
export function optionalAuth(req, res, next) {
  const [scheme, token] = (req.headers.authorization || '').split(' ');
  if (scheme === 'Bearer' && token) {
    try {
      req.user = jwt.verify(token, config.jwtSecret);
    } catch {
      // A stale token must not turn a public page into a 401.
    }
  }
  next();
}

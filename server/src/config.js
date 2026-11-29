import 'dotenv/config';
import path from 'node:path';

export const config = {
  port: Number(process.env.PORT || 3000),
  jwtSecret: process.env.JWT_SECRET || 'dev-only-insecure-secret',
  jwtExpires: '7d',
  dbPath: path.resolve(process.cwd(), process.env.DB_PATH || './data/codepad.db'),
  judge0Url: process.env.JUDGE0_URL || 'https://ce.judge0.com',
  pistonUrl: process.env.PISTON_URL || 'https://emkc.org/api/v2/piston',
  pistonKey: process.env.PISTON_API_KEY || '',
  isDevSecret: !process.env.JWT_SECRET,
  // Judge0 CE is free, keyless and shared with the whole world: it starts
  // refusing submissions once too many are in flight. These numbers decide how
  // many we keep alive and how long a student may wait for one.
  sandbox: {
    maxInflight: Number(process.env.SANDBOX_MAX_INFLIGHT || 2),
    maxQueue: Number(process.env.SANDBOX_MAX_QUEUE || 30),
    perUserRunning: Number(process.env.SANDBOX_PER_USER_RUNNING || 1),
    maxWaitMs: Number(process.env.SANDBOX_MAX_WAIT_MS || 60000),
    retryAttempts: Number(process.env.SANDBOX_RETRY_ATTEMPTS || 2),
    retryBaseMs: Number(process.env.SANDBOX_RETRY_BASE_MS || 700),
  },
  // The only way an account can become an admin. Listing usernames here means
  // the role is decided by whoever runs the server, not by whoever registers.
  //   ADMIN_USERNAMES=membre1,membre2 npm start
  adminUsernames: (process.env.ADMIN_USERNAMES || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
};

export const roleFor = (username) =>
  config.adminUsernames.includes(String(username).toLowerCase()) ? 'admin' : 'student';

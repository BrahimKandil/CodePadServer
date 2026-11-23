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

import 'dotenv/config';
import path from 'node:path';

export const config = {
  port: Number(process.env.PORT || 3000),
  jwtSecret: process.env.JWT_SECRET || 'dev-only-insecure-secret',
  jwtExpires: '7d',
  dbPath: path.resolve(process.cwd(), process.env.DB_PATH || './data/codepad.db'),
  // The Atlas cluster created for this project. The URI is the only credential
  // in this file's reach, and it never leaves `.env`: a driver error can echo
  // the connection string, so nothing must print it.
  mongoUri: process.env.MONGODB_URI || '',
  dbName: process.env.MONGODB_DB || 'codepad',
  judge0Url: process.env.JUDGE0_URL || 'https://ce.judge0.com',
  wandboxUrl: process.env.WANDBOX_URL || 'https://wandbox.org/api',
  godboltUrl: process.env.GODBOLT_URL || 'https://godbolt.org',
  pistonUrl: process.env.PISTON_URL || 'https://emkc.org/api/v2/piston',
  pistonKey: process.env.PISTON_API_KEY || '',
  // Keyless execution roundtable order and circuit-breaker timings.
  // Failing providers cool down briefly so students fail over immediately.
  exec: {
    providers: (process.env.EXEC_PROVIDERS || 'wandbox,godbolt,judge0')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
    providerTimeoutMs: Number(process.env.EXEC_PROVIDER_TIMEOUT_MS || 15000),
    cooldownMs: Number(process.env.EXEC_COOLDOWN_MS || 120000),
  },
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
  // Ephemeral per-student libraries. The sandbox takes one source string and has
  // no network, so a "package" here is really text we paste into that string,
  // which makes the budget a character budget, and 2 h of no Run is the lease.
  libs: {
    idleTtlMinutes: Number(process.env.LIBS_IDLE_TTL_MINUTES || 120),
    maxPerUser: Number(process.env.LIBS_MAX_PER_USER || 5),
    // Characters a library costs inside the submitted bundle: the source is
    // deflated and base64'd by libInject, so this is measured on the packed text
    // and not on the raw file. The ceiling exists because exec.js cannot submit
    // more than 300 000 characters in total, together with the project itself.
    maxCostPerPackage: Number(process.env.LIBS_MAX_COST_PER_PACKAGE || 120_000),
    maxCostPerUser: Number(process.env.LIBS_MAX_COST_PER_USER || 150_000),
    maxDeps: Number(process.env.LIBS_MAX_DEPS || 8),
    maxInstallsPerHour: Number(process.env.LIBS_MAX_INSTALLS_PER_HOUR || 10),
    fetchTimeoutMs: Number(process.env.LIBS_FETCH_TIMEOUT_MS || 20000),
    // Only these hosts are ever dialed, and only by the server: the phone has no
    // Python to run pip with, and the sandbox cannot download anything itself.
    hosts: ['pypi.org', 'files.pythonhosted.org', 'registry.npmjs.org'],
  },
  // The Git tab borrows a student's own GitHub token for one request and forgets
  // it. These numbers bound what a single push or import may carry, because the
  // GitHub tree API refuses a request it has to cut short and a refused push is
  // something the student has to shrink on their side, not after.
  git: {
    // The only host the git client may ever dial. A repository name is validated
    // before it reaches a URL, so no token can be steered elsewhere.
    host: 'api.github.com',
    fetchTimeoutMs: Number(process.env.GIT_FETCH_TIMEOUT_MS || 20000),
    maxRepos: Number(process.env.GIT_MAX_REPOS || 100),
    // A push is one commit, so the whole tree has to fit in one request.
    maxPushFiles: Number(process.env.GIT_MAX_PUSH_FILES || 150),
    maxPushChars: Number(process.env.GIT_MAX_PUSH_CHARS || 1_500_000),
    // An import costs one request per file, so it is capped harder than a push.
    maxImportFiles: Number(process.env.GIT_MAX_IMPORT_FILES || 60),
    maxImportChars: Number(process.env.GIT_MAX_IMPORT_CHARS || 400_000),
    maxFileChars: Number(process.env.GIT_MAX_FILE_CHARS || 100_000),
  },
  // The floating assistant. One key, one account (the school's), and it stays in
  // `.env`: the app asks the backend, the backend asks Google. The hourly budget
  // exists because a student who leaves a question running in a loop would
  // otherwise spend the key on their own file.
  //
  // The two defaults below were **measured on this machine, 2026-12-12**, through
  // this very route: `gemini-flash-lite-latest` answered a real two-line python
  // question in 0.8-0.9 s, while the thinking alias `gemini-flash-latest` took
  // 37 s for a hint and 61 s for an explain. A learner who waits a minute for a
  // hint will close the tab, so the fast alias is the default and the window is
  // wide enough for a slower one to be chosen in `.env`.
  ai: {
    host: 'generativelanguage.googleapis.com',
    key: process.env.GEMINI_API_KEY || '',
    model: process.env.GEMINI_MODEL || 'gemini-flash-lite-latest',
    fetchTimeoutMs: Number(process.env.AI_FETCH_TIMEOUT_MS || 60000),
    perHour: Number(process.env.AI_MAX_PER_HOUR || 15),
    maxQuestionChars: Number(process.env.AI_MAX_QUESTION_CHARS || 4000),
    maxCodeChars: Number(process.env.AI_MAX_CODE_CHARS || 30000),
    maxPromptChars: Number(process.env.AI_MAX_PROMPT_CHARS || 40000),
    maxAnswerChars: Number(process.env.AI_MAX_ANSWER_CHARS || 12000),
    maxOutputTokens: Number(process.env.AI_MAX_OUTPUT_TOKENS || 1024),
    temperature: Number(process.env.AI_TEMPERATURE || 0.2),
    // The QCM generator reads a whole lesson instead of a question, so its input
    // budget is the size of a page, and its output is JSON that must not be cut
    // off inside an option. The ceiling on questions is the docs route's own.
    maxRagChars: Number(process.env.AI_MAX_RAG_CHARS || 24000),
    maxQuizQuestions: Number(process.env.AI_MAX_QUIZ_QUESTIONS || 10),
    quizMaxOutputTokens: Number(process.env.AI_QUIZ_MAX_OUTPUT_TOKENS || 4096),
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

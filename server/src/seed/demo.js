import { pathToFileURL } from 'node:url';
import bcrypt from 'bcryptjs';
import { col, connect, close, nextId, nowStamp } from '../db.js';

/// Demo content for the Forum tab: an empty forum is undemonstrable, and typing
/// eight threads by hand before a presentation is not a use of that time.
/// Idempotent per (author username, thread title, reply body), so running it
/// twice — or on a database a teammate already filled — adds nothing.
/// Deliberately not run at boot: a graded database should not gain fake posts
/// on its own. `npm run seed:demo`.

export const DEMO_PASSWORD = 'Demo1234!';

const DEMO_USERS = [
  { username: 'sami', email: 'sami@codepad.dev' },
  { username: 'nour', email: 'nour@codepad.dev' },
  { username: 'yasmine', email: 'yasmine@codepad.dev' },
  { username: 'karim', email: 'karim@codepad.dev' },
];

const DEMO_THREADS = [
  {
    author: 'sami',
    title: 'Python: why does "import main2" fail when the file is right there?',
    tags: 'python,imports',
    body: 'I have main.py and main2.py in the same project folder and the import is red underlined. ' +
      'On my laptop it works. Is CodePad broken or am I doing something wrong?',
    replies: [
      { author: 'nour', body: 'Not broken. The sandbox only receives one file, so CodePad bundles the ' +
        'siblings of your project into that one source before running. main2.py has to be in the same ' +
        'project, not just on your disk.' },
      { author: 'sami', body: 'It was in another project. Moved it and the run works, thanks.' },
      { author: 'yasmine', body: 'The Problems strip tells you this before you press Run, by the way: ' +
        'it lists the name and suggests the import from the sibling file.' },
    ],
    upvotes: ['nour', 'yasmine', 'karim'],
  },
  {
    author: 'karim',
    title: 'Java: error: class Main must be declared public',
    tags: 'java',
    body: 'I named my class Student and the compiler is happy, but the run fails with a message about Main. ' +
      'Why can I not choose the class name?',
    replies: [
      { author: 'yasmine', body: 'The sandbox compiles the bundled source as Main.java, and Java requires ' +
        'the public top level class to match the file name. Keep one public class called Main and put your ' +
        'other classes in their own files of the project.' },
      { author: 'karim', body: 'So Main calls Student, Student is a second file. Runs now.' },
    ],
    upvotes: ['sami', 'nour'],
  },
  {
    author: 'nour',
    title: '!install tabulate is fine, !install numpy is refused — what is the rule?',
    tags: 'libraries,python',
    body: 'Installed tabulate in one second and my table printed. Then numpy gives me a refusal about ' +
      'platform wheels. What makes the difference?',
    replies: [
      { author: 'sami', body: 'Only source text can travel to the sandbox. tabulate is pure Python, so the ' +
        'server can keep its .py files and paste them in front of your program. numpy is mostly compiled ' +
        'binary code with a different wheel per OS, and there is nothing to paste.' },
      { author: 'nour', body: 'That also explains requests being refused: too many characters, and it pulls ' +
        'compiled dependencies. ms and pluralize from npm install fine.' },
      { author: 'karim', body: 'Remember the panel says when it expires. Mine went after two hours without ' +
        'a run, and one Run brings it back for two more hours.' },
    ],
    upvotes: ['sami', 'yasmine', 'karim'],
  },
  {
    author: 'yasmine',
    title: 'C: scanf reads garbage until I added &',
    tags: 'c',
    body: 'int x; scanf("%d", x); gave me a random number, and with &x it is correct. I do not get what & ' +
      'does here.',
    replies: [
      { author: 'nour', body: 'Arguments are copied in C. scanf has to write into your variable, so it needs ' +
        'the address, which & gives. printf only reads the value, so no &.' },
      { author: 'yasmine', body: 'Same reason a function cannot change my variable unless I pass a pointer. ' +
        'Thanks, it clicked.' },
    ],
    upvotes: ['sami', 'karim'],
  },
  {
    author: 'sami',
    title: 'HTML on the phone shows the source instead of the page',
    tags: 'html,android',
    body: 'On the web build I get the rendered page. On the APK I only see the text of my file. Is the ' +
      'preview missing?',
    replies: [
      { author: 'karim', body: 'It uses a real WebView now, so a rebuilt APK renders the page. If you still ' +
        'see the source you are running the older APK — the fallback prints the source on purpose when no ' +
        'WebView is available.' },
      { author: 'sami', body: 'Reinstalled and it renders. My local css file is applied too.' },
    ],
    upvotes: ['nour'],
  },
  {
    author: 'karim',
    title: 'Run answered 504 after a minute — did my code run?',
    tags: 'sandbox',
    body: 'Half the class pressed Run at the same time and I got a timeout. Nothing in the history for that ' +
      'attempt, so did it run and lose the answer?',
    replies: [
      { author: 'yasmine', body: 'No. The server queues runs, and if your turn does not come within the wait ' +
        'limit it answers 504 without having sent anything to the sandbox. That is why nothing was recorded: ' +
        'nothing executed. Press Run again.' },
      { author: 'nour', body: 'GET /api/exec/queue shows what is in flight and how many are waiting, if you ' +
        'want to see it while it is congested.' },
    ],
    upvotes: ['sami', 'yasmine'],
  },
  {
    author: 'nour',
    title: 'Quiz score stays after I log out on another machine',
    tags: 'docs,quiz',
    body: 'I expected to redo every quiz at home. Instead my best score was already there. Where is that kept?',
    replies: [
      { author: 'sami', body: 'On the server, in the account. The docs list shows your best percentage per ' +
        'page, so a retake only replaces it if you do better.' },
    ],
    upvotes: ['karim'],
  },
  {
    author: 'yasmine',
    title: 'C++: redefinition of struct when my header is included twice',
    tags: 'cpp,imports',
    body: 'Two files include the same header and the bundle fails with a redefinition error. Removing one ' +
      'include fixes it, which should not be the case.',
    replies: [
      { author: 'nour', body: 'Because everything ends in one translation unit here, the header text appears ' +
        'twice. Put include guards around the declarations and both includes are harmless.' },
      { author: 'yasmine', body: 'Added the guards and the run is clean. Cheaper than restructuring the files.' },
    ],
    upvotes: ['sami', 'karim', 'nour'],
  },
];

export async function seedDemo() {
  const users = col('users');
  const threads = col('threads');
  const replies = col('replies');
  const votes = col('votes');
  const made = { users: 0, threads: 0, replies: 0 };

  // Each of the four idempotency checks the old prepared statements did per row
  // is now one read for the whole batch: nothing is looked up inside a loop.
  // Sequential ids are not needed either, so the `nextId` calls of a batch run
  // concurrently — the counter's $inc keeps them distinct.

  const knownUsers = await users
    .find({ username: { $in: DEMO_USERS.map((u) => u.username) } }).toArray();
  const userIds = new Map(knownUsers.map((u) => [u.username, u._id]));
  const newUsers = DEMO_USERS.filter((u) => !userIds.has(u.username));
  if (newUsers.length) {
    const seqs = await Promise.all(newUsers.map(() => nextId('users')));
    const docs = newUsers.map((u, i) => ({
      _id: seqs[i],
      username: u.username,
      email: u.email,
      password_hash: bcrypt.hashSync(DEMO_PASSWORD, 10),
      role: 'student',
      created_at: nowStamp(),
    }));
    await users.insertMany(docs);
    for (const d of docs) userIds.set(d.username, d._id);
    made.users = docs.length;
  }

  const knownThreads = await threads
    .find({ title: { $in: DEMO_THREADS.map((t) => t.title) } }).toArray();
  const threadIds = new Map(knownThreads.map((t) => [t.title, t._id]));
  const newThreads = DEMO_THREADS.filter((t) => !threadIds.has(t.title));
  if (newThreads.length) {
    const seqs = await Promise.all(newThreads.map(() => nextId('threads')));
    const docs = newThreads.map((t, i) => ({
      _id: seqs[i],
      author_id: userIds.get(t.author),
      title: t.title,
      body: t.body,
      tags: t.tags,
      created_at: nowStamp(),
    }));
    await threads.insertMany(docs);
    for (const d of docs) threadIds.set(d.title, d._id);
    made.threads = docs.length;
  }

  // Every title now resolves, existing threads included, so their replies and
  // votes are still checked on a second run.
  const allThreadIds = DEMO_THREADS.map((t) => threadIds.get(t.title));

  const wantedReplies = [];
  for (const t of DEMO_THREADS) {
    const id = threadIds.get(t.title);
    for (const r of t.replies) {
      wantedReplies.push({ thread_id: id, author_id: userIds.get(r.author), body: r.body });
    }
  }
  // The old key was (thread_id, body), so two batched $in reads and a local
  // pair test replace one SELECT per reply.
  const knownReplies = await replies.find({
    thread_id: { $in: allThreadIds },
    body: { $in: wantedReplies.map((r) => r.body) },
  }).toArray();
  const seen = new Set(knownReplies.map((r) => `${r.thread_id}\u0000${r.body}`));
  const freshReplies = wantedReplies.filter((r) => !seen.has(`${r.thread_id}\u0000${r.body}`));
  if (freshReplies.length) {
    const seqs = await Promise.all(freshReplies.map(() => nextId('replies')));
    await replies.insertMany(freshReplies.map((r, i) => ({
      _id: seqs[i], ...r, created_at: nowStamp(),
    })));
    made.replies = freshReplies.length;
  }

  const wantedVotes = [];
  for (const t of DEMO_THREADS) {
    const id = threadIds.get(t.title);
    for (const v of t.upvotes) wantedVotes.push({ user_id: userIds.get(v), thread_id: id });
  }
  const knownVotes = await votes.find({
    user_id: { $in: [...new Set(wantedVotes.map((v) => v.user_id))] },
    thread_id: { $in: allThreadIds },
  }).toArray();
  const voteKey = (v) => `${v.user_id}\u0000${v.thread_id}`;
  const seenVotes = new Set(knownVotes.map(voteKey));
  const freshVotes = wantedVotes.filter((v) => !seenVotes.has(voteKey(v)));
  // `ON CONFLICT (user_id, thread_id) DO UPDATE SET value = 1`: a demo account
  // that has since downvoted one of these threads is pulled back up, by the ids
  // the read above already returned.
  const downvoted = knownVotes.filter((v) => v.value !== 1).map((v) => v._id);
  if (freshVotes.length) {
    const seqs = await Promise.all(freshVotes.map(() => nextId('votes')));
    await votes.insertMany(freshVotes.map((v, i) => ({ _id: seqs[i], ...v, value: 1 })));
  }
  if (downvoted.length) {
    await votes.updateMany({ _id: { $in: downvoted } }, { $set: { value: 1 } });
  }

  return made;
}

/// `npm run seed:demo`. Not run at boot: a graded database must not gain fake
/// posts on its own.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const main = async () => {
    try {
      await connect();
      const made = await seedDemo();
      console.log(`demo seed: +${made.users} accounts, +${made.threads} threads, +${made.replies} replies ` +
        `(accounts sami/nour/yasmine/karim, password ${DEMO_PASSWORD})`);
    } finally {
      await close();
    }
  };
  main().catch((err) => {
    console.error(`demo seed failed: ${err.message}`);
    process.exitCode = 1;
  });
}

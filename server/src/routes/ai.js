import { Router } from 'express';
import { config } from '../config.js';
import { col, nextId, nowStamp } from '../db.js';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import { AiError, KINDS, gemini } from '../services/gemini.js';

const router = Router();

/// A logged refusal costs the same as a answered one, and an answer that never
/// left the building costs nothing: the budget protects Google's key, so it is
/// spent on requests that actually reached it.
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const calls = () => col('ai_calls');

function call(fn) {
  return async (req, res) => {
    try {
      const body = await fn(req, res);
      if (!res.headersSent) res.status(body?.status || 200).json(body?.data ?? body);
    } catch (err) {
      if (err instanceof AiError) return res.status(err.status).json({ error: err.message });
      console.error(err);
      res.status(500).json({ error: 'the assistant could not answer' });
    }
  };
}

/// Rows older than a day are useless to an hourly budget, and this collection is
/// the only thing standing between a student and a spent key, so it is pruned on
/// the way in rather than by a job nobody starts on a laptop.
async function prune() {
  await calls().deleteMany({ created_at: { $lt: nowStamp(new Date(Date.now() - DAY)) } });
}

async function usedRecently(userId) {
  return calls().countDocuments({
    user_id: userId,
    created_at: { $gte: nowStamp(new Date(Date.now() - HOUR)) },
  });
}

/// Both paid routes are the same transaction: read the hour, dial Google, write
/// one row saying whether the turn was spent. Only the prompt and the fields kept
/// differ, so the meter is written once and cannot drift between the two.
async function metered(req, run, { kind, row }) {
  const used = await usedRecently(req.user.sub);
  if (used >= config.ai.perHour) {
    throw new AiError(`the assistant is limited to ${config.ai.perHour} questions an hour - try again later`, 429);
  }

  let out;
  try {
    out = await run();
  } catch (err) {
    // A request that never left this process must not cost the caller their turn:
    // too long, wrong shape, or no key on the server at all.
    if (err instanceof AiError && [400, 413, 503].includes(err.status)) throw err;
    await calls().insertOne({
      _id: await nextId('ai_calls'),
      user_id: req.user.sub,
      kind: kind(null),
      ok: false,
      created_at: nowStamp(),
    });
    throw err;
  }

  await calls().insertOne({
    _id: await nextId('ai_calls'),
    user_id: req.user.sub,
    kind: kind(out),
    ok: true,
    // What was asked is not logged: the file is already on Atlas, and the question
    // belongs to the student. Only its size is kept, which is all the quota needs.
    ...row(out),
    model: out.model,
    created_at: nowStamp(),
  });
  await prune();

  const spent = await usedRecently(req.user.sub);
  return {
    ...out,
    per_hour: config.ai.perHour,
    left: Math.max(0, config.ai.perHour - spent),
  };
}

/// The floating button asks this before it lets anyone type: a server with no key
/// says so once, in one place, instead of failing on the first question.
router.get('/status', requireAuth, call(async (req) => {
  await prune();
  const used = await usedRecently(req.user.sub);
  return {
    enabled: gemini.enabled(),
    model: config.ai.model,
    kinds: Object.keys(KINDS),
    per_hour: config.ai.perHour,
    used,
    left: Math.max(0, config.ai.perHour - used),
    characters: { question: config.ai.maxQuestionChars, code: config.ai.maxCodeChars },
    // The teacher's page sizes its own file box from these, so the number a
    // refusal quotes is the number the form was built with.
    quiz: { max_chars: config.ai.maxRagChars, max_questions: config.ai.maxQuizQuestions },
  };
}));

/// Which name belongs in `GEMINI_MODEL` is otherwise a guess, and a wrong guess is
/// a 502 the student cannot fix.
router.get('/models', requireAuth, call(() => gemini.listModels()));

router.post('/answer', requireAuth, call(async (req) => {
  const sent = {
    question: req.body?.question,
    code: req.body?.code,
    language: req.body?.language,
    filename: req.body?.filename,
    kind: req.body?.kind,
  };
  if (sent.code !== undefined && typeof sent.code !== 'string') {
    throw new AiError('code must be text', 400);
  }
  if (sent.question !== undefined && typeof sent.question !== 'string') {
    throw new AiError('question must be text', 400);
  }

  return metered(req, () => gemini.answer(sent), {
    kind: (out) => out?.kind ?? String(sent.kind || 'question'),
    row: (out) => ({
      question_chars: out.question_chars,
      code_chars: out.code_chars,
      answer_chars: out.answer.length,
    }),
  });
}));

/// The teacher's QCM generator. Admin-only: it reads a whole lesson, and the key
/// it spends belongs to the school, so a student with a textbook and a loop could
/// empty it. The questions come back as data for the page to show - saving them
/// is a separate call to `/api/docs`, so nothing reaches a student unread.
router.post('/qcm', requireAuth, requireAdmin, call(async (req) => {
  const sent = {
    text: req.body?.text,
    title: req.body?.title,
    language: req.body?.language,
    count: req.body?.count,
  };
  if (sent.text !== undefined && typeof sent.text !== 'string') {
    throw new AiError('text must be a string', 400);
  }
  return metered(req, () => gemini.generateQuiz(sent), {
    kind: () => 'qcm',
    row: (out) => ({
      source_chars: out.source_chars,
      questions: out.quizzes.length,
      dropped: out.dropped,
    }),
  });
}));

export default router;

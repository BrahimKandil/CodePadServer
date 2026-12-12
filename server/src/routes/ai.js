import { Router } from 'express';
import { config } from '../config.js';
import { col, nextId, nowStamp } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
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
  };
}));

/// Which name belongs in `GEMINI_MODEL` is otherwise a guess, and a wrong guess is
/// a 502 the student cannot fix.
router.get('/models', requireAuth, call(() => gemini.listModels()));

router.post('/answer', requireAuth, call(async (req) => {
  const used = await usedRecently(req.user.sub);
  if (used >= config.ai.perHour) {
    throw new AiError(`the assistant is limited to ${config.ai.perHour} questions an hour - try again later`, 429);
  }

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

  let out;
  try {
    out = await gemini.answer(sent);
  } catch (err) {
    // A question that never left this process must not cost the student their
    // turn: too long, wrong shape, or no key on the server at all.
    const local = err instanceof AiError && [400, 413, 503].includes(err.status);
    if (local) throw err;
    await calls().insertOne({
      _id: await nextId('ai_calls'),
      user_id: req.user.sub,
      kind: String(sent.kind || 'question'),
      ok: false,
      created_at: nowStamp(),
    });
    throw err;
  }

  await calls().insertOne({
    _id: await nextId('ai_calls'),
    user_id: req.user.sub,
    kind: out.kind,
    ok: true,
    // What was asked is not logged: the file is already on Atlas, and the question
    // belongs to the student. Only its size is kept, which is all the quota needs.
    question_chars: out.question_chars,
    code_chars: out.code_chars,
    answer_chars: out.answer.length,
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
}));

export default router;

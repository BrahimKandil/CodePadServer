import test from 'node:test';
import assert from 'node:assert/strict';
import { AiError, KINDS, createGemini } from '../src/services/gemini.js';

const KEY = 'AIzaSyDEADBEEFDEADBEEFDEADBEEFDEADBEEF';

/// A scripted Google AI Studio endpoint: it records what was asked and answers from
/// a queue, so the parse paths can be tested one at a time. Nothing in this file
/// reaches the network, and no real key is ever needed.
function fakeGemini({ replies = [], status = 200 } = {}) {
  const calls = [];
  // One object is as good an answer as a queue of them.
  const queue = Array.isArray(replies) ? replies : [replies];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : undefined });
    const reply = queue.length > 1 ? queue.shift() : queue[0];
    if (reply instanceof Response) return reply;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => reply ?? { candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] },
      text: async () => JSON.stringify(reply ?? {}),
    };
  };
  return { calls, fetchImpl };
}

const client = (over = {}) => createGemini({ key: KEY, ...over });
const LAX = { fetchTimeoutMs: 5000, maxQuestionChars: 100, maxCodeChars: 300, maxPromptChars: 350, maxAnswerChars: 50, maxOutputTokens: 64, temperature: 0.2, host: 'generativelanguage.googleapis.com' };

test('the assistant proxy keeps the key to itself', async (t) => {
  await t.test('a server with no key says so, and dials nothing', async () => {
    const gh = fakeGemini();
    const noKey = createGemini({ key: '', fetchImpl: gh.fetchImpl, limits: LAX });
    assert.equal(noKey.enabled(), false);
    await assert.rejects(noKey.answer({ question: 'why?' }),
      (err) => err instanceof AiError && err.status === 503 && /GEMINI_API_KEY/.test(err.message));
    assert.deepEqual(gh.calls, [], 'the answer is local, so no request was paid for');
  });

  await t.test('the key travels in a header, never in the URL', async () => {
    const gh = fakeGemini();
    const out = await client({ fetchImpl: gh.fetchImpl, limits: LAX }).answer({ question: 'what does this do?' });
    assert.equal(out.answer, 'ok');
    assert.equal(gh.calls.length, 1);
    const { url, headers } = gh.calls[0];
    assert.equal(new URL(url).hostname, 'generativelanguage.googleapis.com');
    assert.equal(gh.calls[0].method, 'POST');
    assert.ok(!url.includes(KEY), 'a key in a URL is a key in every access log');
    assert.ok(!JSON.stringify(gh.calls[0].body).includes(KEY));
    assert.equal(headers['x-goog-api-key'], KEY);
    assert.ok(!('authorization' in headers), 'this is not the CodePad bearer');
  });

  await t.test('only the two documented paths are ever built', async () => {
    const gh = fakeGemini({ replies: { models: [{ name: 'models/gemini-3-flash' }, { name: 'models/text-embedding-004' }] } });
    const list = await client({
      fetchImpl: gh.fetchImpl, limits: LAX, model: 'gemini-flash-lite-latest',
    }).listModels();
    assert.equal(new URL(gh.calls[0].url).pathname, '/v1beta/models');
    assert.deepEqual(list.items, [{ name: 'gemini-3-flash', label: 'gemini-3-flash' }],
      'an embedding model is not something the editor can ask');
    // The name the caller configured, not a default baked into the assertion: which
    // alias answers is a `.env` decision, and a test that repeats it would fail for
    // the wrong reason the day the model changes.
    assert.equal(list.current, 'gemini-flash-lite-latest');
  });

  await t.test('a model name from the environment cannot become a path', async () => {
    const gh = fakeGemini();
    const bad = client({ fetchImpl: gh.fetchImpl, limits: LAX, model: 'x/../../secrets' });
    await assert.rejects(bad.answer({ question: 'hello there' }),
      (err) => err.status === 500 && /not a model name/.test(err.message));
    assert.deepEqual(gh.calls, []);
  });

  await t.test('a redirect is refused instead of followed with a key in hand', async () => {
    const gh = fakeGemini({ status: 302 });
    gh.fetchImpl = async () => ({ ok: false, status: 302, json: async () => ({}), text: async () => '' });
    await assert.rejects(client({ fetchImpl: gh.fetchImpl, limits: LAX }).answer({ question: 'why?' }),
      (err) => err.status === 502 && /not forwarded/.test(err.message));
  });

  await t.test('statuses a student or an admin has to act on keep their meaning', async () => {
    const cases = [
      [429, 429, /rate limited/],
      [400, 502, /key on this server was refused/],
      [404, 502, /no model of that name/],
      [500, 502, /the assistant answered 500/],
    ];
    for (const [status, want, message] of cases) {
      const gh = fakeGemini({ status });
      await assert.rejects(client({ fetchImpl: gh.fetchImpl, limits: LAX }).answer({ question: 'why?' }),
        (err) => err.status === want && message.test(err.message), `google ${status}`);
    }
  });

  await t.test('a transport failure names the timeout, not the endpoint', async () => {
    const gh = fakeGemini();
    gh.fetchImpl = async () => {
      const err = new Error('The operation was aborted due to timeout');
      err.name = 'TimeoutError';
      throw err;
    };
    await assert.rejects(client({ fetchImpl: gh.fetchImpl, limits: { ...LAX, fetchTimeoutMs: 5000 } })
      .answer({ question: 'why?' }), (err) => err.status === 504 && /did not answer in 5 s/.test(err.message));
  });
});

test('the assistant prompt is built from what the editor holds', async (t) => {
  await t.test('the file, the question and the rules of the sandbox travel together', async () => {
    const gh = fakeGemini();
    await client({ fetchImpl: gh.fetchImpl, limits: LAX }).answer({
      question: 'why is my loop endless?',
      code: 'while True:\n    print(1)',
      language: 'python',
      filename: 'main.py',
      kind: 'fix',
    });
    const body = gh.calls[0].body;
    const text = body.contents[0].parts[0].text;
    assert.match(text, /\/\/ main\.py \(python\)/, 'the model knows which file it is reading');
    assert.match(text, /```[\s\S]*while True[\s\S]*```/, 'the code arrives fenced');
    assert.match(text, /why is my loop endless\?/);
    assert.equal(body.contents[0].role, 'user');
    const system = body.systemInstruction.parts[0].text;
    assert.match(system, /OpenJDK 8/, 'the answer cannot tell a student to use `var`');
    assert.match(system, /no network and no package manager/, 'nor to pip install something the sandbox cannot fetch');
    assert.match(system, /input\(\), Scanner\.nextLine\(\), scanf/);
    assert.equal(body.generationConfig.maxOutputTokens, 64);
    assert.ok(body.generationConfig.temperature <= 0.4, 'a tutor that invents is worse than a slow one');
  });

  await t.test('each intent asks for a different amount of help', async () => {
    assert.deepEqual(Object.keys(KINDS), ['explain', 'fix', 'hint', 'question']);
    assert.match(KINDS.hint, /next step only/i);
    assert.match(KINDS.hint, /[Dd]o not write the solution/);
    const gh = fakeGemini();
    await client({ fetchImpl: gh.fetchImpl, limits: LAX }).answer({ question: 'where do I start?', kind: 'nonsense' });
    // An unknown intent falls back to the plain question rather than to `hint`,
    // because guessing the student's intent is how an answer stops matching it.
    assert.match(gh.calls[0].body.contents[0].parts[0].text, /where do I start\?/);
  });

  await t.test('oversized input is refused locally, with the number that has to shrink', async () => {
    const gh = fakeGemini();
    const c = client({ fetchImpl: gh.fetchImpl, limits: LAX });
    await assert.rejects(c.answer({ question: 'x'.repeat(120) }),
      (err) => err.status === 413 && /max 100/.test(err.message));
    await assert.rejects(c.answer({ question: 'why?', code: 'y'.repeat(400) }),
      (err) => err.status === 413 && /file is too big/.test(err.message));
    await assert.rejects(c.answer({ question: 'a'.repeat(90), code: 'b'.repeat(280) }),
      (err) => err.status === 413 && /too much text/.test(err.message));
    await assert.rejects(c.answer({ question: 'h' }), (err) => err.status === 400);
    assert.deepEqual(gh.calls, [], 'nothing of this reached Google');
  });

  await t.test('an answer is the parts joined, and a cut-off one says so', async () => {
    const gh = fakeGemini({ replies: { candidates: [{ content: { parts: [{ text: 'Line one.\n' }, { text: 'Line two.' }] }, finishReason: 'MAX_TOKENS' }] } });
    const out = await client({ fetchImpl: gh.fetchImpl, limits: LAX }).answer({ question: 'why?' });
    assert.equal(out.answer, 'Line one.\nLine two.');
    assert.equal(out.truncated, true, 'half an answer pasted into a buffer is a bug report later');
    assert.equal(out.kind, 'question');
    assert.deepEqual([out.question_chars, out.code_chars], [4, 0]);
  });

  await t.test('an answer longer than the budget is trimmed and flagged, not dropped', async () => {
    const long = 'z'.repeat(80);
    const gh = fakeGemini({ replies: { candidates: [{ content: { parts: [{ text: long }] }, finishReason: 'STOP' }] } });
    const out = await client({ fetchImpl: gh.fetchImpl, limits: LAX }).answer({ question: 'why?' });
    assert.equal(out.answer.length, 50);
    assert.equal(out.truncated, true);
  });

  await t.test('a refusal is reported as a refusal', async () => {
    const blocked = fakeGemini({ replies: { promptFeedback: { blockReason: 'PROHIBITED_CONTENT' }, candidates: [] } });
    await assert.rejects(client({ fetchImpl: blocked.fetchImpl, limits: LAX }).answer({ question: 'why?' }),
      (err) => err.status === 422 && /prohibited_content/.test(err.message));

    const empty = fakeGemini({ replies: { candidates: [{ content: { parts: [] }, finishReason: 'SAFETY' }] } });
    await assert.rejects(client({ fetchImpl: empty.fetchImpl, limits: LAX }).answer({ question: 'why?' }),
      (err) => err.status === 502 && /answered with nothing \(safety\)/.test(err.message));

    const none = fakeGemini({ replies: { candidates: [] } });
    await assert.rejects(client({ fetchImpl: none.fetchImpl, limits: LAX }).answer({ question: 'why?' }),
      (err) => err.status === 502 && /answered with nothing \(no text\)/.test(err.message));
  });

  await t.test('unreadable JSON is an error rather than an empty answer', async () => {
    const gh = fakeGemini();
    gh.fetchImpl = async () => ({
      ok: true, status: 200, text: async () => 'not json',
      json: async () => { throw new Error('Unexpected token'); },
    });
    await assert.rejects(client({ fetchImpl: gh.fetchImpl, limits: LAX }).answer({ question: 'why?' }),
      (err) => err.status === 502 && /unreadable/.test(err.message));
  });
});

/// A quiz is the one answer this server has to *parse* instead of read, so what is
/// worth proving is the contract: what the model is asked for, and exactly which
/// items survive the trip into `docs.quizzes` (which refuses what `readQuiz` lets
/// through, so a refused item here is a silently shorter quiz on the student side).
const LESSON = 'Python lists are ordered and changeable. nums.append(5) adds at the end. '
  + 'sorted(nums) returns a new list and leaves nums alone.';
const ONE = [{ question: 'Which one leaves the original alone?',
  options: ['nums.sort()', 'sorted(nums)', 'nums.append(5)'], answer_index: 1 }];

test('the QCM generator answers in JSON the documentation route can store', async (t) => {
  const QUIZ = { ...LAX, maxRagChars: 600, maxPromptChars: 1200, maxQuizQuestions: 4, quizMaxOutputTokens: 512 };
  const withReply = (text) => {
    const gh = fakeGemini({ replies: { candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] } });
    return { gh, c: client({ fetchImpl: gh.fetchImpl, limits: QUIZ }) };
  };

  await t.test('a server with no key says so, and dials nothing', async () => {
    const gh = fakeGemini();
    const noKey = createGemini({ key: '', fetchImpl: gh.fetchImpl, limits: QUIZ });
    await assert.rejects(noKey.generateQuiz({ text: LESSON }),
      (err) => err instanceof AiError && err.status === 503 && /GEMINI_API_KEY/.test(err.message));
    assert.deepEqual(gh.calls, [], 'the refusal is local, so the hour is untouched');
  });

  await t.test('the material, the count and the topic all travel in the prompt', async () => {
    const { gh, c } = withReply(JSON.stringify(ONE));
    const out = await c.generateQuiz({ text: LESSON, title: 'Python lists', language: 'python', count: 3 });
    assert.equal(gh.calls.length, 1);
    assert.ok(!gh.calls[0].url.includes(KEY));
    const body = gh.calls[0].body;
    const text = body.contents[0].parts[0].text;
    assert.match(text, /Write 3 multiple-choice questions/);
    assert.match(text, /Topic: Python lists \(python\)/);
    assert.match(text, /--- MATERIAL START ---[\s\S]*sorted\(nums\)[\s\S]*--- MATERIAL END ---/);
    assert.match(body.systemInstruction.parts[0].text, /JSON array and nothing else/);
    assert.equal(body.generationConfig.maxOutputTokens, 512, 'a quiz cut inside an option is not a quiz');
    assert.deepEqual(out.quizzes, ONE);
    assert.deepEqual([out.dropped, out.asked, out.source_chars], [0, 3, LESSON.length]);
  });

  await t.test('a fenced, narrated or wrapped answer is still read', async () => {
    const cases = [
      '```json\n' + JSON.stringify(ONE) + '\n```',
      'Here are your questions:\n' + JSON.stringify(ONE) + '\nHope that helps!',
      JSON.stringify({ questions: ONE }),
    ];
    for (const [i, text] of cases.entries()) {
      const { c } = withReply(text);
      const out = await c.generateQuiz({ text: LESSON });
      assert.deepEqual(out.quizzes, ONE, `reply ${i}`);
    }
  });

  await t.test('an unusable question is dropped and counted, not saved', async () => {
    const { c } = withReply(JSON.stringify([
      ONE[0],
      { question: 'no such answer', options: ['a', 'b'], answer_index: 5 },
      { question: 'one option only', options: ['a'], answer_index: 0 },
      { question: '   ', options: ['a', 'b'], answer_index: 0 },
      { options: ['a', 'b'], answer_index: 0 },
    ]));
    const out = await c.generateQuiz({ text: LESSON });
    assert.deepEqual(out.quizzes, ONE);
    assert.equal(out.dropped, 4, 'the teacher has to see that the model came up short');
  });

  await t.test('an option longer than the docs route accepts is trimmed, not lost', async () => {
    const { c } = withReply(JSON.stringify([
      { question: 'Long?', options: ['x'.repeat(260), 'short'], answer_index: 1 },
    ]));
    const out = await c.generateQuiz({ text: LESSON });
    assert.equal(out.quizzes[0].options[0].length, 200);
  });

  await t.test('the count is clamped to what this server will pay for', async () => {
    const { gh, c } = withReply(JSON.stringify(ONE));
    const out = await c.generateQuiz({ text: LESSON, count: 99 });
    assert.equal(out.asked, 4, 'maxQuizQuestions is the ceiling, not whatever was sent');
    assert.match(gh.calls[0].body.contents[0].parts[0].text, /Write 4 multiple-choice questions/);
    assert.equal((await c.generateQuiz({ text: LESSON, count: 0 })).asked, 4, 'a zero asks for the default');
  });

  await t.test('oversized or empty material is refused before anything is dialed', async () => {
    const gh = fakeGemini();
    const c = client({ fetchImpl: gh.fetchImpl, limits: QUIZ });
    await assert.rejects(c.generateQuiz({ text: 'x'.repeat(601) }),
      (err) => err.status === 413 && /max 600/.test(err.message));
    await assert.rejects(c.generateQuiz({ text: 'a page of one line' }),
      (err) => err.status === 400 && /nothing to make questions from/.test(err.message));
    await assert.rejects(c.generateQuiz({}), (err) => err.status === 400);
    assert.deepEqual(gh.calls, [], 'nothing of this reached Google');
  });

  await t.test('no quiz at all is an error rather than a silent empty page', async () => {
    const prose = withReply('I could not write questions about that.');
    await assert.rejects(prose.c.generateQuiz({ text: LESSON }),
      (err) => err.status === 502 && /did not return a list/.test(err.message));

    const empty = withReply('[]');
    await assert.rejects(empty.c.generateQuiz({ text: LESSON }),
      (err) => err.status === 502 && /do not carry their own answer/.test(err.message));

    const blocked = fakeGemini({ replies: { promptFeedback: { blockReason: 'PROHIBITED_CONTENT' }, candidates: [] } });
    await assert.rejects(client({ fetchImpl: blocked.fetchImpl, limits: QUIZ }).generateQuiz({ text: LESSON }),
      (err) => err.status === 422 && /prohibited_content/.test(err.message));
  });

  await t.test('a quiz cut short by the token budget says so', async () => {
    const gh = fakeGemini({ replies: { candidates: [{ content: { parts: [{ text: JSON.stringify(ONE) }] }, finishReason: 'MAX_TOKENS' }] } });
    const out = await client({ fetchImpl: gh.fetchImpl, limits: QUIZ }).generateQuiz({ text: LESSON });
    assert.equal(out.truncated, true, 'generate again with fewer questions, do not store half of it');
  });
});

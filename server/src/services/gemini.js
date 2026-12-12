import { config } from '../config.js';

// The assistant is a proxy, not a feature: the Flutter app never holds a Gemini
// key, and nothing about Google's API leaks past this file. Three rules matter.
//
// 1. The key is read from `server/.env` and travels in the `x-goog-api-key`
//    header - never in a URL, because a URL is what a log line prints.
// 2. Only `generativelanguage.googleapis.com` is dialed, and only the two fixed
//    paths below. The model name comes from the environment, not from a request,
//    and is shape-checked before it is put in a path.
// 3. What the student pasted is *their code*, so the prompt is built here with a
//    budget and a refusal the app can show, rather than being forwarded raw.

export class AiError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = 'AiError';
    this.status = status;
  }
}

const MODEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/;

/// One line per intent, so the answer fits the panel it lands in. `hint` is the
/// one a teacher will point at: it asks for the next step, never for the solution.
export const KINDS = {
  explain: 'Explain what this code does, block by block, and name anything in it that will surprise a beginner.',
  fix: 'Find why this does not work or crashes. Give the smallest concrete change, then the reason. Do not rewrite the whole file.',
  hint: 'Give the next step only, as a question or a direction. Do not write the solution.',
  question: 'Answer the question about this code or about using it.',
};

/// What the model has to know about the room it is answering for. Every sentence
/// here is a limit this project really has, and an assistant that ignores them
/// sends a student chasing an error that CodePad cannot avoid.
const SYSTEM = `You are the assistant inside CodePad, a school code editor that runs programs on a Judge0 CE sandbox.
- Answer in the language the student wrote the question in (French or English), and stay under 200 words.
- No preamble, no markdown headings. Code goes in fenced blocks, and only the lines that matter.
- The sandbox has no network and no package manager: never tell a student to run pip install, npm install, apt, or to add a .jar. Only the standard library runs, plus the text libraries that student already installed with !install.
- Java is OpenJDK 8: no var, no records, no switch expressions. Python, JavaScript, C, C++ and Java are compiled and run there; html and css are rendered on the device and never run.
- A run has a 5-second limit and stdin is the only input channel: input(), Scanner.nextLine(), scanf.
- If a hint was asked for, describe the next step instead of writing the code that solves it.
- If the code looks truncated, or the question needs a file that was not given, say so instead of guessing.`;

export function createGemini(options = {}) {
  const limits = { ...config.ai, ...(options.limits || {}) };
  const send = options.fetchImpl || ((url, init) => fetch(url, init));
  const key = () => options.key ?? config.ai.key;
  const model = () => {
    const name = options.model ?? config.ai.model;
    if (!MODEL.test(String(name))) throw new AiError('the model configured on this server is not a model name', 500);
    return name;
  };

  async function api(path, body) {
    const secret = key();
    if (!secret) throw new AiError('no assistant on this server yet: GEMINI_API_KEY is not set', 503);
    let signal;
    try {
      signal = AbortSignal.timeout(limits.fetchTimeoutMs);
    } catch {
      signal = AbortSignal.abort();
    }
    let res;
    try {
      res = await send(`https://${limits.host}${path}`, {
        ...(body === undefined ? {} : { method: 'POST' }),
        headers: {
          'x-goog-api-key': secret,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal,
        redirect: 'manual',
      });
    } catch (err) {
      if (err?.name === 'TimeoutError') {
        throw new AiError(`the assistant did not answer in ${Math.round(limits.fetchTimeoutMs / 1000)} s`, 504);
      }
      throw new AiError(`cannot reach the assistant (${err?.message || 'network error'})`, 502);
    }
    if (res.status >= 300 && res.status < 400) {
      throw new AiError('the assistant endpoint redirected, and a key is not forwarded to another host', 502);
    }
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      throw new AiError('the assistant key on this server was refused', 502);
    }
    if (res.status === 404) throw new AiError('no model of that name on this key', 502);
    if (res.status === 429) throw new AiError('the assistant is rate limited - wait a minute and ask again', 429);
    if (!res.ok) {
      let detail = '';
      try {
        detail = String(await (res.text?.() ?? ''));
      } catch {
        detail = '';
      }
      const said = /"message"\s*:\s*"([^"]{1,160})/.exec(detail)?.[1];
      throw new AiError(said ? `the assistant refused: ${said}` : `the assistant answered ${res.status}`, 502);
    }
    let json;
    try {
      json = await res.json();
    } catch {
      throw new AiError('the assistant returned something unreadable', 502);
    }
    return json;
  }

  /// The model list is the honest answer to "which name goes in GEMINI_MODEL", and
  /// it is the only call that does not cost a generation.
  async function listModels() {
    const json = await api('/v1beta/models?pageSize=200');
    const items = (json.models || [])
      .map((m) => {
        const name = String(m.name || '').replace(/^models\//, '');
        return { name, label: m.displayName || name };
      })
      .filter((m) => m.name && !m.name.startsWith('text-') && !m.name.startsWith('embedding-') && !m.name.startsWith('aqa-'))
      .slice(0, 60);
    return { items, current: model() };
  }

  /// Build the prompt from what the editor holds, ask, and flatten the answer back
  /// to text. A refusal is reported as one, not turned into an empty reply: a
  /// student who gets a blank panel cannot tell whether the server is down.
  async function answer({ question, code = '', language = '', filename = '', kind = 'question' }) {
    const ask = String(question ?? '').trim();
    if (ask.length < 2) throw new AiError('write a question first', 400);
    if (ask.length > limits.maxQuestionChars) {
      throw new AiError(`the question is too long (${ask.length} characters, max ${limits.maxQuestionChars})`, 413);
    }
    const body = String(code ?? '');
    if (body.length > limits.maxCodeChars) {
      throw new AiError(
        `the file is too big to ask about (${body.length} characters, max ${limits.maxCodeChars})`, 413);
    }
    const intent = KINDS[kind] ? kind : 'question';

    const blocks = [];
    if (filename || language) blocks.push(`// ${filename || 'untitled'} (${language || 'code'})`);
    if (body) blocks.push('```\n' + body + '\n```');
    blocks.push(ask);

    const prompt = blocks.join('\n\n');
    if (prompt.length > limits.maxPromptChars) {
      throw new AiError(`this question carries too much text (${prompt.length}, max ${limits.maxPromptChars})`, 413);
    }

    const json = await api(`/v1beta/models/${model()}:generateContent`, {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      systemInstruction: { parts: [{ text: SYSTEM }] },
      generationConfig: {
        temperature: limits.temperature,
        maxOutputTokens: limits.maxOutputTokens,
      },
    });

    const blocked = json.promptFeedback?.blockReason;
    if (blocked) {
      throw new AiError(`the assistant will not answer this one (${String(blocked).toLowerCase()})`, 422);
    }
    const candidate = Array.isArray(json.candidates) ? json.candidates[0] : null;
    const text = (candidate?.content?.parts || [])
      .map((p) => (typeof p?.text === 'string' ? p.text : ''))
      .join('')
      .trim();
    if (!text) {
      const reason = String(candidate?.finishReason || 'NO_TEXT').toLowerCase().replace(/_/g, ' ');
      throw new AiError(`the assistant answered with nothing (${reason})`, 502);
    }
    return {
      answer: text.slice(0, limits.maxAnswerChars),
      // A cut-off reply says so: a half a sentence pasted into a buffer is worse
      // than a visible "it stopped here".
      truncated: candidate?.finishReason === 'MAX_TOKENS' || text.length > limits.maxAnswerChars,
      model: json.modelVersion || model(),
      question_chars: ask.length,
      code_chars: body.length,
      kind: intent,
    };
  }

  return { answer, listModels, enabled: () => !!key() };
}

export const gemini = createGemini();

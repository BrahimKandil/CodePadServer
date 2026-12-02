import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, requireRole, optionalAuth } from '../middleware/auth.js';

const router = Router();

// Original starter content (not copied from any reference site).
const SEED = [
  {
    slug: 'dart-basics', language: 'dart', title: 'Dart: variables & functions',
    body: 'Dart is statically typed. Use `var` for inference or an explicit type. ' +
      'Null safety means a `String` cannot be null unless written `String?`. ' +
      'Functions are first-class: `int add(int a, int b) => a + b;`. ' +
      '`main()` is the entry point of every Dart program.',
    quiz: [
      { q: 'Which type allows null?', options: ['String', 'String?', 'int', 'bool'], a: 1 },
      { q: 'Entry point of a Dart program?', options: ['start()', 'run()', 'main()', 'init()'], a: 2 },
    ],
  },
  {
    slug: 'python-basics', language: 'python', title: 'Python: print & loops',
    body: 'Python uses indentation for blocks. `print(x)` writes to stdout. ' +
      '`for i in range(3):` iterates 0,1,2. Lists are mutable: `xs = [1,2,3]`. ' +
      'Define functions with `def name(args):`.',
    quiz: [
      { q: 'range(3) yields?', options: ['1,2,3', '0,1,2', '0,1,2,3', '3,2,1'], a: 1 },
      { q: 'Keyword to define a function?', options: ['func', 'def', 'fn', 'lambda:'], a: 1 },
    ],
  },
  {
    slug: 'sql-select', language: 'sql', title: 'SQL: SELECT & WHERE',
    body: 'SQL queries relational tables. `SELECT name FROM users WHERE id = 1;` ' +
      'reads one row. `ORDER BY` sorts, `LIMIT` caps results. ' +
      'Use parameterised queries in code to avoid injection.',
    quiz: [
      { q: 'Clause that filters rows?', options: ['ORDER BY', 'WHERE', 'LIMIT', 'GROUP BY'], a: 1 },
      { q: 'Why parameterised queries?', options: ['Faster typing', 'Prevent SQL injection', 'Sort rows', 'Encrypt data'], a: 1 },
    ],
  },
  {
    slug: 'html-structure', language: 'html', title: 'HTML: document structure',
    body: 'An HTML page has `<!DOCTYPE html>`, `<html>`, `<head>` and `<body>`. ' +
      'The `<head>` holds metadata and the `<title>`; visible content goes in `<body>`. ' +
      'Tags nest and must be closed.',
    quiz: [
      { q: 'Where does visible content go?', options: ['<head>', '<title>', '<body>', '<meta>'], a: 2 },
      { q: 'First line of an HTML5 doc?', options: ['<html>', '<!DOCTYPE html>', '<body>', '<head>'], a: 1 },
    ],
  },
  {
    slug: 'java-class-method', language: 'java', title: 'Java: classes and methods',
    body: 'Every Java program lives in a `class`, and execution starts at ' +
      '`public static void main(String[] args)`. A method declares what it returns: ' +
      '`int add(int a, int b) { return a + b; }`. Statements end with a semicolon and ' +
      'blocks use `{ }`. In CodePad the entry file is `Main.java` and its class must be ' +
      'named `Main`, because the runner starts the class that matches the file name. ' +
      'The sandbox is Java 8: no `record`, no `var`.',
    quiz: [
      { q: 'What starts a Java program?', options: ['any method', 'main(String[] args)', 'constructor', 'static field'], a: 1 },
      { q: 'Which is valid in the CodePad sandbox?', options: ['record Point(int x,int y){}', 'var n = 3;', 'class P { int x; }', 'fn main()'], a: 2 },
    ],
  },
  {
    slug: 'cpp-cout-types', language: 'cpp', title: 'C++: streams and types',
    body: '`#include <iostream>` brings in `std::cout` and `std::cin`. Output uses `<<`: ' +
      '`std::cout << "value " << 7 << std::endl;`. Variables need a type: `int n = 3;`, ' +
      '`double ratio = 0.5;`, `std::string s = "hi";`. `main()` returns an `int`; `0` means success. ' +
      'A header you write yourself is included with quotes (`#include "utils.h"`), a system one ' +
      'with angle brackets.',
    quiz: [
      { q: 'Which operator sends text to the console in C++?', options: ['>>', '<<', '::', '->'], a: 1 },
      { q: 'What does main() returning 0 mean?', options: ['no output', 'success', 'a loop', 'undefined'], a: 1 },
    ],
  },
  {
    slug: 'c-printf-scanf', language: 'c', title: 'C: printf, scanf and the stack',
    body: 'C programs start at `int main(void)` (or `main(int argc, char **argv)`). ' +
      '`printf("sum=%d\\n", a + b);` formats with `%d` for int, `%f` for float, `%s` for text. ' +
      '`scanf("%d", &n);` reads a value and needs the address operator `&`. ' +
      'Local variables hold values on the stack, so a function cannot return a pointer to one. ' +
      'CodePad runs C in the same sandbox as C++, and a project can mix `.c` and `.h` files.',
    quiz: [
      { q: 'Why the & in scanf("%d", &n)?', options: ['it means AND', 'scanf writes through the address', 'it is optional', 'it declares n'], a: 1 },
      { q: 'Which format prints an integer?', options: ['%f', '%s', '%d', '%c'], a: 2 },
    ],
  },
  {
    slug: 'js-functions-async', language: 'javascript', title: 'JavaScript: functions and the event loop',
    body: 'Declare functions with `function name(a) { }` or an arrow `const add = (a, b) => a + b;`. ' +
      'Objects and arrays are the main data shapes, and `JSON.stringify` turns them into text. ' +
      'JavaScript runs one thread with an event loop: `setTimeout` and promises queue callbacks ' +
      'rather than blocking. `async`/`await` is the same queue written linearly. ' +
      'In CodePad a `.js` file is executed inside a minimal HTML page, so `console.log` output ' +
      'comes back to the console.',
    quiz: [
      { q: 'What does the event loop avoid?', options: ['objects', 'blocking the thread', 'functions', 'semicolons'], a: 1 },
      { q: 'Arrow version of add?', options: ['const add = (a,b) => a+b;', 'func add(a,b) => a+b', 'add := (a,b) a+b', 'lambda add'], a: 0 },
    ],
  },
  {
    slug: 'css-box-selectors', language: 'css', title: 'CSS: selectors and the box model',
    body: 'A rule is a selector plus declarations: `.title { color: #2dd4bf; }`. ' +
      '`#id` targets one element, `.class` any number, a bare name every tag of that type. ' +
      'Every box is content + padding + border + margin, and `box-sizing: border-box;` makes ' +
      'a declared width include padding and border. ' +
      'A `.css` file is not run alone in CodePad: it is applied when you run the `.html` that links it.',
    quiz: [
      { q: 'Which selector hits <p class="lead">?', options: ['#lead', '.lead', 'p#lead', 'lead'], a: 1 },
      { q: 'With border-box, a width of 100px includes?', options: ['only content', 'padding and border', 'margin', 'nothing'], a: 1 },
    ],
  },
  {
    slug: 'install-libraries', language: 'python', title: 'Libraries: what !install brings, and what it cannot',
    body: 'A CodePad program runs in a sandbox that has no network and only the ' +
      'standard library of the language itself, so `import numpy` fails on a ' +
      'machine that cannot download anything. The Libraries panel answers that for the two ' +
      'languages that ship packages: type `!install tabulate` and CodePad reads the ' +
      'package from PyPI (or npm for JavaScript), keeps its source text on your ' +
      'account alone, and pastes it inside your next Run. `import tabulate` then ' +
      'works with no other step. ' +
      'Four things follow from that design. The library is text, not an installation: ' +
      'a package built from compiled code (numpy, pandas) cannot come along, because ' +
      'the sandbox would need the binary it compiles to. It belongs to your account: ' +
      'another student typing the same import still gets ModuleNotFoundError. It is ' +
      'borrowed: it disappears 2 hours after the last Run that used it, and the panel ' +
      'shows the time left. And it is paid for in characters — every library costs part ' +
      'of the submission, so a package that is really a whole framework is refused ' +
      'before it can make your Run fail. For Java and C/C++ there is no registry: the ' +
      'panel installs the `.java` and `.h` files of your own project, which is how a ' +
      'class you wrote in one project reaches the next one. A `.jar` can never be ' +
      'installed, because it is compiled bytecode and only source text travels.',
    quiz: [
      { q: 'After !install tabulate, when does the library disappear?',
        options: ['at the next restart', '2 h after the last Run that used it', 'never', 'after 5 minutes'], a: 1 },
      { q: 'Why can numpy not be installed?',
        options: ['PyPI is down', 'it is written in Python', 'it needs compiled binaries the sandbox lacks', 'it is too popular'], a: 2 },
    ],
  },
  {
    slug: 'python-lists-dicts', language: 'python', title: 'Python: lists and dictionaries',
    body: 'A list is an ordered, changeable sequence: `nums = [3, 1, 2]`, then `nums.append(5)`, ' +
      '`nums[0]`, `nums[-1]` for the last item, and `nums[1:3]` for a slice that stops before index 3. ' +
      'A dictionary maps keys to values: `student = {"name": "Amal", "grade": 14}`, read with ' +
      '`student["name"]`, or safely with `student.get("age", 0)` which returns the default instead of raising. ' +
      'Iterating a list gives items, iterating a dictionary gives keys, so use ' +
      '`for key, value in student.items():` to get both. ' +
      'Lists and dictionaries are mutable, so passing one to a function lets that function change the ' +
      'caller copy; `sorted(nums)` returns a new list while `nums.sort()` changes it in place.',
    quiz: [
      { q: 'Which one returns a new ordered list without changing the original?',
        options: ['nums.sort()', 'sorted(nums)', 'nums.append()', 'nums.reverse()'], a: 1 },
      { q: 'How do you loop over both keys and values of a dict?',
        options: ['for k, v in d.items():', 'for d:', 'for k, v in d:', 'foreach d as k, v'], a: 0 },
    ],
  },
  {
    slug: 'java-static-and-main', language: 'java', title: 'Java: why public static void main',
    body: 'Java runs a program by calling one method with a fixed signature, so the JVM can find it ' +
      'without an object existing yet. `public` lets the JVM call it from outside the class. ' +
      '`static` means it belongs to the class itself rather than to an instance, which is why a static ' +
      'method cannot use an instance field directly. `void` means it returns nothing, and ' +
      '`String[] args` is the array of command line arguments. ' +
      'Every file that runs in CodePad must declare the class as `public class Main`, because the sandbox ' +
      'compiles the bundled source under that name. Statements end with a semicolon, and a variable must ' +
      'declare its type once: `int count = 4;`.',
    quiz: [
      { q: 'Why must main be static?',
        options: ['it is faster', 'no object exists when the JVM calls it', 'it prints nothing', 'Java requires every method to be static'], a: 1 },
      { q: 'In CodePad the Java class must be named',
        options: ['Program', 'Application', 'Main', 'any name'], a: 2 },
    ],
  },
  {
    slug: 'cpp-references-const', language: 'cpp', title: 'C++: value, reference, const reference',
    body: 'C++ lets you choose what a parameter receives. `void f(Student s)` copies the object, so the ' +
      'caller keeps its own value, and copying is wasted work for a big object. ' +
      '`void f(Student& s)` binds a reference, so the function edits the original. ' +
      '`void f(const Student& s)` also binds the original but forbids changing it, which is the usual way ' +
      'to pass a class you only want to read. `std::cout << a << b;` chains through `operator<<`, and ' +
      '`#include <iostream>` must be present in the file that uses it. ' +
      'In CodePad a `#include "myheader.h"` is resolved against the other files of your project, so a ' +
      'declaration can live in one file and the definition in another.',
    quiz: [
      { q: 'Which signature edits the caller object?',
        options: ['void f(Student s)', 'void f(Student& s)', 'void f(const Student& s)', 'void f()'], a: 1 },
      { q: 'Which header is needed for std::cout?',
        options: ['<stdio.h>', '<string>', '<iostream>', '<cmath>'], a: 2 },
    ],
  },
  {
    slug: 'c-strings-arrays', language: 'c', title: 'C: arrays do not know their length',
    body: 'In C an array is a run of values in memory and `sizeof(arr)` is bytes, not elements, so the ' +
      'length must be carried beside it: `int sum(int* a, int n)`. A string is a `char` array whose end is ' +
      'marked by the byte 0, written `\\0`; that terminating byte is why `char name[5] = "hello";` does not ' +
      'fit, and why `strlen` counts bytes until it finds it. Reading past the end of an array is not caught ' +
      'at run time: it is undefined behaviour, so the program may print garbage or crash later. ' +
      '`scanf("%d", &x)` needs the address of `x`, while `printf("%d", x)` wants the value — forgetting the ' +
      '`&` is the most common first bug in C.',
    quiz: [
      { q: 'What marks the end of a C string?',
        options: ['a length stored first', 'the byte \\0', 'a newline', 'nothing'], a: 1 },
      { q: 'Which call is correct?',
        options: ['scanf("%d", x)', 'scanf("%d", &x)', 'scanf(&x, "%d")', 'scanf("%d")'], a: 1 },
    ],
  },
  {
    slug: 'js-array-methods', language: 'javascript', title: 'JavaScript: map, filter, reduce',
    body: '`map` builds a new array by transforming every element, `filter` keeps the elements for which a ' +
      'test returns true, and `reduce` folds the array into one value. All three take a function: ' +
      '`nums.map(function (n) { return n * 2; })` is the same as `nums.map(n => n * 2)`. ' +
      'None of them changes the original array, so `const even = nums.filter(n => n % 2 === 0)` keeps `nums` ' +
      'intact. `reduce` needs an initial value to be safe on an empty array: ' +
      '`nums.reduce((total, n) => total + n, 0)`. In CodePad JavaScript runs as a plain Node script, so a ' +
      'result must be printed with `console.log`, and `require` resolves built-in modules only unless you ' +
      'install one with `!install`.',
    quiz: [
      { q: 'Which method returns one single value built from the array?',
        options: ['map', 'filter', 'reduce', 'push'], a: 2 },
      { q: 'Does filter change the original array?',
        options: ['yes, always', 'no, it returns a new array', 'only for objects', 'only in Node'], a: 1 },
    ],
  },
  {
    slug: 'sql-where-joins', language: 'sql', title: 'SQL: filtering rows and joining tables',
    body: '`SELECT` chooses the columns, `FROM` the table, and `WHERE` the rows that survive the test, so ' +
      'the order written is not the order evaluated. Comparisons use `=`, `<>`, `<`, and a range is ' +
      '`BETWEEN 10 AND 20`; text matching uses `LIKE "%ab%"` where `%` stands for anything. ' +
      'NULL is unknown rather than empty, so `WHERE grade = NULL` matches nothing and you must write ' +
      '`WHERE grade IS NULL`. A join combines rows that share a key: ' +
      '`SELECT s.name, g.score FROM students s JOIN grades g ON g.student_id = s.id;`. ' +
      '`GROUP BY` collapses rows per value and can only be filtered after aggregation with `HAVING`.',
    quiz: [
      { q: 'How do you test for a missing value?',
        options: ['WHERE x = NULL', 'WHERE x IS NULL', 'WHERE x == NULL', 'WHERE NULL x'], a: 1 },
      { q: 'Which clause filters rows after GROUP BY?',
        options: ['WHERE', 'HAVING', 'ORDER BY', 'ON'], a: 1 },
    ],
  },
];

/// Idempotent per slug instead of per table: a database created before a page
/// existed would otherwise never receive it.
function seed() {
  const findDoc = db.prepare('SELECT id FROM docs WHERE slug = ?');
  const insertDoc = db.prepare('INSERT INTO docs (slug, language, title, body) VALUES (?, ?, ?, ?)');
  const countQuiz = db.prepare('SELECT COUNT(*) c FROM quizzes WHERE doc_id = ?');
  const insertQuiz = db.prepare('INSERT INTO quizzes (doc_id, question, options, answer_index) VALUES (?, ?, ?, ?)');
  db.transaction(() => {
    for (const d of SEED) {
      let id = findDoc.get(d.slug)?.id;
      if (id === undefined) id = insertDoc.run(d.slug, d.language, d.title, d.body).lastInsertRowid;
      if (countQuiz.get(id).c === 0) {
        for (const q of d.quiz) insertQuiz.run(id, q.q, JSON.stringify(q.options), q.a);
      }
    }
  })();
}
seed();

/// Per-document quiz summary for one learner. Best is the highest percentage
/// ever reached, not the last try, so a lucky second pass cannot hide a poor
/// understanding the teacher needs to see.
function progressMap(userId) {
  const rows = db.prepare(`
    SELECT doc_id,
           COUNT(*) AS attempts,
           CAST(ROUND(MAX(score * 100.0 / total)) AS INTEGER) AS best,
           SUM(score) AS correct,
           SUM(total) AS asked
    FROM quiz_attempts WHERE user_id = ? GROUP BY doc_id`).all(userId);
  return new Map(rows.map((r) => [r.doc_id, {
    attempts: r.attempts,
    best: r.best,
    correct: r.correct,
    asked: r.asked,
  }]));
}

router.get('/', optionalAuth, (req, res) => {
  const { language, q } = req.query;
  let sql = 'SELECT id, slug, language, title FROM docs';
  const cond = []; const params = [];
  if (language) { cond.push('language = ?'); params.push(language); }
  if (q) { cond.push('(title LIKE ? OR body LIKE ?)'); params.push(`%${q}%`, `%${q}%`); }
  if (cond.length) sql += ' WHERE ' + cond.join(' AND ');
  const rows = db.prepare(sql + ' ORDER BY title').all(...params);
  const progress = req.user ? progressMap(req.user.sub) : new Map();
  res.json({
    items: rows.map((r) => ({
      slug: r.slug, language: r.language, title: r.title,
      progress: progress.get(r.id) ?? null,
    })),
  });
});

router.get('/:slug', optionalAuth, (req, res) => {
  const doc = db.prepare('SELECT * FROM docs WHERE slug = ?').get(req.params.slug);
  if (!doc) return res.status(404).json({ error: 'doc not found' });
  const quizzes = db.prepare('SELECT id, question, options FROM quizzes WHERE doc_id = ?').all(doc.id)
    .map((q) => ({ ...q, options: JSON.parse(q.options) }));
  const progress = req.user ? progressMap(req.user.sub).get(doc.id) ?? null : null;
  res.json({ slug: doc.slug, language: doc.language, title: doc.title, body: doc.body, quizzes, progress });
});

router.post('/:slug/quiz/submit', requireAuth, (req, res) => {
  const doc = db.prepare('SELECT id FROM docs WHERE slug = ?').get(req.params.slug);
  if (!doc) return res.status(404).json({ error: 'doc not found' });
  const questions = db.prepare('SELECT id, answer_index FROM quizzes WHERE doc_id = ? ORDER BY id').all(doc.id);
  const answers = Array.isArray(req.body?.answers) ? req.body.answers : [];
  let score = 0;
  questions.forEach((q, i) => { if (answers[i] === q.answer_index) score++; });

  db.prepare('INSERT INTO quiz_attempts (user_id, doc_id, score, total) VALUES (?, ?, ?, ?)')
    .run(req.user.sub, doc.id, score, questions.length);
  const progress = progressMap(req.user.sub).get(doc.id);

  res.json({ score, total: questions.length, progress });
});

router.post('/', requireAuth, requireRole('admin'), (req, res) => {
  const { slug, language, title, body } = req.body || {};
  if (!slug || !language || !title || !body) return res.status(400).json({ error: 'slug, language, title, body required' });
  try {
    db.prepare('INSERT INTO docs (slug, language, title, body) VALUES (?, ?, ?, ?)').run(slug, language, title, body);
    res.status(201).json({ slug });
  } catch {
    res.status(409).json({ error: 'slug already exists' });
  }
});

export default router;

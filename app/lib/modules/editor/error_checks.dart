import 'code_analysis.dart';
import 'project.dart';

/// Brackets that have to balance for a file to parse.
const _openToClose = {'(': ')', '[': ']', '{': '}'};
const _closeToOpen = {')': '(', ']': '[', '}': '{'};

/// What opens and closes a comment or a string in each language.
class _Lex {
  const _Lex({
    required this.lineComment,
    this.blockComment,
    this.triple = const [],
    this.preprocessor = false,
  });

  final String? lineComment;
  final List<String> triple;
  final (String, String)? blockComment;
  final bool preprocessor;
}

const _lexes = <String, _Lex>{
  'python': _Lex(lineComment: '#', triple: ["'''", '"""']),
  'javascript': _Lex(lineComment: '//', blockComment: ('/*', '*/'), triple: ['`']),
  'java': _Lex(lineComment: '//', blockComment: ('/*', '*/')),
  'cpp': _Lex(lineComment: '//', blockComment: ('/*', '*/'), preprocessor: true),
  'c': _Lex(lineComment: '//', blockComment: ('/*', '*/'), preprocessor: true),
};

/// Source with comments and string bodies blanked out to spaces, newlines and
/// every offset kept. One pass serves the bracket check and the name check,
/// and neither can be fooled by a `"` or a `//` in the text.
class _Masked {
  _Masked(this.text, this.problems, {this.truncated = false});
  final String text;
  final List<Diagnostic> problems;

  /// True when an unterminated string or comment swallowed the rest of the
  /// file. Its brackets are then unreadable, and reporting them too would bury
  /// the one real problem under a list of made-up ones.
  final bool truncated;
}

_Masked _mask(String src, _Lex lex) {
  final buf = StringBuffer();
  final problems = <Diagnostic>[];
  var line = 1;
  var i = 0;

  void blanks(int count) {
    for (var k = 0; k < count; k++) {
      buf.write(' ');
    }
  }

  while (i < src.length) {
    final c = src[i];
    if (c == '\n') {
      buf.write('\n');
      line++;
      i++;
      continue;
    }

    // A directive line is not code: `#include <a b>` or a macro body would
    // otherwise feed the bracket check tokens the compiler never sees.
    if (lex.preprocessor && c == '#' && _atLineStart(src, i)) {
      while (i < src.length && src[i] != '\n') {
        buf.write(' ');
        i++;
      }
      continue;
    }

    final lc = lex.lineComment;
    if (lc != null && src.startsWith(lc, i)) {
      while (i < src.length && src[i] != '\n') {
        buf.write(' ');
        i++;
      }
      continue;
    }

    final block = lex.blockComment;
    if (block != null && src.startsWith(block.$1, i)) {
      final end = src.indexOf(block.$2, i + block.$1.length);
      if (end < 0) {
        problems.add(Diagnostic(
          message: 'The comment is never closed',
          line: line,
          severity: 1,
        ));
        return _Masked(buf.toString() + ' ' * (src.length - buf.length), problems,
            truncated: true);
      }
      final span = src.substring(i, end + block.$2.length);
      blanks(span.length);
      line += '\n'.allMatches(span).length;
      i += span.length;
      continue;
    }

    final quote = _quoteAt(src, i, lex);
    if (quote != null) {
      final openLine = line;
      final end = _stringEnd(src, i + quote.length, quote);
      if (end < 0) {
        problems.add(Diagnostic(
          message: 'The string is never closed',
          line: openLine,
          severity: 1,
        ));
        return _Masked(buf.toString() + ' ' * (src.length - buf.length), problems,
            truncated: true);
      }
      final span = src.substring(i, end);
      blanks(span.length);
      line += '\n'.allMatches(span).length;
      i += span.length;
      continue;
    }

    buf.write(c);
    i++;
  }
  return _Masked(buf.toString(), problems);
}

bool _atLineStart(String src, int i) {
  var k = i - 1;
  while (k >= 0 && (src[k] == ' ' || src[k] == '\t')) {
    k--;
  }
  return k < 0 || src[k] == '\n';
}

/// The quote opening a string at [i], longest match first so `"""` beats `"`.
String? _quoteAt(String src, int i, _Lex lex) {
  for (final t in lex.triple) {
    if (src.startsWith(t, i)) return t;
  }
  final c = src[i];
  if (c == '"' || c == "'") return c;
  return null;
}

/// Index just past the closing [quote], or -1 when the string runs off the
/// end. A one-line quote stops at the newline, so a missing `"` still points
/// at the line it started on; triple quotes and JS backticks cross lines.
int _stringEnd(String src, int from, String quote) {
  final singleLine = quote.length == 1 && quote != '`';
  var i = from;
  while (i < src.length) {
    if (src[i] == '\\' && i + 1 < src.length) {
      i += 2;
      continue;
    }
    if (src.startsWith(quote, i)) return i + quote.length;
    if (singleLine && src[i] == '\n') return -1;
    i++;
  }
  return -1;
}

/// Unclosed or mismatched brackets, with the line each one opened on.
///
/// The sandbox reports the same thing after a round trip, but it names the
/// token it stopped on rather than the one that was never written.
List<Diagnostic> findSyntaxErrors(ProjectFile file) {
  final lex = _lexes[file.language];
  if (lex == null) return const [];
  final scan = _mask(file.content, lex);
  if (scan.truncated) return scan.problems;
  final out = <Diagnostic>[...scan.problems];
  final src = scan.text;

  final stack = <_Open>[];
  var line = 1;
  for (var i = 0; i < src.length; i++) {
    final c = src[i];
    if (c == '\n') {
      line++;
      continue;
    }
    if (_openToClose.containsKey(c)) {
      stack.add(_Open(c, line));
      continue;
    }
    if (!_closeToOpen.containsKey(c)) continue;
    if (stack.isEmpty) {
      out.add(Diagnostic(
        message: 'Extra $c here, nothing is open',
        line: line,
        severity: 1,
      ));
      continue;
    }
    final open = stack.removeLast();
    if (open.char != _closeToOpen[c]) {
      out.add(Diagnostic(
        message: '${open.char} is closed by $c',
        line: open.line,
        severity: 1,
      ));
    }
    continue;
  }
  for (final open in stack) {
    out.add(Diagnostic(
      message: 'The ${open.char} is never closed',
      line: open.line,
      severity: 1,
    ));
  }
  out.sort((a, b) => (a.line ?? 0).compareTo(b.line ?? 0));
  return out.take(4).toList();
}

class _Open {
  const _Open(this.char, this.line);
  final String char;
  final int line;
}

/// Builtins the autocomplete list leaves out because nobody starts a word
/// with them, but a name check still has to know.
const _pyExtraBuiltins = {
  'all', 'any', 'bin', 'bytearray', 'bytes', 'callable', 'chr', 'classmethod',
  'compile', 'complex', 'delattr', 'dir', 'divmod', 'eval', 'exec', 'format',
  'frozenset', 'getattr', 'globals', 'hasattr', 'hash', 'help', 'hex', 'id',
  'issubclass', 'iter', 'locals', 'next', 'object', 'oct', 'ord', 'pow',
  'property', 'repr', 'setattr', 'slice', 'staticmethod', 'vars',
  '__name__', '__main__', '__file__', '__doc__', '__init__', '__future__',
};

final _pyParamList = RegExp(r'\b(?:def|lambda)\s+[A-Za-z_]\w*\s*\(([^)]*)\)');
final _pyParam = RegExp(r'[A-Za-z_]\w*');
final _pyAssign = RegExp(r'^[ \t]*([A-Za-z_]\w*(?:[ \t]*,[ \t]*[A-Za-z_]\w*)*)[ \t]*(?::[^=\n]+)?=[^=]', multiLine: true);
final _pyFor = RegExp(r'\bfor[ \t]+([^=\n]+?)[ \t]+in\b');
final _pyAs = RegExp(r'\bas[ \t]+([A-Za-z_]\w*)');
final _pyWalrus = RegExp(r'([A-Za-z_]\w*)[ \t]*:=');
final _pyGlobal = RegExp(r'\b(?:global|nonlocal)[ \t]+([\w,[ \t]*)');
final _pyImport = RegExp(r'\bimport[ \t]+([A-Za-z_][\w.]*)');
final _pyCallish = RegExp(r'\b([A-Za-z_]\w*)[ \t]*\(');
final _pyStrayPair = RegExp(r'^[ \t]*([A-Za-z_]\w*)[ \t]+([A-Za-z_]\w*)[ \t]*\(', multiLine: true);

/// Names the file gives itself a value for, including the ones a sibling
/// symbol scan ignores: parameters, loop targets, aliases, nested assigns.
Set<String> _pyBoundNames(String masked, Set<String> declared) {
  final out = <String>{...declared};
  for (final m in _pyParamList.allMatches(masked)) {
    for (final p in _pyParam.allMatches(m.group(1)!)) {
      out.add(p.group(0)!);
    }
  }
  for (final m in _pyAssign.allMatches(masked)) {
    for (final part in m.group(1)!.split(',')) {
      final name = part.trim();
      if (name.isNotEmpty) out.add(name);
    }
  }
  for (final m in _pyFor.allMatches(masked)) {
    for (final p in _pyParam.allMatches(m.group(1)!)) {
      out.add(p.group(0)!);
    }
  }
  for (final m in _pyAs.allMatches(masked)) {
    out.add(m.group(1)!);
  }
  for (final m in _pyWalrus.allMatches(masked)) {
    out.add(m.group(1)!);
  }
  for (final m in _pyGlobal.allMatches(masked)) {
    for (final part in m.group(1)!.split(',')) {
      final name = part.trim();
      if (name.isNotEmpty) out.add(name);
    }
  }
  for (final m in _pyImport.allMatches(masked)) {
    out.add(m.group(1)!.split('.').first);
  }
  return out;
}

/// A name used as if it existed but never defined here, nor imported, nor
/// built in - `prut(...)` for `print(...)`, or `prut int(x)`.
List<Diagnostic> findUndefinedNames(ProjectFile file, List<ProjectFile> files) {
  if (file.language != 'python') return const [];
  final lex = _lexes['python']!;
  final masked = _mask(file.content, lex).text;
  final declared = localSymbols(file);
  final bound = _pyBoundNames(masked, declared);
  final siblings = projectSymbols(files, excludePath: file.path);
  final pool = <String>{...bound, ...pyBuiltins, ...pyKeywords, ..._pyExtraBuiltins};
  final out = <Diagnostic>[];

  void report(String name, int line) {
    if (out.length >= 4) return;
    final near = _closest(name, pool);
    out.add(Diagnostic(
      message: near == null
          ? '$name is not defined'
          : '$name is not defined. Did you mean $near?',
      line: line,
      severity: 1,
    ));
  }

  bool known(String name) =>
      pyKeywords.contains(name) ||
      pyBuiltins.contains(name) ||
      _pyExtraBuiltins.contains(name) ||
      bound.contains(name) ||
      siblings.containsKey(name);

  for (final m in _pyCallish.allMatches(masked)) {
    final name = m.group(1)!;
    if (known(name)) continue;
    // `x.y(` and `f()(` call something else, not a bare name.
    var k = m.start - 1;
    while (k >= 0 && (masked[k] == ' ' || masked[k] == '\t')) {
      k--;
    }
    if (k >= 0 && (RegExp(r'[\w.)\]]').hasMatch(masked[k]))) continue;
    report(name, _lineAt(masked, m.start));
  }

  // Two bare identifiers before a call is never valid Python: the line
  // `prut int(zeros)` loses a `=` or an `(`, and the first word is the typo.
  for (final m in _pyStrayPair.allMatches(masked)) {
    final first = m.group(1)!;
    if (known(first)) continue;
    final at = _lineAt(masked, m.start);
    if (out.any((d) => d.line == at)) continue;
    report(first, at);
  }
  return out..sort((a, b) => (a.line ?? 0).compareTo(b.line ?? 0));
}

int _lineAt(String text, int offset) => 1 + '\n'.allMatches(text.substring(0, offset)).length;

/// Nearest known name within two edits, the way Python 3.12 suggests the
/// right spelling instead of only failing.
String? _closest(String name, Set<String> pool) {
  String? best;
  var bestCost = 3;
  for (final candidate in pool) {
    final cost = _editDistance(name, candidate, bestCost - 1);
    if (cost < bestCost) {
      bestCost = cost;
      best = candidate;
    }
  }
  return best;
}

/// Levenshtein, cut off as soon as it exceeds [max], so a name check over a
/// few hundred builtins stays cheap enough to run on every keystroke.
int _editDistance(String a, String b, int max) {
  if ((a.length - b.length).abs() > max) return max + 1;
  var prev = List<int>.generate(b.length + 1, (i) => i);
  for (var i = 1; i <= a.length; i++) {
    final cur = List<int>.filled(b.length + 1, 0);
    cur[0] = i;
    var rowMin = cur[0];
    for (var j = 1; j <= b.length; j++) {
      final cost = a.codeUnitAt(i - 1) == b.codeUnitAt(j - 1) ? 0 : 1;
      cur[j] = [prev[j - 1] + cost, prev[j] + 1, cur[j - 1] + 1].reduce((x, y) => x < y ? x : y);
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length] > max ? max + 1 : prev[b.length];
}


// --------------------------------------------------------------- run output

final _pyNoModule = RegExp(r"No module named '([^']+)'");
final _jsNoModule = RegExp(r"Cannot find module '([^']*)'");
final _javaPackage = RegExp(r'package ([\w.]+) does not exist');
final _javaSymbol = RegExp(r'symbol:[ \t]+(?:class|variable|method|interface)[ \t]+([\w$]+)');
final _cHeader = RegExp(r'fatal error:[ \t]+(\S+):[ \t]+No such file or directory');
final _cLink = RegExp(r"undefined reference to [`']([^']*)'");
final _cLib = RegExp(r'cannot find -l([\w-]+)');
final _cNotDeclared = RegExp(r"error: '?([A-Za-z_]\w*)'? was not declared in this scope");

/// Turns "something is missing" into what CodePad can actually do about it,
/// printed in the console right under the error.
///
/// The sandbox itself is offline and ships no third-party packages, so "pip
/// install" would be advice that cannot work there. What does work is the
/// Libraries panel: the server downloads the package, keeps the source text for
/// this account only, and pastes it into the submission on the next Run.
String? runGuidance(String language, String stderr) {
  if (stderr.trim().isEmpty) return null;
  String? one(RegExp re) => re.firstMatch(stderr)?.group(1);
  String guide(List<String> lines) => ['', '--- CodePad ---', ...lines].join('\n');

  switch (language) {
    case 'python':
      final mod = one(_pyNoModule);
      if (mod == null) return null;
      final top = mod.split('.').first;
      return guide([
        '$top is not in the sandbox: its Python is the standard library only,',
        'and it has no network of its own.',
        '',
        'What works here:',
        '  1. Install it for your account: open Libraries and type',
        '        !install $top',
        '     The server fetches it from PyPI and adds it to your next Run.',
        '     It disappears 2 h after that Run, and only packages written in',
        '     Python fit - one built from C code (numpy) cannot be used.',
        '  2. The standard library: math, statistics, json, array, datetime.',
        '  3. Write what you need in another file of this project and import it',
        '     - every file of the project travels with the file you run:',
        '        helpers.py        def my_function(): ...',
        '        in your file      from helpers import my_function',
      ]);
    case 'javascript':
      final mod = one(_jsNoModule);
      // A relative require is one of the project's own files, and no install
      // can ever answer for a path that does not exist.
      if (mod == null || mod.startsWith('.') || mod.startsWith('/')) return null;
      if (!stderr.contains('MODULE_NOT_FOUND')) return null;
      return guide([
        '$mod is not in the sandbox, and the Node it runs has no network.',
        '',
        'What works here:',
        '  1. Install it for your account: open Libraries and type',
        '        !install $mod',
        '     The package is fetched from npm and travels inside your next Run.',
        '     The sandbox runs Node 14 as CommonJS, so require() works and a',
        '     package that is ES-module-only cannot be installed.',
        '  2. Node builtins need no install: require("path"), require("zlib"),',
        '     require("crypto").',
        '  3. require("./other") is a file of this project - give it that exact name.',
      ]);
    case 'java':
      final pkg = one(_javaPackage);
      if (pkg != null) {
        return guide([
          '$pkg is an external package, and the sandbox has no jars to add.',
          '',
          'What works here:',
          '  1. If the class is yours, keep its .java file in this project and',
          '     import it - project files are compiled together with the one you',
          '     run.',
          '  2. To use it from another project, tick its .java files in the',
          '     Libraries panel and install them under a name.',
          '  3. A .jar cannot be installed: it is compiled bytecode, and the',
          '     sandbox only ever receives source text.',
        ]);
      }
      if (!stderr.contains('cannot find symbol')) return null;
      return guide([
        '${one(_javaSymbol) ?? 'A class or method'} is not defined in any file compiled with yours.',
        '',
        'What works here:',
        '  1. Check the spelling, or import it.',
        '  2. If it is a class of yours, add its .java file to this project.',
        '  3. If it comes from a library jar, the sandbox cannot load jars.',
      ]);
    case 'cpp':
    case 'c':
      final header = one(_cHeader);
      if (header != null) {
        return guide([
          '$header was not found.',
          '',
          'What works here:',
          '  1. If it is your own header, add it to this project with that exact',
          '     name: CodePad pastes project headers into the compilation.',
          '  2. To carry your own header into other projects too, tick it in the',
          '     Libraries panel and install it as a library.',
          '  3. A header from a real library cannot be added: only your source',
          '     text travels into the sandbox, which has no network.',
          '  4. Standard headers always work:',
          language == 'c'
              ? '     stdio.h, stdlib.h, string.h, math.h'
              : '     iostream, vector, string, algorithm, cmath',
        ]);
      }
      final lib = one(_cLib);
      if (lib != null) {
        return guide([
          'lib$lib is not installed in the sandbox and there is no network to',
          'add it. Rewrite against the standard library, or build locally.',
        ]);
      }
      final symbol = one(_cLink);
      if (symbol != null) {
        return guide([
          '${symbol.split('(').first} is declared, but no file CodePad compiled defines it.',
          '',
          'What works here:',
          '  1. Add the .${language == 'c' ? 'c' : 'cpp'} that defines it to this project.',
          '  2. Or move the definition into the file you run.',
        ]);
      }
      final name = one(_cNotDeclared);
      if (name == null) return null;
      return guide([
        '$name is not declared in this scope.',
        '',
        'What works here:',
        '  1. Include the header that declares it. A header of your own has to be',
        '     a file of this project, that is how CodePad finds it.',
        '  2. Or define it above the line that uses it.',
      ]);
    default:
      return null;
  }
}

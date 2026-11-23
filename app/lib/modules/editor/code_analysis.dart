import 'project.dart';

class Suggestion {
  const Suggestion({
    required this.label,
    required this.insert,
    this.hint,
    this.importLine,
    this.isSnippet = false,
  });

  final String label;
  final String insert;

  /// Right aligned note, e.g. "main2.py".
  final String? hint;

  /// Line to add at the top of the file when this symbol is accepted.
  final String? importLine;
  final bool isSnippet;
}

class Diagnostic {
  const Diagnostic({
    required this.message,
    this.importLine,
    this.severity = 0,
    this.line,
  });

  /// 0 = warning, 1 = error.
  final String message;
  final String? importLine;
  final int severity;

  /// 1-based line the problem opens on, when the check knows it. The Problems
  /// strip turns it into a jump: reading "line 12" is useless if the caret
  /// stays where it was.
  final int? line;
}

const pyKeywords = [
  'def', 'class', 'return', 'if', 'elif', 'else', 'for', 'while', 'in', 'import',
  'from', 'as', 'with', 'try', 'except', 'finally', 'raise', 'lambda', 'yield',
  'pass', 'break', 'continue', 'None', 'True', 'False',
];

const pyBuiltins = [
  'print', 'len', 'range', 'int', 'str', 'float', 'list', 'dict', 'set', 'tuple',
  'bool', 'open', 'input', 'sum', 'min', 'max', 'abs', 'round', 'enumerate',
  'zip', 'map', 'filter', 'sorted', 'reversed', 'isinstance', 'type', 'super',
  'self', 'Exception', 'ValueError', 'TypeError', 'KeyError', 'IndexError',
];

const _jsKeywords = [
  'const', 'let', 'var', 'function', 'class', 'return', 'if', 'else', 'for',
  'while', 'do', 'switch', 'case', 'break', 'continue', 'of', 'in', 'typeof',
  'try', 'catch', 'finally', 'throw', 'async', 'await', 'import', 'export',
  'this', 'null', 'undefined', 'true', 'false',
];

const _jsBuiltins = [
  'console', 'document', 'window', 'Math', 'JSON', 'Object', 'Array', 'String',
  'Number', 'Boolean', 'Promise', 'Date', 'fetch', 'setTimeout', 'setInterval',
];

const _htmlTags = [
  'div', 'span', 'p', 'a', 'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'img',
  'button', 'input', 'label', 'form', 'table', 'thead', 'tbody', 'tr', 'td',
  'th', 'section', 'article', 'header', 'footer', 'nav', 'main', 'aside',
  'figure', 'figcaption', 'video', 'audio', 'canvas', 'script', 'style',
  'link', 'meta', 'title', 'head', 'body', 'html', 'br', 'hr', 'pre', 'code',
  'strong', 'em', 'small', 'select', 'option', 'textarea', 'fieldset',
];

const _htmlAttrs = [
  'class', 'id', 'href', 'src', 'alt', 'title', 'type', 'name', 'value',
  'placeholder', 'rel', 'style', 'width', 'height', 'target', 'colspan',
  'rowspan', 'action', 'method', 'disabled', 'checked', 'required', 'lang',
  'content', 'charset', 'viewport', 'onclick', 'oninput', 'data-', 'aria-label',
];

const _cssProps = [
  'color', 'background', 'background-color', 'font-size', 'font-family',
  'font-weight', 'line-height', 'margin', 'padding', 'border', 'border-radius',
  'display', 'flex', 'grid', 'justify-content', 'align-items', 'gap', 'width',
  'height', 'max-width', 'min-height', 'position', 'top', 'left', 'text-align',
  'box-shadow', 'overflow', 'cursor', 'opacity', 'transition',
];

/// A word typed straight after `<` or `</`, including the bare `<`.
final _tagStart = RegExp(r'</?[\w-]*$');

/// A word typed after whitespace inside a still-open tag: an attribute.
final _inTag = RegExp(r'<[A-Za-z][^>]*\s[\w-]*$');

const _snippets = <String, List<String>>{
  'python': [
    'def name():\n    pass\n',
    'def ',
  ],
  'javascript': [
    'function name() {\n    \n}\n',
    'function ',
  ],
};

final _pyDef = RegExp(r'^\s*(?:def|class)\s+([A-Za-z_]\w*)', multiLine: true);
final _pyAssign = RegExp(r'^([A-Za-z_]\w*)\s*=', multiLine: true);
final _pyImported = RegExp(r'^\s*(?:from\s+[\w.]+\s+)?import\s+(.+)$', multiLine: true);
final _jsDef = RegExp(
  r'(?:function|class)\s+([A-Za-z_$][\w$]*)|(?:const|let|var)\s+([A-Za-z_$][\w$]*)',
);
final _ident = RegExp(r'\b([A-Za-z_][\w]*)\b');

String moduleOf(String fileName) {
  final base = fileName.split('/').last;
  final dot = base.lastIndexOf('.');
  return dot > 0 ? base.substring(0, dot) : base;
}

/// Names the file itself introduces (defs, classes, top level assignments).
///
/// Autocomplete scans every file of the project after each keystroke, so a
/// scan is kept per path and only redone when that file's content changes.
Set<String> localSymbols(ProjectFile file) {
  final hit = _scanned[file.path];
  if (hit != null && hit.content == file.content && hit.language == file.language) {
    return hit.symbols;
  }
  final out = <String>{};
  if (file.language == 'python') {
    for (final m in _pyDef.allMatches(file.content)) {
      out.add(m.group(1)!);
    }
    for (final m in _pyAssign.allMatches(file.content)) {
      out.add(m.group(1)!);
    }
    for (final m in _pyImported.allMatches(file.content)) {
      for (final part in m.group(1)!.split(',')) {
        final bits = part.trim().split(RegExp(r'\s+as\s+'));
        final name = bits.length > 1 ? bits.last.trim() : bits.first.trim();
        if (name.isNotEmpty && name != '*') out.add(name.replaceAll('.', ''));
      }
    }
  } else if (file.language == 'javascript') {
    for (final m in _jsDef.allMatches(file.content)) {
      out.add(m.group(1) ?? m.group(2)!);
    }
  }
  if (_scanned.length > 64) _scanned.clear();
  _scanned[file.path] = _ScannedFile(file.language, file.content, out);
  return out;
}

class _ScannedFile {
  const _ScannedFile(this.language, this.content, this.symbols);

  final String language;
  final String content;
  final Set<String> symbols;
}

final _scanned = <String, _ScannedFile>{};

bool _isKeywordish(String name, String language) {
  switch (language) {
    case 'python':
      return pyKeywords.contains(name) || pyBuiltins.contains(name);
    case 'javascript':
      return _jsKeywords.contains(name) || _jsBuiltins.contains(name);
    default:
      return false;
  }
}

/// Symbols other files of the project expose, keyed by name.
Map<String, List<ProjectFile>> projectSymbols(List<ProjectFile> files, {String? excludePath}) {
  final map = <String, List<ProjectFile>>{};
  for (final f in files) {
    if (f.path == excludePath) continue;
    if (f.language != 'python' && f.language != 'javascript') continue;
    for (final name in localSymbols(f)) {
      map.putIfAbsent(name, () => []).add(f);
    }
  }
  return map;
}

String? importLine(String language, String symbol, ProjectFile source) {
  if (language == 'python') return 'from ${moduleOf(source.name)} import $symbol';
  if (language == 'javascript') {
    return 'import { $symbol } from "./${source.name}";';
  }
  return null;
}

/// Names used in the file that are neither local, builtin nor keyword but do
/// exist in a sibling file: the "you forgot to import Book" case.
List<Diagnostic> findMissingImports(ProjectFile file, List<ProjectFile> files) {
  if (file.language != 'python' && file.language != 'javascript') return const [];
  final local = localSymbols(file);
  final others = projectSymbols(files, excludePath: file.path);
  final used = <String>{};
  for (final m in _ident.allMatches(file.content)) {
    final name = m.group(1)!;
    if (local.contains(name) || _isKeywordish(name, file.language)) continue;
    if (others.containsKey(name)) used.add(name);
  }
  final out = <Diagnostic>[];
  for (final name in used) {
    final sources = others[name]!;
    final src = sources.first;
    out.add(Diagnostic(
      message: '$name is used but not imported (defined in ${src.path})',
      importLine: importLine(file.language, name, src),
      severity: 1,
    ));
  }
  return out;
}

/// Insertion point for an import: after the last import line, else at the top.
int importOffset(String content, String language) {
  if (language == 'python') {
    int end = 0;
    for (final m in _pyImported.allMatches(content)) {
      if (m.end > end) end = m.end;
    }
    return end;
  }
  return 0;
}

List<Suggestion> suggestionsFor({
  required String word,
  required ProjectFile? file,
  required List<ProjectFile> files,
  String before = '',
}) {
  // An empty word is only reachable through Ctrl+Space, which asks for the
  // whole vocabulary.
  if (file == null) return const [];
  final lang = file.language;
  final lower = word.toLowerCase();
  final out = <Suggestion>[];

  // Markup and styles have no symbols to import: what is useful there is the
  // vocabulary of the language, decided by what precedes the caret.
  if (lang == 'html' || lang == 'css') {
    final pool = lang == 'css'
        ? _cssProps
        : _tagStart.hasMatch(before)
            ? _htmlTags
            : _inTag.hasMatch(before)
                ? _htmlAttrs
                : const <String>[];
    for (final item in pool) {
      if (item.startsWith(lower)) {
        out.add(Suggestion(
          label: item,
          insert: item,
          hint: lang == 'css' ? 'property' : (_htmlTags.contains(item) ? 'tag' : 'attribute'),
        ));
      }
    }
    out.sort((a, b) => a.label.compareTo(b.label));
    return out.take(8).toList();
  }

  if (lang != 'python' && lang != 'javascript') return const [];

  final others = projectSymbols(files, excludePath: file.path);
  for (final entry in others.entries) {
    if (!entry.key.toLowerCase().startsWith(lower)) continue;
    final src = entry.value.first;
    out.add(Suggestion(
      label: entry.key,
      insert: entry.key,
      hint: src.path,
      importLine: importLine(lang, entry.key, src),
    ));
  }

  final local = localSymbols(file).toList()..sort();
  for (final name in local) {
    if (name.toLowerCase().startsWith(lower) && name != word) {
      out.add(Suggestion(label: name, insert: name, hint: 'in this file'));
    }
  }

  final keywords = lang == 'python' ? pyKeywords : _jsKeywords;
  for (final k in keywords) {
    if (k.toLowerCase().startsWith(lower)) out.add(Suggestion(label: k, insert: k, hint: 'keyword'));
  }
  final builtins = lang == 'python' ? pyBuiltins : _jsBuiltins;
  for (final b in builtins) {
    if (b.toLowerCase().startsWith(lower)) out.add(Suggestion(label: b, insert: b, hint: 'builtin'));
  }

  final snippet = _snippets[lang];
  if (snippet != null && (lang == 'python' ? 'def' : 'function').startsWith(lower)) {
    out.add(Suggestion(
      label: lang == 'python' ? 'def ... :' : 'function ... {}',
      insert: snippet[0],
      hint: 'snippet',
      isSnippet: true,
    ));
  }

  out.sort((a, b) {
    // symbols that need an import are the most useful ones
    final au = a.importLine != null ? 0 : 1;
    final bu = b.importLine != null ? 0 : 1;
    if (au != bu) return au.compareTo(bu);
    return a.label.compareTo(b.label);
  });
  return out.take(8).toList();
}

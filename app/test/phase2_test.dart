import 'package:flutter/painting.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:codepad/modules/editor/code_analysis.dart';
import 'package:codepad/modules/editor/code_highlighter.dart';
import 'package:codepad/modules/editor/project.dart';

ProjectFile f(String path, String content) =>
    ProjectFile(path: path, language: languageForPath(path), content: content);

void main() {
  group('project symbols', () {
    test('finds classes and functions defined in python files', () {
      final main2 = f('main2.py', 'class Book:\n    pass\n\ndef greet(name):\n    return name\n');
      expect(localSymbols(main2), containsAll(['Book', 'greet']));
    });

    test('js declarations are symbols too', () {
      final util = f('util.js', 'function add(a,b){}\nconst PI = 3;\nclass Cart {}');
      expect(localSymbols(util), containsAll(['add', 'PI', 'Cart']));
    });

    test('a rewritten file loses the names it no longer defines', () {
      // Scans are kept per path so typing does not re-read every other file;
      // the kept scan must still follow the file when its content changes.
      expect(localSymbols(f('cache_probe.py', 'class Book:\n    pass\n')), contains('Book'));
      final renamed = localSymbols(f('cache_probe.py', 'class Magazine:\n    pass\n'));
      expect(renamed, contains('Magazine'));
      expect(renamed, isNot(contains('Book')));
    });
  });

  group('markup vocabulary', () {
    final page = f('index.html', '');
    final sheet = f('style.css', '');

    List<String> labels(String word, String before, {ProjectFile? file}) => suggestionsFor(
          word: word,
          file: file ?? page,
          files: [page],
          before: before,
        ).map((s) => s.label).toList();

    test('a word after < completes a tag', () {
      expect(labels('di', '<body>\n<di'), contains('div'));
      expect(labels('sp', '<p>x</sp'), contains('span'));
    });

    test('a word inside an open tag completes an attribute', () {
      expect(labels('cl', '<img cl'), contains('class'));
      expect(labels('cl', '<img cl'), isNot(contains('div')));
    });

    test('text outside a tag gets nothing', () {
      expect(labels('xx', 'hello xx'), isEmpty);
    });

    test('css completes properties', () {
      expect(labels('fon', '', file: sheet), containsAll(['font-family', 'font-size']));
    });

    test('an empty word lists the vocabulary', () {
      expect(labels('', '<'), isNotEmpty);
    });
  });

  group('missing imports', () {
    final main2 = f('main2.py', 'class Book:\n    pass\n');
    final main = f('main.py', 'b = Book("Dune")\nprint(b)\n');

    test('detects a symbol that lives in a sibling file', () {
      final d = findMissingImports(main, [main, main2]);
      expect(d, hasLength(1));
      expect(d.first.message, contains('Book'));
      expect(d.first.importLine, 'from main2 import Book');
    });

    test('says nothing once the import is there', () {
      final fixed = f('main.py', 'from main2 import Book\n\nb = Book("Dune")\n');
      expect(findMissingImports(fixed, [fixed, main2]), isEmpty);
    });

    test('suggestions rank the importable symbol first', () {
      final s = suggestionsFor(word: 'Boo', file: main, files: [main, main2]);
      expect(s.first.label, 'Book');
      expect(s.first.importLine, 'from main2 import Book');
    });

    test('imports are inserted after the existing import block', () {
      const content = 'import os\nx = 1\n';
      expect(importOffset(content, 'python'), 'import os'.length);
      expect(importOffset('x = 1\n', 'python'), 0);
    });
  });

  group('highlighter', () {
    const base = TextStyle(fontFamily: 'monospace', fontSize: 14);
    final styles = codeStyles(base);

    test('python keywords, strings and comments get coloured', () {
      final span = CodeHighlighter.span(
        source: '# note\ndef greet():\n    return "hi"\n',
        language: 'python',
        base: base,
        colors: styles,
      );
      final texts = span.children!.whereType<TextSpan>().toList();
      expect(texts.first.text, '# note');
      expect(texts.first.style?.color, const Color(0xFF8B949E));
      expect(texts.first.style?.fontStyle, isNull,
          reason: 'a token that changes the face drifts away from the caret');
      expect(
        texts.firstWhere((t) => t.text == 'def').style?.color,
        Color(kCodePalette['kw']!),
      );
      expect(
        texts.firstWhere((t) => t.text!.contains('"hi"')).style?.color,
        Color(kCodePalette['str']!),
      );
    });

    test('triple quoted docstrings are one token', () {
      final span = CodeHighlighter.span(
        source: '"""multi\nline"""\n',
        language: 'python',
        base: base,
        colors: styles,
      );
      final strings = span.children!
          .whereType<TextSpan>()
          .where((t) => t.style?.color == Color(kCodePalette['str']!))
          .toList();
      expect(strings.single.text, '"""multi\nline"""');
    });

    test('html tags and attributes are coloured', () {
      final span = CodeHighlighter.span(
        source: '<link rel="stylesheet" href="s.css">',
        language: 'html',
        base: base,
        colors: styles,
      );
      final kinds = span.children!.whereType<TextSpan>().where((t) => t.style != null).toList();
      expect(kinds.map((t) => t.text), contains('<link'));
      expect(kinds.map((t) => t.text), contains('rel'));
    });

    test('unknown language falls back to plain text', () {
      final span = CodeHighlighter.span(
        source: 'hello',
        language: 'sql',
        base: base,
        colors: styles,
      );
      expect(span.text, 'hello');
    });
  });
}

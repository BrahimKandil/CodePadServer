import 'package:flutter_test/flutter_test.dart';
import 'package:codepad/modules/editor/html_assembler.dart';
import 'package:codepad/modules/editor/project.dart';

ProjectFile f(String path, String content) =>
    ProjectFile(path: path, language: languageForPath(path), content: content);

void main() {
  test('extension drives the language', () {
    expect(languageForPath('src/main.py'), 'python');
    expect(languageForPath('style.css'), 'css');
    expect(languageForPath('index.html'), 'html');
    expect(languageForPath('Main.java'), 'java');
    expect(languageForPath('a/b/c.cpp'), 'cpp');
  });

  test('paths are normalised', () {
    expect(normalizePath(' src\\utils//helper.js '), 'src/utils/helper.js');
    expect(normalizePath('./main.py'), 'main.py');
  });

  test('html run inlines local css and js', () {
    final entry = f('index.html', '''
<link rel="stylesheet" href="style.css">
<script src="app.js"></script>
''');
    final out = assembleHtml(entry, [
      entry,
      f('style.css', 'h1{color:red}'),
      f('app.js', 'console.log("hi");'),
    ]);
    expect(out.source, contains('<style>'));
    expect(out.source, contains('h1{color:red}'));
    expect(out.source, isNot(contains('<link')));
    expect(out.source, contains('console.log("hi")'));
    expect(out.inlined, ['style.css', 'app.js']);
    expect(out.missing, isEmpty);
  });

  test('relative paths resolve from the entry folder', () {
    final entry = f('src/index.html', '<link rel="stylesheet" href="assets/style.css">');
    final out = assembleHtml(entry, [entry, f('src/assets/style.css', 'body{}')]);
    expect(out.source, contains('body{}'));
    expect(out.missing, isEmpty);
  });

  test('remote urls and missing files are reported', () {
    final entry = f('index.html', '''
<link rel="stylesheet" href="https://cdn/x.css">
<script src="missing.js"></script>
''');
    final out = assembleHtml(entry, [entry]);
    expect(out.source, contains('https://cdn/x.css'));
    expect(out.missing, ['missing.js']);
  });

  test('embedded script closing tags are escaped', () {
    final entry = f('index.html', '<script src="app.js"></script>');
    final out = assembleHtml(entry, [entry, f('app.js', 'var s = "</script>";')]);
    expect(out.source, contains('<\\/script'));
  });

  test('run results round-trip through storage json', () {
    final r = RunResult(
      output: 'hi',
      exitCode: 0,
      durationMs: 42,
      ranAt: DateTime.parse('2026-11-08T10:30:00.000'),
    );
    final back = RunResult.fromMap(r.toMap());
    expect(back.ok, isTrue);
    expect(back.durationMs, 42);
    expect(back.ranAt, r.ranAt);
  });
}

import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:codepad/core/api_client.dart';
import 'package:codepad/core/state.dart';
import 'package:codepad/modules/editor/editor_screen.dart';
import 'package:codepad/modules/editor/libraries_panel.dart';
import 'package:codepad/modules/editor/project.dart';

/// The library endpoints, answered from memory. Every call is recorded so a
/// test can assert the panel asked for the right language, name and files
/// instead of trusting that it assembled the body correctly.
class _FakeLibs {
  _FakeLibs({this.failWith});

  final List<String> calls = [];
  Map<String, dynamic>? installed;
  String? failWith;
  int failStatus = 413;

  /// GET /api/libs answers with these rows.
  List<Map<String, dynamic>> rows = [
    {
      'name': 'tabulate',
      'version': '0.10.0',
      'language': 'python',
      'files': 1,
      'chars': 105473,
      'cost': 33752,
      'importable': ['tabulate'],
      'minutes_left': 116,
    },
    {
      'name': 'texttools',
      'version': 'local',
      'language': 'java',
      'files': 2,
      'chars': 238,
      'cost': 212,
      'importable': <String>[],
      'minutes_left': 9,
    },
  ];

  late final MockClient client = MockClient((req) async {
    final path = req.url.path;
    calls.add('${req.method} $path${req.url.query.isEmpty ? '' : ' ?${req.url.query}'}'
        '${req.body.isEmpty ? '' : ' ${req.body}'}');
    if (req.method == 'POST' && path == '/api/libs' && failWith != null) {
      return _json({'error': failWith}, failStatus);
    }
    if (req.method == 'GET' && path == '/api/libs') {
      return _json({
        'items': rows,
        'budget': {
          'packages': 5,
          'packed_characters': 150000,
          'used': 33964,
          'idle_minutes': 120,
        },
      });
    }
    if (req.method == 'POST' && path == '/api/libs') {
      installed = jsonDecode(req.body);
      return _json({
        'name': installed!['name'],
        'version': '1.0.0',
        'language': installed!['language'],
        'packages': [installed!['name']],
        'files': 1,
        'chars': 4000,
        'cost': 1816,
        'minutes_left': 120,
      }, 201);
    }
    if (req.method == 'POST' && path.endsWith('/renew')) {
      return _json({'name': path.split('/')[2], 'minutes_left': 120});
    }
    if (req.method == 'DELETE') return _json({'removed': path.split('/')[2]});
    return _json({'error': 'unexpected ${req.method} $path'}, 400);
  });

  static http.Response _json(Object data, [int status = 200]) => http.Response(
      jsonEncode(data), status, headers: {'content-type': 'application/json'});
}

Future<void> _open(WidgetTester tester, {String language = 'python'}) async {
  await tester.pumpWidget(MaterialApp(
    home: Builder(
      builder: (context) => Scaffold(
        body: Center(
          child: ElevatedButton(
            onPressed: () => showLibrariesPanel(
              context,
              language: language,
              files: [
                ProjectFile(path: 'Main.java', language: 'java', content: 'class Main {}'),
                ProjectFile(path: 'src/Book.java', language: 'java', content: 'class Book {}'),
                ProjectFile(path: 'utils.h', language: 'cpp', content: '#pragma once'),
              ],
              currentPath: 'Main.java',
            ),
            child: const Text('open'),
          ),
        ),
      ),
    ),
  ));
  await tester.tap(find.text('open'));
  await tester.pumpAndSettle();
}

void main() {
  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    api.token = 'jwt-libs';
  });
  tearDown(() => api.token = null);

  group('the install command', () {
    test('accepts the spellings a student reaches for', () {
      final cases = {
        '!install tabulate': ['tabulate', null],
        'install tabulate': ['tabulate', null],
        'tabulate': ['tabulate', null],
        '!install tabulate 0.9.0': ['tabulate', '0.9.0'],
        '!install tabulate==0.9.0': ['tabulate', '0.9.0'],
        '!install ms@2.1.3': ['ms', '2.1.3'],
        '  !Install Numpy  ': ['Numpy', null],
      };
      for (final entry in cases.entries) {
        final parsed = parseInstallCommand(entry.key) as InstallRequest;
        expect(parsed.name, entry.value[0], reason: entry.key);
        expect(parsed.version, entry.value[1], reason: entry.key);
      }
    });

    test('a scoped npm package keeps its @ in the name', () {
      final parsed = parseInstallCommand('@babel/core') as InstallRequest;
      expect(parsed.name, '@babel/core');
      expect(parsed.version, isNull);
    });

    test('an empty line asks for a package instead of calling the server', () {
      expect(parseInstallCommand(''), contains('!install'));
      expect(parseInstallCommand('!install'), contains('package name'));
    });
  });

  test('only your own sources can become a java or cpp library', () {
    final files = [
      ProjectFile(path: 'Main.java', language: 'java', content: ''),
      ProjectFile(path: 'src/Book.java', language: 'java', content: ''),
      ProjectFile(path: 'utils.h', language: 'cpp', content: ''),
      ProjectFile(path: 'main.py', language: 'python', content: ''),
    ];
    expect(libraryCandidates(files, 'java', 'Main.java').map((f) => f.path), ['src/Book.java']);
    expect(libraryCandidates(files, 'cpp', null).map((f) => f.path), ['utils.h']);
    // python and javascript come from a registry, so no local file is offered.
    expect(libraryCandidates(files, 'python', null), isEmpty);
  });

  test('thousands are separated so a budget reads as a number', () {
    expect(formatChars(212), '212');
    expect(formatChars(150000), '150,000');
    expect(formatChars(1000), '1,000');
  });

  group('the panel', () {
    testWidgets('lists what the account borrowed, and how long each lease lasts',
        (tester) async {
      final fake = _FakeLibs();
      api.client = fake.client;
      await _open(tester);

      expect(find.text('My libraries'), findsOneWidget);
      expect(find.text('tabulate  0.10.0'), findsOneWidget);
      expect(find.textContaining('python · 1 file · 33,752 chars'), findsOneWidget);
      expect(find.text('import tabulate'), findsOneWidget);
      expect(find.text('expires in 116 min'), findsOneWidget);
      // A lease about to end is the one thing a student has to notice in time.
      expect(find.text('expires in 9 min'), findsOneWidget);
      expect(find.textContaining('150,000 characters'), findsOneWidget);
      expect(fake.calls, contains('GET /api/libs'));
    });

    testWidgets('typing !install posts the package name for the chosen language',
        (tester) async {
      final fake = _FakeLibs();
      api.client = fake.client;
      await _open(tester);

      await tester.enterText(find.widgetWithText(TextField, 'Install for this account'),
          '!install pluralize');
      await tester.tap(find.widgetWithText(FilledButton, 'Install'));
      await tester.pumpAndSettle();

      expect(fake.installed, {'language': 'python', 'name': 'pluralize'});
      expect(find.textContaining('pluralize is installed'), findsOneWidget);
      expect(find.textContaining('1,816 characters of a submission'), findsOneWidget);
      // The list is read back, so the row appears without reopening the panel.
      expect(fake.calls.where((c) => c.startsWith('GET /api/libs')), hasLength(2));
      // The command line is empty again, ready for the next package.
      expect(tester.widget<TextField>(
          find.widgetWithText(TextField, 'Install for this account')).controller!.text, '');
    });

    testWidgets('a refusal from the server is shown in its own words', (tester) async {
      final fake = _FakeLibs()
        ..failWith = 'charset-normalizer costs 132,904 characters of a submission'
        ..failStatus = 413;
      api.client = fake.client;
      await _open(tester);

      await tester.enterText(find.widgetWithText(TextField, 'Install for this account'),
          '!install requests');
      await tester.tap(find.widgetWithText(FilledButton, 'Install'));
      await tester.pumpAndSettle();

      expect(find.textContaining('charset-normalizer costs 132,904'), findsOneWidget);
      // The install failed, so nothing was listed as borrowed.
      expect(find.textContaining('requests is installed'), findsNothing);
    });

    testWidgets('java installs the project sources that are ticked', (tester) async {
      final fake = _FakeLibs();
      api.client = fake.client;
      await _open(tester, language: 'java');

      // Main.java is the file being run, so only Book.java can be the library.
      expect(find.text('src/Book.java'), findsOneWidget);
      expect(find.text('Main.java'), findsNothing);

      await tester.enterText(
          find.widgetWithText(TextField, 'Install for this account'), '!install texttools');
      await tester.tap(find.widgetWithText(FilledButton, 'Install'));
      await tester.pumpAndSettle();
      expect(fake.installed, isNull, reason: 'nothing ticked: no call was made');
      expect(find.textContaining('tick the .java file'), findsOneWidget);

      await tester.tap(find.byType(CheckboxListTile));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, 'Install'));
      await tester.pumpAndSettle();

      final sent = fake.installed!;
      expect(sent['language'], 'java');
      expect(sent['name'], 'texttools');
      // The server keeps the file by its name, which is what the bundler looks up.
      expect(sent['files'], [
        {'path': 'Book.java', 'content': 'class Book {}'}
      ]);
    });

    testWidgets('a lease can be renewed and given back', (tester) async {
      final fake = _FakeLibs();
      api.client = fake.client;
      await _open(tester);

      await tester.tap(find.byIcon(Icons.schedule).first);
      await tester.pumpAndSettle();
      expect(fake.calls, contains('POST /api/libs/tabulate/renew ?language=python'));
      expect(find.textContaining('tabulate now lasts 2 hours longer'), findsOneWidget);

      await tester.tap(find.byIcon(Icons.delete_outline).first);
      await tester.pumpAndSettle();
      expect(fake.calls, contains('DELETE /api/libs/tabulate ?language=python'));
      expect(find.textContaining('Type !install tabulate to take it back'), findsOneWidget);
    });

    testWidgets('an unsigned device is told where the libraries live', (tester) async {
      final fake = _FakeLibs();
      api.client = fake.client;
      api.token = null;
      await _open(tester);

      expect(find.textContaining('Sign in first'), findsOneWidget);
      expect(fake.calls, isEmpty);
    });

    testWidgets('an empty list explains the lease instead of showing nothing',
        (tester) async {
      final fake = _FakeLibs()..rows = [];
      api.client = fake.client;
      await _open(tester);

      expect(find.textContaining('Nothing installed yet.'), findsOneWidget);
      expect(find.textContaining('2 hours after the last Run'), findsOneWidget);
    });
  });

  group('the editor', () {
    testWidgets('a Run names the libraries it carried, and the console opens the panel',
        (tester) async {
      SharedPreferences.setMockInitialValues({
        'codepad.project.v2': jsonEncode({
          'files': [
            {
              'path': 'main.py',
              'language': 'python',
              'content': 'from tabulate import tabulate\nprint(tabulate([[1]]))',
              'stdin': '',
            }
          ],
          'folders': <String>[],
        }),
      });
      final calls = <String>[];
      api.token = 'jwt-libs';
      api.client = MockClient((req) async {
        calls.add('${req.method} ${req.url.path}');
        if (req.url.path == '/api/exec') {
          return _FakeLibs._json({
            'stdout': '+---+\n| 1 |\n',
            'stderr': '',
            'exit_code': 0,
            'libs': ['tabulate'],
          });
        }
        if (req.url.path == '/api/libs') {
          return _FakeLibs._json({
            'items': [],
            'budget': {
              'packages': 5,
              'packed_characters': 150000,
              'used': 0,
              'idle_minutes': 120,
            },
          });
        }
        return _FakeLibs._json({'error': 'unexpected ${req.method} ${req.url.path}'}, 400);
      });

      await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
      await tester.pumpAndSettle();

      await tester.tap(find.widgetWithText(FilledButton, 'Run'));
      await tester.pumpAndSettle();
      expect(find.text('libs: tabulate'), findsOneWidget);

      await tester.tap(find.widgetWithIcon(IconButton, Icons.inventory_2_outlined));
      await tester.pumpAndSettle();
      expect(find.text('My libraries'), findsOneWidget);
      expect(calls, contains('GET /api/libs'));
    });

    testWidgets('a run that needed no library claims none', (tester) async {
      SharedPreferences.setMockInitialValues({
        'codepad.project.v2': jsonEncode({
          'files': [
            {'path': 'main.py', 'language': 'python', 'content': 'print(1)', 'stdin': ''}
          ],
          'folders': <String>[],
        }),
      });
      api.token = 'jwt-libs';
      api.client = MockClient((req) async =>
          req.url.path == '/api/exec'
              ? _FakeLibs._json({'stdout': '1\n', 'stderr': '', 'exit_code': 0})
              : _FakeLibs._json({'error': 'unexpected'}, 400));

      await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, 'Run'));
      await tester.pumpAndSettle();

      expect(find.textContaining('libs:'), findsNothing);
    });
  });
}

import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:codepad/core/assistant.dart';
import 'package:codepad/core/git.dart';
import 'package:codepad/core/state.dart';
import 'package:codepad/modules/editor/assistant_panel.dart';
import 'package:codepad/modules/editor/editor_screen.dart';
import 'package:codepad/modules/editor/highlight_field.dart';

/// One fake for both new surfaces: GitHub-shaped answers on `/api/git`, Gemini-shaped
/// answers on `/api/ai`. Every request is recorded with its headers, because the two
/// things these tests exist to prove are where a credential goes, and exactly what
/// text lands in the buffer.
class FakeApi {
  FakeApi({this.assistantOn = true});

  final List<String> calls = [];
  final List<Map<String, String>> sent = [];
  bool assistantOn;
  String answer = 'The loop never stops.\n```python\nfor i in range(3):\n    print(i)\n```';
  int answerStatus = 200;
  int pushStatus = 200;
  String pushError = 'the branch moved since it was read';

  String? lastPushBody;
  String? lastAnswerBody;

  late final MockClient client = MockClient((req) async => handle(req));

  http.Response handle(http.Request req) {
    final path = req.url.path;
    calls.add('${req.method} $path');
    sent.add({'url': req.url.toString(), ...req.headers});
    switch (path) {
      case '/api/ai/status':
        return _json({
          'enabled': assistantOn,
          'model': 'gemini-flash-latest',
          'kinds': ['explain', 'fix', 'hint', 'question'],
          'per_hour': 15,
          'used': assistantOn ? 1 : 0,
          'left': assistantOn ? 14 : 15,
          'characters': {'question': 4000, 'code': 30000},
        });
      case '/api/ai/answer':
        lastAnswerBody = req.body;
        if (answerStatus == 429) {
          return _json({'error': 'the assistant is limited to 15 questions an hour - try again later'}, 429);
        }
        if (answerStatus == 422) {
          return _json({'error': 'the assistant will not answer this one (safety)'}, 422);
        }
        return _json({
          'answer': answer,
          'truncated': false,
          'model': 'gemini-flash-latest',
          'kind': 'fix',
          'per_hour': 15,
          'left': 13,
        });
      case '/api/git/repos':
        return _json({
          'items': [
            {'full_name': 'toi/demo', 'private': false, 'default_branch': 'main', 'can_push': true},
            {'full_name': 'school/locked', 'private': true, 'default_branch': 'master', 'can_push': false},
          ],
        });
      case '/api/git/branches':
        return _json({
          'repo': 'toi/demo',
          'items': [
            {'name': 'main', 'sha': 'aaa'},
            {'name': 'dev', 'sha': 'bbb'},
          ],
        });
      case '/api/git/push':
        lastPushBody = req.body;
        if (pushStatus != 200) return _json({'error': pushError}, pushStatus);
        return _json({
          'repo': 'toi/demo',
          'branch': 'main',
          'created_branch': false,
          'commit': 'abcdef1234567890',
          'url': 'https://github.com/toi/demo/commit/abcdef1234567890',
          'files': 1,
          'characters': 10,
        });
      case '/api/git/import':
        return _json({
          'repo': 'toi/demo',
          'branch': 'main',
          'name': 'demo',
          'files': [
            {'path': 'app.js', 'language': 'javascript', 'content': "console.log('from github');\n"},
            {'path': 'style.css', 'language': 'css', 'content': 'body { color: red; }\n'},
          ],
          'skipped': [
            {'path': 'logo.png', 'reason': 'not a language CodePad opens'},
          ],
          'truncated': false,
        });
      default:
        return _json({'error': 'unexpected $path'}, 404);
    }
  }

  static http.Response _json(Object? data, [int status = 200]) =>
      http.Response(jsonEncode(data), status, headers: {'content-type': 'application/json'});

  bool get tokenHeaderSent => sent.any((h) => h['x-github-token'] == 'ghp_secrettoken');

  /// The point of the header: a token that reaches a URL reaches an access log, a
  /// browser history, and the occasional screenshot.
  List<String> get tokenInAnyUrl =>
      sent.map((h) => h['url']!).where((u) => u.contains('ghp_secrettoken')).toList();

  int get pushCalls => calls.where((c) => c == 'POST /api/git/push').length;
}

Finder codeField(WidgetTester tester) =>
    find.descendant(of: find.byType(HighlightField), matching: find.byType(TextField));

TextEditingController buffer(WidgetTester tester) =>
    tester.widget<TextField>(codeField(tester)).controller!;

/// A sheet is a dialog on a wide surface and a bottom sheet on a phone, so the tests
/// reach its fields by label and never by where they happen to be painted.
Finder field(String label) => find.byWidgetPredicate(
    (w) => w is TextField && w.decoration?.labelText == label);

Future<FakeApi> boot(WidgetTester tester,
    {Size surface = const Size(1100, 900), bool assistantOn = true}) async {
  final prefs = await SharedPreferences.getInstance();
  prefs.setString('codepad.project.v2', jsonEncode({
    'files': [
      {'path': 'main.py', 'language': 'python', 'content': 'print(1)\n'},
    ],
    'folders': <String>[],
  }));
  tester.view.physicalSize = surface;
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.reset);
  final fake = FakeApi(assistantOn: assistantOn);
  api.client = fake.client;
  setSession('jwt', {'id': 3, 'username': 'salma', 'email': 's@x.tn', 'role': 'student'});
  await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
  await tester.pumpAndSettle();
  return fake;
}

Future<void> openAssistant(WidgetTester tester) async {
  await tester.tap(find.byKey(const Key('assistantButton')));
  await tester.pumpAndSettle();
}

Future<void> ask(WidgetTester tester, String question) async {
  await tester.tap(find.byKey(const Key('assistantQuestion')));
  await tester.enterText(find.byKey(const Key('assistantQuestion')), question);
  // Settled, not just pumped: the keystroke arrives through the text-input channel,
  // so one frame later `onChanged` has not run yet and Ask is still disabled - the
  // tap would land on a dead button and no test below would say why.
  await tester.pumpAndSettle();
  await tester.tap(find.byKey(const Key('assistantAsk')));
  await tester.pumpAndSettle();
}

Future<void> openGit(WidgetTester tester) async {
  await tester.tap(find.byKey(const Key('gitAction')));
  await tester.pumpAndSettle();
}

/// Typed into the field the way a student pastes it, then the push the sheet offers.
Future<void> tokenAndRepo(WidgetTester tester) async {
  await tester.enterText(field('GitHub token'), 'ghp_secrettoken');
  await tester.enterText(field('Repository'), 'toi/demo');
  await tester.pumpAndSettle();
}

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    assistant.info = null;
    assistant.error = null;
    assistant.turns = const [];
    assistant.busy = false;
    git.clear();
  });

  tearDown(() {
    api.token = null;
    session.value = null;
    git.clear();
  });

  group('what an answer may put on screen', () {
    test('a fenced block comes back without its fences', () {
      expect(extractCode('Look here:\n```python\nprint(1)\n```\nThat is all.'), 'print(1)');
    });

    test('prose with no block offers nothing to insert', () {
      expect(extractCode('The loop never stops because i never grows.'), isEmpty);
    });

    test('an answer cut off mid-block still gives its code back', () {
      expect(extractCode('```js\nconst a = 1;\nconst b = 2;'), 'const a = 1;\nconst b = 2;');
    });

    test('two blocks both survive, in the order they were written', () {
      expect(extractCode('```\na\n```\nand\n```\nb\n```'), 'a\n\nb');
    });

    test('a token is only kept in a shape the server would accept', () {
      expect(git.set('  ghp_secrettoken  '), isTrue);
      expect(git.token, 'ghp_secrettoken');
      expect(git.set('ghp with a space'), isFalse);
      expect(git.set(''), isFalse);
      expect(git.token, 'ghp_secrettoken',
          reason: 'a rejected paste must not throw away the token that was already there');
    });

    test('signing out takes the GitHub token with it', () {
      setSession('jwt', {'id': 3, 'username': 'salma', 'role': 'student'});
      git.set('ghp_secrettoken');
      clearSession();
      expect(git.token, isNull);
      expect(git.present, isFalse);
    });
  });

  group('the floating assistant', () {
    testWidgets('it asks the server what it can do before anyone types', (tester) async {
      final fake = await boot(tester);
      await openAssistant(tester);

      expect(fake.calls, contains('GET /api/ai/status'));
      expect(find.textContaining('GEMINI_API_KEY'), findsNothing);
      expect(find.byKey(const Key('assistantAsk')), findsOneWidget);
      expect(find.textContaining('14/15 left this hour'), findsOneWidget);
    });

    testWidgets('a server with no key says so instead of showing a box', (tester) async {
      final fake = await boot(tester, assistantOn: false);
      await openAssistant(tester);

      expect(find.textContaining('GEMINI_API_KEY'), findsOneWidget);
      expect(find.byKey(const Key('assistantAsk')), findsNothing);
      expect(fake.calls.where((c) => c == 'POST /api/ai/answer'), isEmpty);
    });

    testWidgets('the question goes with the file, and its code lands at the caret', (tester) async {
      final fake = await boot(tester);
      buffer(tester).value = const TextEditingValue(
          text: 'print(1)\n', selection: TextSelection.collapsed(offset: 9));
      await tester.pump();
      await openAssistant(tester);
      await tester.tap(find.text('Fix it'));
      await ask(tester, 'why is this wrong?');

      final body = jsonDecode(fake.lastAnswerBody!) as Map<String, dynamic>;
      expect(body['question'], 'why is this wrong?');
      expect(body['kind'], 'fix');
      expect(body['code'], 'print(1)\n');
      expect(body['filename'], 'main.py');
      expect(body['language'], 'python');

      expect(find.textContaining('The loop never stops'), findsOneWidget);
      await tester.tap(find.byKey(const Key('assistantInsert')));
      await tester.pumpAndSettle();

      expect(buffer(tester).text, 'print(1)\nfor i in range(3):\n    print(i)\n',
          reason: 'the buffer gained more, or less, than the answer\'s code block');
      expect(find.byType(EditorScreen), findsOneWidget);
    });

    testWidgets('no code block means no way to touch the buffer', (tester) async {
      final fake = await boot(tester);
      fake.answer = 'The loop never stops. Ask again if you need more of it.';
      await openAssistant(tester);
      await ask(tester, 'what is wrong?');

      expect(fake.calls.where((c) => c == 'POST /api/ai/answer').length, 1);
      expect(find.byKey(const Key('assistantInsert')), findsNothing);
      expect(buffer(tester).text, 'print(1)\n');
    });

    testWidgets('a spent hour is a sentence, and the badge agrees with it', (tester) async {
      final fake = await boot(tester);
      fake.answerStatus = 429;
      await openAssistant(tester);
      await ask(tester, 'and again?');

      expect(find.textContaining('15 questions an hour'), findsOneWidget);
      expect(fake.calls.where((c) => c == 'GET /api/ai/status').length, greaterThan(1),
          reason: 'a refusal has to re-read the budget it just hit');
    });

    testWidgets('a blocked question is reported as blocked', (tester) async {
      final fake = await boot(tester);
      fake.answerStatus = 422;
      await openAssistant(tester);
      await ask(tester, 'do my homework');

      expect(find.textContaining('will not answer this one'), findsOneWidget);
      expect(fake.calls.where((c) => c == 'POST /api/ai/answer').length, 1);
    });

    testWidgets('the button moves out of the way and remembers where', (tester) async {
      await boot(tester);
      final before = tester.getTopLeft(find.byKey(const Key('assistantButton')));
      await tester.drag(find.byKey(const Key('assistantButton')), const Offset(-400, -300));
      await tester.pumpAndSettle();
      final after = tester.getTopLeft(find.byKey(const Key('assistantButton')));

      expect(after.dx, lessThan(before.dx - 300));
      expect(after.dy, lessThan(before.dy - 200));

      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getString('codepad.assistant.pos.v1'), isNotNull);
    });

    testWidgets('it never leaves the screen the student is editing on', (tester) async {
      await boot(tester);
      await tester.drag(find.byKey(const Key('assistantButton')), const Offset(5000, 5000));
      await tester.pumpAndSettle();
      final at = tester.getRect(find.byKey(const Key('assistantButton')));
      final screen = tester.getRect(find.byType(EditorScreen));

      expect(at.right, lessThanOrEqualTo(screen.right + .5));
      expect(at.bottom, lessThanOrEqualTo(screen.bottom + .5));
      expect(at.left, greaterThanOrEqualTo(screen.left - .5));
    });

    testWidgets('nothing is asked of a server nobody signed in to', (tester) async {
      await boot(tester);
      clearSession();
      await tester.pumpAndSettle();
      await openAssistant(tester);

      expect(find.textContaining('sign in in the Users tab'), findsOneWidget);
      expect(find.byKey(const Key('assistantAsk')), findsNothing);
    });
  });

  group('github, from the editor', () {
    testWidgets('nothing is sent until a token is typed', (tester) async {
      final fake = await boot(tester);
      await openGit(tester);
      await tester.enterText(field('Repository'), 'toi/demo');
      await tester.tap(find.byKey(const Key('gitPush')));
      await tester.pumpAndSettle();

      expect(find.textContaining('Paste a GitHub token first'), findsOneWidget);
      expect(fake.pushCalls, 0);
    });

    testWidgets('the tree goes out as path and text, with its own header', (tester) async {
      final fake = await boot(tester);
      await openGit(tester);
      await tokenAndRepo(tester);
      await tester.tap(find.byKey(const Key('gitPush')));
      await tester.pumpAndSettle();

      expect(fake.calls, contains('POST /api/git/push'));
      expect(fake.tokenHeaderSent, isTrue);
      expect(fake.tokenInAnyUrl, isEmpty,
          reason: 'a token in a URL is a token in a log line');

      final body = jsonDecode(fake.lastPushBody!) as Map<String, dynamic>;
      expect(body['repo'], 'toi/demo');
      expect(((body['files'] as List).single as Map)['path'], 'main.py');
      expect(jsonEncode(body).contains('language'), isFalse,
          reason: 'a repository holds files, not CodePad\'s language labels');
      expect(jsonEncode(body).contains('stdin'), isFalse);
      expect(find.textContaining('Pushed 1 file(s) to toi/demo'), findsOneWidget);
    });

    testWidgets('the buffer on screen is what gets pushed', (tester) async {
      final fake = await boot(tester);
      buffer(tester).value = const TextEditingValue(
          text: 'print(2)\n', selection: TextSelection.collapsed(offset: 9));
      await tester.pump();
      await openGit(tester);
      await tokenAndRepo(tester);
      await tester.tap(find.byKey(const Key('gitPush')));
      await tester.pumpAndSettle();

      final body = jsonDecode(fake.lastPushBody!) as Map<String, dynamic>;
      expect(((body['files'] as List).single as Map)['content'], 'print(2)\n');
    });

    testWidgets('a branch that moved is refused, not overwritten', (tester) async {
      final fake = await boot(tester);
      fake.pushStatus = 409;
      await openGit(tester);
      await tokenAndRepo(tester);
      await tester.tap(find.byKey(const Key('gitPush')));
      await tester.pumpAndSettle();

      expect(fake.pushCalls, 1);
      expect(find.textContaining('will not bury'), findsOneWidget);
      expect(find.textContaining('push again'), findsOneWidget);
      expect(find.textContaining('Pushed'), findsNothing);
    });

    testWidgets('a repository is picked from the ones this token can see', (tester) async {
      final fake = await boot(tester);
      await openGit(tester);
      await tester.enterText(field('GitHub token'), 'ghp_secrettoken');
      await tester.tap(find.byTooltip('Pick one of my repositories'));
      await tester.pumpAndSettle();

      expect(fake.calls, contains('GET /api/git/repos'));
      expect(find.text('toi/demo'), findsOneWidget);
      expect(find.textContaining('read only'), findsOneWidget);

      await tester.tap(find.text('toi/demo'));
      await tester.pumpAndSettle();
      expect(tester.widget<TextField>(field('Repository')).controller!.text, 'toi/demo');
      expect(tester.widget<TextField>(field('Branch')).controller!.text, 'main');
      expect(fake.calls, contains('GET /api/git/branches'));
    });

    testWidgets('an import arrives as files in the tree, and the rest is said', (tester) async {
      final fake = await boot(tester);
      await openGit(tester);
      await tokenAndRepo(tester);
      await tester.tap(find.byKey(const Key('gitImport')));
      await tester.pumpAndSettle();

      expect(fake.calls, contains('POST /api/git/import'));
      expect(buffer(tester).text, "console.log('from github');\n",
          reason: 'the imported file did not become the one on screen');
      expect(find.textContaining('2 file(s) from toi/demo'), findsOneWidget);
      expect(find.textContaining('1 left out'), findsOneWidget);

      await tester.tap(find.byIcon(Icons.folder_open));
      await tester.pumpAndSettle();
      // Scoped to the tree: the same name is also painted in the file-name field
      // and the app bar, because the import is what is open now.
      Finder inTree(String text) =>
          find.descendant(of: find.byType(Drawer), matching: find.text(text));
      expect(inTree('app.js'), findsOneWidget);
      expect(inTree('style.css'), findsOneWidget);
    });

    testWidgets('a phone-sized screen gets a sheet, not a window', (tester) async {
      await boot(tester, surface: const Size(420, 900));
      await openGit(tester);

      expect(find.byType(BottomSheet), findsOneWidget);
      expect(find.byKey(const Key('gitPush')), findsOneWidget);
      expect(find.byKey(const Key('gitImport')), findsOneWidget);
    });
  });
}

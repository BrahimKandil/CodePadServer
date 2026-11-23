import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:codepad/core/state.dart';
import 'package:codepad/modules/editor/editor_screen.dart';

/// A transport that answers the account endpoints from memory and records
/// every call, so the hand-off between this device and the server can be
/// checked without starting a server.
class _FakeServer {
  _FakeServer({Map<String, dynamic>? project})
      : detail = project ??
            {
              'id': 7,
              'name': 'Demo',
              'folders': <String>['src'],
              'files': [
                {
                  'path': 'src/remote.py',
                  'language': 'python',
                  'content': 'print("from the account")',
                  'stdin': '',
                },
              ],
            } {
    client = MockClient((req) async {
      final body = req.body;
      calls.add('${req.method} ${req.url.path}${body.isEmpty ? '' : ' $body'}');
      if (req.method == 'POST' && req.url.path == '/api/projects') {
        pushed = jsonDecode(body);
        return _json({'id': 7, 'name': (pushed as Map)['name']}, 201);
      }
      if (req.method == 'PUT' && req.url.path.startsWith('/api/projects/')) {
        pushed = jsonDecode(body);
        return _json({'id': 7, 'name': (pushed as Map)['name']});
      }
      if (req.method == 'GET' && req.url.path == '/api/projects') {
        return _json({
          'items': [
            {'id': 7, 'name': 'Demo', 'files': 1, 'updated_at': '2026-11-23'}
          ]
        });
      }
      if (req.method == 'GET' && req.url.path.startsWith('/api/projects/')) {
        return _json(detail);
      }
      return _json({'error': 'unexpected ${req.method} ${req.url.path}'}, 400);
    });
  }

  final Map<String, dynamic> detail;
  late final MockClient client;
  final List<String> calls = [];
  dynamic pushed;

  static http.Response _json(Object data, [int status = 200]) => http.Response(
      jsonEncode(data), status, headers: {'content-type': 'application/json'});
}

Future<void> openDrawer(WidgetTester tester) async {
  await tester.tap(find.byIcon(Icons.folder_open));
  await tester.pumpAndSettle();
}

void _signIn(_FakeServer server, {String token = 'jwt-cloud'}) {
  api.client = server.client;
  if (token.isEmpty) {
    api.token = null;
  } else {
    setSession(token, {'id': 3, 'username': 'salma'});
  }
}

Future<void> nameProject(WidgetTester tester, String name) async {
  await tester.enterText(find.widgetWithText(TextField, 'Account project'), name);
  await tester.pumpAndSettle();
}

void main() {
  late SharedPreferences prefs;

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    prefs = await SharedPreferences.getInstance();
    api.token = null;
  });

  tearDown(() {
    api.token = null;
  });

  testWidgets('saving to the account sends every file with its stdin',
      (tester) async {
    final server = _FakeServer();
    _signIn(server);
    prefs.setString(
        'codepad.project.v2',
        jsonEncode({
          'files': [
            {
              'path': 'main.py',
              'language': 'python',
              'content': 'n = int(input())',
              'stdin': '42',
            }
          ],
          'folders': <String>[]
        }));

    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();
    await openDrawer(tester);
    await nameProject(tester, 'Demo');
    await tester.tap(find.byIcon(Icons.cloud_upload_outlined));
    await tester.pumpAndSettle();

    final sent = server.pushed as Map<String, dynamic>;
    expect(sent['name'], 'Demo');
    expect(sent['files'], hasLength(1));
    expect(sent['files'][0]['path'], 'main.py');
    expect(sent['files'][0]['stdin'], '42');
    expect(find.textContaining('Saved "Demo"'), findsOneWidget);
    // the next push must update this project instead of copying it
    expect(jsonDecode(prefs.getString('codepad.cloud.v1')!)['id'], 7);
  });

  testWidgets('a project already on the account is updated, not duplicated',
      (tester) async {
    final server = _FakeServer();
    _signIn(server);
    prefs.setString('codepad.cloud.v1', jsonEncode({'id': 7, 'name': 'Demo'}));
    prefs.setString('codepad.project.v2', jsonEncode({
      'files': [
        {'path': 'main.py', 'language': 'python', 'content': 'print(1)'}
      ],
      'folders': <String>[]
    }));

    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();
    await openDrawer(tester);
    expect(find.byIcon(Icons.cloud_sync_outlined), findsOneWidget);
    await tester.tap(find.byIcon(Icons.cloud_sync_outlined));
    await tester.pumpAndSettle();

    expect(server.calls.any((c) => c.startsWith('PUT /api/projects/7')), isTrue);
    expect(server.calls.where((c) => c.startsWith('POST /api/projects')), isEmpty);
  });

  testWidgets('opening from the account replaces this device copy',
      (tester) async {
    final server = _FakeServer();
    _signIn(server);
    prefs.setString('codepad.project.v2', jsonEncode({
      'files': [
        {'path': 'local.py', 'language': 'python', 'content': 'print("mine")'}
      ],
      'folders': <String>[]
    }));

    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();
    await openDrawer(tester);
    await tester.tap(find.byIcon(Icons.cloud_download_outlined));
    await tester.pumpAndSettle();
    expect(find.text('Demo'), findsWidgets);
    await tester.tap(find.text('Demo').last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Open'));
    await tester.pumpAndSettle();

    expect(find.textContaining('Opened "Demo"'), findsOneWidget);
    // the device tree is the account's tree now
    expect(find.textContaining('print("from the account")'), findsWidgets);
    expect(find.text('src/remote.py'), findsWidgets);
    expect(find.text('local.py'), findsNothing);
  });

  testWidgets('saving without an account says what to do', (tester) async {
    final server = _FakeServer();
    _signIn(server, token: '');
    prefs.setString('codepad.project.v2', jsonEncode({
      'files': [
        {'path': 'main.py', 'language': 'python', 'content': 'print(1)'}
      ],
      'folders': <String>[]
    }));

    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();
    await openDrawer(tester);
    await nameProject(tester, 'Demo');
    await tester.tap(find.byIcon(Icons.cloud_upload_outlined));
    await tester.pumpAndSettle();

    expect(find.textContaining('Sign in'), findsOneWidget);
    expect(server.calls, isEmpty);
  });
}

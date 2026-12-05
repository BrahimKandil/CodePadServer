import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:codepad/core/state.dart';
import 'package:codepad/modules/editor/editor_screen.dart';

/// Answers the project endpoints and records what was sent, so the two root
/// icons can be checked without a server.
class _Server {
  _Server() {
    client = MockClient((req) async {
      calls.add('${req.method} ${req.url.path}');
      if (req.method == 'POST' && req.url.path == '/api/projects') {
        pushed = jsonDecode(req.body);
        return _json({'id': 11, 'name': (pushed as Map)['name']}, 201);
      }
      if (req.method == 'GET' && req.url.path == '/api/projects') {
        return _json({
          'items': [
            {'id': 11, 'name': 'Mon projet', 'files': 2, 'updated_at': '2026-12-05'}
          ]
        });
      }
      return _json({'error': 'unexpected ${req.method} ${req.url.path}'}, 400);
    });
  }

  late final MockClient client;
  final List<String> calls = [];
  dynamic pushed;

  static http.Response _json(Object data, [int status = 200]) => http.Response(
      jsonEncode(data), status, headers: {'content-type': 'application/json'});
}

/// One file on this device, so "send these files" has something to send.
void _seedTree(SharedPreferences prefs) => prefs.setString(
    'codepad.project.v2',
    jsonEncode({
      'files': [
        {
          'path': 'main.py',
          'language': 'python',
          'content': 'print("local")',
          'stdin': '',
        }
      ],
      'folders': <String>[]
    }));

Future<void> openExplorer(WidgetTester tester) async {
  await tester.tap(find.byIcon(Icons.folder_open));
  await tester.pumpAndSettle();
}

String syncTooltip(WidgetTester tester) => tester
    .widget<Tooltip>(find.ancestor(
        of: find.byIcon(Icons.sync_outlined), matching: find.byType(Tooltip)))
    .message!;

void main() {
  late SharedPreferences prefs;
  late _Server server;

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    prefs = await SharedPreferences.getInstance();
    server = _Server();
    api.client = server.client;
    api.token = null;
    session.value = null;
  });

  tearDown(() {
    api.client = http.Client();
    api.token = null;
    session.value = null;
  });

  testWidgets('the root sync icon speaks for the connected account',
      (tester) async {
    _seedTree(prefs);
    setSession('jwt-root', {'id': 3, 'username': 'salma', 'role': 'student'});
    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();
    await openExplorer(tester);

    expect(syncTooltip(tester), contains('Sync as salma'));
  });

  testWidgets('with no account connected the root icon says so and sends nothing',
      (tester) async {
    _seedTree(prefs);
    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();
    await openExplorer(tester);

    expect(syncTooltip(tester), contains('No account connected'));

    await tester.tap(find.byIcon(Icons.sync_outlined));
    await tester.pumpAndSettle();

    expect(find.textContaining('No account is connected on this device'),
        findsOneWidget);
    expect(find.text('Sync as'), findsNothing);
    expect(server.calls, isEmpty);
  });

  testWidgets('signing out changes the root icon without reopening the drawer',
      (tester) async {
    _seedTree(prefs);
    setSession('jwt-root', {'id': 3, 'username': 'salma', 'role': 'student'});
    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();
    await openExplorer(tester);
    expect(syncTooltip(tester), contains('salma'));

    // The drawer is cached, so this only holds if the icon listens to the session
    // instead of the last editor rebuild.
    api.token = null;
    session.value = null;
    await tester.pump();

    expect(syncTooltip(tester), contains('No account connected'));
  });

  testWidgets('the root icon offers both directions of the hand-off',
      (tester) async {
    _seedTree(prefs);
    setSession('jwt-root', {'id': 3, 'username': 'salma', 'role': 'student'});
    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();
    await openExplorer(tester);

    await tester.tap(find.byIcon(Icons.sync_outlined));
    await tester.pumpAndSettle();

    expect(find.text('Sync as salma'), findsOneWidget);
    expect(find.text('Send these files to the server'), findsOneWidget);
    expect(find.text('Take the files from the server'), findsOneWidget);
  });

  testWidgets('choosing "send" pushes the whole tree to the server',
      (tester) async {
    _seedTree(prefs);
    setSession('jwt-root', {'id': 3, 'username': 'salma', 'role': 'student'});
    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();
    await openExplorer(tester);

    await tester.tap(find.byIcon(Icons.sync_outlined));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Send these files to the server'));
    await tester.pumpAndSettle();

    expect(server.calls, contains('POST /api/projects'));
    final sent = server.pushed as Map<String, dynamic>;
    expect(sent['name'], 'Mon projet');
    expect(sent['files'], hasLength(1));
    expect(sent['files'][0]['path'], 'main.py');
    // The attached id is remembered, so the next sync updates instead of copying.
    expect(jsonDecode(prefs.getString('codepad.cloud.v1')!)['id'], 11);
  });

  testWidgets('choosing "take" asks the server for that account\'s projects',
      (tester) async {
    _seedTree(prefs);
    setSession('jwt-root', {'id': 3, 'username': 'salma', 'role': 'student'});
    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();
    await openExplorer(tester);

    await tester.tap(find.byIcon(Icons.sync_outlined));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Take the files from the server'));
    await tester.pumpAndSettle();

    expect(server.calls, contains('GET /api/projects'));
    // The list is only a picker: no project detail is fetched, so the local
    // files cannot have been replaced before the learner chose one.
    expect(find.text('Open from the account'), findsOneWidget);
    expect(server.calls.any((c) => c.startsWith('GET /api/projects/')), isFalse);
  });

  testWidgets('the device side of the root row stays available signed out',
      (tester) async {
    _seedTree(prefs);
    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();
    await openExplorer(tester);

    expect(find.byIcon(Icons.file_upload_outlined), findsOneWidget);
    expect(
        tester
            .widget<Tooltip>(find.ancestor(
                of: find.byIcon(Icons.file_upload_outlined),
                matching: find.byType(Tooltip)))
            .message,
        'Add files from this device');
  });
}

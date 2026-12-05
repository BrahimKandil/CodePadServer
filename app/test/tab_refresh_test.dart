import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:codepad/core/state.dart';
import 'package:codepad/core/tab_clock.dart';
import 'package:codepad/main.dart';
import 'package:codepad/modules/documentation/documentation_screen.dart';
import 'package:codepad/modules/execution/execution_screen.dart';
import 'package:codepad/modules/forum/forum_screen.dart';

/// A transport that answers from lists that the test can grow between taps, and
/// records every path it was asked for. The point of these tests is the *count*
/// of requests, so the payload only has to be rich enough to render.
class _Recorder {
  _Recorder({
    this.threads = const [],
    this.docs = const [],
    this.history = const [],
  });

  List<dynamic> threads;
  List<dynamic> docs;
  List<dynamic> history;
  final List<String> calls = [];

  int count(String path) => calls.where((c) => c == path).length;

  MockClient get client => MockClient((req) async {
        calls.add(req.url.path);
        final path = req.url.path;
        if (path == '/api/forum/threads') return _json({'items': threads});
        if (path == '/api/docs') return _json({'items': docs});
        if (path == '/api/exec/history') return _json({'items': history});
        return _json({'items': <dynamic>[]});
      });

  static http.Response _json(Object data) => http.Response(
      jsonEncode(data), 200, headers: {'content-type': 'application/json'});
}

Map<String, dynamic> _thread(String title) => {
      'id': 1,
      'title': title,
      'score': 3,
      'author': 'sami',
      'reply_count': 2,
      'tags': 'python',
    };

Map<String, dynamic> _doc(String title) => {
      'slug': 'a-title',
      'title': title,
      'language': 'python',
      'progress': null,
    };

Map<String, dynamic> _run(String file) => {
      'id': 1,
      'filename': file,
      'language': 'python',
      'exit_code': 0,
      'created_at': '2026-12-05 09:00',
    };

Widget _host(Widget child) => MaterialApp(home: child);

void main() {
  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    await SharedPreferences.getInstance();
    api.token = null;
  });

  tearDown(() {
    api.client = http.Client();
    session.value = null;
  });

  testWidgets('tapping the Forum tab fetches the threads again', (tester) async {
    final server = _Recorder(threads: [_thread('Why is import slow?')]);
    api.client = server.client;
    await tester.pumpWidget(_host(const ForumScreen(tabIndex: 4)));
    await tester.pumpAndSettle();
    expect(server.count('/api/forum/threads'), 1);

    tabClock.select(4);
    await tester.pumpAndSettle();
    expect(server.count('/api/forum/threads'), 2);

    // Re-tapping the tab that is already open counts too: that is the gesture a
    // learner uses to ask "did anyone answer yet?".
    tabClock.select(4);
    await tester.pumpAndSettle();
    expect(server.count('/api/forum/threads'), 3);
  });

  testWidgets('a thread created elsewhere shows up after one tap', (tester) async {
    final server = _Recorder(threads: [_thread('Why is import slow?')]);
    api.client = server.client;
    await tester.pumpWidget(_host(const ForumScreen(tabIndex: 4)));
    await tester.pumpAndSettle();
    expect(find.text('New topic from the other phone'), findsNothing);

    server.threads = [...server.threads, _thread('New topic from the other phone')];
    tabClock.select(4);
    await tester.pumpAndSettle();

    expect(find.text('New topic from the other phone'), findsOneWidget);
  });

  testWidgets('tapping another tab leaves Forum alone', (tester) async {
    final server = _Recorder(threads: [_thread('Why is import slow?')]);
    api.client = server.client;
    await tester.pumpWidget(_host(const ForumScreen(tabIndex: 4)));
    await tester.pumpAndSettle();

    tabClock.select(3);
    await tester.pumpAndSettle();

    expect(server.count('/api/forum/threads'), 1);
  });

  testWidgets('tapping the Docs tab re-runs the current search', (tester) async {
    final server = _Recorder(docs: [_doc('Lists and dicts')]);
    api.client = server.client;
    await tester.pumpWidget(_host(const DocumentationScreen(tabIndex: 3)));
    await tester.pumpAndSettle();
    expect(server.count('/api/docs'), 1);

    await tester.enterText(find.byType(TextField), 'dict');
    await tester.tap(find.byIcon(Icons.search));
    await tester.pumpAndSettle();
    final afterSearch = server.count('/api/docs');

    tabClock.select(3);
    await tester.pumpAndSettle();

    expect(server.count('/api/docs'), afterSearch + 1);
    // The refresh must not throw away what the learner typed.
    expect(find.text('Lists and dicts'), findsOneWidget);
  });

  testWidgets('a run started elsewhere appears in the Run tab', (tester) async {
    setSession('jwt-tab', {'id': 3, 'username': 'salma', 'role': 'student'});
    final server = _Recorder(history: [_run('main.py')]);
    api.client = server.client;
    await tester.pumpWidget(_host(const ExecutionScreen(tabIndex: 2)));
    await tester.pumpAndSettle();
    expect(server.count('/api/exec/history'), 1);
    expect(find.textContaining('other.py'), findsNothing);

    server.history = [...server.history, _run('other.py')];
    tabClock.select(2);
    await tester.pumpAndSettle();

    expect(server.count('/api/exec/history'), 2);
    expect(find.textContaining('other.py'), findsOneWidget);
  });

  testWidgets('a screen with no tab index never reloads', (tester) async {
    final server = _Recorder(threads: [_thread('Why is import slow?')]);
    api.client = server.client;
    await tester.pumpWidget(_host(const ForumScreen()));
    await tester.pumpAndSettle();

    tabClock.select(2);
    tabClock.select(4);
    await tester.pumpAndSettle();

    expect(server.count('/api/forum/threads'), 1);
  });

  testWidgets('the nav bar icons drive the reload, Editor excluded',
      (tester) async {
    final server = _Recorder(
      threads: [_thread('Why is import slow?')],
      docs: [_doc('Lists and dicts')],
    );
    api.client = server.client;
    await tester.pumpWidget(_host(const HomeShell()));
    await tester.pumpAndSettle();

    Future<void> tapTab(IconData whenOff, IconData whenOn) async {
      // Once the bar settles a destination keeps only the icon that matches its
      // selected state, so the tap has to pick the right one; scoping to the bar
      // avoids the same icon used inside a list row.
      final off = find.byIcon(whenOff);
      final target = find.descendant(
        of: find.byType(NavigationBar),
        matching: off.evaluate().isEmpty ? find.byIcon(whenOn) : off,
      );
      await tester.tap(target.first);
      await tester.pumpAndSettle();
    }

    final threadsBefore = server.count('/api/forum/threads');
    await tapTab(Icons.forum_outlined, Icons.forum);
    await tapTab(Icons.forum_outlined, Icons.forum);
    expect(server.count('/api/forum/threads'), threadsBefore + 2);

    final docsBefore = server.count('/api/docs');
    await tapTab(Icons.menu_book_outlined, Icons.menu_book);
    await tapTab(Icons.menu_book_outlined, Icons.menu_book);
    expect(server.count('/api/docs'), docsBefore + 2);

    // The Editor owns an unsaved buffer: switching to it must fetch nothing new.
    final callsBefore = server.calls.length;
    await tapTab(Icons.code_off, Icons.code);
    expect(server.calls.length, callsBefore);
  });
}

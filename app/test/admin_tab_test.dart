import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:codepad/core/state.dart';
import 'package:codepad/core/tab_clock.dart';
import 'package:codepad/main.dart';
import 'package:codepad/modules/admin/admin_screen.dart';

/// The admin endpoints, answered from memory. Writes are recorded instead of
/// applied, because what these tests are about is what the screen asks the
/// server to destroy - and how many times it asks before doing it.
class _FakeAdmin {
  _FakeAdmin({this.granted = true});

  final List<String> calls = [];
  bool granted;
  String? passwordPosted;
  int userDeletions = 0;
  int projectDeletions = 0;
  Map<String, dynamic>? accountSeen;

  /// 403 on every admin route is what a demoted token gets, and the screen has to
  /// say that instead of showing an empty dashboard.
  http.Response? refused() => granted ? null : _json({'error': 'admin only'}, 403);

  late final MockClient client = MockClient((req) async {
    final path = req.url.path;
    calls.add('${req.method} $path${req.body.isEmpty ? '' : ' ${req.body}'}');
    if (req.method == 'GET' && path == '/api/admin/overview') {
      final no = refused();
      if (no != null) return no;
      return _json({
        'counts': {
          'users': 12, 'admins': 2, 'projects': 7, 'files': 41,
          'runs': 96, 'failed_runs': 13, 'docs': 16,
          'threads': 9, 'replies': 22, 'votes': 5, 'quiz_attempts': 30,
          'invitations_waiting': 3, 'readers_active': 4, 'comments': 6,
          'library_leases': 2, 'library_installs': 8,
        },
        'languages': [
          {'language': 'python', 'runs': 60},
          {'language': 'java', 'runs': 24},
        ],
        'recent_runs': [
          {'id': 91, 'language': 'python', 'filename': 'main.py', 'exit_code': 0,
           'created_at': '2026-12-12 10:02:00', 'author': 'salma'},
          {'id': 92, 'language': 'java', 'filename': 'Main.java', 'exit_code': 1,
           'created_at': '2026-12-12 10:05:00', 'author': 'karim'},
        ],
        'new_accounts': [
          {'id': 12, 'username': 'karim', 'email': 'k@x.tn', 'role': 'student',
           'created_at': '2026-12-11 09:00:00'},
        ],
        'queue': {'inflight': 1, 'queued': 2, 'maxInflight': 2, 'served': 96,
                  'retried': 3, 'refused': 1, 'cancelled': 0, 'timedOut': 2},
      });
    }
    if (req.method == 'GET' && path == '/api/auth/users') {
      final no = refused();
      if (no != null) return no;
      return _json({
        'items': [
          {'id': 3, 'username': 'salma', 'email': 's@x.tn', 'role': 'student', 'runs': 21, 'quizzes': 4},
          {'id': 4, 'username': 'amine', 'email': 'a@x.tn', 'role': 'admin', 'runs': 5, 'quizzes': 0},
        ],
      });
    }
    if (req.method == 'GET' && path == '/api/admin/projects') {
      final no = refused();
      if (no != null) return no;
      return _json({
        'items': [
          {'id': 7, 'name': 'TD3', 'owner': 'salma', 'files': 2, 'updated_at': '2026-12-12 09:40'},
        ],
      });
    }
    if (req.method == 'GET' && path == '/api/admin/users/3') {
      final no = refused();
      if (no != null) return no;
      accountSeen = {
        'user': {'id': 3, 'username': 'salma', 'email': 's@x.tn', 'role': 'student',
                 'created_at': '2026-12-01 08:00:00'},
        'counts': {'projects': 2, 'files': 5, 'runs': 21, 'threads': 1, 'replies': 3, 'libraries': 1},
        'projects': [
          {'id': 7, 'name': 'TD3', 'files': 2, 'updated_at': '2026-12-12 09:40'},
          {'id': 8, 'name': 'Lab', 'files': 3, 'updated_at': '2026-12-11 17:00'},
        ],
        'recent_runs': [
          {'id': 91, 'language': 'python', 'filename': 'main.py', 'exit_code': 0,
           'created_at': '2026-12-12 10:02'},
        ],
        'quizzes': [
          {'doc_id': 2, 'attempts': 3, 'best': 80, 'total': 100},
        ],
        'shared_by_them': [
          {'id': 41, 'path': 'main.py', 'status': 'accepted', 'to': 'amine'},
        ],
        'shared_with_them': [
          {'id': 42, 'path': 'ex1.py', 'status': 'invited', 'from': 'amine'},
        ],
        'libraries': [
          {'id': 5, 'name': 'tabulate', 'language': 'python', 'expires_at': '2026-12-12 14:00:00'},
        ],
      };
      return _json(accountSeen);
    }
    if (req.method == 'GET' && path == '/api/admin/projects/7') {
      final no = refused();
      if (no != null) return no;
      return _json({
        'id': 7, 'name': 'TD3',
        'owner': {'id': 3, 'username': 'salma'},
        'folders': <String>[],
        'updated_at': '2026-12-12 09:40',
        'files': [
          {'path': 'main.py', 'language': 'python', 'content': 'print("hi")\n', 'stdin': '3\n'},
          {'path': 'utils.py', 'language': 'python', 'content': '', 'stdin': ''},
        ],
        'readers': [
          {'id': 41, 'path': 'main.py', 'username': 'amine', 'status': 'accepted'},
        ],
        'comments': [
          {'id': 77, 'path': 'main.py', 'line': 1, 'author': 'amine', 'body': 'use range',
           'resolved': false},
        ],
      });
    }
    if (req.method == 'POST' && path == '/api/admin/users/3/password') {
      passwordPosted = (jsonDecode(req.body) as Map)['password'] as String;
      return granted ? _json({'ok': true}) : _json({'error': 'admin only'}, 403);
    }
    if (req.method == 'DELETE' && path == '/api/admin/users/3') {
      userDeletions++;
      return granted ? _json({'deleted': 3, 'projects': 2, 'threads': 1}) : _json({'error': 'admin only'}, 403);
    }
    if (req.method == 'DELETE' && path == '/api/admin/projects/7') {
      projectDeletions++;
      return granted ? _json({'deleted': 7}) : _json({'error': 'admin only'}, 403);
    }
    // The other four tabs are mounted by the shell and will ask for their own
    // data; a refusal is a state every one of them already handles.
    return _json({'error': 'unexpected ${req.method} $path'}, 400);
  });

  static http.Response _json(Object? data, [int status = 200]) => http.Response(
      jsonEncode(data ?? {}), status, headers: {'content-type': 'application/json'});
}

Future<void> _openAdmin(WidgetTester tester, _FakeAdmin server, {Size surface = const Size(400, 900)}) async {
  tester.view.physicalSize = surface;
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.reset);
  api.client = server.client;
  setSession('jwt-admin', {'id': 4, 'username': 'amine', 'email': 'a@x.tn', 'role': 'admin'});
  await tester.pumpWidget(const MaterialApp(home: AdminScreen()));
  await tester.pumpAndSettle();
}

/// The two columns are only a row when there is room for both, so the test asks
/// where a card was painted rather than whether it exists at all.
Future<void> reveal(WidgetTester tester, Finder target) async {
  if (target.evaluate().isNotEmpty) return;
  await tester.dragUntilVisible(target, find.byType(ListView).first, const Offset(0, -240));
  await tester.pumpAndSettle();
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  tearDown(() {
    api.token = null;
    session.value = null;
  });

  group('the tab itself', () {
    testWidgets('a student never sees it', (tester) async {
      final server = _FakeAdmin();
      api.client = server.client;
      tester.view.physicalSize = const Size(1200, 900);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);
      setSession('jwt', {'id': 3, 'username': 'salma', 'email': 's@x.tn', 'role': 'student'});
      await tester.pumpWidget(const MaterialApp(home: HomeShell()));
      await tester.pumpAndSettle();

      expect(find.byType(NavigationDestination), findsNWidgets(5));
      expect(find.byIcon(Icons.shield_outlined), findsNothing);
    });

    testWidgets('an admin gets it as the sixth destination', (tester) async {
      final server = _FakeAdmin();
      api.client = server.client;
      tester.view.physicalSize = const Size(1200, 900);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);
      setSession('jwt', {'id': 4, 'username': 'amine', 'email': 'a@x.tn', 'role': 'admin'});
      await tester.pumpWidget(const MaterialApp(home: HomeShell()));
      await tester.pumpAndSettle();

      expect(find.byType(NavigationDestination), findsNWidgets(6));
      await tester.tap(find.byIcon(Icons.shield_outlined));
      await tester.pumpAndSettle();

      expect(find.text('Admin'), findsWidgets);
      // a window has room for all six labels, so nothing is faded
      expect(
          tester.widget<NavigationBar>(find.byType(NavigationBar)).labelBehavior,
          NavigationDestinationLabelBehavior.alwaysShow);
      // the five screens the app already had keep their position, so a tab pulse
      // still names the screen each of them listens for
      final bar = tester.widget<NavigationBar>(find.byType(NavigationBar));
      expect(bar.selectedIndex, 5);
      expect(find.text('accounts'), findsOneWidget);
    });

    testWidgets('signing out takes it away without stranding the index', (tester) async {
      final server = _FakeAdmin();
      api.client = server.client;
      tester.view.physicalSize = const Size(1200, 900);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);
      setSession('jwt', {'id': 4, 'username': 'amine', 'email': 'a@x.tn', 'role': 'admin'});
      await tester.pumpWidget(const MaterialApp(home: HomeShell()));
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(Icons.shield_outlined));
      await tester.pumpAndSettle();

      clearSession();
      await tester.pumpAndSettle();

      expect(find.byType(NavigationDestination), findsNWidgets(5));
      final bar = tester.widget<NavigationBar>(find.byType(NavigationBar));
      expect(bar.selectedIndex, lessThan(5));
    });

    testWidgets('six destinations still fit a phone', (tester) async {
      final server = _FakeAdmin();
      api.client = server.client;
      tester.view.physicalSize = const Size(400, 900);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);
      setSession('jwt', {'id': 4, 'username': 'amine', 'email': 'a@x.tn', 'role': 'admin'});
      await tester.pumpWidget(const MaterialApp(home: HomeShell()));
      await tester.pumpAndSettle();

      expect(find.byType(NavigationDestination), findsNWidgets(6));
      // Six destinations on a 400 dp bar: only the selected label is written out,
      // so the icons get the width they need. (The labels of the other tabs are
      // still built, just faded, so this asserts the bar's own decision.)
      expect(
          tester.widget<NavigationBar>(find.byType(NavigationBar)).labelBehavior,
          NavigationDestinationLabelBehavior.onlyShowSelected);
      await tester.tap(find.byIcon(Icons.shield_outlined));
      await tester.pumpAndSettle();

      expect(tester.widget<NavigationBar>(find.byType(NavigationBar)).selectedIndex, 5);
      expect(tester.takeException(), isNull);
    });
  });

  group('the dashboard', () {
    testWidgets('shows the totals the server counted', (tester) async {
      final server = _FakeAdmin();
      await _openAdmin(tester, server);

      expect(find.text('accounts'), findsOneWidget);
      expect(find.text('invites waiting'), findsOneWidget);
      expect(find.text('runs that failed'), findsOneWidget);
      expect(find.text('13'), findsOneWidget);
      expect(
          find.text('Sandbox: 1/2 running, 2 waiting, 96 served, 1 refused, 2 gave up.'),
          findsOneWidget);
      expect(find.text('karim · student'), findsOneWidget);
      await reveal(tester, find.text('Latest runs'));
      expect(find.text('karim · java · Main.java'), findsOneWidget);
      expect(find.text('salma · python · main.py'), findsOneWidget);
    });

    testWidgets('lists every account and every project, not the caller\'s own', (tester) async {
      final server = _FakeAdmin();
      await _openAdmin(tester, server);

      await reveal(tester, find.text('Accounts (2)'));
      expect(find.text('salma'), findsOneWidget);
      expect(find.text('student · 21 runs · 4 quiz tries'), findsOneWidget);
      expect(find.text('admin · 5 runs · 0 quiz tries'), findsOneWidget);
      await reveal(tester, find.text('Projects (1)'));
      expect(find.text('TD3'), findsOneWidget);
      expect(find.text('salma · 2 files · 2026-12-12 09:40'), findsOneWidget);
    });

    testWidgets('a wide window puts the two lists side by side', (tester) async {
      final server = _FakeAdmin();
      await _openAdmin(tester, server, surface: const Size(1200, 900));
      await reveal(tester, find.text('Projects (1)'));

      final accounts = tester.getRect(find.text('Accounts (2)'));
      final projects = tester.getRect(find.text('Projects (1)'));
      expect(projects.top, accounts.top);
      expect(projects.left, greaterThan(accounts.right));
    });

    testWidgets('tapping the tab asks the server again', (tester) async {
      final server = _FakeAdmin();
      tester.view.physicalSize = const Size(400, 900);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);
      api.client = server.client;
      setSession('jwt-admin', {'id': 4, 'username': 'amine', 'email': 'a@x.tn', 'role': 'admin'});
      await tester.pumpWidget(const MaterialApp(home: AdminScreen(tabIndex: 5)));
      await tester.pumpAndSettle();
      final before = server.calls.length;

      tabClock.select(5);
      await tester.pumpAndSettle();

      expect(server.calls.length, greaterThan(before));
      expect(server.calls.where((c) => c.startsWith('GET /api/admin/overview')).length, 2);
    });

    testWidgets('a refusal is shown as what it is', (tester) async {
      final server = _FakeAdmin(granted: false);
      await _openAdmin(tester, server);

      expect(find.text('Nothing to show yet'), findsOneWidget);
      expect(find.text('admin only'), findsOneWidget);
      expect(find.text('accounts'), findsNothing);
    });
  });

  group('one account', () {
    testWidgets('opens with what they own, ran, shared and borrowed', (tester) async {
      final server = _FakeAdmin();
      await _openAdmin(tester, server);
      await reveal(tester, find.text('Accounts (2)'));
      await tester.tap(find.text('salma'));
      await tester.pumpAndSettle();

      expect(find.text('s@x.tn · role student · created 2026-12-01 08:00:00'), findsOneWidget);
      expect(find.text('Temporary password'), findsOneWidget);
      await reveal(tester, find.text('Their projects (2)'));
      expect(find.text('best 80% of 100'), findsOneWidget);
      await reveal(tester, find.text('main.py → amine'));
      expect(find.text('amine → ex1.py'), findsOneWidget);
      await reveal(tester, find.text('tabulate (python)'));
      expect(find.text('expires 2026-12-12 14:00:00'), findsOneWidget);
    });

    testWidgets('a temporary password is posted, then the page re-reads itself', (tester) async {
      final server = _FakeAdmin();
      await _openAdmin(tester, server);
      await reveal(tester, find.text('Accounts (2)'));
      await tester.tap(find.text('salma'));
      await tester.pumpAndSettle();

      await tester.tap(find.text('Temporary password'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), 'Temp1234');
      await tester.tap(find.text('Set it'));
      await tester.pumpAndSettle();

      expect(server.passwordPosted, 'Temp1234');
      expect(find.text('Password set for salma.'), findsOneWidget);
      // the totals came from the server, so they are fetched back rather than edited here
      expect(server.calls.where((c) => c == 'GET /api/admin/users/3').length, 2);
    });

    testWidgets('deletion is confirmed first, and only then asked for', (tester) async {
      final server = _FakeAdmin();
      await _openAdmin(tester, server);
      await reveal(tester, find.text('Accounts (2)'));
      await tester.tap(find.text('salma'));
      await tester.pumpAndSettle();

      await tester.tap(find.text('Delete'));
      await tester.pumpAndSettle();
      expect(
          find.textContaining('2 project(s), 21 run(s) and 1 post(s)'),
          findsOneWidget);
      await tester.tap(find.text('Keep it'));
      await tester.pumpAndSettle();
      expect(server.userDeletions, 0);

      await tester.tap(find.text('Delete'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Delete for good'));
      await tester.pumpAndSettle();

      expect(server.userDeletions, 1);
      // the account is gone, so its own page has nothing left to show and closes
      expect(find.text('Temporary password'), findsNothing);
      expect(find.text('Accounts (2)'), findsOneWidget);
    });
  });

  group('one project', () {
    testWidgets('shows the tree, its readers and its notes', (tester) async {
      final server = _FakeAdmin();
      await _openAdmin(tester, server);
      await reveal(tester, find.text('TD3'));
      await tester.tap(find.text('TD3'));
      await tester.pumpAndSettle();

      expect(find.text('Owner salma · project #7 · saved 2026-12-12 09:40'), findsOneWidget);
      expect(find.text('2 files'), findsOneWidget);
      expect(find.text('main.py → amine'), findsOneWidget);
      expect(find.text('amine on main.py:1'), findsOneWidget);
      expect(find.text('use range'), findsOneWidget);
      expect(find.text('python · 0 lines'), findsOneWidget);
      // folded until asked for, because a 400-line program would push everything else off
      expect(find.text('print("hi")\n'), findsNothing);

      await tester.tap(find.text('main.py'));
      await tester.pumpAndSettle();
      expect(find.text('print("hi")\n'), findsOneWidget);
      expect(find.text('Keyboard input'), findsOneWidget);
    });

    testWidgets('deleting a project the caller does not own is the admin route', (tester) async {
      final server = _FakeAdmin();
      await _openAdmin(tester, server);
      await reveal(tester, find.text('TD3'));
      await tester.tap(find.text('TD3'));
      await tester.pumpAndSettle();

      await tester.tap(find.text('Delete this project'));
      await tester.pumpAndSettle();
      expect(find.textContaining('The owner loses the tree on the account'), findsOneWidget);
      await tester.tap(find.text('Delete for good'));
      await tester.pumpAndSettle();

      expect(server.projectDeletions, 1);
      expect(find.text('Projects (1)'), findsOneWidget);
    });
  });
}

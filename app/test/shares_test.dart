import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:codepad/core/shares.dart';
import 'package:codepad/core/state.dart';
import 'package:codepad/modules/editor/editor_screen.dart';

/// The sharing endpoints, answered from memory. Every call is recorded and the
/// interesting bodies are kept, so a test can assert what the app asked the
/// server for instead of trusting that it assembled the JSON correctly.
class _FakeShares {
  final List<String> calls = [];

  /// GET /api/shares/inbox: one invitation to answer, one already accepted, and
  /// one whose file the owner deleted afterwards.
  List<Map<String, dynamic>> inbox = [
    {
      'id': 12, 'project_id': 4, 'project_name': 'Amine TD', 'path': 'ex3.py',
      'language': 'python', 'owner': {'id': 4, 'username': 'amine'},
      'status': 'invited', 'created_at': '2026-12-12 09:12:00', 'available': true,
    },
    {
      'id': 9, 'project_id': 4, 'project_name': 'Amine TD', 'path': 'ex1.py',
      'language': 'python', 'owner': {'id': 4, 'username': 'amine'},
      'status': 'accepted', 'created_at': '2026-12-11 18:02:00', 'available': true,
    },
    {
      'id': 5, 'project_id': 4, 'project_name': 'Amine TD', 'path': 'old.py',
      'language': 'python', 'owner': {'id': 4, 'username': 'amine'},
      'status': 'invited', 'created_at': '2026-12-01 10:00:00', 'available': false,
    },
  ];

  /// GET /api/shares/sent - what this account handed over.
  List<Map<String, dynamic>> sent = [
    {
      'id': 9, 'project_id': 7, 'path': 'main.py',
      'invitee': {'id': 3, 'username': 'salma'}, 'status': 'accepted',
      'created_at': '2026-12-12 08:00:00', 'comments': 2,
    },
  ];

  /// GET /api/auth/lookup - the picker. Addresses come back masked.
  List<Map<String, dynamic>> people = [
    {'id': 3, 'username': 'salma', 'hint': 'sa…a@es…tn'},
    {'id': 8, 'username': 'ali', 'hint': 'al…i@es…tn'},
  ];

  /// GET /api/shares/file - the document an owner or a reader opens.
  String fileRole = 'reader';
  List<Map<String, dynamic>> notes = [
    {
      'id': 31, 'project_id': 4, 'path': 'ex1.py', 'author_id': 3, 'author': 'salma',
      'line': 2, 'body': 'sum() fails on an empty list?', 'resolved': false,
      'created_at': '2026-12-11 18:30:00',
    },
  ];
  Map<String, dynamic> get file => {
        'project_id': 4,
        'project_name': 'Amine TD',
        'path': 'ex1.py',
        'language': 'python',
        'content': 'def total(values):\n    return sum(values)\n',
        'updated_at': '2026-12-11 18:02:00',
        'role': fileRole,
        'comments': notes,
        if (fileRole == 'owner') 'readers': [
          {'id': 9, 'username': 'salma', 'status': 'accepted'},
        ],
      };

  Map<String, dynamic>? invited;
  Map<String, dynamic>? postedComment;
  String? answered;
  String? revoked;
  String? lookedUp;

  late final MockClient client = MockClient((req) async {
    final path = req.url.path;
    calls.add('${req.method} $path${req.body.isEmpty ? '' : ' ${req.body}'}');
    if (req.method == 'GET' && path == '/api/shares/inbox') {
      final waiting = inbox.where((i) => i['status'] == 'invited' && i['available'] != false).length;
      return _json({'items': inbox, 'unread': waiting});
    }
    if (req.method == 'GET' && path == '/api/shares/sent') return _json({'items': sent});
    if (req.method == 'GET' && path == '/api/shares/file') return _json(file);
    if (req.method == 'GET' && path == '/api/auth/lookup') {
      lookedUp = req.url.queryParameters['q'];
      return _json({'items': people});
    }
    if (req.method == 'POST' && path == '/api/shares') {
      invited = jsonDecode(req.body);
      return _json({'id': 9, 'status': 'invited'}, 201);
    }
    if (req.method == 'POST' && path.endsWith('/answer')) {
      final accept = jsonDecode(req.body)['accept'] == true;
      answered = accept ? 'accept' : 'decline';
      final id = int.parse(path.split('/')[3]);
      inbox = [
        for (final i in inbox)
          if (i['id'] == id) {...i, 'status': accept ? 'accepted' : 'declined'} else i,
      ];
      return _json({'id': id, 'status': accept ? 'accepted' : 'declined'});
    }
    if (req.method == 'POST' && path == '/api/shares/file/comments') {
      postedComment = jsonDecode(req.body);
      notes = [
        ...notes,
        {...postedComment!, 'id': 32, 'author': 'salma', 'resolved': false,
          'created_at': '2026-12-12 10:00:00'},
      ];
      return _json({...postedComment!, 'id': 32, 'author': 'salma'}, 201);
    }
    if (req.method == 'PATCH' && path.startsWith('/api/shares/file/comments/')) {
      final id = int.parse(path.split('/').last);
      final resolved = jsonDecode(req.body)['resolved'] == true;
      notes = [for (final n in notes) if (n['id'] == id) {...n, 'resolved': resolved} else n];
      return _json({'id': id, 'resolved': resolved});
    }
    if (req.method == 'DELETE' && path.startsWith('/api/shares/file/comments/')) {
      final id = int.parse(path.split('/').last);
      notes = notes.where((n) => n['id'] != id).toList();
      return _json({}, 204);
    }
    if (req.method == 'DELETE' && path.startsWith('/api/shares/')) {
      revoked = path.split('/').last;
      sent = sent.where((r) => '${r['id']}' != revoked).toList();
      return _json({}, 204);
    }
    // The Editor pushes the account project before it can share a file.
    if (req.method == 'POST' && path == '/api/projects') {
      return _json({'id': 7, 'name': 'Mon projet'}, 201);
    }
    if (req.method == 'PUT' && path.startsWith('/api/projects/')) {
      return _json({'id': 7, 'name': 'Mon projet'});
    }
    return _json({'error': 'unexpected ${req.method} $path'}, 400);
  });

  static http.Response _json(Object data, [int status = 200]) => http.Response(
      jsonEncode(data), status, headers: {'content-type': 'application/json'});
}

void main() {
  late _FakeShares server;

  setUp(() async {
    SharedPreferences.setMockInitialValues({
      'codepad.project.v2': jsonEncode({
        'files': [
          {'path': 'main.py', 'language': 'python', 'content': 'print("mine")\n'}
        ],
        'folders': <String>[]
      }),
    });
    server = _FakeShares();
    api.client = server.client;
    setSession('jwt-share', {'id': 3, 'username': 'salma', 'role': 'student'});
    // The inbox is a process-wide singleton, so rows left by the previous test
    // would be painted into this one.
    shares.invitations = const [];
    shares.unread = 0;
    shares.error = null;
    shares.busy = false;
  });

  tearDown(() => api.token = null);

  Future<void> openEditor(WidgetTester tester, Size surface) async {
    tester.view.physicalSize = surface;
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();
  }

  Future<void> openShareSheet(WidgetTester tester) async {
    await openEditor(tester, const Size(400, 820));
    await tester.tap(find.byIcon(Icons.ios_share));
    await tester.pumpAndSettle();
  }

  Future<void> openInbox(WidgetTester tester) async {
    await openEditor(tester, const Size(400, 820));
    await tester.tap(find.byIcon(Icons.notifications_none));
    await tester.pumpAndSettle();
  }

  /// The tree, opened, with the shared files already in the inbox.
  Future<void> openTree(WidgetTester tester, Size surface) async {
    await shares.refresh();
    await openEditor(tester, surface);
    await tester.tap(find.byIcon(Icons.folder_open));
    await tester.pumpAndSettle();
  }

  group('the inbox', () {
    test('separates what waits for an answer from what can be read', () async {
      await shares.refresh();
      expect(server.calls, contains('GET /api/shares/inbox'));
      expect(shares.unread, 1);
      expect(shares.waiting.map((i) => i.path), ['ex3.py']);
      expect(shares.readable.map((i) => i.path), ['ex1.py']);
      expect(shares.waiting.single.owner, 'amine');
      // A deleted file stays visible as news but must never offer to open.
      expect(shares.invitations.firstWhere((i) => i.path == 'old.py').available, isFalse);
    });

    test('an answer is posted and the list taken again', () async {
      await shares.answer(12, true);
      expect(server.calls, contains('POST /api/shares/12/answer {"accept":true}'));
      expect(shares.waiting, isEmpty);
      expect(shares.readable.map((i) => i.path), containsAll(['ex3.py', 'ex1.py']));
    });

    test('a server that is switched off is reported, not thrown', () async {
      api.client = MockClient((_) async => throw http.ClientException('offline'));
      await shares.refresh();
      expect(shares.error, 'Cannot reach the server.');
      expect(shares.unread, 0);
    });
  });

  group('the editor', () {
    testWidgets('carries a share button and a bell that counts invitations',
        (tester) async {
      await openEditor(tester, const Size(400, 820));
      expect(find.byIcon(Icons.ios_share), findsOneWidget);
      expect(find.byIcon(Icons.notifications_none), findsOneWidget);
      expect(find.widgetWithText(Badge, '1'), findsNothing);

      await shares.refresh();
      await tester.pumpAndSettle();
      // The badge is the only place a student learns somebody is waiting on them.
      expect(find.widgetWithText(Badge, '1'), findsOneWidget);
    });

    testWidgets('an accepted file appears in the tree, marked read only',
        (tester) async {
      await openTree(tester, const Size(400, 820));

      expect(find.text('Shared with me (1)'), findsOneWidget);
      expect(find.text('ex1.py'), findsOneWidget);
      expect(find.text('from amine · read only'), findsOneWidget);
      // It is a permission, not a copy: it never joins the local files, and an
      // invitation that was not answered yet is not a file.
      expect(find.text('main.py'), findsWidgets);
      expect(find.textContaining('ex3.py'), findsNothing);
    });

    testWidgets('sharing a file pushes it to the account first', (tester) async {
      await openShareSheet(tester);
      expect(server.calls.any((c) => c.startsWith('POST /api/projects ')), isTrue);
      expect(find.text('Share main.py'), findsOneWidget);
      expect(find.textContaining('A reader opens the copy that is on the account'),
          findsOneWidget);
    });

    testWidgets('without an account it says what to do and calls nothing',
        (tester) async {
      clearSession();
      await openEditor(tester, const Size(400, 820));
      await tester.tap(find.byIcon(Icons.ios_share));
      await tester.pumpAndSettle();

      expect(find.textContaining('Sign in in the Users tab'), findsOneWidget);
      expect(server.calls.where((c) => c.contains('shares')), isEmpty);
    });
  });

  group('the owner sheet', () {
    testWidgets('offers names from the picker and invites the chosen one',
        (tester) async {
      await openShareSheet(tester);
      await tester.enterText(find.widgetWithText(TextField, 'Name or email'), 'ali');
      await tester.pump(const Duration(milliseconds: 400));
      await tester.pumpAndSettle();

      expect(server.lookedUp, 'ali');
      // The one already invited is not offered again, only the other match.
      expect(find.text('al…i@es…tn'), findsOneWidget);
      expect(find.text('sa…a@es…tn'), findsNothing);
      expect(find.text('salma'), findsOneWidget);
      expect(find.widgetWithText(FilledButton, 'Invite'), findsOneWidget);

      await tester.tap(find.widgetWithText(FilledButton, 'Invite'));
      await tester.pumpAndSettle();

      expect(server.invited, {'project_id': 7, 'path': 'main.py', 'to': 'ali'});
      expect(find.textContaining('ali can see an invitation in their bell'),
          findsOneWidget);
    });

    testWidgets('a name typed by hand is invited without the picker',
        (tester) async {
      await openShareSheet(tester);
      server.people = const [];
      await tester.enterText(find.widgetWithText(TextField, 'Name or email'), 'amine');
      await tester.pump(const Duration(milliseconds: 400));
      await tester.pumpAndSettle();
      expect(find.textContaining('No account matches that yet'), findsOneWidget);

      await tester.testTextInput.receiveAction(TextInputAction.done);
      await tester.pumpAndSettle();

      expect(server.invited, {'project_id': 7, 'path': 'main.py', 'to': 'amine'});
    });

    testWidgets('lists who may read the file and takes the permission back',
        (tester) async {
      await openShareSheet(tester);
      expect(find.text('Can see this file (1)'), findsOneWidget);
      expect(find.text('salma'), findsOneWidget);
      expect(find.text('reader · 2 notes'), findsOneWidget);

      await tester.tap(find.byIcon(Icons.person_remove_alt_1_outlined));
      await tester.pumpAndSettle();

      expect(server.revoked, '9');
      expect(find.text('Nobody yet.'), findsOneWidget);
      expect(find.textContaining('salma can no longer open main.py'), findsOneWidget);
    });

    testWidgets('opens the file to read the notes on it', (tester) async {
      server.fileRole = 'owner';
      await openShareSheet(tester);
      await tester.tap(find.text('Open the file to read the notes'));
      await tester.pumpAndSettle();

      expect(find.textContaining('You own this. 1 reader invited'), findsOneWidget);
      expect(find.text('sum() fails on an empty list?'), findsOneWidget);
      // The owner sees the roster; the chip is the reader's name.
      expect(find.text('salma'), findsWidgets);
    });
  });

  group('the bell', () {
    testWidgets('asks about an invitation and then offers the file', (tester) async {
      await openInbox(tester);
      expect(find.text('Waiting for your answer (1)'), findsOneWidget);
      expect(find.text('amine wants you to read'), findsOneWidget);
      expect(find.text('You can read (1)'), findsOneWidget);
      // An invitation whose file the owner deleted has no buttons.
      expect(find.text('the owner deleted this file'), findsOneWidget);

      await tester.tap(find.widgetWithText(FilledButton, 'Accept'));
      await tester.pumpAndSettle();

      expect(server.answered, 'accept');
      expect(find.text('Waiting for your answer'), findsNothing);
      expect(find.text('You can read (2)'), findsOneWidget);
    });

    testWidgets('a decline is sent as an answer too', (tester) async {
      await openInbox(tester);
      await tester.tap(find.widgetWithText(OutlinedButton, 'Decline'));
      await tester.pumpAndSettle();
      expect(server.answered, 'decline');
      expect(find.text('Waiting for your answer'), findsNothing);
    });
  });

  group('the shared file', () {
    Future<void> openAsReader(WidgetTester tester) async {
      await openTree(tester, const Size(400, 820));
      await tester.tap(find.text('ex1.py'));
      await tester.pumpAndSettle();
    }

    testWidgets('shows the owner code, exactly, and says it is read only',
        (tester) async {
      await openAsReader(tester);
      expect(find.text('def total(values):'), findsOneWidget);
      expect(find.text('    return sum(values)'), findsOneWidget);
      expect(find.textContaining('Read-only copy from Amine TD. 2 lines · 1 note.'),
          findsOneWidget);
      // A reader has no business seeing who else may read the file.
      expect(find.text('salma'), findsNothing);
    });

    testWidgets('a note is anchored to the line that was tapped', (tester) async {
      await openAsReader(tester);
      await tester.tap(find.text('2'));
      await tester.pumpAndSettle();
      expect(find.text('line 2'), findsOneWidget);

      await tester.enterText(find.byType(TextField), 'why not a loop?');
      await tester.tap(find.byIcon(Icons.send_outlined));
      await tester.pumpAndSettle();

      expect(server.postedComment,
          {'project_id': 4, 'path': 'ex1.py', 'line': 2, 'body': 'why not a loop?'});
      expect(find.text('why not a loop?'), findsOneWidget);
    });

    testWidgets('the owner can close a thread a reader raised', (tester) async {
      server.fileRole = 'owner';
      await openAsReader(tester);
      await tester.tap(find.text('Notes'));
      await tester.pumpAndSettle();

      expect(find.text('sum() fails on an empty list?'), findsOneWidget);
      expect(find.text('salma · line 2 · 2026-12-11 18:30:00'), findsOneWidget);

      await tester.tap(find.byTooltip('Mark as answered'));
      await tester.pumpAndSettle();

      expect(server.calls,
          contains('PATCH /api/shares/file/comments/31 {"resolved":true}'));
    });

    testWidgets('a file that stopped being shared says so', (tester) async {
      await openTree(tester, const Size(400, 820));
      api.client = MockClient((_) async => _FakeShares._json({'error': 'file not found'}, 404));
      await tester.tap(find.text('ex1.py'));
      await tester.pumpAndSettle();
      expect(find.text('This file is no longer shared with you.'), findsOneWidget);
    });
  });

  group('the surface it is drawn on', () {
    testWidgets('a phone gets a bottom sheet, a desktop a window', (tester) async {
      await openInbox(tester);
      expect(find.byType(BottomSheet), findsOneWidget);
      expect(find.byType(Dialog), findsNothing);
      await tester.tap(find.byIcon(Icons.close));
      await tester.pumpAndSettle();

      await openEditor(tester, const Size(1200, 800));
      await tester.tap(find.byIcon(Icons.notifications_none));
      await tester.pumpAndSettle();
      expect(find.byType(Dialog), findsOneWidget);
      expect(find.byType(BottomSheet), findsNothing);
      // The same rows either way: the layout changed, not the feature.
      expect(find.text('Waiting for your answer (1)'), findsOneWidget);
    });

    testWidgets('a wide reader gets the code and the notes side by side',
        (tester) async {
      await openTree(tester, const Size(1200, 800));
      await tester.tap(find.text('ex1.py'));
      await tester.pumpAndSettle();

      expect(find.text('def total(values):'), findsOneWidget);
      expect(find.text('sum() fails on an empty list?'), findsOneWidget);
      // No Code/Notes switch when both already fit.
      expect(find.byType(SegmentedButton<bool>), findsNothing);
    });
  });
}

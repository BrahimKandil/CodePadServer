import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:codepad/core/state.dart';
import 'package:codepad/modules/users/users_screen.dart';

Future<void> flush() => Future<void>.delayed(Duration.zero);

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    clearSession();
  });

  test('a signed-in session survives a reload', () async {
    setSession('jwt-1', {'email': 'a@b.c'});
    await flush();

    // what a page reload looks like to the app
    api.token = null;
    session.value = null;
    await restoreSession();

    expect(api.token, 'jwt-1');
    expect(session.value?['email'], 'a@b.c');
  });

  test('signing out drops the stored token', () async {
    setSession('jwt-2', null);
    await flush();
    clearSession();
    await flush();

    api.token = null;
    await restoreSession();
    expect(api.token, isNull);
  });

  test('a broken stored session is discarded, not thrown on', () async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('codepad.session.v1', 'not json');
    await restoreSession();
    expect(api.token, isNull);
  });

  testWidgets('the signed-in account can edit itself', (tester) async {
    setSession('jwt-3', {
      'id': 4,
      'username': 'salma',
      'email': 'salma@codepad.dev',
      'role': 'student'
    });

    await tester.pumpWidget(const MaterialApp(home: UsersScreen()));
    await tester.pumpAndSettle();

    expect(find.text('salma'), findsWidgets);
    // These fields used not to exist: the role, the e-mail and the password
    // were columns nobody could change from the app.
    expect(find.text('Account settings'), findsOneWidget);
    expect(find.text('Change password'), findsOneWidget);
    expect(find.text('Admin · accounts'), findsNothing);
  });

  testWidgets('an admin sees the account roster', (tester) async {
    setSession('jwt-4', {
      'id': 1,
      'username': 'membre1',
      'email': 'membre1@codepad.dev',
      'role': 'admin'
    });

    await tester.pumpWidget(const MaterialApp(home: UsersScreen()));
    await tester.pumpAndSettle();

    // A ListView only builds what is on screen, so the admin card has to be
    // scrolled to before it can be found.
    await tester.dragUntilVisible(
      find.text('Admin · accounts'),
      find.byType(ListView),
      const Offset(0, -120),
    );
    await tester.pumpAndSettle();

    expect(find.text('Admin · accounts'), findsOneWidget);
    expect(find.text('Load'), findsOneWidget);
  });
}

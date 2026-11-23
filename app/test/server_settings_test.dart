import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:codepad/core/api_client.dart';
import 'package:codepad/core/server_screen.dart';
import 'package:codepad/core/server_settings.dart';
import 'package:codepad/core/state.dart';

/// The address is chosen on the device now, so these tests cover what gets
/// accepted, that it is remembered, and that a running app really switches
/// over without a rebuild.
void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    api.baseUrl = defaultBaseUrl;
    api.token = null;
  });
  tearDown(() => api.client = http.Client());

  group('normalizeBaseUrl', () {
    test('a bare host and port becomes an http origin', () {
      expect(normalizeBaseUrl(' 192.168.1.5:3000/ '), 'http://192.168.1.5:3000');
      expect(normalizeBaseUrl('localhost:3000'), 'http://localhost:3000');
    });

    test('https and an implied port keep the scheme, drop the path', () {
      expect(normalizeBaseUrl('https://codepad.example/api/'), 'https://codepad.example');
      expect(normalizeBaseUrl('http://10.0.0.9:80'), 'http://10.0.0.9');
    });

    test('what cannot be dialed is refused', () {
      expect(normalizeBaseUrl(''), isNull);
      expect(normalizeBaseUrl('   '), isNull);
      expect(normalizeBaseUrl('not an address'), isNull);
      expect(normalizeBaseUrl('ftp://nowhere'), isNull);
    });
  });

  group('remembering', () {
    test('save points the shared client at the new host and keeps it', () async {
      await ServerSettings.save('192.168.100.46:3000');
      expect(api.baseUrl, 'http://192.168.100.46:3000');
      expect(await ServerSettings.saved(), 'http://192.168.100.46:3000');

      // A second launch of the app: the saved value wins over the default.
      api.baseUrl = defaultBaseUrl;
      await ServerSettings.restore();
      expect(api.baseUrl, 'http://192.168.100.46:3000');
    });

    test('reset goes back to what the build was compiled with', () async {
      await ServerSettings.save('10.0.0.5:3000');
      await ServerSettings.reset();
      expect(api.baseUrl, defaultBaseUrl);
      expect(await ServerSettings.saved(), isNull);
    });

    test('an unusable address changes nothing', () async {
      await ServerSettings.save('   ');
      expect(api.baseUrl, defaultBaseUrl);
      expect(await ServerSettings.saved(), isNull);
    });

    test('requests go to the chosen host', () async {
      final seen = <Uri>[];
      api.client = MockClient((request) async {
        seen.add(request.url);
        return http.Response('{"ok":true}', 200);
      });
      await ServerSettings.save('192.168.100.46:3000');
      await api.get('/api/health');
      expect(seen.single.toString(), 'http://192.168.100.46:3000/api/health');
    });
  });

  group('the screen', () {
    Future<void> open(WidgetTester tester, http.Client client) async {
      await tester.pumpWidget(MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: Center(
              child: TextButton(
                onPressed: () => Navigator.of(context).push(MaterialPageRoute(
                  builder: (_) => ServerScreen(client: client),
                )),
                child: const Text('open'),
              ),
            ),
          ),
        ),
      ));
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
    }

    testWidgets('the test button reports a server that answers', (tester) async {
      final client = MockClient((request) async {
        if (request.url.path == '/health') return http.Response('{"status":"ok"}', 200);
        return http.Response('nope', 404);
      });
      await open(tester, client);

      await tester.enterText(find.byType(TextField), '192.168.100.46:3000');
      await tester.tap(find.text('Test'));
      await tester.pumpAndSettle();

      expect(find.textContaining('CodePad server answered'), findsOneWidget);
      expect(find.textContaining('Nothing answered'), findsNothing);
    });

    testWidgets('a server that does not answer says so, and nothing is saved',
        (tester) async {
      final client = MockClient((request) async => http.Response('', 500));
      await open(tester, client);

      await tester.enterText(find.byType(TextField), '192.168.99.99:3000');
      await tester.tap(find.text('Test'));
      await tester.pumpAndSettle();

      expect(find.textContaining('Something answered, but not the server'), findsOneWidget);
      expect(api.baseUrl, defaultBaseUrl);
    });

    testWidgets('using an address switches the app over at once', (tester) async {
      final client = MockClient((request) async => http.Response('{"status":"ok"}', 200));
      await open(tester, client);

      await tester.enterText(find.byType(TextField), 'http://10.0.0.7:3000/');
      await tester.tap(find.text('Use this address'));
      await tester.pumpAndSettle();

      expect(api.baseUrl, 'http://10.0.0.7:3000');
      expect(find.textContaining('now use'), findsOneWidget);
      expect(await ServerSettings.saved(), 'http://10.0.0.7:3000');
    });

    testWidgets('a half-typed address is not saved', (tester) async {
      final client = MockClient((request) async => http.Response('', 200));
      await open(tester, client);

      await tester.enterText(find.byType(TextField), 'http://');
      await tester.tap(find.text('Use this address'));
      await tester.pumpAndSettle();

      expect(api.baseUrl, defaultBaseUrl);
      expect(find.textContaining('Give a host'), findsOneWidget);
    });
  });
}

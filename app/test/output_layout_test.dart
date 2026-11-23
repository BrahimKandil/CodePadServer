import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:codepad/modules/editor/editor_screen.dart';
import 'package:codepad/modules/editor/highlight_field.dart';

/// The console shares the screen with the code, and how much of the share it
/// takes is what makes the app usable on a phone or not: these tests fix the
/// default for each surface, the drag that changes it, and the memory of it.
void main() {
  const handle = Key('outputHandle');
  const log = 'Output appears here after Run.';

  Future<void> open(WidgetTester tester, Size surface, {Map<String, Object> extra = const {}}) async {
    tester.view.physicalSize = surface;
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);
    SharedPreferences.setMockInitialValues({
      'codepad.project.v2': jsonEncode({
        'files': [
          {'path': 'main.py', 'language': 'python', 'content': 'print("hello")\n'}
        ],
        'folders': <String>[]
      }),
      ...extra,
    });
    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();
  }

  double editorHeight(WidgetTester tester) =>
      tester.getSize(find.byType(HighlightField)).height;

  testWidgets('a phone starts with the console folded so the code fits', (tester) async {
    await open(tester, const Size(400, 820));
    expect(find.text(log), findsNothing);
    expect(find.byIcon(Icons.keyboard_arrow_up), findsOneWidget);
    expect(editorHeight(tester), greaterThan(400));
  });

  testWidgets('a wide screen keeps the console open by default', (tester) async {
    await open(tester, const Size(1200, 800));
    expect(find.text(log), findsOneWidget);
    expect(find.byIcon(Icons.keyboard_arrow_down), findsOneWidget);
  });

  testWidgets('dragging the grip up takes height from the editor', (tester) async {
    await open(tester, const Size(1200, 800));
    final before = editorHeight(tester);

    await tester.drag(find.byKey(handle), const Offset(0, -120));
    await tester.pumpAndSettle();

    // A synthetic drag loses its first touch-slop pixels, so the growth is
    // checked as a range rather than the exact 120.
    expect(editorHeight(tester), lessThan(before - 60));
    expect(editorHeight(tester), greaterThan(before - 130));
    final prefs = await SharedPreferences.getInstance();
    final stored = jsonDecode(prefs.getString('codepad.layout.v1')!) as Map;
    expect(stored['collapsed'], false);
    expect(stored['height'], greaterThan(200));
  });

  testWidgets('the chevron folds the console and that choice is remembered', (tester) async {
    await open(tester, const Size(1200, 800));
    await tester.tap(find.byIcon(Icons.keyboard_arrow_down));
    await tester.pumpAndSettle();

    expect(find.text(log), findsNothing);
    final prefs = await SharedPreferences.getInstance();
    expect(jsonDecode(prefs.getString('codepad.layout.v1')!)['collapsed'], true);
  });

  testWidgets('a folded layout is reloaded folded', (tester) async {
    await open(tester, const Size(1200, 800),
        extra: {'codepad.layout.v1': jsonEncode({'height': 300, 'collapsed': true})});
    expect(find.text(log), findsNothing);
    expect(find.byIcon(Icons.keyboard_arrow_up), findsOneWidget);
  });

  testWidgets('the console cannot swallow more than two fifths of the screen',
      (tester) async {
    await open(tester, const Size(1200, 800));
    await tester.drag(find.byKey(handle), const Offset(0, -600));
    await tester.pumpAndSettle();
    expect(editorHeight(tester), greaterThan(200));
  });

  testWidgets('a phone that opened the console keeps it open', (tester) async {
    await open(tester, const Size(400, 820),
        extra: {'codepad.layout.v1': jsonEncode({'height': 220, 'collapsed': false})});
    expect(find.text(log), findsOneWidget);
  });
}

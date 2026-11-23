import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:codepad/modules/editor/editor_screen.dart';
import 'package:codepad/modules/editor/highlight_field.dart';

/// The coloured layer and the transparent input are two layouts of the same
/// text: the caret only looks right while both put a glyph at the same pixel.
/// These tests compare the caret rect the input actually draws with the
/// position the coloured layer paints for the same offset.
void main() {
  const long = '<p>alpha beta gamma delta epsilon zeta eta theta iota kappa '
      'lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega '
      'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda</p>';
  const source =
      '<!DOCTYPE html>\n<html>\n<head>\n  <title>Demo</title>\n</head>\n<body>\n$long\n</body>\n</html>\n';

  Future<void> open(WidgetTester tester, double scale) async {
    SharedPreferences.setMockInitialValues({
      'codepad.project.v2': jsonEncode({
        'files': [
          {'path': 'index.html', 'language': 'html', 'content': source}
        ],
        'folders': <String>[]
      })
    });
    await tester.pumpWidget(MaterialApp(
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(context).copyWith(
          textScaler: TextScaler.linear(scale),
        ),
        child: child!,
      ),
      home: const EditorScreen(),
    ));
    await tester.pumpAndSettle();
  }

  ({double dx, double dy}) caretDelta(WidgetTester tester, int offset) {
    final field = tester
        .state<EditableTextState>(
          find
              .descendant(
                  of: find.byType(HighlightField), matching: find.byType(EditableText))
              .first,
        )
        .renderEditable;
    final overlay = tester.renderObject<RenderParagraph>(
      find.descendant(of: find.byType(HighlightField), matching: find.byType(RichText)).first,
    );

    final position = TextPosition(offset: offset);
    final caret = field.getLocalRectForCaret(position).topLeft;
    final painted = overlay.getOffsetForCaret(position, Rect.zero);
    final fromField = field.localToGlobal(caret);
    final fromOverlay = overlay.localToGlobal(painted);
    return (dx: fromField.dx - fromOverlay.dx, dy: fromField.dy - fromOverlay.dy);
  }

  testWidgets('the caret sits on the glyph the coloured layer paints', (tester) async {
    await open(tester, 1.0);
    final code = find
        .descendant(of: find.byType(HighlightField), matching: find.byType(EditableText))
        .first;
    // somewhere after the wrapped line, where any metric mismatch accumulates
    await tester.tap(code);
    await tester.pumpAndSettle();
    const offset = source.length - 20;
    final d = caretDelta(tester, offset);
    expect(d.dx.abs(), lessThan(0.75), reason: 'horizontal drift ${d.dx} px at offset $offset');
    expect(d.dy.abs(), lessThan(0.75), reason: 'vertical drift ${d.dy} px at offset $offset');
  });

  testWidgets('a user font scale moves both layers together', (tester) async {
    await open(tester, 1.3);
    const offset = source.length - 20;
    final d = caretDelta(tester, offset);
    expect(d.dx.abs(), lessThan(0.75), reason: 'horizontal drift ${d.dx} px at 1.3x text');
    expect(d.dy.abs(), lessThan(0.75), reason: 'vertical drift ${d.dy} px at 1.3x text');
  });
}

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:codepad/core/app_theme.dart';
import 'package:codepad/modules/editor/highlight_field.dart';

void main() {
  testWidgets('the painted layer carries its own colour, not the default black', (tester) async {
    final controller = TextEditingController(text: '# note\ndef greet():\n    x = 1\n');
    final focus = FocusNode();
    final scroll = ScrollController();

    await tester.pumpWidget(MaterialApp(
      theme: AppTheme.dark(),
      home: Scaffold(
        body: Container(
          color: const Color(0xFF0D1117),
          child: HighlightField(
            controller: controller,
            language: 'python',
            focusNode: focus,
            scrollController: scroll,
            onCaret: (_) {},
          ),
        ),
      ),
    ));
    await tester.pumpAndSettle();

    final rich = tester.widgetList<RichText>(
      find.descendant(of: find.byType(HighlightField), matching: find.byType(RichText)),
    ).first;
    expect(rich.text.style!.color, kCodeForeground);

    final field = tester.widget<EditableText>(
      find.descendant(of: find.byType(HighlightField), matching: find.byType(EditableText)),
    );
    expect(field.style.color!.a, 0, reason: 'input text must stay invisible');

    final input = tester.widget<TextField>(
      find.descendant(of: find.byType(HighlightField), matching: find.byType(TextField)),
    );
    expect(input.decoration!.filled, isFalse,
        reason: 'a filled decoration paints over the highlighted layer');

    controller.dispose();
    focus.dispose();
    scroll.dispose();
  });

  testWidgets('the painted layer follows an edit in the middle of the buffer',
      (tester) async {
    final controller = TextEditingController(text: 'def greet():\n    return 1\n');
    final focus = FocusNode();
    final scroll = ScrollController();

    Future<String> paint() async {
      await tester.pumpWidget(MaterialApp(
        theme: AppTheme.dark(),
        home: Scaffold(
          body: HighlightField(
            controller: controller,
            language: 'python',
            focusNode: focus,
            scrollController: scroll,
            onCaret: (_) {},
          ),
        ),
      ));
      await tester.pumpAndSettle();
      return tester.widgetList<RichText>(find
              .descendant(
                  of: find.byType(HighlightField), matching: find.byType(RichText)))
          .first
          .text
          .toPlainText();
    }

    await paint();

    controller.value = const TextEditingValue(
      text: 'def greet():\n    print(1)\n    return 1\n',
      selection: TextSelection.collapsed(offset: 24),
    );
    final painted = await paint();
    expect(painted, contains('print(1)'));
    expect(painted, isNot(equals('def greet():\n    return 1\n')),
        reason: 'the cached colouring froze on the previous buffer');

    controller.dispose();
    focus.dispose();
    scroll.dispose();
  });

  testWidgets('a caret that has not moved is reported once', (tester) async {
    final controller = TextEditingController(text: 'def greet():\n    return 1\n')
      ..selection = const TextSelection.collapsed(offset: 20);
    final focus = FocusNode();
    final scroll = ScrollController();
    final reports = <CaretInfo>[];

    Widget app() => MaterialApp(
          theme: AppTheme.dark(),
          home: Scaffold(
            body: HighlightField(
              controller: controller,
              language: 'python',
              focusNode: focus,
              scrollController: scroll,
              onCaret: reports.add,
            ),
          ),
        );

    await tester.pumpWidget(app());
    await tester.pumpAndSettle();
    final settled = reports.length;
    expect(settled, greaterThan(0));

    // A rebuild with nothing moved must not feed the editor again: that is what
    // keeps one keystroke from turning into an endless chain of frames.
    await tester.pumpWidget(app());
    await tester.pumpAndSettle();
    expect(reports.length, settled);

    controller.value = const TextEditingValue(
      text: 'def greet():\n    return 2\n',
      selection: TextSelection.collapsed(offset: 25),
    );
    await tester.pumpWidget(app());
    await tester.pumpAndSettle();
    expect(reports.length, greaterThan(settled));
    expect(reports.last.textBefore, 'def greet():\n    return 2');
    expect(reports.last.offset, 25);

    controller.dispose();
    focus.dispose();
    scroll.dispose();
  });
}

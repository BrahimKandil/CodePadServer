import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:codepad/modules/editor/editor_screen.dart';
import 'package:codepad/modules/editor/highlight_field.dart';

void pumpProject(SharedPreferences prefs, List<Map<String, dynamic>> files,
    {List<String> folders = const []}) {
  prefs.setString('codepad.project.v2',
      jsonEncode({'files': files, 'folders': folders}));
}

Future<void> openDrawer(WidgetTester tester) async {
  await tester.tap(find.byIcon(Icons.folder_open));
  await tester.pumpAndSettle();
}

Finder codeField(WidgetTester tester) => find
    .descendant(of: find.byType(HighlightField), matching: find.byType(TextField));

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  testWidgets('empty project offers to create a file', (tester) async {
    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();
    await openDrawer(tester);
    expect(find.textContaining('No files yet.'), findsOneWidget);
  });

  testWidgets('new file dialog creates main.py in the tree', (tester) async {
    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();
    await openDrawer(tester);

    await tester.tap(find.byIcon(Icons.note_add_outlined));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Create'));
    await tester.pumpAndSettle();

    expect(find.text('main.py'), findsWidgets);
    expect(find.textContaining('Hello from CodePad'), findsWidgets);
  });

  testWidgets('folders group their files and collapse', (tester) async {
    final prefs = await SharedPreferences.getInstance();
    pumpProject(prefs, [
      {'path': 'main.py', 'language': 'python', 'content': 'print(1)\n'},
      {'path': 'src/util.py', 'language': 'python', 'content': 'def helper():\n    return 2\n'},
    ], folders: ['src']);

    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();
    await openDrawer(tester);

    expect(find.text('root'), findsOneWidget);
    expect(find.text('src'), findsOneWidget);
    expect(find.text('util.py'), findsOneWidget);

    await tester.tap(find.text('src'));
    await tester.pumpAndSettle();
    expect(find.text('util.py'), findsNothing);

    await tester.tap(find.text('src'));
    await tester.pumpAndSettle();
    expect(find.text('util.py'), findsOneWidget);
  });

  testWidgets('switching files with edits asks to save', (tester) async {
    final prefs = await SharedPreferences.getInstance();
    pumpProject(prefs, [
      {'path': 'main.py', 'language': 'python', 'content': 'print(1)\n'},
      {'path': 'other.py', 'language': 'python', 'content': 'print(2)\n'},
    ]);

    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();
    expect(find.textContaining('print(1)'), findsWidgets);

    await tester.enterText(codeField(tester), 'print(1)\nprint("dirty")\n');
    await tester.pumpAndSettle();

    await openDrawer(tester);
    await tester.tap(find.text('other.py'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Save changes to main.py'), findsOneWidget);

    await tester.tap(find.text('Discard'));
    await tester.pumpAndSettle();
    expect(find.text('other.py'), findsWidgets);
    expect(find.textContaining('print(2)'), findsWidgets);
  });

  testWidgets('typing a sibling symbol suggests the import', (tester) async {
    final prefs = await SharedPreferences.getInstance();
    pumpProject(prefs, [
      {'path': 'main.py', 'language': 'python', 'content': '\n'},
      {'path': 'main2.py', 'language': 'python', 'content': 'class Book:\n    pass\n'},
    ]);

    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();

    await tester.tap(codeField(tester));
    await tester.pumpAndSettle();
    await tester.enterText(codeField(tester), 'b = Boo');
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    await tester.pumpAndSettle();

    expect(find.text('Book'), findsWidgets);
    expect(find.text('needs import'), findsOneWidget);

    await tester.tap(find.widgetWithText(InkWell, 'Book'));
    await tester.pumpAndSettle();

    expect(find.textContaining('from main2 import Book'), findsWidgets);
  });

  testWidgets('undefined sibling name raises a one-click diagnostic', (tester) async {
    final prefs = await SharedPreferences.getInstance();
    pumpProject(prefs, [
      {
        'path': 'main.py',
        'language': 'python',
        'content': 'b = Book("Dune")\nprint(b)\n',
      },
      {'path': 'main2.py', 'language': 'python', 'content': 'class Book:\n    pass\n'},
    ]);

    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();
    await tester.pump(const Duration(milliseconds: 400));
    await tester.pumpAndSettle();

    expect(find.textContaining('Book is used but not imported'), findsOneWidget);
    await tester.tap(find.text('Add import'));
    await tester.pumpAndSettle();
    final field = tester.widget<TextField>(codeField(tester));
    expect(field.controller!.text, 'from main2 import Book\nb = Book("Dune")\nprint(b)\n');
  });

  testWidgets('a missing bracket is reported with a chip that jumps to it',
      (tester) async {
    final prefs = await SharedPreferences.getInstance();
    pumpProject(prefs, [
      {
        'path': 'main.py',
        'language': 'python',
        'content': 'x = 1\nprint(len("abc")\n',
      },
    ]);

    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();
    await tester.pump(const Duration(milliseconds: 400));
    await tester.pumpAndSettle();

    expect(find.text('The ( is never closed'), findsOneWidget);

    await tester.tap(find.text('Ln 2'));
    await tester.pumpAndSettle();

    final after = tester.widget<TextField>(codeField(tester)).controller!;
    expect(after.selection.baseOffset, 'x = 1\n'.length);
  });

  testWidgets('a mistyped name is reported before running, with the spelling',
      (tester) async {
    final prefs = await SharedPreferences.getInstance();
    pumpProject(prefs, [
      {
        'path': 'main.py',
        'language': 'python',
        'content': 'zeros = [0, 0]\nprut int(zeros)\n',
      },
    ]);

    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();
    await tester.pump(const Duration(milliseconds: 400));
    await tester.pumpAndSettle();

    expect(find.text('prut is not defined. Did you mean print?'), findsOneWidget);
  });

  testWidgets('Tab with no suggestion open indents instead of leaving the field',
      (tester) async {
    final prefs = await SharedPreferences.getInstance();
    pumpProject(prefs, [
      {'path': 'main.py', 'language': 'python', 'content': 'def f():\n'},
    ]);

    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();
    await tester.tap(codeField(tester));
    await tester.pumpAndSettle();

    final controller = tester.widget<TextField>(codeField(tester)).controller!;
    controller.value = const TextEditingValue(
      text: 'def f():\n',
      selection: TextSelection.collapsed(offset: 9),
    );
    await tester.pump();

    await tester.sendKeyEvent(LogicalKeyboardKey.tab);
    await tester.pumpAndSettle();

    expect(controller.text, 'def f():\n    ');
    expect(controller.selection.baseOffset, 13);
    expect(Focus.of(tester.element(codeField(tester))).hasFocus, isTrue);

    // A second Tab steps to the next multiple of four.
    await tester.sendKeyEvent(LogicalKeyboardKey.tab);
    await tester.pumpAndSettle();
    expect(controller.text, 'def f():\n        ');

    // The caret sits at the end of a line of code: the line is indented, it
    // is not padded with blanks nobody can see.
    controller.value = const TextEditingValue(
      text: 'print(calc(5,2))',
      selection: TextSelection.collapsed(offset: 16),
    );
    await tester.pump();
    await tester.sendKeyEvent(LogicalKeyboardKey.tab);
    await tester.pumpAndSettle();
    expect(controller.text, '    print(calc(5,2))');
    expect(controller.selection.baseOffset, 20);
    expect(controller.text.endsWith(' '), isFalse,
        reason: 'a Tab at the end of a line left invisible blanks behind');

    // Partway into an indented line the same rule applies: indentation, never
    // padding.
    controller.value = const TextEditingValue(
      text: '    return a**b',
      selection: TextSelection.collapsed(offset: 15),
    );
    await tester.pump();
    await tester.sendKeyEvent(LogicalKeyboardKey.tab);
    await tester.pumpAndSettle();
    expect(controller.text, '        return a**b');
    expect(controller.selection.baseOffset, 19);
  });

  testWidgets('running html inlines css and js into the preview', (tester) async {
    final prefs = await SharedPreferences.getInstance();
    pumpProject(prefs, [
      {
        'path': 'index.html',
        'language': 'html',
        'content': '<link rel="stylesheet" href="style.css">\n<script src="app.js"></script>\n',
      },
      {'path': 'style.css', 'language': 'css', 'content': 'body{color:red}'},
      {'path': 'app.js', 'language': 'javascript', 'content': 'console.log("x");'},
    ]);

    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Run'));
    await tester.pumpAndSettle();

    // the desktop/mobile fallback paints the assembled page as text
    final source = find.textContaining('<style>');
    expect(source, findsOneWidget);
    expect(find.textContaining('inlined from app.js'), findsWidgets);
    expect(find.textContaining('exit 0'), findsOneWidget);
  });

  testWidgets('a stored run is replayed when the file is reopened', (tester) async {
    final prefs = await SharedPreferences.getInstance();
    pumpProject(prefs, [
      {
        'path': 'main.py',
        'language': 'python',
        'content': 'print(1)\n',
        'lastRun': {
          'output': '42\n',
          'exitCode': 1,
          'durationMs': 815,
          'ranAt': '2026-11-08T10:00:00.000',
        },
      },
      {'path': 'other.py', 'language': 'python', 'content': 'print(2)\n'},
    ]);

    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();

    expect(find.text('42\n'), findsOneWidget);
    expect(find.text('815 ms'), findsOneWidget);
    expect(find.text('exit 1'), findsOneWidget);
    expect(find.text('last result'), findsOneWidget);
  });

  testWidgets('shrinking the buffer with the popup open keeps the text safe',
      (tester) async {
    final prefs = await SharedPreferences.getInstance();
    pumpProject(prefs, [
      {'path': 'main.py', 'language': 'python', 'content': '\n'},
      {'path': 'main2.py', 'language': 'python', 'content': 'class Book:\n    pass\n'},
    ]);

    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();
    await tester.tap(codeField(tester));
    await tester.pumpAndSettle();
    await tester.enterText(codeField(tester), 'b = Boo');
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    await tester.pumpAndSettle();
    expect(find.widgetWithText(InkWell, 'Book'), findsOneWidget);

    // A shorter buffer arrives before the caret snapshot is delivered: the
    // status bar must not slice past it and the tap must not splice anywhere.
    await tester.enterText(codeField(tester), 'b');
    await tester.tap(find.widgetWithText(InkWell, 'Book'));
    expect(tester.takeException(), isNull);
    await tester.pump();
    expect(tester.takeException(), isNull);
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);

    final field = tester.widget<TextField>(codeField(tester));
    expect(field.controller!.text, isNot(contains('from main2')));
  });

  testWidgets('Tab accepts the highlighted suggestion', (tester) async {
    final prefs = await SharedPreferences.getInstance();
    pumpProject(prefs, [
      {'path': 'main.py', 'language': 'python', 'content': '\n'},
      {'path': 'main2.py', 'language': 'python', 'content': 'class Book:\n    pass\n'},
    ]);

    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();
    await tester.tap(codeField(tester));
    await tester.pumpAndSettle();
    await tester.enterText(codeField(tester), 'b = Boo');
    await tester.pump(const Duration(milliseconds: 400));
    await tester.pumpAndSettle();
    expect(find.text('Tab to accept'), findsOneWidget);

    await tester.sendKeyEvent(LogicalKeyboardKey.tab);
    await tester.pumpAndSettle();

    expect(find.textContaining('from main2 import Book'), findsWidgets);
    expect(find.text('Tab to accept'), findsNothing);

    final accepted = tester.widget<TextField>(codeField(tester)).controller!;
    expect(accepted.text, 'from main2 import Book\nb = Book');
    expect(accepted.selection.baseOffset, accepted.text.length);
  });

  testWidgets('a suggestion is taken as soon as the press goes down', (tester) async {
    final prefs = await SharedPreferences.getInstance();
    pumpProject(prefs, [
      {'path': 'main.py', 'language': 'python', 'content': '\n'},
      {'path': 'main2.py', 'language': 'python', 'content': 'class Book:\n    pass\n'},
    ]);

    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();
    await tester.tap(codeField(tester));
    await tester.pumpAndSettle();
    await tester.enterText(codeField(tester), 'b = Boo');
    await tester.pump(const Duration(milliseconds: 400));
    await tester.pumpAndSettle();

    // On web the field blurs while the press is held, so waiting for the
    // release used to drop the row before it could be clicked.
    final gesture = await tester.startGesture(tester.getCenter(find.widgetWithText(InkWell, 'Book')));
    await tester.pump();
    expect(find.textContaining('from main2 import Book'), findsWidgets);

    await gesture.up();
    await tester.pumpAndSettle();
    expect(find.text('Tab to accept'), findsNothing);
  });

  testWidgets('rebase rejects a snapshot the buffer no longer holds', (tester) async {
    CaretInfo snapshot(String text, int caret) => CaretInfo(
          offset: caret,
          textBefore: text.substring(0, caret),
          word: 'Boo',
          wordStart: caret - 3,
          wordEnd: caret,
          kind: CompleteKind.word,
          position: Offset.zero,
          lineHeight: 21,
        );

    expect(snapshot('b = Boo', 7).rebase('b = Booo')!.wordEnd, 8);
    expect(snapshot('b = Boo', 7).rebase('b'), isNull);
    expect(snapshot('b = Boo', 7).rebase('x = Boo'), isNull);
    expect(wordAt('b = Book(1)', 7).word, 'Book');
  });

  testWidgets('html suggests tags and attributes from the context', (tester) async {
    final prefs = await SharedPreferences.getInstance();
    pumpProject(prefs, [
      {
        'path': 'index.html',
        'language': 'html',
        'content': '<!doctype html>\n<body>\n<di',
      },
    ]);

    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();
    await tester.tap(codeField(tester));
    await tester.pumpAndSettle();
    await tester.enterText(codeField(tester), '<!doctype html>\n<body>\n<di');
    await tester.pump(const Duration(milliseconds: 400));
    await tester.pumpAndSettle();

    expect(find.widgetWithText(InkWell, 'div'), findsOneWidget);

    await tester.sendKeyEvent(LogicalKeyboardKey.tab);
    await tester.pumpAndSettle();
    expect(find.textContaining('<div'), findsWidgets);

    // inside an open tag the same list switches to attributes
    await tester.enterText(codeField(tester), '<!doctype html>\n<img cl');
    await tester.pump(const Duration(milliseconds: 400));
    await tester.pumpAndSettle();
    expect(find.widgetWithText(InkWell, 'class'), findsOneWidget);
    expect(find.widgetWithText(InkWell, 'div'), findsNothing);

    // a bare '<' has no prefix yet: Ctrl+Space is what opens the list
    await tester.enterText(codeField(tester), '<!doctype html>\n<');
    await tester.pump(const Duration(milliseconds: 400));
    await tester.pumpAndSettle();
    expect(find.widgetWithText(InkWell, 'div'), findsNothing);

    await tester.sendKeyDownEvent(LogicalKeyboardKey.controlLeft);
    await tester.sendKeyEvent(LogicalKeyboardKey.space);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.controlLeft);
    await tester.pumpAndSettle();
    // the list is capped at eight rows, so check one that is in it
    expect(find.widgetWithText(InkWell, 'aside'), findsOneWidget);
  });

  testWidgets('cancel in the save prompt keeps the file being edited', (tester) async {
    final prefs = await SharedPreferences.getInstance();
    pumpProject(prefs, [
      {'path': 'main.py', 'language': 'python', 'content': 'print(1)\n'},
      {'path': 'other.py', 'language': 'python', 'content': 'print(2)\n'},
    ]);

    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();
    await tester.enterText(codeField(tester), 'print(1)\nprint("mine")\n');
    await tester.pumpAndSettle();

    await openDrawer(tester);
    await tester.tap(find.text('other.py'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();

    expect(find.textContaining('Save changes to'), findsNothing);
    expect(find.textContaining('print("mine")'), findsWidgets);
  });

  testWidgets('a file that was just opened is not dirty', (tester) async {
    final prefs = await SharedPreferences.getInstance();
    pumpProject(prefs, [
      {'path': 'main.py', 'language': 'python', 'content': 'print(1)\n'},
      {'path': 'other.py', 'language': 'python', 'content': 'print(2)\n'},
      {'path': 'third.py', 'language': 'python', 'content': 'print(3)\n'},
    ]);

    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();
    await tester.enterText(codeField(tester), 'print(1)\nprint("mine")\n');
    await tester.pumpAndSettle();

    await openDrawer(tester);
    await tester.tap(find.text('other.py'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Discard'));
    await tester.pumpAndSettle();
    expect(find.textContaining('print(2)'), findsWidgets);

    // switching again must not claim unsaved changes
    await openDrawer(tester);
    await tester.tap(find.text('third.py'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Save changes to'), findsNothing);
    expect(find.textContaining('print(3)'), findsWidgets);
  });

  testWidgets('v1 storage migrates to the folder model', (tester) async {
    final prefs = await SharedPreferences.getInstance();
    prefs.setString('codepad.files.v1', jsonEncode([
      {'name': 'legacy.py', 'language': 'python', 'content': 'print("old")\n'},
    ]));

    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();
    await openDrawer(tester);

    expect(find.text('legacy.py'), findsWidgets);
    expect(find.text('root'), findsOneWidget);
  });

  testWidgets('stdin typed next to the console is saved on the file',
      (tester) async {
    final prefs = await SharedPreferences.getInstance();
    pumpProject(prefs, [
      {
        'path': 'main.py',
        'language': 'python',
        'content': 'name = input()\nprint(name)\n'
      },
    ]);

    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();

    final inputField = find.ancestor(
        of: find.text('Input (stdin)'), matching: find.byType(TextField));
    expect(inputField, findsOneWidget);

    await tester.enterText(inputField, '42');
    await tester.pumpAndSettle();

    final saved = jsonDecode(prefs.getString('codepad.project.v2')!) as Map;
    final file = (saved['files'] as List).cast<Map>().first;
    // Exact value, not a substring: an input box that quietly appends a
    // newline changes what input() returns.
    expect(file['stdin'], '42');
  });

  testWidgets('stdin comes back with the file after a reload', (tester) async {
    final prefs = await SharedPreferences.getInstance();
    pumpProject(prefs, [
      {
        'path': 'main.py',
        'language': 'python',
        'content': 'print(input())\n',
        'stdin': 'Alice',
      },
    ]);

    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();

    final field = tester.widget<TextField>(find.ancestor(
        of: find.text('Input (stdin)'), matching: find.byType(TextField)));
    expect(field.controller!.text, 'Alice');
  });

  testWidgets('a page does not get an input box', (tester) async {
    final prefs = await SharedPreferences.getInstance();
    pumpProject(prefs, [
      {'path': 'index.html', 'language': 'html', 'content': '<h1>hi</h1>\n'},
    ]);

    await tester.pumpWidget(const MaterialApp(home: EditorScreen()));
    await tester.pumpAndSettle();

    expect(find.text('Input (stdin)'), findsNothing);
  });
}

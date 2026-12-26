import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:codepad/core/app_theme.dart';
import 'package:codepad/core/present.dart';

/// A confirm/alert window, the shape the Editor and the Admin tab really show.
Widget _dialogBody(BuildContext context) => AlertDialog(
      title: const Text('Open this project?'),
      content: const Text('Nothing is lost on the account.'),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
        FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Open')),
      ],
    );

/// The body a real panel carries. A widget rather than a closure, because that is
/// what the Editor panels are: `_SharePanel`, `_GitPanel`, `_AssistantPanel`
/// resolve their styles from their own place in the tree, which sits inside the
/// panel theme, and not from the dark screen that opened them.
class _PanelBody extends StatelessWidget {
  const _PanelBody();

  @override
  Widget build(BuildContext context) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        panelHeader(context,
            icon: Icons.folder_open, title: 'The panel header', sub: 'shared by every panel'),
        const Text('Nothing is lost on the account.'),
      ],
    );
  }
}

/// The colour a sentence inside a popup is actually painted with. Reading it off
/// the RichText rather than the ambient DefaultTextStyle is the difference between
/// checking the theme and checking the pixels.
Color _textColor(WidgetTester tester, String text) {
  final rich = tester.widget<RichText>(
    find.descendant(of: find.text(text).first, matching: find.byType(RichText)).first,
  );
  return rich.text.style!.color!;
}

/// A colour a student can read on a white panel. Asked as a question about
/// luminance rather than an expected hex, so a future palette change stays allowed
/// as long as it remains dark on light - and the reason names the colour that does
/// not, which is the only way a style failure is diagnosable from a log.
void _expectDarkInk(WidgetTester tester, String text) {
  final colour = _textColor(tester, text);
  expect(colour.computeLuminance() < .4, isTrue,
      reason: '"$text" is painted $colour, luminance '
          '${colour.computeLuminance().toStringAsFixed(2)}');
}

/// That the sentence really sits on the light panel and not on the dark screen.
/// Every Material between the text and the route is inspected because a sheet
/// carries more than one, and the one that decides the background is not
/// necessarily the first one found.
void _expectPanelSurface(WidgetTester tester, String text) {
  final colours = find
      .ancestor(of: find.text(text), matching: find.byType(Material))
      .evaluate()
      .map((e) => (e.widget as Material).color);
  expect(colours, contains(AppTheme.panelBackground),
      reason: 'no Material behind "$text" is the panel surface: $colours');
}

Future<void> _pumpDarkApp(
  WidgetTester tester, {
  Size size = const Size(1000, 900),
  void Function(BuildContext)? opener,
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(MaterialApp(
    theme: AppTheme.dark(),
    home: Scaffold(
      body: Builder(builder: (context) => Center(
            child: ElevatedButton(
              onPressed: () => opener == null
                  ? showPanelDialog<void>(context: context, builder: _dialogBody)
                  : opener(context),
              child: const Text('ask'),
            ),
          )),
    ),
  ));
  await tester.tap(find.text('ask'));
  await tester.pumpAndSettle();
}

void main() {
  test('the panel theme is light no matter what the app wears', () {
    expect(AppTheme.panel.brightness, Brightness.light);
    // Light surface, dark ink - the pair the whole change is about.
    expect(AppTheme.panel.colorScheme.surface.computeLuminance(), greaterThan(.6));
    expect(AppTheme.panel.colorScheme.onSurface.computeLuminance(), lessThan(.4));
    expect(AppTheme.panel.dialogTheme.backgroundColor, AppTheme.panelBackground);
    expect(AppTheme.panel.bottomSheetTheme.backgroundColor, AppTheme.panelBackground);
  });

  testWidgets('a dialog is a light panel even when the app is dark', (tester) async {
    await _pumpDarkApp(tester);

    _expectPanelSurface(tester, 'Open this project?');
    // The sentences themselves, not just the box behind them: a white panel with
    // white text is the failure this change exists to prevent.
    _expectDarkInk(tester, 'Open this project?');
    _expectDarkInk(tester, 'Nothing is lost on the account.');
  });

  testWidgets('showPanelSheet gives a phone the same light surface', (tester) async {
    await _pumpDarkApp(
      tester,
      size: const Size(420, 900),
      opener: (context) => showPanelSheet<void>(context: context, builder: (_) => const _PanelBody()),
    );

    expect(find.byType(BottomSheet), findsOneWidget);
    _expectPanelSurface(tester, 'Nothing is lost on the account.');
    _expectDarkInk(tester, 'Nothing is lost on the account.');
    _expectDarkInk(tester, 'The panel header');
  });

  testWidgets('presentPanel keeps its phone/desktop split and stays light on both',
      (tester) async {
    for (final width in [420.0, 1000.0]) {
      await _pumpDarkApp(
        tester,
        size: Size(width, 900),
        opener: (context) => presentPanel<void>(context, (_) => const _PanelBody()),
      );

      final sheet = find.byType(BottomSheet);
      if (width < 600) {
        expect(sheet, findsOneWidget, reason: 'a phone still gets a sheet at $width');
      } else {
        expect(sheet, findsNothing, reason: 'a desktop still gets a window at $width');
      }
      _expectDarkInk(tester, 'The panel header');
      _expectDarkInk(tester, 'Nothing is lost on the account.');
      // Close it: the next width pumps a fresh app, but the leftover route would
      // still be on screen while the assertion about sheet-versus-window runs.
      Navigator.of(tester.element(find.text('The panel header'))).pop();
      await tester.pumpAndSettle();
    }
  });
}

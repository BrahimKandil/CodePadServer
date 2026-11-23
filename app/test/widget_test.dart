import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:codepad/main.dart';

void main() {
  testWidgets('CodePad shell shows the five module tabs', (WidgetTester tester) async {
    await tester.pumpWidget(const CodePadApp());

    expect(find.byType(NavigationBar), findsOneWidget);
    expect(find.text('Users'), findsOneWidget);
    expect(find.text('Editor'), findsOneWidget);
    expect(find.text('Run'), findsOneWidget);
    expect(find.text('Docs'), findsOneWidget);
    expect(find.text('Forum'), findsOneWidget);
  });
}
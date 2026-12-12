import 'package:flutter/material.dart';
import 'core/app_theme.dart';
import 'core/server_settings.dart';
import 'core/state.dart';
import 'core/shares.dart';
import 'core/tab_clock.dart';
import 'modules/users/users_screen.dart';
import 'modules/editor/editor_screen.dart';
import 'modules/execution/execution_screen.dart';
import 'modules/documentation/documentation_screen.dart';
import 'modules/forum/forum_screen.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  // Wiring belongs to the application layer: only here are the HTTP client and
  // the session visible together, so no module has to import the other.
  api.onRefreshed = setSession;
  // Before the first frame: a remembered address must already be in use when
  // the tabs make their first request.
  await ServerSettings.restore();
  await restoreSession();
  // The invitation inbox is shared by the Editor's bell and its tree, so it is
  // started once here, with a session already in place to authenticate with.
  shares.start();
  runApp(const CodePadApp());
}

class CodePadApp extends StatelessWidget {
  const CodePadApp({super.key});
  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'CodePad',
      debugShowCheckedModeBanner: false,
      theme: AppTheme.light(),
      darkTheme: AppTheme.dark(),
      home: const HomeShell(),
    );
  }
}

class HomeShell extends StatefulWidget {
  const HomeShell({super.key});
  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  int _index = 1;

  static const _screens = [
    UsersScreen(),
    // The Editor owns an unsaved buffer, so it is deliberately the one tab
    // without a tabIndex: a background refresh would throw away typed work.
    EditorScreen(),
    ExecutionScreen(tabIndex: 2),
    DocumentationScreen(tabIndex: 3),
    ForumScreen(tabIndex: 4),
  ];

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Scaffold(
      body: IndexedStack(index: _index, children: _screens),
      bottomNavigationBar: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(height: 1, color: scheme.outlineVariant.withValues(alpha: .5)),
          NavigationBar(
            selectedIndex: _index,
            onDestinationSelected: (i) {
              setState(() => _index = i);
              tabClock.select(i);
            },
            destinations: const [
              NavigationDestination(icon: Icon(Icons.person_outline), selectedIcon: Icon(Icons.person), label: 'Users'),
              NavigationDestination(icon: Icon(Icons.code_off), selectedIcon: Icon(Icons.code), label: 'Editor'),
              NavigationDestination(icon: Icon(Icons.play_arrow_outlined), selectedIcon: Icon(Icons.play_arrow), label: 'Run'),
              NavigationDestination(icon: Icon(Icons.menu_book_outlined), selectedIcon: Icon(Icons.menu_book), label: 'Docs'),
              NavigationDestination(icon: Icon(Icons.forum_outlined), selectedIcon: Icon(Icons.forum), label: 'Forum'),
            ],
          ),
        ],
      ),
    );
  }
}

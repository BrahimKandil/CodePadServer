import 'package:flutter/material.dart';
import 'core/app_theme.dart';
import 'core/assistant.dart';
import 'core/server_settings.dart';
import 'core/state.dart';
import 'core/shares.dart';
import 'core/tab_clock.dart';
import 'modules/users/users_screen.dart';
import 'modules/admin/admin_screen.dart';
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
  // the tabs make their first request.!
  await ServerSettings.restore();
  await restoreSession();
  // The invitation inbox is shared by the Editor's bell an d its tree, so it is
  // started once here, with a session already in place to authenticate with.
  shares.start();
  // The floating assistant is painted the moment the Editor exists, so whether this
  // server has a key at all has to be known before anyone taps it. It never asks
  // the server for a budget it cannot have: no session, no call.
  assistant.start();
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

  /// Admin is the only tab a role decides, and it goes last: the five positions
  /// the other screens already know about keep their index, so `tabClock.select(i)`
  /// still names the same destination whether or not this account is an admin.
  List<Widget> _screens(bool admin) => [
        const UsersScreen(),
        // The Editor owns an unsaved buffer, so it is deliberately the one tab
        // without a tabIndex: a background refresh would throw away typed work.
        const EditorScreen(),
        const ExecutionScreen(tabIndex: 2),
        const DocumentationScreen(tabIndex: 3),
        const ForumScreen(tabIndex: 4),
        if (admin) const AdminScreen(tabIndex: 5),
      ];

  List<NavigationDestination> _destinations(bool admin) => [
        const NavigationDestination(
            icon: Icon(Icons.person_outline), selectedIcon: Icon(Icons.person), label: 'Users'),
        const NavigationDestination(
            icon: Icon(Icons.code_off), selectedIcon: Icon(Icons.code), label: 'Editor'),
        const NavigationDestination(
            icon: Icon(Icons.play_arrow_outlined), selectedIcon: Icon(Icons.play_arrow), label: 'Run'),
        const NavigationDestination(
            icon: Icon(Icons.menu_book_outlined), selectedIcon: Icon(Icons.menu_book), label: 'Docs'),
        const NavigationDestination(
            icon: Icon(Icons.forum_outlined), selectedIcon: Icon(Icons.forum), label: 'Forum'),
        if (admin)
          const NavigationDestination(
              icon: Icon(Icons.shield_outlined), selectedIcon: Icon(Icons.shield), label: 'Admin'),
      ];

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    // Signing in as an admin adds the tab, signing out takes it away, and neither
    // needs a restart of the app - the shell listens to the same session the
    // modules do.
    return ValueListenableBuilder(
      valueListenable: session,
      builder: (context, user, _) {
        final admin = '${user?['role']}' == 'admin';
        final screens = _screens(admin);
        // A six-destination bar cannot show six labels on a phone, so only the
        // selected one is written out; the icons are already the difference
        // between a student's bar and a teacher's.
        final crowded = admin && MediaQuery.sizeOf(context).width < 600;
        final index = _index < screens.length ? _index : 0;
        return Scaffold(
          body: IndexedStack(index: index, children: screens),
          bottomNavigationBar: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(height: 1, color: scheme.outlineVariant.withValues(alpha: .5)),
              NavigationBar(
                selectedIndex: index,
                labelBehavior: crowded
                    ? NavigationDestinationLabelBehavior.onlyShowSelected
                    : NavigationDestinationLabelBehavior.alwaysShow,
                onDestinationSelected: (i) {
                  setState(() => _index = i);
                  tabClock.select(i);
                },
                destinations: _destinations(admin),
              ),
            ],
          ),
        );
      },
    );
  }
}

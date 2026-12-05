import 'package:flutter/widgets.dart';

/// The nav shell keeps every tab mounted in an IndexedStack, so a screen that
/// fetches once in `initState` shows the data captured at app start for the
/// whole session: a thread posted from another phone never appears until the
/// app is killed. The shell announces each destination tap here and a tab
/// screen reloads when the tap names its own index. Tapping the already
/// selected tab counts too — that is how a learner asks for fresh data.
class TabClock extends ChangeNotifier {
  int _index = -1;
  int get index => _index;

  void select(int index) {
    _index = index;
    notifyListeners();
  }
}

final TabClock tabClock = TabClock();

/// Opts a tab screen into [tabClock]. Screens that own unsaved work — the
/// Editor — simply do not use it, because a refresh would clobber the buffer.
mixin ReloadsOnTabTap<T extends StatefulWidget> on State<T> {
  /// This screen's position in the shell's destination list. -1 means "not
  /// mounted by the shell" (a test, a preview), so nothing reloads.
  int get tabIndex;

  void reload();

  @override
  void initState() {
    super.initState();
    tabClock.addListener(_onPulse);
  }

  @override
  void dispose() {
    tabClock.removeListener(_onPulse);
    super.dispose();
  }

  void _onPulse() {
    if (tabClock.index == tabIndex) reload();
  }
}

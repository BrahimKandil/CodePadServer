import 'dart:math' as math;
import 'package:flutter/material.dart';

import 'app_theme.dart';

/// A panel presented the way the rest of the app presents one: a bottom sheet on
/// a phone, a centred window on a desktop, and one body for both. Someone who
/// shares from a laptop and someone who answers on a phone must read the same
/// sentences, and 600 is the only breakpoint the app uses.
///
/// Both shapes are painted with [AppTheme.panel]: the workbench around them may
/// be dark, but a panel is made of sentences, and sentences belong on a light
/// surface.
Future<T?> presentPanel<T>(BuildContext context, Widget Function(BuildContext) build) {
  final size = MediaQuery.sizeOf(context);
  if (size.width < 600) {
    return showModalBottomSheet<T>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: AppTheme.panelBackground,
      builder: (_) => _onPanel(
        // A modal sheet already lifts itself above the keyboard, so a text field
        // inside it can be typed into on a phone without the sheet growing a
        // second layout of its own.
        SizedBox(
          height: size.height * .82,
          child: build(context),
        ),
      ),
    );
  }
  return showDialog<T>(
    context: context,
    builder: (_) => _onPanel(
      Dialog(
        insetPadding: const EdgeInsets.all(24),
        backgroundColor: AppTheme.panelBackground,
        child: SizedBox(
          width: math.min(760, size.width - 96),
          height: size.height * .8,
          child: build(context),
        ),
      ),
    ),
  );
}

/// A small confirm/alert window, light like every other popup. The plain
/// `showDialog` is left alone on purpose: whatever is built here is a panel a
/// student reads, and the app's own brightness must not decide how legible it is.
Future<T?> showPanelDialog<T>({
  required BuildContext context,
  required WidgetBuilder builder,
  bool barrierDismissible = true,
}) {
  return showDialog<T>(
    context: context,
    barrierDismissible: barrierDismissible,
    builder: (_) => _onPanel(Builder(builder: builder)),
  );
}

/// A sheet that is not one of the Editor's panels — the library list, the new
/// thread form — shown with the same light surface and the same rounded top.
Future<T?> showPanelSheet<T>({
  required BuildContext context,
  required WidgetBuilder builder,
  bool isScrollControlled = false,
}) {
  return showModalBottomSheet<T>(
    context: context,
    isScrollControlled: isScrollControlled,
    useSafeArea: true,
    backgroundColor: AppTheme.panelBackground,
    builder: (_) => _onPanel(Builder(builder: builder)),
  );
}

/// The one place a popup's light theme is applied. Wrapping rather than copying a
/// theme means a popup and the screen behind it still agree on fonts, radius and
/// the teal accent - only the surface they sit on differs.
///
/// The transparent [Material] is not decoration. A modal sheet paints its own
/// Material *above* this widget, and a Material hands down the text colour of the
/// theme it was built with - the dark one. The layer below re-hands down the
/// panel's ink, so a plain Text inside is dark on white and not white on white.
Widget _onPanel(Widget child) => Theme(
      data: AppTheme.panel,
      child: Material(type: MaterialType.transparency, child: child),
    );

/// The header row every panel in the Editor uses: an icon, a title, and the close
/// button that a bottom sheet needs because it has no frame of its own.
Widget panelHeader(BuildContext context, {required IconData icon, required String title, String? sub}) {
  final theme = Theme.of(context);
  return Padding(
    padding: const EdgeInsets.fromLTRB(14, 12, 6, 8),
    child: Row(
      children: [
        Icon(icon, size: 20, color: theme.colorScheme.primary),
        const SizedBox(width: 8),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(title, style: theme.textTheme.titleMedium),
              if (sub != null && sub.isNotEmpty)
                Text(sub, style: theme.textTheme.bodySmall?.copyWith(color: theme.hintColor)),
            ],
          ),
        ),
        IconButton(
          tooltip: 'Close',
          onPressed: () => Navigator.pop(context),
          icon: const Icon(Icons.close),
        ),
      ],
    ),
  );
}

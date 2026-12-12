import 'dart:math' as math;
import 'package:flutter/material.dart';

/// A panel presented the way the rest of the app presents one: a bottom sheet on
/// a phone, a centred window on a desktop, and one body for both. Someone who
/// shares from a laptop and someone who answers on a phone must read the same
/// sentences, and 600 is the only breakpoint the app uses.
Future<T?> presentPanel<T>(BuildContext context, Widget Function(BuildContext) build) {
  final size = MediaQuery.sizeOf(context);
  if (size.width < 600) {
    return showModalBottomSheet<T>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => SizedBox(
        // A modal sheet already lifts itself above the keyboard, so a text field
        // inside it can be typed into on a phone without the sheet growing a
        // second layout of its own.
        height: size.height * .82,
        child: build(context),
      ),
    );
  }
  return showDialog<T>(
    context: context,
    builder: (_) => Dialog(
      insetPadding: const EdgeInsets.all(24),
      child: SizedBox(
        width: math.min(760, size.width - 96),
        height: size.height * .8,
        child: build(context),
      ),
    ),
  );
}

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

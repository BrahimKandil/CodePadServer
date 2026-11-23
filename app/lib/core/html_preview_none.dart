import 'dart:io';

import 'package:flutter/material.dart';
import 'package:webview_flutter/webview_flutter.dart';

/// Renders the assembled page on a real engine.
///
/// Android and iOS get the system WebView. A desktop host - and `flutter test`
/// on this machine - has no plugin binding, so it keeps showing the source
/// rather than crashing on a platform view that cannot be created.
class HtmlPreview extends StatefulWidget {
  const HtmlPreview({super.key, required this.source});
  final String source;

  @override
  State<HtmlPreview> createState() => _HtmlPreviewState();
}

class _HtmlPreviewState extends State<HtmlPreview> {
  WebViewController? _controller;

  static bool get _onDevice => Platform.isAndroid || Platform.isIOS;

  @override
  void initState() {
    super.initState();
    if (_onDevice) _controller = _build(widget.source);
  }

  WebViewController _build(String source) => WebViewController()
    ..setJavaScriptMode(JavaScriptMode.unrestricted)
    ..setBackgroundColor(const Color(0xFFFFFFFF))
    ..loadHtmlString(source);

  @override
  void didUpdateWidget(covariant HtmlPreview oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.source != widget.source) {
      _controller = _build(widget.source);
    }
  }

  @override
  Widget build(BuildContext context) {
    final controller = _controller;
    if (controller != null) return WebViewWidget(controller: controller);
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(8),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'This page is assembled. Run the app on a phone to see it '
              'rendered; here is the source it feeds to the view.',
              style: Theme.of(context).textTheme.bodySmall,
            ),
            const SizedBox(height: 8),
            Expanded(child: SingleChildScrollView(child: SelectableText(widget.source))),
          ],
        ),
      ),
    );
  }
}

import 'dart:html' as html;
import 'dart:ui_web' as ui_web;
import 'package:flutter/material.dart';

class HtmlPreview extends StatefulWidget {
  const HtmlPreview({super.key, required this.source});
  final String source;
  @override
  State<HtmlPreview> createState() => _HtmlPreviewState();
}

class _HtmlPreviewState extends State<HtmlPreview> {
  late final String _viewType;
  html.IFrameElement? _el;

  @override
  void initState() {
    super.initState();
    _viewType = 'html-preview-${identityHashCode(this)}';
    ui_web.platformViewRegistry.registerViewFactory(_viewType, (int id) {
      final f = html.IFrameElement();
      f.style.border = 'none';
      f.style.width = '100%';
      f.style.height = '100%';
      f.setAttribute('sandbox', 'allow-scripts');
      f.srcdoc = widget.source;
      _el = f;
      return f;
    });
  }

  @override
  void didUpdateWidget(covariant HtmlPreview oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.source != widget.source) _el?.srcdoc = widget.source;
  }

  @override
  Widget build(BuildContext context) => HtmlElementView(viewType: _viewType);
}

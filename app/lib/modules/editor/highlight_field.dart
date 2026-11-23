import 'package:flutter/material.dart';
import 'code_highlighter.dart';

enum CompleteKind { word, path }

final _idChar = RegExp(r'[A-Za-z0-9_$]');
final _pathCtx = RegExp(r'''(?:href|src)\s*=\s*["']([\w./\-]*)$''');

/// Identifier or path reference sitting at [caret], measured against [text].
({int start, int end, String word, CompleteKind kind}) wordAt(String text, int caret) {
  final at = caret.clamp(0, text.length);
  final before = text.substring(0, at);
  final pathMatch = _pathCtx.firstMatch(before);
  if (pathMatch != null) {
    final word = pathMatch.group(1)!;
    return (
      start: (at - word.length).clamp(0, at),
      end: at,
      word: word,
      kind: CompleteKind.path,
    );
  }
  var start = at;
  while (start > 0 && _idChar.hasMatch(text[start - 1])) {
    start--;
  }
  var end = at;
  while (end < text.length && _idChar.hasMatch(text[end])) {
    end++;
  }
  return (start: start, end: end, word: text.substring(start, end), kind: CompleteKind.word);
}

class CaretInfo {
  const CaretInfo({
    required this.offset,
    required this.textBefore,
    required this.word,
    required this.wordStart,
    required this.wordEnd,
    required this.kind,
    required this.position,
    required this.lineHeight,
  });

  final int offset;
  final String textBefore;

  /// Typed prefix the popup should complete.
  final String word;

  /// Range in the buffer that accepting a suggestion replaces.
  final int wordStart;
  final int wordEnd;
  final CompleteKind kind;

  /// Caret top-left inside the text area (already scroll adjusted).
  final Offset position;
  final double lineHeight;

  /// This snapshot re-measured on [text], or null once the buffer has moved on
  /// from it. Carets arrive a frame late, so editing with a stale snapshot
  /// would splice text at the wrong offsets.
  CaretInfo? rebase(String text) {
    if (offset > text.length || !text.startsWith(textBefore)) return null;
    final w = wordAt(text, offset);
    return CaretInfo(
      offset: offset,
      textBefore: text.substring(0, offset),
      word: w.word,
      wordStart: w.start,
      wordEnd: w.end,
      kind: w.kind,
      position: position,
      lineHeight: lineHeight,
    );
  }
}

const double kCodePadding = 14;
const Color kCodeForeground = Color(0xFFE6EDF3);

/// The one face both editor layers use. Bundled rather than 'monospace'
/// because the platform maps that generic name per script: a browser can hand
/// the coloured overlay and the transparent input different real fonts, and
/// the caret then stops sitting on the glyph it is next to.
const String kCodeFontFamily = 'CodePad Mono';

/// TextField that paints its own coloured text underneath: the input layer is
/// transparent, the layer behind it is the same text run through the
/// tokeniser. Monospace + identical styles keep the two in sync.
class HighlightField extends StatefulWidget {
  const HighlightField({
    super.key,
    required this.controller,
    required this.language,
    required this.focusNode,
    required this.scrollController,
    required this.onCaret,
    this.baseStyle,
  });

  final TextEditingController controller;
  final String language;
  final FocusNode focusNode;
  final ScrollController scrollController;
  final void Function(CaretInfo) onCaret;
  final TextStyle? baseStyle;

  @override
  State<HighlightField> createState() => _HighlightFieldState();
}

class _HighlightFieldState extends State<HighlightField> {
  /// The coloured overlay is a full copy of the buffer, so tokenising and
  /// laying it out is the expensive part of a keystroke. Both are kept here
  /// and redone only when something that changes the picture changes.
  TextPainter? _painter;
  InlineSpan? _span;
  String? _laidSource;
  String? _laidLanguage;
  TextStyle? _laidBase;
  double? _laidWidth;

  /// Last snapshot handed to [HighlightField.onCaret]. Repeating it would make
  /// the editor rebuild for a caret that has not moved.
  CaretInfo? _emitted;

  @override
  void initState() {
    super.initState();
    widget.controller.addListener(_changed);
    widget.focusNode.addListener(_changed);
    widget.scrollController.addListener(_changed);
  }

  @override
  void didUpdateWidget(HighlightField old) {
    super.didUpdateWidget(old);
    if (old.controller != widget.controller) {
      old.controller.removeListener(_changed);
      widget.controller.addListener(_changed);
    }
    if (old.focusNode != widget.focusNode) {
      old.focusNode.removeListener(_changed);
      widget.focusNode.addListener(_changed);
    }
    if (old.scrollController != widget.scrollController) {
      old.scrollController.removeListener(_changed);
      widget.scrollController.addListener(_changed);
    }
  }

  @override
  void dispose() {
    widget.controller.removeListener(_changed);
    widget.focusNode.removeListener(_changed);
    widget.scrollController.removeListener(_changed);
    _painter?.dispose();
    super.dispose();
  }

  void _changed() {
    if (mounted) setState(() {});
  }

  /// Tokenised + laid out text for the current buffer, reused when unchanged.
  InlineSpan _layout(String text, TextStyle base, double maxWidth) {
    final fresh = _laidSource == text &&
        _laidLanguage == widget.language &&
        _laidBase == base &&
        _laidWidth == maxWidth;
    if (fresh && _painter != null && _span != null) return _span!;
    final span = CodeHighlighter.span(
      source: text,
      language: widget.language,
      base: base,
      colors: codeStyles(base),
    );
    final painter = _painter ?? TextPainter(textDirection: TextDirection.ltr);
    painter.text = span;
    painter.layout(maxWidth: maxWidth);
    _painter = painter;
    _span = span;
    _laidSource = text;
    _laidLanguage = widget.language;
    _laidBase = base;
    _laidWidth = maxWidth;
    return span;
  }

  bool _sameCaret(CaretInfo? a, CaretInfo b) {
    if (a == null) return false;
    return a.offset == b.offset &&
        a.textBefore == b.textBefore &&
        a.kind == b.kind &&
        a.position == b.position;
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    // The overlay paints the text, so its colour can never be inherited: on a
    // dark editor panel an inherited (black) default makes code invisible.
    final base = (widget.baseStyle ?? const TextStyle()).copyWith(
      fontFamily: kCodeFontFamily,
      fontSize: (widget.baseStyle?.fontSize ?? 14).toDouble(),
      height: widget.baseStyle?.height ?? 1.5,
      color: widget.baseStyle?.color ?? kCodeForeground,
      // Pinning this matters: the input layer inherits the theme's text style,
      // which adds letter spacing our plain RichText never sees. A quarter
      // pixel per character is invisible once, then puts the caret past the
      // glyph it points at by the end of a long line.
      letterSpacing: widget.baseStyle?.letterSpacing ?? 0,
    );
    // A plain RichText paints at its own size: unlike a TextField it never
    // applies the platform text scaling. Without this the caret would follow
    // the input layer while the coloured glyphs stayed where they were the
    // moment the user raised the system font size.
    final scaler = MediaQuery.textScalerOf(context);
    final scaledSize = scaler.scale(base.fontSize!);
    final overlayBase = scaledSize == base.fontSize!
        ? base
        : base.copyWith(fontSize: scaledSize);
    final text = widget.controller.text;
    final selection = widget.controller.selection;
    final scrolled = widget.scrollController.hasClients ? widget.scrollController.offset : 0.0;

    return LayoutBuilder(builder: (context, constraints) {
      final maxWidth = constraints.maxWidth - kCodePadding * 2;
      final span = _layout(text, overlayBase, maxWidth);
      final painter = _painter!;

      final caretOffset = _caretOffset(text, selection);
      if (caretOffset != null) {
        final w = wordAt(text, caretOffset);
        final position = painter.getOffsetForCaret(TextPosition(offset: caretOffset), Rect.zero);
        final info = CaretInfo(
          offset: caretOffset,
          textBefore: text.substring(0, caretOffset),
          word: w.word,
          wordStart: w.start,
          wordEnd: w.end,
          kind: w.kind,
          position: Offset(kCodePadding + position.dx, kCodePadding + position.dy - scrolled),
          // The overlay is a fixed height per line, so the popup can be placed
          // without measuring every line of the document.
          lineHeight: overlayBase.fontSize! * overlayBase.height!,
        );
        if (!_sameCaret(_emitted, info)) {
          _emitted = info;
          WidgetsBinding.instance.addPostFrameCallback((_) {
            if (!mounted) return;
            widget.onCaret(info);
          });
        }
      }

      return TextSelectionTheme(
        data: theme.textSelectionTheme.copyWith(
          selectionColor: theme.colorScheme.primary.withValues(alpha: .28),
          cursorColor: theme.colorScheme.primary,
        ),
        child: Stack(
          children: [
            Positioned(
              left: kCodePadding,
              right: kCodePadding,
              top: kCodePadding - scrolled,
              child: RichText(text: span, textDirection: TextDirection.ltr),
            ),
            TextField(
              controller: widget.controller,
              focusNode: widget.focusNode,
              scrollController: widget.scrollController,
              maxLines: null,
              expands: true,
              textAlignVertical: TextAlignVertical.top,
              keyboardType: TextInputType.multiline,
              textInputAction: TextInputAction.newline,
              autocorrect: false,
              enableSuggestions: false,
              cursorColor: theme.colorScheme.primary,
              cursorRadius: const Radius.circular(2),
              style: base.copyWith(color: Colors.transparent),
              decoration: const InputDecoration(
                // The app wide input theme fills fields with an opaque colour;
                // that box would hide the coloured text painted underneath.
                filled: false,
                fillColor: Colors.transparent,
                border: InputBorder.none,
                enabledBorder: InputBorder.none,
                focusedBorder: InputBorder.none,
                contentPadding: EdgeInsets.all(kCodePadding),
                hintText: 'Write code...',
                hintStyle: TextStyle(
                  color: Color(0xFF5B6673),
                  fontFamily: kCodeFontFamily,
                  fontSize: 14,
                  height: 1.5,
                ),
              ),
            ),
          ],
        ),
      );
    });
  }

  int? _caretOffset(String text, TextSelection? selection) {
    if (selection == null || !selection.isValid) return null;
    return selection.baseOffset.clamp(0, text.length);
  }
}

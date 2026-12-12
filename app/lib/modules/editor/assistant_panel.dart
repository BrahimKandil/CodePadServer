import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../../core/assistant.dart';
import '../../core/present.dart';
import '../../core/state.dart';

/// The floating assistant.
///
/// It is a button the student can put anywhere, because the editor is the screen
/// where the space matters: a fixed corner covers the line being typed, the
/// problem strip, or the run button. So the position is dragged and then
/// remembered - as a layout preference, like the console height, and nothing else.
class AssistantButton extends StatefulWidget {
  const AssistantButton({
    super.key,
    required this.code,
    required this.language,
    required this.filename,
    required this.onInsert,
  });

  /// The buffer as it stands when the button is tapped, not as it was when the
  /// editor last rebuilt: the editor deliberately does not repaint on every
  /// keystroke, so a captured string would ask about stale code.
  final String Function() code;
  final String language;
  final String? filename;

  /// Puts a block of code where the caret is. Rewriting the buffer is the
  /// Editor's job - this file must not know how a file is stored.
  final void Function(String text) onInsert;

  @override
  State<AssistantButton> createState() => _AssistantButtonState();
}

class _AssistantButtonState extends State<AssistantButton> {
  static const _key = 'codepad.assistant.pos.v1';

  /// Null until the first drag or a restored preference: with no value the button
  /// keeps the default place `_place` works out.
  Offset? _saved;
  Offset? _dragFrom;

  @override
  void initState() {
    super.initState();
    assistant.addListener(_repaint);
    _restore();
  }

  @override
  void dispose() {
    assistant.removeListener(_repaint);
    super.dispose();
  }

  void _repaint() {
    if (mounted) setState(() {});
  }

  Future<void> _restore() async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_key);
    if (raw == null || !mounted) return;
    final parts = raw.split(',');
    if (parts.length != 2) return;
    final x = double.tryParse(parts[0]);
    final y = double.tryParse(parts[1]);
    if (x == null || y == null) return;
    setState(() => _saved = Offset(x, y));
  }

  Future<void> _store(Offset at) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_key, '${at.dx.toStringAsFixed(1)},${at.dy.toStringAsFixed(1)}');
  }

  static const double _size = 52;

  /// Where the button sits, always fully inside the editor area: dragging past an
  /// edge would leave a control that cannot be reached again.
  ///
  /// The default is the right edge, a little under the middle of the screen - the
  /// toolbar holds Save and Run at the top, and the console's header row at the
  /// bottom carries the exit code, so both corners are already spoken for.
  Offset _place(double width, double height) {
    final at = _saved ?? Offset(width - _size - 12, height * .42);
    return Offset(
      at.dx.clamp(6.0, (width - _size - 6).clamp(6.0, double.infinity)),
      at.dy.clamp(6.0, (height - _size - 6).clamp(6.0, double.infinity)),
    );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final left = assistant.info == null ? null : assistant.left;
    return LayoutBuilder(builder: (context, box) {
      final at = _place(box.maxWidth, box.maxHeight);
      return Stack(children: [
        Positioned(
          left: at.dx,
          top: at.dy,
          child: GestureDetector(
            key: const Key('assistantButton'),
            onPanStart: (d) => _dragFrom = at - d.localPosition,
            onPanUpdate: (d) => setState(() => _saved = (_dragFrom ?? Offset.zero) + d.localPosition),
            onPanEnd: (_) => _store(_saved ?? at),
            child: Tooltip(
              message: assistant.info == null
                  ? 'Assistant - sign in to use it'
                  : !assistant.enabled
                      ? 'The assistant is off on this server (no GEMINI_API_KEY)'
                      : 'Assistant · $left question${left == 1 ? '' : 's'} left this hour',
              child: Material(
                color: assistant.enabled
                    ? theme.colorScheme.primary
                    : theme.colorScheme.surfaceContainerHighest,
                shape: const CircleBorder(),
                elevation: 3,
                child: InkWell(
                  customBorder: const CircleBorder(),
                  onTap: () => showAssistant(
                    context,
                    code: widget.code(),
                    language: widget.language,
                    filename: widget.filename ?? '',
                    onInsert: widget.onInsert,
                  ),
                  child: SizedBox(
                    width: _size,
                    height: _size,
                    child: Icon(
                      Icons.auto_awesome_outlined,
                      size: assistant.enabled ? 24 : 22,
                      color: assistant.enabled ? theme.colorScheme.onPrimary : theme.colorScheme.outline,
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ]);
    });
  }
}

/// ------------------------------------------------------------------ the panel

Future<void> showAssistant(
  BuildContext context, {
  required String code,
  required String language,
  required String filename,
  required void Function(String text) onInsert,
}) =>
    presentPanel<void>(context, (_) => _AssistantPanel(
          code: code,
          language: language,
          filename: filename,
          onInsert: onInsert,
        ));

/// The code an answer carries, without its fences.
///
/// An answer is prose: pasting a whole reply into a buffer produces a file that
/// no longer compiles. A fenced block is the part worth offering, and nothing here
/// guesses at code that was not written as one.
String extractCode(String answer) {
  final out = <String>[];
  String? current;
  for (final line in answer.split('\n')) {
    if (line.trimLeft().startsWith('```')) {
      if (current == null) {
        current = '';
      } else {
        out.add(current.trimRight());
        current = null;
      }
      continue;
    }
    if (current != null) current += '$line\n';
  }
  // An answer cut off by the token limit has an unclosed fence: what was written
  // is still the code the student asked for, so it is offered too.
  if (current != null && current.trim().isNotEmpty) out.add(current.trimRight());
  return out.join('\n\n');
}

const _kindLabels = {
  'explain': 'Explain',
  'fix': 'Fix it',
  'hint': 'Hint',
  'question': 'Ask',
};

class _AssistantPanel extends StatefulWidget {
  const _AssistantPanel({
    required this.code,
    required this.language,
    required this.filename,
    required this.onInsert,
  });

  final String code;
  final String language;
  final String filename;
  final void Function(String text) onInsert;

  @override
  State<_AssistantPanel> createState() => _AssistantPanelState();
}

class _AssistantPanelState extends State<_AssistantPanel> {
  final _question = TextEditingController();
  String _kind = 'question';
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    assistant.addListener(_repaint);
    // After this frame: asking right away would notify the floating button while
    // the panel is still being built, and a widget may not be marked dirty in the
    // middle of its own build.
    if (assistant.info == null) {
      WidgetsBinding.instance.addPostFrameCallback((_) => assistant.refresh());
    }
  }

  @override
  void dispose() {
    assistant.removeListener(_repaint);
    _question.dispose();
    super.dispose();
  }

  void _repaint() {
    if (mounted) setState(() {});
  }

  Future<void> _ask() async {
    final text = _question.text.trim();
    if (text.length < 2 || _busy) return;
    setState(() {
      _busy = true;
      _question.clear();
    });
    await assistant.ask(
      question: text,
      code: widget.code,
      language: widget.language,
      filename: widget.filename,
      kind: _kind,
    );
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final info = assistant.info;
    final signedIn = api.token != null;
    return Column(
      children: [
        panelHeader(context,
            icon: Icons.auto_awesome_outlined,
            title: 'Assistant',
            sub: signedIn
                ? info == null
                    ? 'asking the server what it can do…'
                    : '${widget.filename.isEmpty ? 'no file' : widget.filename} · '
                        '${info.left}/${info.perHour} left this hour · ${info.model}'
                : 'sign in in the Users tab first'),
        const Divider(height: 1),
        if (info != null && !info.enabled)
          _notice(theme,
              'This server has no assistant key. Ask for GEMINI_API_KEY in server/.env, restart the '
              'backend, and the button lights up. Nothing about your code was sent anywhere.',
              Icons.lock_outline),
        Expanded(
          child: ListView(
            padding: const EdgeInsets.fromLTRB(14, 10, 14, 10),
            children: [
              if (assistant.turns.isEmpty && (info?.enabled ?? false))
                Text(
                  'It is shown the file you are editing and the sandbox\'s real limits: no network, no '
                  'package manager, Java 8, five seconds. Ask in French or in English.',
                  style: theme.textTheme.bodySmall?.copyWith(color: theme.hintColor),
                ),
              for (final t in assistant.turns) _turn(theme, t),
              if (assistant.error != null) _notice(theme, assistant.error!, Icons.error_outline),
            ],
          ),
        ),
        if ((info?.enabled ?? false) && signedIn) _composer(theme),
      ],
    );
  }

  Widget _composer(ThemeData theme) {
    final kinds = assistant.info!.kinds.isEmpty ? _kindLabels.keys.toList() : assistant.info!.kinds;
    final tooLong = assistant.info != null &&
        _question.text.length > assistant.info!.questionChars &&
        assistant.info!.questionChars > 0;
    return SafeArea(
      child: Container(
        padding: const EdgeInsets.fromLTRB(12, 8, 12, 12),
        decoration: BoxDecoration(
          border: Border(top: BorderSide(color: theme.dividerColor.withValues(alpha: .6))),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Wrap(
              spacing: 6,
              runSpacing: 4,
              children: [
                for (final k in kinds)
                  ChoiceChip(
                    label: Text(_kindLabels[k] ?? k),
                    selected: _kind == k,
                    onSelected: (_) => setState(() => _kind = k),
                  ),
              ],
            ),
            const SizedBox(height: 8),
            Row(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Expanded(
                  child: TextField(
                    key: const Key('assistantQuestion'),
                    controller: _question,
                    minLines: 1,
                    maxLines: 4,
                    textInputAction: TextInputAction.newline,
                    decoration: InputDecoration(
                      hintText: _kind == 'hint'
                          ? 'I am stuck: what is my next step?'
                          : 'What do you want to know about this file?',
                      isDense: true,
                      border: const OutlineInputBorder(),
                      helperText: tooLong ? 'too long for this server' : null,
                      errorText: tooLong ? 'over the limit' : null,
                    ),
                    onChanged: (_) => setState(() {}),
                  ),
                ),
                const SizedBox(width: 8),
                FilledButton(
                  key: const Key('assistantAsk'),
                  onPressed: _busy || tooLong || _question.text.trim().length < 2 ? null : _ask,
                  child: _busy
                      ? const SizedBox(
                          width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                      : const Text('Ask'),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _turn(ThemeData theme, Turn t) {
    final scheme = theme.colorScheme;
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: scheme.surfaceContainerHighest.withValues(alpha: .5),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('${_kindLabels[t.kind] ?? t.kind} · ${t.file}',
              style: theme.textTheme.labelSmall?.copyWith(color: theme.hintColor)),
          const SizedBox(height: 4),
          Text(t.question, style: theme.textTheme.titleSmall),
          const SizedBox(height: 6),
          if (t.failed)
            _notice(theme, t.error!, Icons.error_outline)
          else if (t.answer == null)
            LinearProgressIndicator(minHeight: 2, color: scheme.primary)
          else ...[
            SelectableText(t.answer!),
            if (t.truncated)
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Text('the answer was cut off - ask again for the rest',
                    style: theme.textTheme.bodySmall?.copyWith(color: theme.hintColor)),
              ),
            const SizedBox(height: 6),
            Wrap(
              spacing: 6,
              runSpacing: 4,
              children: [
                OutlinedButton.icon(
                  icon: const Icon(Icons.copy_all_outlined, size: 16),
                  label: const Text('Copy'),
                  onPressed: () async {
                    await Clipboard.setData(ClipboardData(text: t.answer!));
                    if (mounted) {
                      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
                          content: Text('Answer copied.'), duration: Duration(seconds: 2)));
                    }
                  },
                ),
                if (extractCode(t.answer!).isNotEmpty)
                  FilledButton.tonalIcon(
                    key: const Key('assistantInsert'),
                    icon: const Icon(Icons.vertical_align_bottom_outlined, size: 16),
                    label: const Text('Insert the code'),
                    onPressed: () {
                      widget.onInsert(extractCode(t.answer!));
                      Navigator.pop(context);
                    },
                  ),
              ],
            ),
          ],
        ],
      ),
    );
  }

  Widget _notice(ThemeData theme, String text, IconData icon) => Container(
        margin: const EdgeInsets.only(bottom: 8),
        padding: const EdgeInsets.all(10),
        decoration: BoxDecoration(
          color: theme.colorScheme.error.withValues(alpha: .07),
          borderRadius: BorderRadius.circular(8),
          border: Border.all(color: theme.colorScheme.error.withValues(alpha: .3)),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(icon, size: 18, color: theme.colorScheme.error),
            const SizedBox(width: 8),
            Expanded(child: Text(text, style: theme.textTheme.bodySmall)),
          ],
        ),
      );
}

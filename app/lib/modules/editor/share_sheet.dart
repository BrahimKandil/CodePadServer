import 'dart:async';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../../core/api_client.dart';
import '../../core/code_font.dart';
import '../../core/shares.dart';
import '../../core/state.dart';

/// ---------------------------------------------------------------- entry points
///
/// A bottom sheet on the phone, a centered window on a desktop, and one body for
/// both: the learner who shares from a laptop and the one who accepts on a phone
/// must read the same sentences. 600 is the app's only breakpoint elsewhere too.
Future<T?> _present<T>(BuildContext context, Widget Function(BuildContext) build) {
  final size = MediaQuery.sizeOf(context);
  if (size.width < 600) {
    return showModalBottomSheet<T>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => SizedBox(
        // A modal sheet already lifts itself above the keyboard, so the invite
        // box can be typed into on a phone without the sheet growing a second
        // layout of its own.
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

/// The owner's half of a file: who may read it, and the box that adds somebody.
///
/// [projectId] is the *account* project, never the device tree: the server grants
/// a permission against a path in the saved project. The Editor pushes the tree
/// before opening this sheet, which is what lets it promise that a reader sees
/// the code as it stands.
Future<void> showShareFile(
  BuildContext context, {
  required int projectId,
  required String path,
}) =>
    _present(context, (_) =>
        _SharePanel(projectId: projectId, path: path));

/// The bell: invitations waiting on an answer, then the files already readable.
Future<void> showShareInbox(BuildContext context) =>
    _present(context, (ctx) => const _InboxPanel());

/// Opening one shared file. A page rather than a sheet: the reader came to read
/// code, and a note box parked on 82 % of a phone screen leaves too few lines to
/// follow a function through.
///
/// [openNotes] starts the page on the thread instead of the code, which is what
/// the owner asked for when they tapped "read the notes" on a phone that can only
/// show one of the two.
Future<void> openSharedFile(BuildContext context,
        {required int projectId, required String path, bool openNotes = false}) =>
    Navigator.of(context).push(MaterialPageRoute<void>(
      builder: (_) =>
          _SharedFileView(projectId: projectId, path: path, openNotes: openNotes),
    ));

/// ---------------------------------------------------------------- chrome
class _Header extends StatelessWidget {
  const _Header(this.icon, this.title, this.children);

  final IconData icon;
  final String title;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.fromLTRB(16, 12, 8, 4),
        child: Row(
          children: [
            Icon(icon, color: Theme.of(context).colorScheme.primary),
            const SizedBox(width: 8),
            Expanded(
                child: Text(title,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.titleMedium)),
            ...children,
          ],
        ),
      );

  /// Closes the sheet this header belongs to.
  static IconButton close(BuildContext context) => IconButton(
        tooltip: 'Close',
        icon: const Icon(Icons.close),
        onPressed: () => Navigator.of(context).pop(),
      );
}

class _NoteBar extends StatelessWidget {
  const _NoteBar(this.text, this.ok);

  final String text;
  final bool ok;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final color = ok ? scheme.primary : scheme.error;
    return Container(
      margin: const EdgeInsets.fromLTRB(16, 4, 16, 4),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      decoration: BoxDecoration(
        color: color.withValues(alpha: .1),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Row(
        children: [
          Icon(ok ? Icons.check_circle_outline : Icons.error_outline, size: 18, color: color),
          const SizedBox(width: 8),
          Expanded(child: Text(text, style: TextStyle(color: color, fontSize: 13))),
        ],
      ),
    );
  }
}

Widget _section(ThemeData theme, String title) => Padding(
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 4),
      child: Text(title,
          style: theme.textTheme.labelMedium
              ?.copyWith(letterSpacing: .4, color: theme.colorScheme.onSurfaceVariant)),
    );

/// ---------------------------------------------------------------- owner sheet
class _SharePanel extends StatefulWidget {
  const _SharePanel({required this.projectId, required this.path});

  final int projectId;
  final String path;

  @override
  State<_SharePanel> createState() => _SharePanelState();
}

class _SharePanelState extends State<_SharePanel> {
  final _to = TextEditingController();
  List<Map<String, dynamic>> _sent = const [];
  List<Map<String, dynamic>> _found = const [];
  bool _busy = true;
  bool _working = false;
  bool _searching = false;
  String? _note;
  bool _noteOk = true;
  Timer? _debounce;

  String get _file => widget.path.split('/').last;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _to.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final all = await sentInvitations();
      if (!mounted) return;
      setState(() {
        _busy = false;
        _sent = all
            .where((r) => r['project_id'] == widget.projectId && r['path'] == widget.path)
            .toList();
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _note = e.message;
        _noteOk = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _note = 'Cannot reach the server.';
        _noteOk = false;
      });
    }
  }

  /// A keystroke must not become a request, so the search waits for the typing
  /// to stop. The answer is thrown away when the field moved on: a late list for
  /// "ali" would otherwise sit under a box reading "alice".
  void _onTyped(String raw) {
    _debounce?.cancel();
    final q = raw.trim();
    if (q.length < 2) {
      if (_found.isNotEmpty) setState(() => _found = const []);
      return;
    }
    _debounce = Timer(const Duration(milliseconds: 300), () async {
      setState(() => _searching = true);
      try {
        final found = await lookupAccounts(q);
        if (!mounted || _to.text.trim() != q) return;
        setState(() {
          _searching = false;
          _found = found;
        });
      } catch (_) {
        if (!mounted) return;
        setState(() => _searching = false);
      }
    });
  }

  Future<void> _invite(String who) async {
    final name = who.trim();
    if (name.isEmpty) return;
    setState(() => _working = true);
    try {
      await inviteReader(widget.projectId, widget.path, name);
      _to.clear();
      setState(() => _found = const []);
      await _load();
      if (!mounted) return;
      setState(() {
        _working = false;
        _noteOk = true;
        _note = '$name can see an invitation in their bell.';
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _working = false;
        _noteOk = false;
        _note = e.message;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _working = false;
        _noteOk = false;
        _note = 'Cannot reach the server.';
      });
    }
  }

  Future<void> _revoke(Map<String, dynamic> row) async {
    final name = (row['invitee'] as Map?)?['username'] ?? 'that reader';
    try {
      await revokeReader((row['id'] as num).toInt());
      await _load();
      if (!mounted) return;
      setState(() {
        _noteOk = true;
        _note = '$name can no longer open $_file.';
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _noteOk = false;
        _note = e.message;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final invited = _sent.map((r) => '${(r['invitee'] as Map?)?['username']}'.toLowerCase()).toSet();
    final suggestions =
        _found.where((u) => !invited.contains('${u['username']}'.toLowerCase())).toList();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _Header(Icons.ios_share, 'Share $_file', [
          IconButton(
            tooltip: 'Refresh',
            icon: const Icon(Icons.refresh, size: 20),
            onPressed: _busy ? null : _load,
          ),
          _Header.close(context),
        ]),
        const Divider(height: 1),
        if (_note != null) _NoteBar(_note!, _noteOk),
        Expanded(
          child: ListView(
            padding: const EdgeInsets.only(bottom: 16),
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 10, 16, 0),
                child: Text(
                  'A reader opens the copy that is on the account now. They cannot '
                  'edit it, but they can leave notes on a line, and you see them here.',
                  style: theme.textTheme.bodySmall,
                ),
              ),
              _section(theme, 'Invite somebody'),
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 4),
                child: TextField(
                  controller: _to,
                  enabled: !_working,
                  textInputAction: TextInputAction.done,
                  onChanged: _onTyped,
                  onSubmitted: _invite,
                  decoration: InputDecoration(
                    isDense: true,
                    labelText: 'Name or email',
                    hintText: 'begin typing a classmate',
                    prefixIcon: const Icon(Icons.person_search, size: 20),
                    suffixIcon: _searching
                        ? const Padding(
                            padding: EdgeInsets.all(14),
                            child: SizedBox(
                                height: 16, width: 16, child: CircularProgressIndicator(strokeWidth: 2)),
                          )
                        : null,
                  ),
                ),
              ),
              for (final u in suggestions)
                ListTile(
                  dense: true,
                  contentPadding: const EdgeInsets.only(left: 16, right: 8),
                  leading: const Icon(Icons.person_outline, size: 20),
                  title: Text('${u['username']}'),
                  subtitle: Text('${u['hint']}'),
                  trailing: FilledButton(
                    onPressed: _working ? null : () => _invite('${u['username']}'),
                    child: const Text('Invite'),
                  ),
                ),
              if (_to.text.trim().length >= 2 && !_searching && suggestions.isEmpty && !_busy)
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 4, 16, 0),
                  child: Text(
                    'No account matches that yet. The name must be exact, or the whole '
                    'address they signed up with.',
                    style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.error),
                  ),
                ),
              _section(theme, 'Can see this file (${_sent.length})'),
              if (_busy)
                const Padding(
                  padding: EdgeInsets.symmetric(vertical: 24),
                  child: Center(child: CircularProgressIndicator()),
                )
              else if (_sent.isEmpty)
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
                  child: Text('Nobody yet.', style: theme.textTheme.bodySmall),
                )
              else
                for (final r in _sent) _readerRow(theme, r),
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
                child: OutlinedButton.icon(
                  onPressed: () => openSharedFile(context,
                      projectId: widget.projectId, path: widget.path, openNotes: true),
                  icon: const Icon(Icons.chat_bubble_outline, size: 18),
                  label: const Text('Open the file to read the notes'),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _readerRow(ThemeData theme, Map<String, dynamic> r) {
    final status = '${r['status']}';
    final name = '${(r['invitee'] as Map?)?['username']}';
    final notes = (r['comments'] as num?)?.toInt() ?? 0;
    final color = switch (status) {
      'accepted' => theme.colorScheme.primary,
      'declined' => theme.colorScheme.error,
      _ => theme.colorScheme.tertiary,
    };
    return ListTile(
      dense: true,
      contentPadding: const EdgeInsets.only(left: 16, right: 4),
      leading: Icon(status == 'accepted' ? Icons.visibility_outlined : Icons.hourglass_empty,
          size: 20, color: color),
      title: Text(name),
      subtitle: Text([
        status == 'accepted' ? 'reader' : status == 'declined' ? 'declined' : 'waiting for an answer',
        if (notes > 0) '$notes note${notes == 1 ? '' : 's'}',
      ].join(' · ')),
      trailing: IconButton(
        tooltip: 'Take the permission back',
        icon: const Icon(Icons.person_remove_alt_1_outlined, size: 20),
        onPressed: () => _revoke(r),
      ),
    );
  }
}

/// ---------------------------------------------------------------- bell sheet
class _InboxPanel extends StatefulWidget {
  const _InboxPanel();

  @override
  State<_InboxPanel> createState() => _InboxPanelState();
}

class _InboxPanelState extends State<_InboxPanel> {
  @override
  void initState() {
    super.initState();
    // The bell owns the only copy of these rows, so opening the sheet asks for
    // fresh ones instead of trusting whatever the minute-long timer last saw.
    // After this frame: refreshing here would notify the Editor - which repaints
    // its tree from the same notification - while the sheet is still being built.
    WidgetsBinding.instance.addPostFrameCallback((_) => shares.refresh());
  }

  Future<void> _answer(Invitation i, bool accept) async {
    await shares.answer(i.id, accept);
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
      content: Text(accept
          ? '${i.path} is in your files to read.'
          : 'Declined: ${i.path}.'),
      behavior: SnackBarBehavior.floating,
    ));
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return ListenableBuilder(
      listenable: shares,
      builder: (context, _) {
        final waiting = shares.waiting;
        final refused = shares.invitations.where((i) => i.status == 'invited' && !i.available).toList();
        final readable = shares.readable;
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _Header(Icons.notifications_none, 'Invitations', [
              if (shares.busy)
                const Padding(
                  padding: EdgeInsets.all(12),
                  child: SizedBox(
                      height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2)),
                )
              else
                IconButton(
                    tooltip: 'Refresh',
                    icon: const Icon(Icons.refresh, size: 20),
                    onPressed: shares.refresh),
              _Header.close(context),
            ]),
            const Divider(height: 1),
            if (shares.error != null) _NoteBar(shares.error!, false),
            Expanded(
              child: ListView(
                padding: const EdgeInsets.only(bottom: 16),
                children: [
                  if (waiting.isEmpty && readable.isEmpty && refused.isEmpty && !shares.busy)
                    const Padding(
                      padding: EdgeInsets.all(32),
                      child: Text(
                        'Nothing yet.\nWhen a classmate shares a file with you, it '
                        'appears here and you are asked whether to open it.',
                        textAlign: TextAlign.center,
                      ),
                    ),
                  if (waiting.isNotEmpty) ...[
                    _section(theme, 'Waiting for your answer (${waiting.length})'),
                    for (final i in waiting) _waitingRow(theme, i),
                  ],
                  if (readable.isNotEmpty) ...[
                    _section(theme, 'You can read (${readable.length})'),
                    for (final i in readable) _readableRow(theme, i),
                  ],
                  if (refused.isNotEmpty) ...[
                    _section(theme, 'No longer available'),
                    for (final i in refused)
                      ListTile(
                        dense: true,
                        contentPadding: const EdgeInsets.only(left: 16, right: 16),
                        leading: const Icon(Icons.broken_image_outlined, size: 20),
                        title: Text(i.path, overflow: TextOverflow.ellipsis),
                        subtitle: const Text('the owner deleted this file'),
                      ),
                  ],
                ],
              ),
            ),
          ],
        );
      },
    );
  }

  Widget _waitingRow(ThemeData theme, Invitation i) => Padding(
        padding: const EdgeInsets.fromLTRB(16, 6, 16, 6),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('${i.owner} wants you to read', style: theme.textTheme.bodySmall),
            const SizedBox(height: 2),
            Text(i.path, style: theme.textTheme.titleSmall),
            Text('${i.projectName}${i.language.isEmpty ? '' : ' · ${i.language}'}',
                style: theme.textTheme.bodySmall
                    ?.copyWith(color: theme.colorScheme.onSurfaceVariant)),
            const SizedBox(height: 6),
            Row(
              children: [
                FilledButton(onPressed: () => _answer(i, true), child: const Text('Accept')),
                const SizedBox(width: 8),
                OutlinedButton(onPressed: () => _answer(i, false), child: const Text('Decline')),
              ],
            ),
          ],
        ),
      );

  Widget _readableRow(ThemeData theme, Invitation i) => ListTile(
        dense: true,
        contentPadding: const EdgeInsets.only(left: 16, right: 8),
        leading: Icon(_iconFor(i.language),
            size: 20, color: theme.colorScheme.primary),
        title: Text(i.path, overflow: TextOverflow.ellipsis),
        subtitle: Text('from ${i.owner} · read-only'),
        trailing: const Icon(Icons.chevron_right),
        onTap: () =>
            openSharedFile(context, projectId: i.projectId, path: i.path),
      );
}

IconData _iconFor(String lang) => switch (lang) {
      'html' => Icons.html,
      'css' => Icons.css,
      'javascript' => Icons.javascript,
      'java' => Icons.coffee,
      'cpp' || 'c' => Icons.memory,
      _ => Icons.data_object,
    };

/// ---------------------------------------------------------------- reader page
class _SharedFileView extends StatefulWidget {
  const _SharedFileView({
    required this.projectId,
    required this.path,
    required this.openNotes,
  });

  final int projectId;
  final String path;
  final bool openNotes;

  @override
  State<_SharedFileView> createState() => _SharedFileViewState();
}

class _SharedFileViewState extends State<_SharedFileView> {
  Map<String, dynamic>? _file;
  bool _busy = true;
  String? _error;
  final _note = TextEditingController();
  int? _line;

  /// On the phone the code and the notes cannot both have enough room, so one is
  /// shown at a time; a desktop shows them side by side, which is what the owner
  /// needs to answer a note while looking at the line it points at.
  late bool _notesTab = widget.openNotes;

  bool get _isOwner => _file?['role'] == 'owner';
  String get _content => (_file?['content'] ?? '') as String;
  List<Map<String, dynamic>> get _comments => _maps(_file?['comments']);

  /// JSON arrays arrive as `List<dynamic>`, and every row here is read by name,
  /// so the cast belongs in one place that says what a row is.
  static List<Map<String, dynamic>> _maps(Object? raw) => [
        for (final e in (raw as List?) ?? const <Object>[])
          if (e is Map) Map<String, dynamic>.from(e),
      ];

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final res = await fetchSharedFile(widget.projectId, widget.path);
      if (!mounted) return;
      setState(() {
        _busy = false;
        _file = res;
        _error = null;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = e.status == 404
            ? 'This file is no longer shared with you.'
            : e.message;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = 'Cannot reach the server.';
      });
    }
  }

  Future<void> _addNote() async {
    final body = _note.text.trim();
    if (body.isEmpty) return;
    setState(() => _busy = true);
    try {
      await addFileNote(widget.projectId, widget.path, _line ?? 1, body);
      _note.clear();
      // Land the reader on the thread they just wrote into: on a phone the notes
      // are a tab, and staying on the code would leave them wondering if it went.
      if (mounted) setState(() => _notesTab = true);
      await _load();
      if (!mounted) return;
      setState(() => _busy = false);
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = e.message;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = 'Cannot reach the server.';
      });
    }
  }

  Future<void> _toggleResolved(Map<String, dynamic> c) async {
    await resolveFileNote((c['id'] as num).toInt(), c['resolved'] != true);
    await _load();
  }

  Future<void> _remove(Map<String, dynamic> c) async {
    await removeFileNote((c['id'] as num).toInt());
    await _load();
  }

  Future<void> _revoke(Map<String, dynamic> r) async {
    await revokeReader((r['id'] as num).toInt());
    await _load();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final wide = MediaQuery.sizeOf(context).width >= 600;
    final readers = _maps(_isOwner ? (_file?['readers']) : null);
    return Scaffold(
      appBar: AppBar(
        title: Text(widget.path.split('/').last, overflow: TextOverflow.ellipsis),
        actions: [
          IconButton(
              tooltip: 'Reload',
              icon: const Icon(Icons.refresh, size: 20),
              onPressed: _busy ? null : _load),
        ],
      ),
      body: _error != null
          ? Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Text(_error!, textAlign: TextAlign.center,
                    style: TextStyle(color: theme.colorScheme.error)),
              ),
            )
          : _file == null
              ? const Center(child: CircularProgressIndicator())
              : Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    _subtitle(theme, readers),
                    if (!wide)
                      Padding(
                        padding: const EdgeInsets.fromLTRB(16, 4, 16, 4),
                        child: SegmentedButton<bool>(
                          segments: const [
                            ButtonSegment(value: false, label: Text('Code')),
                            ButtonSegment(value: true, label: Text('Notes')),
                          ],
                          selected: {_notesTab},
                          onSelectionChanged: (s) => setState(() => _notesTab = s.first),
                        ),
                      ),
                    Expanded(child: wide ? _sideBySide(theme) : _oneAtATime(theme)),
                    const Divider(height: 1),
                    // The note box stays on screen whichever side is showing: a
                    // reader who taps line 12 and then has to hunt for the box
                    // through a second tab stops writing the note.
                    _composer(theme),
                  ],
                ),
    );
  }

  Widget _subtitle(ThemeData theme, List<Map<String, dynamic>> readers) {
    // A file that ends with a newline - which is every file the Editor writes -
    // has no line after the last one, so counting the split parts would promise
    // a line the reader cannot tap.
    final lines = _content.trimRight().isEmpty ? 0 : _content.trimRight().split('\n').length;
    final who = _isOwner
        ? 'You own this. ${readers.length} reader${readers.length == 1 ? '' : 's'} invited.'
        : 'Read-only copy from ${_file?['project_name'] ?? ''}.';
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 10, 16, 2),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(widget.path, style: theme.textTheme.titleSmall),
          Text('$who $lines lines · ${_comments.length} note${_comments.length == 1 ? '' : 's'}.',
              style: theme.textTheme.bodySmall
                  ?.copyWith(color: theme.colorScheme.onSurfaceVariant)),
          if (_isOwner && readers.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  for (final r in readers)
                    Chip(
                      visualDensity: VisualDensity.compact,
                      label: Text('${r['username']}${r['status'] == 'accepted' ? '' : ' · ${r['status']}'}'),
                      onDeleted: () => _revoke(r),
                    ),
                ],
              ),
            ),
        ],
      ),
    );
  }

  /// A desktop has room for the code and the thread at once, which is what the
  /// owner needs: to answer a note while looking at the line it points at.
  Widget _sideBySide(ThemeData theme) => Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Expanded(flex: 3, child: _code(theme)),
          const VerticalDivider(width: 1),
          Expanded(flex: 2, child: _notesList(theme)),
        ],
      );

  Widget _oneAtATime(ThemeData theme) => _notesTab ? _notesList(theme) : _code(theme);

  Widget _code(ThemeData theme) {
    final lines = _content.isEmpty ? <String>[''] : _content.split('\n');
    final commented = <int>{for (final c in _comments) (c['line'] as num?)?.toInt() ?? 1};
    return ListView.builder(
      padding: const EdgeInsets.only(bottom: 12),
      itemCount: lines.length,
      itemBuilder: (context, i) {
        final line = i + 1;
        final picked = _line == line;
        return InkWell(
          onTap: () => setState(() {
            _line = picked ? null : line;
            _notesTab = false;
          }),
          child: ColoredBox(
            color: picked
                ? theme.colorScheme.primaryContainer.withValues(alpha: .35)
                : Colors.transparent,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 1),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  SizedBox(
                    width: 38,
                    child: Text('$line',
                        textAlign: TextAlign.right,
                        style: TextStyle(
                            fontFamily: kCodeFontFamily,
                            fontSize: 12,
                            color: commented.contains(line)
                                ? theme.colorScheme.tertiary
                                : theme.colorScheme.onSurfaceVariant)),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: SelectableText(
                      lines[i].isEmpty ? ' ' : lines[i],
                      style: const TextStyle(
                          fontFamily: kCodeFontFamily, fontSize: 13, height: 1.4),
                    ),
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
  }

  Widget _notesList(ThemeData theme) {
    final me = session.value?['id'];
    final list = _comments;
    if (list.isEmpty) {
      return Padding(
        padding: const EdgeInsets.all(24),
        child: Text(
          _isOwner
              ? 'No note on this file yet. A reader taps a line to ask about it.'
              : 'No note yet. Tap a line of code, then write what you see.',
          textAlign: TextAlign.center,
          style: theme.textTheme.bodySmall,
        ),
      );
    }
    return ListView.builder(
      padding: const EdgeInsets.only(bottom: 8),
      itemCount: list.length,
      itemBuilder: (context, i) => _noteRow(theme, list[i], me),
    );
  }

  Widget _composer(ThemeData theme) => Padding(
        padding: EdgeInsets.fromLTRB(12, 8, 8, 8 + MediaQuery.viewInsetsOf(context).bottom),
        child: Row(
          children: [
            SizedBox(
              width: 86,
              child: Text(_line == null ? 'whole file' : 'line $_line',
                  style: theme.textTheme.bodySmall),
            ),
            Expanded(
              child: TextField(
                controller: _note,
                enabled: !_busy,
                textInputAction: TextInputAction.send,
                onSubmitted: (_) => _addNote(),
                decoration: const InputDecoration(
                  isDense: true,
                  hintText: 'Add a note',
                  border: OutlineInputBorder(),
                ),
              ),
            ),
            IconButton(
              tooltip: 'Send the note',
              icon: const Icon(Icons.send_outlined, size: 20),
              onPressed: _busy ? null : _addNote,
            ),
          ],
        ),
      );

  Widget _noteRow(ThemeData theme, Map<String, dynamic> c, Object? me) {
    final author = (c['author_id'] as num?)?.toInt();
    final mine = me is num && author == me.toInt();
    // The server lets the author or the file's owner close a thread, and an admin
    // delete one; showing a control that would be refused is worse than hiding it.
    final mayResolve = mine || _isOwner;
    final mayDelete = mayResolve || _isAdmin;
    final resolved = c['resolved'] == true;
    return ListTile(
      dense: true,
      contentPadding: const EdgeInsets.only(left: 12, right: 4),
      leading: Icon(resolved ? Icons.task_alt : Icons.comment_outlined,
          size: 18, color: resolved ? theme.colorScheme.primary : theme.colorScheme.tertiary),
      title: Text('${c['body']}', style: TextStyle(decoration: resolved ? TextDecoration.lineThrough : null)),
      subtitle: Text('${c['author']} · line ${c['line']} · ${c['created_at']}'),
      trailing: !mayResolve && !mayDelete
          ? null
          : Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (mayResolve)
                  IconButton(
                    tooltip: resolved ? 'Reopen' : 'Mark as answered',
                    icon: Icon(resolved ? Icons.restart_alt : Icons.check, size: 18),
                    onPressed: () => _toggleResolved(c),
                  ),
                if (mayDelete)
                  IconButton(
                    tooltip: 'Delete',
                    icon: const Icon(Icons.delete_outline, size: 18),
                    onPressed: () => _remove(c),
                  ),
              ],
            ),
      onTap: () => setState(() => _line = (c['line'] as num?)?.toInt()),
    );
  }

  bool get _isAdmin => '${session.value?['role']}' == 'admin';
}

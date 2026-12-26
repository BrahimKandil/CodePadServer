import 'package:flutter/material.dart';
import '../../core/api_client.dart';
import '../../core/present.dart';
import '../../core/code_font.dart';
import '../../core/state.dart';
import '../../core/tab_clock.dart';

/// ---------------------------------------------------------------- the monitor
///
/// The teacher's view of the class, on the same phone the students hold. The
/// backend also serves a fuller page at `/admin` for a browser; this tab is the
/// part that has to work without one: who is connected, what they own, what they
/// ran, and the two things that cannot wait for a laptop - resetting a password
/// in the room and deleting a project whose owner is gone.
///
/// Every number and row here comes from `/api/admin/*`, which is gated twice on
/// the server (`requireAuth` then `requireAdmin`). A student who somehow reaches
/// this screen is therefore shown the server's own refusal instead of a blank
/// dashboard, because "you are not an admin" and "the server is down" are
/// different things to fix.
class AdminScreen extends StatefulWidget {
  const AdminScreen({super.key, this.tabIndex = -1});

  /// This screen's position in the shell's destination list. -1 means it is
  /// mounted outside a shell (a test), so no tab tap reloads it.
  final int tabIndex;

  @override
  State<AdminScreen> createState() => _AdminScreenState();
}

class _AdminScreenState extends State<AdminScreen> with ReloadsOnTabTap<AdminScreen> {
  Map<String, dynamic>? _overview;
  List<dynamic> _accounts = const [];
  List<dynamic> _projects = const [];
  String? _error;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  int get tabIndex => widget.tabIndex;

  @override
  void reload() => _load();

  /// One tap, three calls, in parallel: the counters, the roster and the trees
  /// are independent, and a monitor page that waits for them one at a time
  /// triples the round trips to Frankfurt for no benefit.
  Future<void> _load() async {
    if (api.token == null) {
      if (mounted) {
        setState(() {
          _overview = null;
          _accounts = const [];
          _projects = const [];
          _error = null;
          _busy = false;
        });
      }
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final all = await Future.wait([
        api.get('/api/admin/overview'),
        api.get('/api/auth/users'),
        api.get('/api/admin/projects'),
      ]);
      if (!mounted) return;
      setState(() {
        _overview = all[0];
        _accounts = (all[1]['items'] as List<dynamic>?) ?? const [];
        _projects = (all[2]['items'] as List<dynamic>?) ?? const [];
      });
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } catch (_) {
      if (mounted) setState(() => _error = 'Cannot reach the server. Is the backend running?');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(
        title: const Text('Admin'),
        actions: [
          IconButton(
            tooltip: 'Reload',
            icon: Icon(_busy ? Icons.hourglass_top : Icons.refresh),
            onPressed: _busy ? null : _load,
          ),
        ],
      ),
      body: api.token == null
          ? _gate(theme, Icons.lock_outline, 'An admin account only',
              'Sign in in the Users tab with a username listed in the server\'s ADMIN_USERNAMES. A student never sees this tab.')
          : _overview == null && _error != null
              ? _gate(theme, Icons.cloud_off, 'Nothing to show yet', _error!)
              : _dashboards(theme),
    );
  }

  Widget _dashboards(ThemeData theme) {
    final wide = MediaQuery.sizeOf(context).width >= 900;
    final accounts = _accountsCard(theme);
    final projects = _projectsCard(theme);
    return ListView(
      padding: const EdgeInsets.fromLTRB(12, 12, 12, 28),
      children: [
        if (_error != null) _banner(theme, _error!),
        _counters(theme),
        const SizedBox(height: 12),
        _runsCard(theme),
        const SizedBox(height: 12),
        if (wide)
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Expanded(child: accounts),
            const SizedBox(width: 12),
            Expanded(child: projects),
          ])
        else ...[
          accounts,
          const SizedBox(height: 12),
          projects,
        ],
      ],
    );
  }

  /// The totals the server counts with `$group`, shown in the order it sends
  /// them, so a new counter needs no change here.
  Widget _counters(ThemeData theme) {
    final counts = (_overview?['counts'] as Map?)?.cast<String, dynamic>() ?? {};
    final queue = (_overview?['queue'] as Map?)?.cast<String, dynamic>() ?? {};
    final langs = (_overview?['languages'] as List?)?.cast<Map<String, dynamic>>() ?? [];
    final fresh = (_overview?['new_accounts'] as List?)?.cast<Map<String, dynamic>>() ?? [];
    return _card(theme, 'The class right now', [
      Wrap(
        spacing: 8,
        runSpacing: 8,
        children: [for (final e in counts.entries) _Stat(label: _statLabel(e.key), value: e.value)],
      ),
      if (queue.isNotEmpty)
        Padding(
          padding: const EdgeInsets.only(top: 12),
          child: Text(
            'Sandbox: ${queue['inflight']}/${queue['maxInflight']} running, '
            '${queue['queued']} waiting, ${queue['served']} served, '
            '${queue['refused']} refused, ${queue['timedOut']} gave up.',
            style: theme.textTheme.bodySmall,
          ),
        ),
      if (langs.isNotEmpty) ...[
        const SizedBox(height: 12),
        for (final l in langs) _barRow(theme, '${l['language']}', (l['runs'] as num?)?.toInt() ?? 0,
            (langs.first['runs'] as num?)?.toInt() ?? 1),
      ],
      if (fresh.isNotEmpty) ...[
        const SizedBox(height: 12),
        Text('Last accounts created', style: theme.textTheme.labelLarge),
        const SizedBox(height: 4),
        Wrap(
          spacing: 6,
          runSpacing: 6,
          children: [
            for (final u in fresh)
              Chip(
                label: Text('${u['username']} · ${u['role']}'),
                visualDensity: VisualDensity.compact,
              ),
          ],
        ),
      ],
    ]);
  }

  Widget _runsCard(ThemeData theme) {
    final runs = (_overview?['recent_runs'] as List?)?.cast<Map<String, dynamic>>() ?? [];
    return _card(theme, 'Latest runs', [
      if (runs.isEmpty) _empty(theme, 'Nobody has run anything yet.'),
      for (final r in runs)
        ListTile(
          dense: true,
          contentPadding: const EdgeInsets.only(left: 4, right: 4),
          leading: Icon(
            (r['exit_code'] as num?)?.toInt() == 0 ? Icons.check_circle_outline : Icons.error_outline,
            size: 18,
            color: (r['exit_code'] as num?)?.toInt() == 0 ? theme.colorScheme.primary : theme.colorScheme.error,
          ),
          title: Text('${r['author']} · ${r['language']} · ${r['filename']}'),
          subtitle: Text('${r['created_at']} · exit ${r['exit_code']}'),
        ),
    ]);
  }

  Widget _accountsCard(ThemeData theme) {
    return _card(theme, 'Accounts (${_accounts.length})', [
      if (_accounts.isEmpty) _empty(theme, 'No account has registered yet.'),
      for (final a in _accounts.take(40).toList())
        ListTile(
          dense: true,
          contentPadding: const EdgeInsets.only(left: 4, right: 4),
          leading: Icon(a['role'] == 'admin' ? Icons.shield_outlined : Icons.person_outline, size: 18),
          title: Text('${a['username']}'),
          subtitle: Text('${a['role']} · ${a['runs']} runs · ${a['quizzes']} quiz tries'),
          trailing: const Icon(Icons.chevron_right, size: 18),
          onTap: () => _open(_AccountPage(id: (a['id'] as num).toInt(), name: '${a['username']}')),
        ),
      if (_accounts.length > 40) _empty(theme, '${_accounts.length - 40} more not listed.'),
    ]);
  }

  Widget _projectsCard(ThemeData theme) {
    return _card(theme, 'Projects (${_projects.length})', [
      if (_projects.isEmpty) _empty(theme, 'No project has been sent to an account yet.'),
      for (final p in _projects.take(40).toList())
        ListTile(
          dense: true,
          contentPadding: const EdgeInsets.only(left: 4, right: 4),
          leading: const Icon(Icons.folder_open, size: 18),
          title: Text('${p['name']}'),
          subtitle: Text('${p['owner']} · ${p['files']} files · ${p['updated_at']}'),
          trailing: const Icon(Icons.chevron_right, size: 18),
          onTap: () => _open(_ProjectPage(id: (p['id'] as num).toInt(), name: '${p['name']}')),
        ),
      if (_projects.length > 40) _empty(theme, '${_projects.length - 40} more not listed.'),
    ]);
  }

  /// A detail route comes back with `true` when it destroyed something the
  /// dashboard counts, and a monitor page that keeps showing a total it knows is
  /// wrong is worse than one that re-reads.
  Future<void> _open(Widget page) async {
    final changed = await Navigator.of(context)
        .push<bool>(MaterialPageRoute<bool>(builder: (_) => page));
    if (changed == true && mounted) _load();
  }

  Widget _barRow(ThemeData theme, String label, int value, int max) {
    final scheme = theme.colorScheme;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(children: [
        SizedBox(width: 84, child: Text(label, style: theme.textTheme.bodySmall)),
        Expanded(
          child: ClipRRect(
            borderRadius: BorderRadius.circular(3),
            child: LinearProgressIndicator(
              value: max == 0 ? 0 : value / max,
              minHeight: 7,
              backgroundColor: scheme.surfaceContainerHighest,
            ),
          ),
        ),
        SizedBox(width: 44, child: Text('$value', textAlign: TextAlign.right, style: theme.textTheme.bodySmall)),
      ]),
    );
  }
}

/// ---------------------------------------------------------------- the account
///
/// One student as the teacher needs them: what they own, what they ran, who they
/// invited, and the two writes this screen is allowed to make.
class _AccountPage extends StatefulWidget {
  const _AccountPage({required this.id, required this.name});
  final int id;
  final String name;

  @override
  State<_AccountPage> createState() => _AccountPageState();
}

class _AccountPageState extends State<_AccountPage> {
  Map<String, dynamic>? _data;
  String? _error;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final res = await api.get('/api/admin/users/${widget.id}');
      if (mounted) setState(() => _data = res);
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } catch (_) {
      if (mounted) setState(() => _error = 'Cannot reach the server.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final data = _data;
    return Scaffold(
      appBar: AppBar(
        title: Text(widget.name),
        actions: [
          IconButton(
            tooltip: 'Reload',
            icon: Icon(_busy ? Icons.hourglass_top : Icons.refresh),
            onPressed: _busy ? null : _load,
          ),
        ],
      ),
      body: data == null
          ? (_error == null
              ? const Center(child: CircularProgressIndicator())
              : Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(_error!))))
          : _body(theme, data),
    );
  }

  Widget _body(ThemeData theme, Map<String, dynamic> data) {
    final user = (data['user'] as Map).cast<String, dynamic>();
    final counts = (data['counts'] as Map).cast<String, dynamic>();
    final projects = (data['projects'] as List).cast<Map<String, dynamic>>();
    final runs = (data['recent_runs'] as List).cast<Map<String, dynamic>>();
    final quizzes = (data['quizzes'] as List).cast<Map<String, dynamic>>();
    final given = (data['shared_by_them'] as List).cast<Map<String, dynamic>>();
    final received = (data['shared_with_them'] as List).cast<Map<String, dynamic>>();
    final libs = (data['libraries'] as List).cast<Map<String, dynamic>>();
    return ListView(
      padding: const EdgeInsets.fromLTRB(12, 12, 12, 28),
      children: [
        _card(theme, '${user['username']}', [
          Text('${user['email']} · role ${user['role']} · created ${user['created_at']}',
              style: theme.textTheme.bodySmall),
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [for (final e in counts.entries) _Stat(label: _statLabel(e.key), value: e.value)],
          ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 10,
            runSpacing: 8,
            children: [
              OutlinedButton.icon(
                icon: const Icon(Icons.password, size: 18),
                label: const Text('Temporary password'),
                onPressed: _busy ? null : _resetPassword,
              ),
              OutlinedButton.icon(
                style: OutlinedButton.styleFrom(foregroundColor: theme.colorScheme.error),
                icon: const Icon(Icons.delete_outline, size: 18),
                label: const Text('Delete'),
                onPressed: _busy ? null : _deleteAccount,
              ),
            ],
          ),
        ]),
        const SizedBox(height: 12),
        _card(theme, 'Their projects (${projects.length})', [
          if (projects.isEmpty) _empty(theme, 'Nothing on the account.'),
          for (final p in projects)
            ListTile(
              dense: true,
              contentPadding: const EdgeInsets.only(left: 4, right: 4),
              leading: const Icon(Icons.folder_outlined, size: 18),
              title: Text('${p['name']}'),
              subtitle: Text('${p['files']} files · ${p['updated_at']}'),
              trailing: const Icon(Icons.chevron_right, size: 18),
              onTap: () async {
                final gone = await Navigator.of(context).push<bool>(MaterialPageRoute<bool>(
                    builder: (_) =>
                        _ProjectPage(id: (p['id'] as num).toInt(), name: '${p['name']}')));
                if (gone == true && mounted) _load();
              },
            ),
        ]),
        const SizedBox(height: 12),
        _card(theme, 'Their runs', [
          if (runs.isEmpty) _empty(theme, 'Never ran anything.'),
          for (final r in runs)
            ListTile(
              dense: true,
              contentPadding: const EdgeInsets.only(left: 4, right: 4),
              leading: Icon((r['exit_code'] as num?)?.toInt() == 0 ? Icons.check_circle_outline : Icons.error_outline,
                  size: 18,
                  color: (r['exit_code'] as num?)?.toInt() == 0 ? null : theme.colorScheme.error),
              title: Text('${r['language']} · ${r['filename']}'),
              subtitle: Text('${r['created_at']} · exit ${r['exit_code']}'),
            ),
        ]),
        const SizedBox(height: 12),
        _card(theme, 'Quizzes', [
          if (quizzes.isEmpty) _empty(theme, 'No quiz tried.'),
          for (final q in quizzes)
            ListTile(
              dense: true,
              contentPadding: const EdgeInsets.only(left: 4, right: 4),
              leading: const Icon(Icons.quiz_outlined, size: 18),
              title: Text('best ${(q['best'] as num?)?.toInt() ?? 0}% of ${(q['total'] as num?)?.toInt() ?? 0}'),
              subtitle: Text('${(q['attempts'] as num?)?.toInt() ?? 0} tries · page #${q['doc_id']}'),
            ),
        ]),
        const SizedBox(height: 12),
        _card(theme, 'Sharing', [
          Text('Handed out', style: theme.textTheme.labelLarge),
          if (given.isEmpty) _empty(theme, 'This account shares nothing.'),
          for (final s in given) _shareRow(theme, '${s['path']} → ${s['to']}', '${s['status']}'),
          const SizedBox(height: 8),
          Text('Received', style: theme.textTheme.labelLarge),
          if (received.isEmpty) _empty(theme, 'Nobody has invited this account.'),
          for (final s in received) _shareRow(theme, '${s['from']} → ${s['path']}', '${s['status']}'),
        ]),
        const SizedBox(height: 12),
        _card(theme, 'Borrowed libraries', [
          if (libs.isEmpty) _empty(theme, 'No library installed right now.'),
          for (final l in libs)
            _shareRow(theme, '${l['name']} (${l['language']})', 'expires ${l['expires_at']}'),
        ]),
      ],
    );
  }

  Widget _shareRow(ThemeData theme, String title, String subtitle) => ListTile(
        dense: true,
        contentPadding: const EdgeInsets.only(left: 4, right: 4),
        title: Text(title),
        subtitle: Text(subtitle),
      );

  /// A reset, never a reveal: the route hashes what it is given, so this is the
  /// only password anyone can set here, and the old one is unrecoverable. The
  /// field belongs to the page, not to the dialog, because the route closing must
  /// never dispose a controller something is still reading.
  final _temporary = TextEditingController();

  @override
  void dispose() {
    _temporary.dispose();
    super.dispose();
  }

  Future<void> _resetPassword() async {
    _temporary.clear();
    final confirmed = await showPanelDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('Temporary password for ${widget.name}'),
        content: Column(mainAxisSize: MainAxisSize.min, children: [
          const Text('Tell them the password in the room. The account keeps no way to read the one it has.'),
          const SizedBox(height: 12),
          TextField(
            controller: _temporary,
            autofocus: true,
            obscureText: true,
            decoration: const InputDecoration(labelText: 'At least 6 characters'),
          ),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Set it')),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    final next = _temporary.text;
    setState(() => _busy = true);
    String message;
    try {
      await api.post('/api/admin/users/${widget.id}/password', {'password': next});
      message = 'Password set for ${widget.name}.';
    } on ApiException catch (e) {
      message = e.message;
    } catch (_) {
      message = 'Cannot reach the server.';
    }
    if (!mounted) return;
    // Reload rather than patch the numbers locally: they came from the server, and
    // a page that guesses at them is a page a teacher cannot quote to a jury.
    await _load();
    if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
  }

  Future<void> _deleteAccount() async {
    final counts = (_data?['counts'] as Map?)?.cast<String, dynamic>() ?? {};
    final confirmed = await showPanelDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('Delete ${widget.name}?'),
        content: Text(
          'This removes the account with ${counts['projects'] ?? 0} project(s), '
          '${counts['runs'] ?? 0} run(s) and ${counts['threads'] ?? 0} post(s), plus every '
          'invitation it sent or received. There is no undo. A token this account already '
          'signed keeps working until it expires.',
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Keep it')),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: Theme.of(context).colorScheme.error),
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Delete for good'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    setState(() => _busy = true);
    String message;
    var gone = false;
    try {
      await api.delete('/api/admin/users/${widget.id}');
      message = '${widget.name} deleted.';
      gone = true;
    } on ApiException catch (e) {
      message = e.message;
    } catch (_) {
      message = 'Cannot reach the server.';
    }
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
    // The account is gone, so this page has nothing left to show; the dashboard
    // behind it reloads on the way out.
    if (gone) Navigator.of(context).pop(true);
  }
}

/// ---------------------------------------------------------------- the project
///
/// Someone else's tree, whole: an admin answering "my file disappeared" needs the
/// text, not only its name, and the invitation rows that point at it.
class _ProjectPage extends StatefulWidget {
  const _ProjectPage({required this.id, required this.name});
  final int id;
  final String name;

  @override
  State<_ProjectPage> createState() => _ProjectPageState();
}

class _ProjectPageState extends State<_ProjectPage> {
  Map<String, dynamic>? _data;
  String? _error;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final res = await api.get('/api/admin/projects/${widget.id}');
      if (mounted) setState(() => _data = res);
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } catch (_) {
      if (mounted) setState(() => _error = 'Cannot reach the server.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final data = _data;
    if (data == null) {
      return Scaffold(
        appBar: AppBar(title: Text(widget.name)),
        body: _error == null
            ? const Center(child: CircularProgressIndicator())
            : Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(_error!))),
      );
    }
    final owner = (data['owner'] as Map).cast<String, dynamic>();
    final files = (data['files'] as List).cast<Map<String, dynamic>>();
    final readers = (data['readers'] as List).cast<Map<String, dynamic>>();
    final notes = (data['comments'] as List).cast<Map<String, dynamic>>();
    return Scaffold(
      appBar: AppBar(
        title: Text(widget.name),
        actions: [
          IconButton(
            tooltip: 'Reload',
            icon: Icon(_busy ? Icons.hourglass_top : Icons.refresh),
            onPressed: _busy ? null : _load,
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(12, 12, 12, 28),
        children: [
          _card(theme, '${files.length} files', [
            Text('Owner ${owner['username']} · project #${data['id']} · saved ${data['updated_at']}',
                style: theme.textTheme.bodySmall),
            const SizedBox(height: 10),
            OutlinedButton.icon(
              style: OutlinedButton.styleFrom(foregroundColor: theme.colorScheme.error),
              icon: const Icon(Icons.delete_outline, size: 18),
              label: const Text('Delete this project'),
              onPressed: _busy ? null : _delete,
            ),
          ]),
          const SizedBox(height: 12),
          _card(theme, 'Readers', [
            if (readers.isEmpty) _empty(theme, 'Nobody was invited to a file in here.'),
            for (final r in readers)
              _infoRow(theme, '${r['path']} → ${r['username']}', '${r['status']}'),
          ]),
          const SizedBox(height: 12),
          _card(theme, 'Notes (${notes.length})', [
            if (notes.isEmpty) _empty(theme, 'No comment on any file here.'),
            for (final c in notes)
              _infoRow(theme, '${c['author']} on ${c['path']}:${c['line']}',
                  '${c['body']}${c['resolved'] == true ? ' · answered' : ''}'),
          ]),
          const SizedBox(height: 12),
          _card(theme, 'The tree', [
            for (final f in files) _fileTile(theme, f),
          ]),
        ],
      ),
    );
  }

  /// The text is what settles a dispute about a lost file, so it is shown in full
  /// and selectable; the fold keeps a 400-line program off the screen until asked.
  Widget _fileTile(ThemeData theme, Map<String, dynamic> f) {
    final content = '${f['content'] ?? ''}';
    final lines = content.isEmpty ? 0 : content.replaceAll('\r\n', '\n').split('\n').length;
    final stdin = '${f['stdin'] ?? ''}';
    return ExpansionTile(
      tilePadding: const EdgeInsets.only(left: 4, right: 4),
      title: Text('${f['path']}'),
      subtitle: Text('${f['language']} · $lines lines${stdin.isEmpty ? '' : ' · has stdin'}'),
      children: [
        Align(
          alignment: Alignment.centerLeft,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(8, 0, 8, 8),
            child: SelectableText(
              content.isEmpty ? '(empty file)' : content,
              style: const TextStyle(fontFamily: kCodeFontFamily, fontSize: 12.5, height: 1.35),
            ),
          ),
        ),
        if (stdin.isNotEmpty)
          Align(
            alignment: Alignment.centerLeft,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(8, 0, 8, 12),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('Keyboard input', style: theme.textTheme.labelLarge),
                SelectableText(stdin,
                    style: const TextStyle(fontFamily: kCodeFontFamily, fontSize: 12.5)),
              ]),
            ),
          ),
      ],
    );
  }

  Future<void> _delete() async {
    final confirmed = await showPanelDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('Delete "${widget.name}"?'),
        content: const Text(
          'The owner loses the tree on the account, and every invitation to a file in it '
          'goes with it - the student still has the copy on their own device.',
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Keep it')),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: Theme.of(context).colorScheme.error),
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Delete for good'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;
    setState(() => _busy = true);
    String message;
    try {
      await api.delete('/api/admin/projects/${widget.id}');
      message = 'Deleted "${widget.name}".';
    } on ApiException catch (e) {
      message = e.message;
    } catch (_) {
      message = 'Cannot reach the server.';
    }
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
    if (message.startsWith('Deleted')) {
      Navigator.of(context).pop(true);
    } else {
      setState(() => _busy = false);
    }
  }

  Widget _infoRow(ThemeData theme, String title, String subtitle) => ListTile(
        dense: true,
        contentPadding: const EdgeInsets.only(left: 4, right: 4),
        title: Text(title),
        subtitle: Text(subtitle),
      );
}

/// ---------------------------------------------------------------- the pieces
///
/// Both detail pages and the dashboard are built out of these, so a card reads
/// the same at 400 dp as on a desktop window.

/// What each key from `/api/admin/overview` and the account's own totals is
/// called on screen. A key nobody added falls back to its own words, so a new
/// counter on the server shows up here as a readable tile before it is renamed.
const _statLabels = {
  'users': 'accounts',
  'admins': 'of them admins',
  'files': 'files',
  'runs': 'runs',
  'failed_runs': 'runs that failed',
  'docs': 'lessons',
  'threads': 'posts',
  'replies': 'answers',
  'quiz_attempts': 'quiz tries',
  'invitations_waiting': 'invites waiting',
  'readers_active': 'readers',
  'comments': 'notes',
  'library_leases': 'libraries live',
  'library_installs': 'installs',
};

String _statLabel(String key) => _statLabels[key] ?? key.replaceAll('_', ' ');

Widget _card(ThemeData theme, String title, List<Widget> body) => Card(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(14, 12, 14, 14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(title, style: theme.textTheme.titleMedium),
            const SizedBox(height: 8),
            ...body,
          ],
        ),
      ),
    );

Widget _empty(ThemeData theme, String text) =>
    Padding(padding: const EdgeInsets.symmetric(vertical: 4), child: Text(text, style: theme.textTheme.bodySmall));

Widget _banner(ThemeData theme, String text) => Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Text(text, style: TextStyle(color: theme.colorScheme.error)),
    );

class _Stat extends StatelessWidget {
  const _Stat({required this.label, required this.value});
  final String label;
  final dynamic value;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Container(
      width: 132,
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      decoration: BoxDecoration(
        border: Border.all(color: theme.colorScheme.outlineVariant),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('$value', style: theme.textTheme.titleMedium),
          Text(label, style: theme.textTheme.bodySmall),
        ],
      ),
    );
  }
}

Widget _gate(ThemeData theme, IconData icon, String title, String body) => Center(
      child: Padding(
        padding: const EdgeInsets.all(28),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Icon(icon, size: 40, color: theme.colorScheme.outline),
          const SizedBox(height: 10),
          Text(title, style: theme.textTheme.titleMedium),
          const SizedBox(height: 6),
          Text(body, textAlign: TextAlign.center, style: theme.textTheme.bodySmall),
        ]),
      ),
    );

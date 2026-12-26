import 'package:flutter/material.dart';
import '../../core/api_client.dart';
import '../../core/git.dart';
import '../../core/present.dart';
import '../../core/state.dart';
import 'project.dart';

/// What an import hands back to the Editor.
///
/// The Git surface never writes a project: the tree arrives here and the Editor
/// decides what to do with it, because creating a project is the Editor's job and
/// collides with an existing name by its own rules.
class GitImport {
  GitImport({required this.repo, required this.branch, required this.files, required this.skipped});

  final String repo;
  final String branch;
  final List<ProjectFile> files;

  /// Files GitHub had and CodePad could not open, each with the server's reason.
  final List<Map<String, dynamic>> skipped;
}

/// GitHub, for the files this device is holding.
///
/// Two directions and nothing else: a project goes out as one commit, and a
/// repository comes in as a tree. The token is typed here, kept in memory by
/// [git] for the rest of this session, and written nowhere - not in
/// shared_preferences, not in the CodePad database, not in a URL.
Future<GitImport?> showGitSheet(BuildContext context, {required List<ProjectFile> files}) =>
    presentPanel<GitImport>(context, (_) => _GitPanel(files: files));

/// What each GitHub-shaped failure means to the person who just saw it. The
/// server's message is kept, because it names the repository or the scope that is
/// missing; the sentence in front of it says what to *do*.
String gitAdvice(ApiException e) {
  switch (e.status) {
    case 400:
      return 'Check the token and the repository name. ${e.message}';
    case 401:
      return 'GitHub does not know that token - it was revoked, or it is not a personal access '
          'token. ${e.message}';
    case 403:
      return 'That token cannot write this repository. A fine-grained token needs Contents: read '
          'and write on it. ${e.message}';
    case 404:
      return 'No such repository, branch or path for that token. ${e.message}';
    case 409:
      return 'Somebody pushed to that branch while your commit was being prepared, and CodePad '
          'will not bury their work. Import the branch, or push again. ${e.message}';
    case 413:
      return 'Too much for one request. ${e.message}';
    case 422:
      return 'There is nothing to move. ${e.message}';
    case 429:
      return 'GitHub is throttling this token. Wait a minute, then try once. ${e.message}';
    default:
      return e.message;
  }
}

String _clip(String raw, int max) => raw.length <= max ? raw : '${raw.substring(0, max)}…';

class _GitPanel extends StatefulWidget {
  const _GitPanel({required this.files});
  final List<ProjectFile> files;

  @override
  State<_GitPanel> createState() => _GitPanelState();
}

class _GitPanelState extends State<_GitPanel> {
  final _token = TextEditingController();
  final _repo = TextEditingController();
  final _branch = TextEditingController();
  final _dir = TextEditingController();
  final _message = TextEditingController();

  List<Map<String, dynamic>> _repos = const [];
  List<Map<String, dynamic>> _branches = const [];
  bool _busy = false;
  String? _error;
  String? _note;

  @override
  void initState() {
    super.initState();
    _token.text = git.token ?? '';
    _message.text = 'Update from CodePad (${widget.files.length} files)';
  }

  @override
  void dispose() {
    _token.dispose();
    _repo.dispose();
    _branch.dispose();
    _dir.dispose();
    _message.dispose();
    super.dispose();
  }

  /// The token is remembered for the session as soon as it is typed, so closing
  /// the sheet to look at the tree does not mean pasting it again.
  bool _keepToken() {
    if (_token.text.trim().isEmpty) {
      git.clear();
      setState(() => _error = gitNeedsToken());
      return false;
    }
    if (!git.set(_token.text)) {
      setState(() => _error = 'That is not a GitHub token: letters, digits, dot, dash and underscore '
          'only, up to 255 characters.');
      return false;
    }
    setState(() => _error = null);
    return true;
  }

  Future<T?> _guard<T>(Future<T?> Function() body) async {
    if (api.token == null) {
      _say('Sign in in the Users tab first - CodePad is what talks to GitHub.');
      return null;
    }
    setState(() {
      _busy = true;
      _error = null;
      _note = null;
    });
    try {
      final out = await body();
      if (mounted) setState(() => _busy = false);
      return out;
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = gitAdvice(e);
        });
      }
      return null;
    } catch (_) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = 'Cannot reach the server. Is the backend running?';
        });
      }
      return null;
    }
  }

  void _say(String message) {
    if (!mounted) return;
    setState(() => _error = message);
  }

  Future<void> _loadRepos() async {
    if (!_keepToken()) return;
    final res = await _guard(gitRepos);
    if (res == null || !mounted) return;
    setState(() => _repos = res);
  }

  Future<void> _loadBranches() async {
    final repo = _repo.text.trim();
    if (repo.isEmpty) {
      _say('Write the repository first, as owner/name.');
      return;
    }
    if (!_keepToken()) return;
    final res = await _guard(() => gitBranches(repo));
    if (res == null || !mounted) return;
    setState(() => _branches = res);
  }

  /// Pick from what the token can see, rather than making a student remember
  /// whether the repository is `Projet-4C` or `projet4c`.
  Future<void> _pickRepo() async {
    if (_repos.isEmpty) await _loadRepos();
    if (!mounted || _repos.isEmpty) return;
    final picked = await showPanelDialog<String>(
      context: context,
      builder: (ctx) => SimpleDialog(
        title: const Text('Repositories this token can see'),
        children: [
          for (final r in _repos)
            SimpleDialogOption(
              onPressed: () => Navigator.pop(ctx, '${r['full_name']}'),
              child: ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                leading: Icon(r['can_push'] == true ? Icons.edit_outlined : Icons.visibility_outlined),
                title: Text('${r['full_name']}'),
                subtitle: Text([
                  if (r['private'] == true) 'private',
                  'default ${r['default_branch']}',
                  if (r['can_push'] != true) 'read only',
                ].join(' · ')),
              ),
            ),
        ],
      ),
    );
    if (picked == null || !mounted) return;
    final known = _repos.where((r) => r['full_name'] == picked).toList();
    setState(() {
      _repo.text = picked;
      _branches = const [];
      if (_branch.text.trim().isEmpty && known.isNotEmpty) {
        _branch.text = '${known.first['default_branch'] ?? ''}';
      }
    });
    await _loadBranches();
  }

  Future<void> _push() async {
    if (!_ready()) return;
    if (!_keepToken()) return;
    final out = await _guard(() => gitPush(
          repo: _repo.text.trim(),
          branch: _branch.text.trim(),
          dir: _dir.text.trim(),
          message: _message.text.trim(),
          files: [for (final f in widget.files) (path: f.path, content: f.content)],
        ));
    if (out == null || !mounted) return;
    final sha = _clip('${out['commit'] ?? ''}', 7);
    setState(() => _note = out['created_branch'] == true
        ? 'Pushed ${out['files']} file(s): created ${out['branch']} on ${out['repo']} ($sha)'
        : 'Pushed ${out['files']} file(s) to ${out['repo']} · ${out['branch']} ($sha)');
  }

  Future<void> _import() async {
    if (!_ready()) return;
    if (!_keepToken()) return;
    final data = await _guard(() => gitImport(
          repo: _repo.text.trim(),
          branch: _branch.text.trim(),
        ));
    if (data == null || !mounted) return;
    final files = (data['files'] as List? ?? const [])
        .whereType<Map>()
        .map((e) => ProjectFile(
              path: '${e['path']}',
              language: '${e['language']}',
              content: '${e['content']}',
            ))
        .toList();
    if (files.isEmpty) {
      _say('That repository has no file CodePad can open.');
      return;
    }
    Navigator.pop(
      context,
      GitImport(
        repo: '${data['repo']}',
        branch: '${data['branch']}',
        files: files,
        skipped: (data['skipped'] as List? ?? const []).whereType<Map>().map((e) => {
              'path': '${e['path']}',
              'reason': '${e['reason']}',
            }).toList(),
      ),
    );
  }

  bool _ready() {
    if (_repo.text.trim().isEmpty) {
      _say('Write the repository first, as owner/name or as a github.com link.');
      return false;
    }
    return true;
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Column(
      children: [
        panelHeader(context,
            icon: Icons.account_tree_outlined,
            title: 'GitHub',
            sub: '${widget.files.length} file(s) here · the token stays in memory'),
        const Divider(height: 1),
        Expanded(
          child: ListView(
            padding: const EdgeInsets.fromLTRB(14, 10, 14, 20),
            children: [
              _field(theme,
                  controller: _token,
                  label: 'GitHub token',
                  hint: 'ghp_... or github_pat_...',
                  obscure: true,
                  helper: 'Used for this request only. Not stored on your phone, never sent to the '
                      'CodePad database, dropped when you sign out.',
                  action: IconButton(
                    tooltip: git.present ? 'A token is set for this session' : 'No token yet',
                    icon: Icon(git.present ? Icons.check_circle_outline : Icons.error_outline,
                        color: git.present ? Colors.green.shade600 : theme.hintColor),
                    onPressed: () => _keepToken(),
                  )),
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: _field(theme,
                        controller: _repo,
                        label: 'Repository',
                        hint: 'owner/name',
                        helper: _repos.isEmpty ? null : '${_repos.length} readable with this token'),
                  ),
                  IconButton(
                      tooltip: 'Pick one of my repositories',
                      onPressed: _busy ? null : _pickRepo,
                      icon: const Icon(Icons.list_alt)),
                ],
              ),
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: _field(theme,
                        controller: _branch,
                        label: 'Branch',
                        hint: 'main',
                        helper: _branches.isEmpty
                            ? null
                            : _clip(_branches.map((b) => '${b['name']}').join(', '), 120)),
                  ),
                  IconButton(
                      tooltip: 'Load this repository\'s branches',
                      onPressed: _busy ? null : _loadBranches,
                      icon: const Icon(Icons.refresh)),
                ],
              ),
              _field(theme,
                  controller: _dir, label: 'Folder inside the repository', hint: 'src (optional)'),
              _field(theme, controller: _message, label: 'Commit message', hint: 'Update from CodePad'),
              const SizedBox(height: 6),
              Wrap(
                spacing: 10,
                runSpacing: 8,
                children: [
                  FilledButton.icon(
                    key: const Key('gitPush'),
                    onPressed: _busy ? null : _push,
                    icon: _busy
                        ? const SizedBox(
                            width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))
                        : const Icon(Icons.cloud_upload_outlined, size: 18),
                    label: const Text('Push everything'),
                  ),
                  OutlinedButton.icon(
                    key: const Key('gitImport'),
                    onPressed: _busy ? null : _import,
                    icon: const Icon(Icons.cloud_download_outlined, size: 18),
                    label: const Text('Import this branch'),
                  ),
                ],
              ),
              if (_note != null) ...[
                const SizedBox(height: 10),
                _banner(theme, Icons.check_circle_outline, _note!, Colors.green.shade700),
              ],
              if (_error != null) ...[
                const SizedBox(height: 8),
                _banner(theme, Icons.error_outline, _error!, theme.colorScheme.error),
              ],
              const SizedBox(height: 12),
              Text(
                'A push is one commit for the whole tree, built on the branch as GitHub holds it right '
                'now. CodePad never overwrites a branch: if it moved underneath this request, the push '
                'is refused instead of burying the other commit.',
                style: theme.textTheme.bodySmall?.copyWith(color: theme.hintColor),
              ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _field(
    ThemeData theme, {
    required TextEditingController controller,
    required String label,
    required String hint,
    String? helper,
    bool obscure = false,
    Widget? action,
  }) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: TextField(
              controller: controller,
              obscureText: obscure,
              decoration: InputDecoration(
                labelText: label,
                hintText: hint,
                helperText: helper,
                helperMaxLines: 3,
                isDense: true,
                border: const OutlineInputBorder(),
              ),
            ),
          ),
          if (action != null) action,
        ],
      ),
    );
  }

  Widget _banner(ThemeData theme, IconData icon, String text, Color color) => Container(
        padding: const EdgeInsets.all(10),
        decoration: BoxDecoration(
          color: color.withValues(alpha: .08),
          borderRadius: BorderRadius.circular(8),
          border: Border.all(color: color.withValues(alpha: .35)),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(icon, size: 18, color: color),
            const SizedBox(width: 8),
            Expanded(child: Text(text, style: theme.textTheme.bodySmall)),
          ],
        ),
      );
}

import 'package:flutter/foundation.dart';
import 'state.dart';

/// ------------------------------------------------------------------ credential
///
/// The GitHub token is the only credential in this app that is **never stored**.
/// `session` writes its JWT into shared_preferences so a reload keeps you signed
/// in; nothing here does, because a GitHub token opens every repository that
/// student owns, not just CodePad. So it lives in this object for the length of
/// the process, travels in one header per request, and is dropped the moment the
/// account signs out.
///
/// It is deliberately not the CodePad bearer token either: the server reads it
/// from its own `x-github-token` header, so the two never ride together.
class GitCredential extends ChangeNotifier {
  GitCredential() {
    session.addListener(_onSession);
  }

  String? _token;
  String? get token => _token;
  bool get present => _token != null;

  /// Accepted only in the shape the server will accept, so a token pasted with a
  /// space or a trailing newline is corrected here instead of coming back as a
  /// 400 the student cannot read. Returns false when it is not a token at all.
  bool set(String raw) {
    final trimmed = raw.trim();
    if (!_shape.hasMatch(trimmed)) return false;
    _token = trimmed;
    notifyListeners();
    return true;
  }

  void clear() {
    if (_token == null) return;
    _token = null;
    notifyListeners();
  }

  /// Signing out ends the GitHub half of the session too: the next person to use
  /// this phone must not inherit a token typed by the last one.
  void _onSession() {
    if (api.token == null) clear();
  }

  static final _shape = RegExp(r'^[A-Za-z0-9_.-]{1,255}$');

  Map<String, String> get _auth => {'x-github-token': _token ?? ''};
}

final GitCredential git = GitCredential();

/// --------------------------------------------------------------------- calls
///
/// The backend does the talking to GitHub (no git binary, no repository on the
/// server), so everything here is one HTTP call to CodePad. `ApiException.status`
/// carries the server's meaning: 401 a token that GitHub refuses, 403 a
/// read-only token or a repository we may not write, 409 a branch that moved
/// underneath us, 413 a tree too big, 429 GitHub throttling us.

Future<List<Map<String, dynamic>>> gitRepos() async {
  final res = await api.get('/api/git/repos', headers: git._auth);
  return _items(res);
}

Future<List<Map<String, dynamic>>> gitBranches(String repo) async {
  final res = await api.get('/api/git/branches?repo=${Uri.encodeComponent(repo)}',
      headers: git._auth);
  return _items(res);
}

/// One commit for the whole tree. [files] is `(path, content)` pairs only - the
/// language belongs to CodePad, not to the repository.
Future<Map<String, dynamic>> gitPush({
  required String repo,
  required String branch,
  required List<({String path, String content})> files,
  String dir = '',
  String message = '',
}) =>
    api.post('/api/git/push', {
      'repo': repo,
      'branch': branch,
      if (dir.isNotEmpty) 'dir': dir,
      if (message.isNotEmpty) 'message': message,
      'files': [for (final f in files) {'path': f.path, 'content': f.content}],
    }, git._auth);

/// An import answers with a tree; creating the project stays the Editor's job.
Future<Map<String, dynamic>> gitImport({required String repo, required String branch}) =>
    api.post('/api/git/import', {'repo': repo, 'branch': branch}, git._auth);

List<Map<String, dynamic>> _items(Map<String, dynamic> res) => (res['items'] as List? ?? const [])
    .whereType<Map>()
    .map((e) => Map<String, dynamic>.from(e))
    .toList();

/// The sentence a learner gets when the token box is empty, phrased the way the
/// rest of the app phrases a missing session.
String gitNeedsToken() =>
    'Paste a GitHub token first. Create one on github.com in Settings - Developer '
    'settings - Personal access tokens, with the repo scope.';

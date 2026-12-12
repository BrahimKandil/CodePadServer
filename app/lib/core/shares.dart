import 'dart:async';
import 'package:flutter/foundation.dart';
import 'api_client.dart';
import 'state.dart';
import 'tab_clock.dart';

/// One file somebody handed over, or is asking to.
///
/// The identity of a share is `(project_id, path)`: the backend stores a
/// permission against a path inside the owner's project, because a file inside a
/// project tree has no id of its own. So nothing here may assume a shared file is
/// one of *this* device's `ProjectFile`s - it is a row of somebody else's tree.
class Invitation {
  Invitation.fromJson(Map<String, dynamic> m)
      : id = (m['id'] as num).toInt(),
        projectId = (m['project_id'] as num).toInt(),
        projectName = (m['project_name'] ?? '') as String,
        path = (m['path'] ?? '') as String,
        language = (m['language'] ?? '') as String,
        owner = m['owner'] is Map
            ? '${(m['owner'] as Map)['username'] ?? ''}'
            : '',
        status = (m['status'] ?? '') as String,
        available = m['available'] != false,
        createdAt = (m['created_at'] ?? '') as String;

  final int id;
  final int projectId;
  final String projectName;
  final String path;
  final String language;
  final String owner;

  /// `invited` | `accepted` | `declined`.
  final String status;

  /// False when the owner deleted the file after inviting: the invitation is
  /// still theirs to read, but there is nothing to open.
  final bool available;
  final String createdAt;
}

/// What one account has handed to another, and the answers still outstanding.
///
/// It lives in `core` because two screens read it - the Editor's bell and the
/// Explorer's "shared with me" group - and modules may not import each other. It
/// is also the only place the inbox is polled: one timer for both surfaces, so a
/// phone on campus Wi-Fi does not pay twice per minute for the same rows.
class ShareInbox extends ChangeNotifier {
  List<Invitation> invitations = const [];
  int unread = 0;
  bool busy = false;
  String? error;

  Timer? _heartbeat;
  bool _started = false;

  List<Invitation> get waiting =>
      invitations.where((i) => i.status == 'invited' && i.available).toList();
  List<Invitation> get readable =>
      invitations.where((i) => i.status == 'accepted' && i.available).toList();

  /// Called once, after the session is restored. Nothing polls before there is a
  /// token to poll with.
  void start() {
    if (_started) return;
    _started = true;
    session.addListener(_onSession);
    // An already-mounted tab that is tapped is how a learner says "fresh data";
    // the inbox follows the same rule instead of inventing its own.
    tabClock.addListener(_onPulse);
    _onSession();
  }

  void _onPulse() => refresh();

  void _onSession() {
    if (api.token == null) {
      _clear();
      return;
    }
    _heartbeat ??= Timer.periodic(const Duration(seconds: 60), (_) => refresh());
    refresh();
  }

  void _clear() {
    _heartbeat?.cancel();
    _heartbeat = null;
    invitations = const [];
    unread = 0;
    error = null;
    notifyListeners();
  }

  Future<void> refresh() async {
    if (api.token == null || busy) return;
    busy = true;
    notifyListeners();
    try {
      final res = await api.get('/api/shares/inbox');
      invitations = (res['items'] as List? ?? const [])
          .whereType<Map>()
          .map((e) => Invitation.fromJson(Map<String, dynamic>.from(e)))
          .toList();
      unread = (res['unread'] as num?)?.toInt() ??
          invitations.where((i) => i.status == 'invited').length;
      error = null;
    } on ApiException catch (e) {
      // A server that is simply switched off must not leave a stale badge up.
      error = e.message;
    } catch (_) {
      error = 'Cannot reach the server.';
    }
    busy = false;
    notifyListeners();
  }

  Future<void> answer(int id, bool accept) async {
    try {
      await api.post('/api/shares/$id/answer', {'accept': accept});
    } on ApiException catch (e) {
      error = e.message;
      notifyListeners();
      return;
    } catch (_) {
      error = 'Cannot reach the server.';
      notifyListeners();
      return;
    }
    await refresh();
  }

  @override
  void dispose() {
    _heartbeat?.cancel();
    super.dispose();
  }
}

final ShareInbox shares = ShareInbox();

/// The file as the owner saved it, with its notes and - for the owner - the list
/// of who may read it. One call answers for both roles, so the reader view and
/// the owner's preview of the same file cannot drift apart.
Future<Map<String, dynamic>> fetchSharedFile(int projectId, String path) => api.get(
      '/api/shares/file?project_id=$projectId&path=${Uri.encodeComponent(path)}',
    );

/// The picker behind the invite box. `hint` is a masked address by design: this
/// endpoint must not become a way to list the class's emails.
Future<List<Map<String, dynamic>>> lookupAccounts(String query) async {
  final q = query.trim();
  if (q.length < 2) return const [];
  final res = await api.get('/api/auth/lookup?q=${Uri.encodeComponent(q)}');
  return (res['items'] as List? ?? const [])
      .whereType<Map>()
      .map((e) => Map<String, dynamic>.from(e))
      .toList();
}

Future<void> inviteReader(int projectId, String path, String to) =>
    api.post('/api/shares', {'project_id': projectId, 'path': path, 'to': to});

Future<void> revokeReader(int shareId) => api.delete('/api/shares/$shareId');

Future<Map<String, dynamic>> addFileNote(
        int projectId, String path, int line, String body) =>
    api.post('/api/shares/file/comments',
        {'project_id': projectId, 'path': path, 'line': line, 'body': body});

Future<void> resolveFileNote(int id, bool resolved) =>
    api.patch('/api/shares/file/comments/$id', {'resolved': resolved});

Future<void> removeFileNote(int id) => api.delete('/api/shares/file/comments/$id');

/// Who has been asked about one file, for the owner's half of the sheet.
Future<List<Map<String, dynamic>>> sentInvitations() async {
  final res = await api.get('/api/shares/sent');
  return (res['items'] as List? ?? const [])
      .whereType<Map>()
      .map((e) => Map<String, dynamic>.from(e))
      .toList();
}

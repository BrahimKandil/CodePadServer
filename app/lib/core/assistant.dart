import 'dart:async';

import 'package:flutter/foundation.dart';
import 'api_client.dart';
import 'state.dart';

/// ---------------------------------------------------------------- the contract
///
/// The app asks CodePad, and CodePad asks Gemini. Nothing here knows Google's
/// API, no key ever reaches this side, and the only text that comes back is the
/// answer - which is the whole point of routing it through the backend.
///
/// `status` is read before the student is allowed to type: a server with no key
/// installed says so once, in one place, instead of dying on the first question.

class AssistantInfo {
  AssistantInfo.fromJson(Map<String, dynamic> m)
      : enabled = m['enabled'] == true,
        model = (m['model'] ?? '') as String,
        kinds = (m['kinds'] as List? ?? const []).map((e) => '$e').toList(),
        perHour = (m['per_hour'] as num?)?.toInt() ?? 0,
        used = (m['used'] as num?)?.toInt() ?? 0,
        left = (m['left'] as num?)?.toInt() ?? 0,
        questionChars =
            (m['characters'] is Map ? (m['characters'] as Map)['question'] as num? : null)?.toInt() ?? 0,
        codeChars =
            (m['characters'] is Map ? (m['characters'] as Map)['code'] as num? : null)?.toInt() ?? 0;

  final bool enabled;
  final String model;
  final List<String> kinds;
  final int perHour;

  /// The answer payload carries its own remaining budget, so a turn can settle
  /// the badge without a second round trip to Frankfurt.
  int used;
  int left;

  /// What the boxes may hold, so the sheet can warn before a 413 rather than
  /// after it.
  final int questionChars;
  final int codeChars;

  void spend(int? perHourNow, int leftNow) {
    left = leftNow;
    used = (perHourNow ?? perHour) - leftNow;
  }
}

class Turn {
  Turn({
    required this.kind,
    required this.file,
    required this.question,
    this.answer,
    this.error,
    this.truncated = false,
  });

  final String kind;
  final String file;
  final String question;
  String? answer;
  String? error;
  bool truncated;

  bool get failed => error != null;
}

/// The assistant's one in-memory thread.
///
/// Like the GitHub token, an exchange is never written to disk: the question is
/// about code that is already on the account, and a phone left unlocked in a
/// classroom should not hand the last student somebody else's question.
class Assistant extends ChangeNotifier {
  AssistantInfo? info;
  String? error;
  bool busy = false;
  List<Turn> turns = const [];

  Timer? _heartbeat;
  bool _started = false;

  int get left => info?.left ?? 0;
  bool get enabled => info?.enabled ?? false;

  /// Called once from `main`, after the session is restored. Attaching the
  /// listener here rather than in the constructor is what keeps a test that only
  /// calls [ask] from leaving a periodic timer behind.
  void start() {
    if (_started) return;
    _started = true;
    session.addListener(_onSession);
    _onSession();
  }

  void _onSession() {
    if (api.token == null) {
      _heartbeat?.cancel();
      _heartbeat = null;
      info = null;
      turns = const [];
      error = null;
      notifyListeners();
      return;
    }
    // A budget only moves by itself, so it is re-read while a session exists -
    // and never when nobody is signed in.
    _heartbeat ??= Timer.periodic(const Duration(minutes: 5), (_) => refresh());
    refresh();
  }

  Future<void> refresh() async {
    if (api.token == null || busy) return;
    busy = true;
    notifyListeners();
    try {
      info = AssistantInfo.fromJson(await api.get('/api/ai/status'));
      error = null;
    } on ApiException catch (e) {
      error = e.message;
    } catch (_) {
      error = 'Cannot reach the server.';
    }
    busy = false;
    notifyListeners();
  }

  /// Ask about [code]. A refusal comes back as a failed turn rather than a thrown
  /// exception, because the sheet has to show *why* next to the question - a
  /// student who sees a blank panel cannot tell a dead server from a blocked
  /// question, and only one of those is worth retrying.
  Future<Turn> ask({
    required String question,
    String code = '',
    String language = '',
    String filename = '',
    String kind = 'question',
  }) async {
    final turn = Turn(
        kind: kind,
        file: filename.isEmpty ? 'no file' : filename,
        question: question.trim());
    turns = [...turns, turn];
    notifyListeners();
    try {
      final res = await api.post('/api/ai/answer', {
        'question': turn.question,
        if (code.isNotEmpty) 'code': code,
        if (language.isNotEmpty) 'language': language,
        if (filename.isNotEmpty) 'filename': filename,
        'kind': kind,
      });
      turn.answer = (res['answer'] ?? '') as String;
      turn.truncated = res['truncated'] == true;
      final left = (res['left'] as num?)?.toInt();
      if (left != null) info?.spend((res['per_hour'] as num?)?.toInt(), left);
      error = null;
    } on ApiException catch (e) {
      turn.error = e.message;
      // A spent hour is worth a refresh: the badge has to agree with the sheet.
      if (e.status == 429) unawaited(refresh());
    } catch (_) {
      turn.error = 'Cannot reach the server.';
    }
    notifyListeners();
    return turn;
  }

  void forget() {
    turns = const [];
    notifyListeners();
  }

  @override
  void dispose() {
    _heartbeat?.cancel();
    super.dispose();
  }
}

final Assistant assistant = Assistant();

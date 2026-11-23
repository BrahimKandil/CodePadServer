import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'api_client.dart';

class ActiveFile {
  ActiveFile({
    required this.name,
    required this.language,
    required this.content,
    this.stdin = '',
  });
  final String name;
  final String language;
  final String content;
  final String stdin;
}

/// Languages whose programs can read standard input. html renders a page and
/// css is applied by another file, so offering them an input box would only
/// invite the user to type into something that discards it. Lives here because
/// both the Editor and the Execution module need the same answer, and modules
/// must not import each other.
const kInputLanguages = <String>{
  'python', 'javascript', 'java', 'cpp', 'c'
};

bool needsStdin(String language) => kInputLanguages.contains(language);

/// Languages the backend can execute, plus html which the Editor renders on the
/// device. css, dart and sql are reading material only, and the Documentation
/// module says so instead of letting a learner hunt for a Run button that does
/// not exist.
const kRunnableLanguages = <String>{
  'python', 'javascript', 'java', 'cpp', 'c', 'html'
};

bool isRunnable(String language) => kRunnableLanguages.contains(language);

const _sessionKey = 'codepad.session.v1';

final ApiClient api = ApiClient();
final ValueNotifier<Map<String, dynamic>?> session = ValueNotifier(null);
final ValueNotifier<ActiveFile?> activeFile = ValueNotifier(null);

void setSession(String token, Map<String, dynamic>? user) {
  api.token = token;
  session.value = user;
  _writeSession(token, user);
}

void clearSession() {
  api.token = null;
  session.value = null;
  SharedPreferences.getInstance().then((p) => p.remove(_sessionKey));
}

/// The signed-in run only lived in memory, so a page reload silently logged
/// the user out and every run then failed with "Missing Bearer token".
Future<void> restoreSession() async {
  final raw = (await SharedPreferences.getInstance()).getString(_sessionKey);
  if (raw == null) return;
  try {
    final data = jsonDecode(raw);
    if (data is! Map) return;
    final token = data['token'];
    if (token is! String || token.isEmpty) return;
    final user = data['user'];
    setSession(token, user is Map ? Map<String, dynamic>.from(user) : null);
  } on Exception {
    await SharedPreferences.getInstance().then((p) => p.remove(_sessionKey));
  }
}

void _writeSession(String token, Map<String, dynamic>? user) {
  SharedPreferences.getInstance().then((p) => p.setString(
        _sessionKey,
        jsonEncode({'token': token, 'user': user}),
      ));
}

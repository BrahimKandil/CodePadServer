import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import 'api_client.dart';
import 'state.dart';

/// The backend address chosen on this device.
///
/// It lives in the shared layer, not in a module, because every module talks to
/// the same server: the editor runs code, the forum reads threads, the docs
/// save progress. Making one of them own the setting would force the others to
/// import it.
class ServerSettings {
  static const _key = 'codepad.server.v1';

  /// The saved address, if the student ever typed one.
  static Future<String?> saved() async =>
      (await SharedPreferences.getInstance()).getString(_key);

  /// Points the shared client at the saved address before the first frame, so
  /// no request ever goes out on a stale default.
  static Future<void> restore() async {
    final url = await saved();
    if (url != null && url.isNotEmpty) api.baseUrl = url;
  }

  /// Remembers an address and switches the running app to it at once.
  static Future<void> save(String raw) async {
    final url = normalizeBaseUrl(raw);
    if (url == null) return;
    await (await SharedPreferences.getInstance()).setString(_key, url);
    api.baseUrl = url;
  }

  /// Back to what this build was compiled with.
  static Future<void> reset() async {
    await (await SharedPreferences.getInstance()).remove(_key);
    api.baseUrl = defaultBaseUrl;
  }

  /// Whether the app can reach that address right now. `/health` is the one
  /// route that answers without a token, so the check says something useful
  /// before anyone has registered.
  static Future<ServerCheck> probe(String raw, {http.Client? client}) async {
    final url = normalizeBaseUrl(raw);
    if (url == null) return const ServerCheck(false, 'That is not an address yet.');
    final probe = client ?? http.Client();
    try {
      final response = await probe
          .get(Uri.parse('$url/health'))
          .timeout(const Duration(seconds: 4));
      if (response.statusCode == 200) {
        return ServerCheck(true, 'CodePad server answered on ${url.substring(url.indexOf('//') + 2)}.');
      }
      return ServerCheck(false, 'Something answered, but not the server (HTTP ${response.statusCode}).');
    } catch (_) {
      return ServerCheck(false, 'Nothing answered on $url. Is the server running, and is this device on the same network?');
    } finally {
      if (client == null) probe.close();
    }
  }
}

class ServerCheck {
  const ServerCheck(this.ok, this.message);
  final bool ok;
  final String message;
}

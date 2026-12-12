import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

class ApiException implements Exception {
  ApiException(this.status, this.message);
  final int status;
  final String message;
  @override
  String toString() => 'ApiException($status): $message';
}

// Override at build time for a physical phone on the same Wi-Fi as the server:
//   flutter run --dart-define=API_BASE=http://<PC-LAN-IP>:3000
// That is only a starting point: the Server screen can change it on the device,
// because the address baked in a binary goes stale the moment the router hands
// the PC a different lease.
const _apiBaseOverride = String.fromEnvironment('API_BASE');

String _resolveBaseUrl() {
  if (_apiBaseOverride.isNotEmpty) return _apiBaseOverride;
  if (kIsWeb) return 'http://localhost:3000';
  // Android emulator reaches the host machine at 10.0.2.2.
  return 'http://10.0.2.2:3000';
}

/// The address the app talks to when nothing on this device chose one.
String get defaultBaseUrl => _resolveBaseUrl();

/// What the student can type into the Server screen, cleaned up: no path, no
/// trailing slash, scheme added when left out. Null when it is not a host we
/// could ever call, so the screen can say so instead of saving garbage.
String? normalizeBaseUrl(String raw) {
  final trimmed = raw.trim();
  // A host never contains a space; percent-encoding one into a hostname is
  // how a half-typed address would silently become a useless saved value.
  if (trimmed.isEmpty || trimmed.contains(' ')) return null;
  final withScheme = trimmed.contains('://') ? trimmed : 'http://$trimmed';
  final uri = Uri.tryParse(withScheme);
  if (uri == null || !uri.hasScheme || uri.host.isEmpty) return null;
  if (uri.scheme != 'http' && uri.scheme != 'https') return null;
  // A port is not required (443/80 are implied), but a non-numeric one is a
  // typo, not an address.
  if (uri.hasPort && uri.port <= 0) return null;
  final origin = uri.scheme == 'https' && uri.port == 443 || uri.scheme == 'http' && uri.port == 80
      ? '${uri.scheme}://${uri.host}'
      : uri.hasPort
          ? '${uri.scheme}://${uri.host}:${uri.port}'
          : '${uri.scheme}://${uri.host}';
  return origin;
}

class ApiClient {
  ApiClient({String? baseUrl, http.Client? client})
      : baseUrl = baseUrl ?? _resolveBaseUrl(),
        client = client ?? http.Client();

  /// Where the backend lives. Writable because the Server screen changes it on
  /// a running app: rebuilding for a new Wi-Fi address is not an option on a
  /// phone in front of a jury.
  String baseUrl;

  /// Swappable so the account-sync flows can be driven in tests without a
  /// server; nothing else in the app touches it.
  http.Client client;
  String? token;

  /// Lets the caller store a refreshed session without this client having to
  /// know where a session lives.
  void Function(String token, Map<String, dynamic>? user)? onRefreshed;

  Map<String, String> get _headers => {
        'Content-Type': 'application/json',
        if (token != null) 'Authorization': 'Bearer $token',
      };

  /// A per-call header, for the one credential that is not the session's: the
  /// GitHub token belongs to a single request and to no stored state at all, so
  /// it cannot live in this client's `token` field.
  Future<Map<String, dynamic>> get(String path, {Map<String, String>? headers}) =>
      _request('get', path, null, headers: headers);

  Future<Map<String, dynamic>> post(String path, [Map<String, dynamic>? body,
      Map<String, String>? headers]) =>
      _request('post', path, body, headers: headers);

  Future<Map<String, dynamic>> patch(String path, Map<String, dynamic> body) =>
      _request('patch', path, body);

  Future<Map<String, dynamic>> put(String path, Map<String, dynamic> body) =>
      _request('put', path, body);

  Future<Map<String, dynamic>> delete(String path) => _request('delete', path, null);

  /// A token that expired mid-exercise used to look like the account was gone:
  /// the run failed with 401 and the editor signed the student out. The
  /// session is still valid, so it is renewed and the call is made again.
  Future<Map<String, dynamic>> _request(
      String method, String path, Map<String, dynamic>? body,
      {Map<String, String>? headers}) async {
    final first = await _send(method, path, body, headers);
    if (first.statusCode != 401 || !_hasToken || _isAuthCall(path)) return _decode(first);
    if (!await _renew()) return _decode(first);
    return _decode(await _send(method, path, body, headers));
  }

  bool get _hasToken => token != null && token!.isNotEmpty;

  bool _isAuthCall(String path) =>
      path == '/api/auth/refresh' || path == '/api/auth/login' || path == '/api/auth/register';

  Future<bool> _renew() async {
    final r = await _send('post', '/api/auth/refresh', null, null);
    if (r.statusCode < 200 || r.statusCode >= 300) return false;
    final data = jsonDecode(r.body);
    if (data is! Map || data['token'] is! String) return false;
    token = data['token'] as String;
    final user = data['user'];
    onRefreshed?.call(
        token!, user is Map ? Map<String, dynamic>.from(user) : null);
    return true;
  }

  Future<http.Response> _send(
      String method, String path, Map<String, dynamic>? body, Map<String, String>? extra) {
    final uri = Uri.parse('$baseUrl$path');
    final headers = {..._headers, ...?extra};
    final encoded = body == null ? null : jsonEncode(body);
    switch (method) {
      case 'get':
        return client.get(uri, headers: headers);
      case 'patch':
        return client.patch(uri, headers: headers, body: encoded);
      case 'put':
        return client.put(uri, headers: headers, body: encoded);
      case 'delete':
        return client.delete(uri, headers: headers);
      default:
        return client.post(uri, headers: headers, body: encoded);
    }
  }

  Map<String, dynamic> _decode(http.Response r) {
    final ok = r.statusCode >= 200 && r.statusCode < 300;
    final data = r.body.isEmpty ? <String, dynamic>{} : jsonDecode(r.body);
    if (ok) return data as Map<String, dynamic>;
    final msg = data is Map && data['error'] != null ? data['error'].toString() : r.body;
    throw ApiException(r.statusCode, msg);
  }
}

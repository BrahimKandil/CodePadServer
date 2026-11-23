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
const _apiBaseOverride = String.fromEnvironment('API_BASE');

String _resolveBaseUrl() {
  if (_apiBaseOverride.isNotEmpty) return _apiBaseOverride;
  if (kIsWeb) return 'http://localhost:3000';
  // Android emulator reaches the host machine at 10.0.2.2.
  return 'http://10.0.2.2:3000';
}

class ApiClient {
  ApiClient({String? baseUrl, http.Client? client})
      : baseUrl = baseUrl ?? _resolveBaseUrl(),
        client = client ?? http.Client();
  final String baseUrl;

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

  Future<Map<String, dynamic>> get(String path) => _request('get', path);

  Future<Map<String, dynamic>> post(String path, [Map<String, dynamic>? body]) =>
      _request('post', path, body);

  Future<Map<String, dynamic>> patch(String path, Map<String, dynamic> body) =>
      _request('patch', path, body);

  Future<Map<String, dynamic>> put(String path, Map<String, dynamic> body) =>
      _request('put', path, body);

  Future<Map<String, dynamic>> delete(String path) => _request('delete', path);

  /// A token that expired mid-exercise used to look like the account was gone:
  /// the run failed with 401 and the editor signed the student out. The
  /// session is still valid, so it is renewed and the call is made again.
  Future<Map<String, dynamic>> _request(
      String method, String path, [Map<String, dynamic>? body]) async {
    final first = await _send(method, path, body);
    if (first.statusCode != 401 || !_hasToken || _isAuthCall(path)) return _decode(first);
    if (!await _renew()) return _decode(first);
    return _decode(await _send(method, path, body));
  }

  bool get _hasToken => token != null && token!.isNotEmpty;

  bool _isAuthCall(String path) =>
      path == '/api/auth/refresh' || path == '/api/auth/login' || path == '/api/auth/register';

  Future<bool> _renew() async {
    final r = await _send('post', '/api/auth/refresh', null);
    if (r.statusCode < 200 || r.statusCode >= 300) return false;
    final data = jsonDecode(r.body);
    if (data is! Map || data['token'] is! String) return false;
    token = data['token'] as String;
    final user = data['user'];
    onRefreshed?.call(
        token!, user is Map ? Map<String, dynamic>.from(user) : null);
    return true;
  }

  Future<http.Response> _send(String method, String path, Map<String, dynamic>? body) {
    final uri = Uri.parse('$baseUrl$path');
    final headers = _headers;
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

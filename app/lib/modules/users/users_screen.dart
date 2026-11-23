import 'package:flutter/material.dart';
import '../../core/api_client.dart';
import '../../core/server_screen.dart';
import '../../core/state.dart';

class UsersScreen extends StatefulWidget {
  const UsersScreen({super.key});
  @override
  State<UsersScreen> createState() => _UsersScreenState();
}

class _UsersScreenState extends State<UsersScreen> {
  final _username = TextEditingController();
  final _email = TextEditingController();
  final _password = TextEditingController();
  bool _register = false;
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _username.dispose(); _email.dispose(); _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    setState(() { _busy = true; _error = null; });
    try {
      final path = _register ? '/api/auth/register' : '/api/auth/login';
      final body = _register
          ? {'username': _username.text, 'email': _email.text, 'password': _password.text}
          : {'username': _username.text, 'password': _password.text};
      final res = await api.post(path, body);
      setSession(res['token'] as String, res['user'] as Map<String, dynamic>);
    } on ApiException catch (e) {
      setState(() => _error = e.message);
    } catch (_) {
      setState(() => _error = 'Cannot reach the server. Is it running on :3000?');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final host = api.baseUrl.replaceFirst(RegExp(r'^https?://'), '');
    return Scaffold(
      appBar: AppBar(
        title: const Text('Users'),
        actions: [
          // Which backend this device is talking to, and where to change it:
          // the first thing that is wrong when a demo fails to log in.
          Tooltip(
            message: 'Server: $host',
            child: IconButton(
              icon: const Icon(Icons.dns_outlined),
              onPressed: () async {
                await Navigator.of(context).push(
                  MaterialPageRoute(builder: (_) => const ServerScreen()),
                );
                if (mounted) setState(() {});
              },
            ),
          ),
        ],
      ),
      body: ValueListenableBuilder(
        valueListenable: session,
        builder: (context, user, _) {
          if (user != null) return _Profile(user: user);
          return _form();
        },
      ),
    );
  }

  Widget _form() {
    return Center(
      child: SingleChildScrollView(
        child: SizedBox(
          width: 360,
          child: Card(
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(_register ? 'Create account' : 'Log in',
                      style: Theme.of(context).textTheme.titleLarge),
                  const SizedBox(height: 16),
                  TextField(controller: _username, decoration: const InputDecoration(labelText: 'Username')),
                  if (_register) ...[
                    const SizedBox(height: 12),
                    TextField(controller: _email, decoration: const InputDecoration(labelText: 'Email')),
                  ],
                  const SizedBox(height: 12),
                  TextField(
                    controller: _password,
                    obscureText: true,
                    decoration: const InputDecoration(labelText: 'Password'),
                    onSubmitted: (_) => _submit(),
                  ),
                  if (_error != null) ...[
                    const SizedBox(height: 12),
                    Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
                  ],
                  const SizedBox(height: 16),
                  SizedBox(
                    width: double.infinity,
                    child: FilledButton(
                      onPressed: _busy ? null : _submit,
                      child: _busy ? const SizedBox(height: 18, width: 18, child: CircularProgressIndicator(strokeWidth: 2))
                          : Text(_register ? 'Register' : 'Log in'),
                    ),
                  ),
                  TextButton(
                    onPressed: () => setState(() => _register = !_register),
                    child: Text(_register ? 'Have an account? Log in' : 'No account? Register'),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Everything a signed-in person can change about their own account. Before
/// this, the role, the e-mail and the password were write-once columns nobody
/// could reach from the app.
class _Profile extends StatefulWidget {
  const _Profile({required this.user});
  final Map<String, dynamic> user;
  @override
  State<_Profile> createState() => _ProfileState();
}

class _ProfileState extends State<_Profile> {
  late final _name = TextEditingController(text: widget.user['username'] as String);
  late final _mail = TextEditingController(text: widget.user['email'] as String);
  final _current = TextEditingController();
  final _next = TextEditingController();
  bool _busy = false;
  String? _message;
  List<dynamic>? _roster;

  @override
  void dispose() {
    _name.dispose(); _mail.dispose(); _current.dispose(); _next.dispose();
    super.dispose();
  }

  bool get _isAdmin => widget.user['role'] == 'admin';

  Future<void> _saveProfile() async {
    setState(() { _busy = true; _message = null; });
    String? message;
    try {
      final res = await api.patch('/api/auth/me', {
        'username': _name.text,
        'email': _mail.text,
      });
      setSession(res['token'] as String, Map<String, dynamic>.from(res['user'] as Map));
      message = 'Profile saved.';
    } on ApiException catch (e) {
      message = e.message;
    } catch (_) {
      message = 'Cannot reach the server.';
    } finally {
      if (mounted) setState(() { _busy = false; _message = message; });
    }
  }

  Future<void> _changePassword() async {
    setState(() { _busy = true; _message = null; });
    String? message;
    try {
      await api.post('/api/auth/password',
          {'current': _current.text, 'next': _next.text});
      _current.clear();
      _next.clear();
      message = 'Password changed.';
    } on ApiException catch (e) {
      message = e.message;
    } catch (_) {
      message = 'Cannot reach the server.';
    } finally {
      if (mounted) setState(() { _busy = false; _message = message; });
    }
  }

  Future<void> _loadRoster() async {
    setState(() { _roster = const []; });
    try {
      final res = await api.get('/api/auth/users');
      if (mounted) setState(() => _roster = res['items'] as List<dynamic>);
    } on ApiException catch (e) {
      if (mounted) setState(() { _roster = null; _message = e.message; });
    }
  }

  Future<void> _setRole(Map<String, dynamic> row, String role) async {
    try {
      final res = await api.patch('/api/auth/users/${row['id']}/role', {'role': role});
      final updated = Map<String, dynamic>.from(res['user'] as Map);
      setState(() => _roster = (_roster ?? [])
          .map((r) => (r as Map)['id'] == updated['id'] ? updated : r)
          .toList());
    } on ApiException catch (e) {
      setState(() => _message = e.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    final user = widget.user;
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Card(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(Icons.account_circle, size: 64),
                const SizedBox(height: 8),
                Text(user['username'] as String,
                    style: Theme.of(context).textTheme.titleLarge),
                Text(user['email'] as String),
                Text('role: ${user['role']}'),
                if (_isAdmin)
                  Padding(
                    padding: const EdgeInsets.only(top: 4),
                    child: Text(
                      'admins are the accounts named in ADMIN_USERNAMES, and the role '
                      'is re-checked at every login',
                      style: Theme.of(context).textTheme.bodySmall,
                      textAlign: TextAlign.center,
                    ),
                  ),
                const SizedBox(height: 16),
                const FilledButton.tonal(
                    onPressed: clearSession, child: Text('Log out')),
              ],
            ),
          ),
        ),
        const SizedBox(height: 16),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Account settings',
                    style: Theme.of(context).textTheme.titleMedium),
                const SizedBox(height: 12),
                TextField(
                  controller: _name,
                  decoration: const InputDecoration(labelText: 'Username'),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _mail,
                  decoration: const InputDecoration(labelText: 'Email'),
                  keyboardType: TextInputType.emailAddress,
                ),
                const SizedBox(height: 12),
                Row(children: [
                  FilledButton(
                    onPressed: _busy ? null : _saveProfile,
                    child: const Text('Save profile'),
                  ),
                  const SizedBox(width: 12),
                  if (_busy)
                    const SizedBox(height: 18, width: 18, child: CircularProgressIndicator(strokeWidth: 2)),
                ]),
                const SizedBox(height: 20),
                TextField(
                  controller: _current,
                  obscureText: true,
                  decoration: const InputDecoration(labelText: 'Current password'),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _next,
                  obscureText: true,
                  decoration: const InputDecoration(labelText: 'New password'),
                ),
                const SizedBox(height: 12),
                FilledButton(
                  onPressed: _busy ? null : _changePassword,
                  child: const Text('Change password'),
                ),
                if (_message != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 12),
                    child: Text(_message!,
                        style: TextStyle(color: Theme.of(context).colorScheme.error)),
                  ),
              ],
            ),
          ),
        ),
        if (_isAdmin) ...[
          const SizedBox(height: 16),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(children: [
                    Expanded(
                      child: Text('Admin · accounts',
                          style: Theme.of(context).textTheme.titleMedium),
                    ),
                    TextButton(
                      onPressed: _loadRoster,
                      child: const Text('Load'),
                    ),
                  ]),
                  if (_roster != null)
                    for (final row in _roster!.cast<Map<String, dynamic>>())
                      ListTile(
                        dense: true,
                        title: Text(row['username'] as String),
                        subtitle: Text(
                            '${row['role']} · ${row['runs']} runs · ${row['quizzes']} quiz tries'),
                        trailing: DropdownButton<String>(
                          value: row['role'] as String,
                          items: const [
                            DropdownMenuItem(value: 'student', child: Text('student')),
                            DropdownMenuItem(value: 'admin', child: Text('admin')),
                          ],
                          onChanged: (v) => _setRole(row, v!),
                        ),
                      ),
                ],
              ),
            ),
          ),
        ],
      ],
    );
  }
}

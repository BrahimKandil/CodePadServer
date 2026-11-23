import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'api_client.dart';
import 'server_settings.dart';
import 'state.dart';

/// Where the backend lives, typed on the device instead of baked into a build.
/// A laptop whose address changed, or a phone on another Wi-Fi, otherwise means
/// recompiling the app - which is exactly what a demo cannot afford.
class ServerScreen extends StatefulWidget {
  const ServerScreen({super.key, this.client});

  /// Swapped in tests so the connection check runs without a server.
  final http.Client? client;

  @override
  State<ServerScreen> createState() => _ServerScreenState();
}

class _ServerScreenState extends State<ServerScreen> {
  final _url = TextEditingController();
  ServerCheck? _check;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _url.text = api.baseUrl;
  }

  @override
  void dispose() {
    _url.dispose();
    super.dispose();
  }

  Future<void> _test() async {
    setState(() {
      _busy = true;
      _check = null;
    });
    final result = await ServerSettings.probe(_url.text, client: widget.client);
    if (mounted) setState(() => _busy = false);
    if (mounted) setState(() => _check = result);
  }

  Future<void> _save() async {
    final url = normalizeBaseUrl(_url.text);
    if (url == null) {
      setState(() => _check = const ServerCheck(false, 'Give a host, like 192.168.1.12:3000.'));
      return;
    }
    await ServerSettings.save(url);
    if (!mounted) return;
    _url.text = api.baseUrl;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
      content: Text('Every tab now uses ${api.baseUrl}.'),
      behavior: SnackBarBehavior.floating,
    ));
  }

  Future<void> _reset() async {
    await ServerSettings.reset();
    if (!mounted) return;
    setState(() {
      _url.text = api.baseUrl;
      _check = null;
    });
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(title: const Text('Server')),
      body: Center(
        child: SingleChildScrollView(
          child: SizedBox(
            width: 420,
            child: Card(
              child: Padding(
                padding: const EdgeInsets.all(20),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('Backend address', style: theme.textTheme.titleMedium),
                    const SizedBox(height: 6),
                    Text(
                      'The app talks to the Node server at this address. It is used from '
                      'now on, without rebuilding, and stays remembered on this device.',
                      style: theme.textTheme.bodySmall,
                    ),
                    const SizedBox(height: 14),
                    TextField(
                      controller: _url,
                      keyboardType: TextInputType.url,
                      autocorrect: false,
                      decoration: InputDecoration(
                        labelText: 'http://address:port',
                        helperText: 'This build defaults to $defaultBaseUrl',
                      ),
                    ),
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        Expanded(
                          child: FilledButton(
                            onPressed: _busy ? null : _save,
                            child: const Text('Use this address'),
                          ),
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: OutlinedButton(
                            onPressed: _busy ? null : _test,
                            child: _busy
                                ? const SizedBox(
                                    height: 16,
                                    width: 16,
                                    child: CircularProgressIndicator(strokeWidth: 2),
                                  )
                                : const Text('Test'),
                          ),
                        ),
                      ],
                    ),
                    if (_check != null) ...[
                      const SizedBox(height: 12),
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Icon(
                            _check!.ok ? Icons.check_circle_outline : Icons.error_outline,
                            size: 18,
                            color: _check!.ok
                                ? Colors.green.shade700
                                : theme.colorScheme.error,
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(_check!.message, style: theme.textTheme.bodySmall),
                          ),
                        ],
                      ),
                    ],
                    const SizedBox(height: 14),
                    Align(
                      alignment: Alignment.centerLeft,
                      child: TextButton.icon(
                        onPressed: _reset,
                        icon: const Icon(Icons.settings_backup_restore, size: 18),
                        label: const Text('Back to the built-in address'),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

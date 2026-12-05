import 'package:flutter/material.dart';
import '../../core/api_client.dart';
import '../../core/state.dart';
import '../../core/tab_clock.dart';
import '../../core/html_preview.dart';

class ExecutionScreen extends StatefulWidget {
  const ExecutionScreen({super.key, this.tabIndex = -1});
  /// Shell position this screen answers to; -1 keeps it immune (tests).
  final int tabIndex;
  @override
  State<ExecutionScreen> createState() => _ExecutionScreenState();
}

class _ExecutionScreenState extends State<ExecutionScreen>
    with ReloadsOnTabTap<ExecutionScreen> {
  final _stdin = TextEditingController();
  String? _output;
  String? _preview;
  bool _running = false;
  List<dynamic> _history = [];

  @override
  int get tabIndex => widget.tabIndex;

  @override
  void initState() { super.initState(); _loadHistory(); }

  @override
  void dispose() { _stdin.dispose(); super.dispose(); }

  /// Only the list is refetched: the output and the input box belong to the run
  /// the learner is looking at, and a tab tap must not erase them.
  @override
  void reload() => _loadHistory();

  Future<void> _loadHistory() async {
    if (session.value == null) return;
    try {
      final res = await api.get('/api/exec/history');
      if (mounted) setState(() => _history = res['items'] as List<dynamic>);
    } catch (_) {}
  }

  Future<void> _run() async {
    final f = activeFile.value;
    if (f == null) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Open and save a file in the Editor first.')));
      return;
    }
    if (f.language == 'html') { setState(() { _preview = f.content; _output = null; }); return; }
    // The Editor owns the file and its saved input; this screen only reads the
    // port, so a value typed over there is honoured here without the modules
    // importing each other.
    if (_stdin.text.isEmpty) _stdin.text = f.stdin;
    final input = _stdin.text;
    setState(() { _running = true; _output = null; _preview = null; });
    try {
      final res = await api.post('/api/exec', {
        'language': f.language, 'filename': f.name, 'source': f.content,
        if (input.isNotEmpty) 'stdin': input,
      });
      setState(() => _output = (res['stdout'] as String) +
          ((res['stderr'] as String).isEmpty ? '' : '\n[stderr]\n${res['stderr']}'));
      await _loadHistory();
    } on ApiException catch (e) {
      setState(() => _output = 'Error: ${e.message}');
    } catch (_) {
      setState(() => _output = 'Cannot reach the server.');
    } finally {
      if (mounted) setState(() => _running = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final f = activeFile.value;
    return Scaffold(
      appBar: AppBar(title: const Text('Execution')),
      body: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(children: [
              Expanded(child: Text(f == null ? 'No active file (save one in Editor).' : '${f.name}  ·  ${f.language}')),
              IconButton(onPressed: _loadHistory, icon: const Icon(Icons.refresh)),
              FilledButton(onPressed: _running ? null : _run, child: const Text('Run')),
            ]),
            const SizedBox(height: 8),
            if (f != null && needsStdin(f.language)) ...[
              TextField(
                controller: _stdin,
                minLines: 1,
                maxLines: 3,
                style: const TextStyle(fontFamily: 'monospace', fontSize: 13),
                decoration: const InputDecoration(
                  isDense: true,
                  labelText: 'Input (stdin)',
                  hintText: 'one value per line: input(), scanf, nextLine()',
                  border: OutlineInputBorder(),
                ),
              ),
              const SizedBox(height: 8),
            ],
            SizedBox(
              height: 200,
              child: _preview != null
                  ? HtmlPreview(source: _preview!)
                  : Container(
                      width: double.infinity, padding: const EdgeInsets.all(8),
                      color: Theme.of(context).colorScheme.surfaceContainerHighest,
                      child: SingleChildScrollView(child: SelectableText(_output ?? 'Console output.', style: const TextStyle(fontFamily: 'monospace'))),
                    ),
            ),
            const SizedBox(height: 12),
            Text('History', style: Theme.of(context).textTheme.titleMedium),
            Expanded(
              child: ListView.builder(
                itemCount: _history.length,
                itemBuilder: (context, i) {
                  final h = _history[i] as Map<String, dynamic>;
                  return ListTile(
                    dense: true,
                    leading: Icon(h['exit_code'] == 0 ? Icons.check_circle : Icons.error,
                        color: h['exit_code'] == 0 ? Colors.green : Colors.red),
                    title: Text('${h['filename']}  ·  ${h['language']}'),
                    subtitle: Text(h['created_at'] as String),
                  );
                },
              ),
            ),
          ],
        ),
      ),
    );
  }
}

import 'package:flutter/material.dart';
import '../../core/api_client.dart';
import '../../core/state.dart';
import '../../core/tab_clock.dart';

/// What the learner already achieved on this page's quiz. The best score is
/// shown rather than the last one, so a single lucky pass does not look like
/// understanding the teacher can rely on.
String _progressLabel(dynamic progress) {
  if (progress is! Map) return 'not tried yet';
  final best = (progress['best'] as num?)?.toInt();
  final attempts = (progress['attempts'] as num?)?.toInt() ?? 0;
  if (attempts == 0 || best == null) return 'not tried yet';
  return 'best $best% · $attempts ${attempts == 1 ? 'try' : 'tries'}';
}

class DocumentationScreen extends StatefulWidget {
  const DocumentationScreen({super.key, this.tabIndex = -1});
  /// Shell position this screen answers to; -1 keeps it immune (tests).
  final int tabIndex;
  @override
  State<DocumentationScreen> createState() => _DocumentationScreenState();
}

class _DocumentationScreenState extends State<DocumentationScreen>
    with ReloadsOnTabTap<DocumentationScreen> {
  final _search = TextEditingController();
  List<dynamic> _items = [];

  @override
  int get tabIndex => widget.tabIndex;

  @override
  void initState() { super.initState(); _load(); }
  @override
  void dispose() { _search.dispose(); super.dispose(); }

  /// The search box keeps its text across a tab tap, so refreshing re-runs the
  /// current query instead of silently falling back to the full list.
  @override
  void reload() => _load();

  Future<void> _load() async {
    try {
      final res = await api.get('/api/docs?q=${Uri.encodeComponent(_search.text)}');
      if (mounted) setState(() => _items = res['items'] as List<dynamic>);
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Documentation')),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.all(12),
            child: TextField(
              controller: _search,
              decoration: InputDecoration(
                hintText: 'Search docs...',
                suffixIcon: IconButton(onPressed: _load, icon: const Icon(Icons.search)),
              ),
              onSubmitted: (_) => _load(),
            ),
          ),
          Expanded(
            child: ListView.builder(
              itemCount: _items.length,
              itemBuilder: (context, i) {
                final d = _items[i] as Map<String, dynamic>;
                return ListTile(
                  leading: const Icon(Icons.menu_book),
                  title: Text(d['title'] as String),
                  subtitle: Text('${d['language']} · ${_progressLabel(d['progress'])}'),
                  onTap: () => Navigator.push(context, MaterialPageRoute(
                    builder: (_) => _DocDetail(slug: d['slug'] as String))),
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}

class _DocDetail extends StatefulWidget {
  const _DocDetail({required this.slug});
  final String slug;
  @override
  State<_DocDetail> createState() => _DocDetailState();
}

class _DocDetailState extends State<_DocDetail> {
  Map<String, dynamic>? _doc;
  List<int?> _answers = [];
  String? _result;
  dynamic _progress;

  @override
  void initState() { super.initState(); _load(); }

  Future<void> _load() async {
    try {
      final res = await api.get('/api/docs/${widget.slug}');
      if (mounted) {
        setState(() {
          _doc = res;
          _progress = res['progress'];
          _answers = List<int?>.filled((res['quizzes'] as List).length, null);
        });
      }
    } catch (_) {}
  }

  Future<void> _submit() async {
    try {
      final res = await api.post('/api/docs/${widget.slug}/quiz/submit',
          {'answers': _answers.map((e) => e ?? -1).toList()});
      setState(() {
        _result = 'Score: ${res['score']} / ${res['total']}';
        _progress = res['progress'];
      });
    } on ApiException catch (e) {
      setState(() => _result = e.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    final doc = _doc;
    return Scaffold(
      appBar: AppBar(title: Text(doc?['title'] as String? ?? 'Doc')),
      body: doc == null
          ? const Center(child: CircularProgressIndicator())
          : ListView(
              padding: const EdgeInsets.all(16),
              children: [
                if (!isRunnable(doc['language'] as String? ?? ''))
                  Padding(
                    padding: const EdgeInsets.only(bottom: 12),
                    child: Row(
                      children: [
                        Icon(Icons.info_outline, size: 16,
                            color: Theme.of(context).colorScheme.onSurfaceVariant),
                        const SizedBox(width: 6),
                        Expanded(
                          child: Text(
                            'CodePad has no ${doc['language']} runner: this page is '
                            'for reading and quizzing only.',
                            style: Theme.of(context).textTheme.bodySmall,
                          ),
                        ),
                      ],
                    ),
                  ),
                SelectableText(doc['body'] as String, style: const TextStyle(fontSize: 16, height: 1.5)),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Icon(Icons.insights, size: 16,
                        color: Theme.of(context).colorScheme.onSurfaceVariant),
                    const SizedBox(width: 6),
                    Expanded(
                      child: Text(_progressLabel(_progress),
                          style: Theme.of(context).textTheme.bodySmall),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                Text('Quiz', style: Theme.of(context).textTheme.titleLarge),
                for (var i = 0; i < (doc['quizzes'] as List).length; i++) ...[
                  const SizedBox(height: 12),
                  Text('${i + 1}. ${(doc['quizzes'][i] as Map)['question']}',
                      style: const TextStyle(fontWeight: FontWeight.bold)),
                  for (var o = 0; o < ((doc['quizzes'][i] as Map)['options'] as List).length; o++)
                    RadioListTile<int>(
                      dense: true,
                      value: o,
                      groupValue: _answers[i],
                      title: Text(((doc['quizzes'][i] as Map)['options'] as List)[o] as String),
                      onChanged: (v) => setState(() => _answers[i] = v),
                    ),
                ],
                const SizedBox(height: 16),
                FilledButton(onPressed: _submit, child: const Text('Submit answers')),
                if (_result != null) Padding(padding: const EdgeInsets.all(12), child: Text(_result!, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold))),
              ],
            ),
    );
  }
}

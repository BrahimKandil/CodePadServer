import 'package:flutter/material.dart';
import '../../core/api_client.dart';
import '../../core/present.dart';
import '../../core/state.dart';
import '../../core/tab_clock.dart';

class ForumScreen extends StatefulWidget {
  const ForumScreen({super.key, this.tabIndex = -1});
  /// Shell position this screen answers to; -1 keeps it immune (tests).
  final int tabIndex;
  @override
  State<ForumScreen> createState() => _ForumScreenState();
}

class _ForumScreenState extends State<ForumScreen> with ReloadsOnTabTap<ForumScreen> {
  List<dynamic> _items = [];

  @override
  int get tabIndex => widget.tabIndex;

  @override
  void initState() { super.initState(); _load(); }

  @override
  void reload() => _load();

  Future<void> _load() async {
    try {
      final res = await api.get('/api/forum/threads');
      if (mounted) setState(() => _items = res['items'] as List<dynamic>);
    } catch (_) {}
  }

  Future<void> _newThread() async {
    final created = await showPanelDialog<bool>(context: context, builder: (_) => const _NewThreadDialog());
    if (created == true) _load();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Forum')),
      floatingActionButton: FloatingActionButton(onPressed: _newThread, child: const Icon(Icons.add)),
      body: ListView.builder(
        itemCount: _items.length,
        itemBuilder: (context, i) {
          final t = _items[i] as Map<String, dynamic>;
          return ListTile(
            leading: CircleAvatar(child: Text('${t['score']}')),
            title: Text(t['title'] as String),
            subtitle: Text('${t['author']}  ·  ${t['reply_count']} replies  ·  ${t['tags']}'),
            onTap: () => Navigator.push(context, MaterialPageRoute(
              builder: (_) => _ThreadDetail(id: t['id'] as int))),
          );
        },
      ),
    );
  }
}

class _NewThreadDialog extends StatefulWidget {
  const _NewThreadDialog();
  @override
  State<_NewThreadDialog> createState() => _NewThreadDialogState();
}

class _NewThreadDialogState extends State<_NewThreadDialog> {
  final _title = TextEditingController();
  final _body = TextEditingController();
  final _tags = TextEditingController();
  String? _error;

  @override
  void dispose() { _title.dispose(); _body.dispose(); _tags.dispose(); super.dispose(); }

  Future<void> _create() async {
    try {
      await api.post('/api/forum/threads', {'title': _title.text, 'body': _body.text, 'tags': _tags.text});
      if (mounted) Navigator.pop(context, true);
    } on ApiException catch (e) {
      setState(() => _error = e.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('New thread'),
      content: SizedBox(
        width: 400,
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          TextField(controller: _title, decoration: const InputDecoration(labelText: 'Title')),
          const SizedBox(height: 8),
          TextField(controller: _body, maxLines: 4, decoration: const InputDecoration(labelText: 'Body / code')),
          const SizedBox(height: 8),
          TextField(controller: _tags, decoration: const InputDecoration(labelText: 'Tags (comma separated)')),
          if (_error != null) Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
        ]),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
        FilledButton(onPressed: _create, child: const Text('Post')),
      ],
    );
  }
}

class _ThreadDetail extends StatefulWidget {
  const _ThreadDetail({required this.id});
  final int id;
  @override
  State<_ThreadDetail> createState() => _ThreadDetailState();
}

class _ThreadDetailState extends State<_ThreadDetail> {
  Map<String, dynamic>? _thread;
  List<dynamic> _replies = [];
  final _reply = TextEditingController();

  @override
  void initState() { super.initState(); _load(); }
  @override
  void dispose() { _reply.dispose(); super.dispose(); }

  Future<void> _load() async {
    try {
      final res = await api.get('/api/forum/threads/${widget.id}');
      if (mounted) {
        setState(() {
          _thread = res['thread'] as Map<String, dynamic>;
          _replies = res['replies'] as List<dynamic>;
        });
      }
    } catch (_) {}
  }

  Future<void> _vote(int value) async {
    try { await api.post('/api/forum/threads/${widget.id}/vote', {'value': value}); _load(); }
    on ApiException catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
    }
  }

  Future<void> _sendReply() async {
    try {
      await api.post('/api/forum/threads/${widget.id}/replies', {'body': _reply.text});
      _reply.clear();
      _load();
    } on ApiException catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = _thread;
    return Scaffold(
      appBar: AppBar(title: Text(t?['title'] as String? ?? 'Thread')),
      body: t == null
          ? const Center(child: CircularProgressIndicator())
          : Column(children: [
              Expanded(
                child: ListView(padding: const EdgeInsets.all(16), children: [
                  Text(t['body'] as String, style: const TextStyle(fontSize: 16)),
                  const SizedBox(height: 8),
                  Row(children: [
                    Text('by ${t['author']}  ·  score ${t['score']}'),
                    const Spacer(),
                    IconButton(onPressed: () => _vote(1), icon: const Icon(Icons.thumb_up)),
                    IconButton(onPressed: () => _vote(-1), icon: const Icon(Icons.thumb_down)),
                  ]),
                  const Divider(),
                  Text('Replies', style: Theme.of(context).textTheme.titleMedium),
                  for (final r in _replies)
                    Card(child: ListTile(
                      title: Text((r as Map)['body'] as String),
                      subtitle: Text('by ${r['author']}'),
                    )),
                ]),
              ),
              Padding(
                padding: const EdgeInsets.all(12),
                child: Row(children: [
                  Expanded(child: TextField(controller: _reply, decoration: const InputDecoration(hintText: 'Write a reply...'))),
                  const SizedBox(width: 8),
                  FilledButton(onPressed: _sendReply, child: const Text('Reply')),
                ]),
              ),
            ]),
    );
  }
}

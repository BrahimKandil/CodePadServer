import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:file_picker/file_picker.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../../core/api_client.dart';
import '../../core/app_theme.dart';
import '../../core/present.dart';
import '../../core/code_font.dart';
import '../../core/state.dart';
import '../../core/html_preview.dart';
import '../../core/shares.dart';
import 'code_analysis.dart';
import 'assistant_panel.dart';
import 'error_checks.dart';
import 'git_sheet.dart';
import 'highlight_field.dart';
import 'html_assembler.dart';
import 'libraries_panel.dart';
import 'project.dart';
import 'share_sheet.dart';

class EditorScreen extends StatefulWidget {
  const EditorScreen({super.key});
  @override
  State<EditorScreen> createState() => _EditorScreenState();
}

class _EditorScreenState extends State<EditorScreen> {
  final _scaffoldKey = GlobalKey<ScaffoldState>();
  final _store = FileStore();
  final _name = TextEditingController();
  final _code = TextEditingController();
  final _stdin = TextEditingController();
  final _cloudName = TextEditingController(text: 'Mon projet');
  final _codeFocus = FocusNode();
  final _scrollCtrl = ScrollController();

  List<ProjectFile> _files = [];
  List<String> _folders = [];
  final Set<String> _collapsed = {};

  String? _currentPath;
  bool _loading = true;
  bool _running = false;
  bool _showPreview = false;

  /// The account project this device tree is attached to, if any.
  int? _cloudId;
  bool _cloudBusy = false;

  String? _output;
  String? _preview;
  RunResult? _lastRun;
  bool _outputIsHistory = false;

  /// Libraries the server folded into the last Run. Not stored with the file:
  /// it describes one submission, and it is gone as soon as the lease is.
  List<String> _lastLibs = const [];

  /// Output panel geometry the user chose. Null means never touched: the phone
  /// then starts with the console put away, the desktop with a normal one.
  double? _outputHeight;
  bool? _outputCollapsed;

  CaretInfo? _caret;
  List<Suggestion> _suggestions = const [];
  List<Diagnostic> _diagnostics = const [];
  bool _popupDismissed = false;

  /// Start of the word the typeahead was closed on: the list stays closed
  /// while that word is being edited, so dismissing it does not mean fighting
  /// it again on the next character.
  int? _dismissedWordStart;

  bool _forcePopup = false;
  int _selected = 0;
  Timer? _diagTimer;
  Timer? _blurTimer;

  Widget? _explorerCache;
  String _explorerSig = '';

  /// Last state of the inbox the editor painted. Kept so the minute-long poll can
  /// tell a real change from an empty refresh.
  String _sharesSig = '';

  @override
  void initState() {
    super.initState();
    _code.addListener(_onEdit);
    _codeFocus.addListener(_onFocusChange);
    shares.addListener(_onShares);
    _init();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    // The cached tree carries the colours it was built with.
    _explorerSig = '';
  }

  @override
  void dispose() {
    _diagTimer?.cancel();
    _blurTimer?.cancel();
    _code.removeListener(_onEdit);
    _codeFocus.removeListener(_onFocusChange);
    shares.removeListener(_onShares);
    _name.dispose();
    _code.dispose();
    _stdin.dispose();
    _cloudName.dispose();
    _codeFocus.dispose();
    _scrollCtrl.dispose();
    super.dispose();
  }

  void _onEdit() {
    // Nothing is rebuilt here: the field repaints its own coloured overlay
    // straight from the controller and the caret snapshot arrives in the same
    // frame, so a keystroke only costs what the text actually needs.
    _diagTimer?.cancel();
    _diagTimer = Timer(const Duration(milliseconds: 350), _runDiagnostics);
  }

  /// Closing the list is a request, not a suggestion: it holds until the caret
  /// leaves the word it was closed on.
  void _dismissPopup() {
    _popupDismissed = true;
    _forcePopup = false;
    _suggestions = const [];
    _dismissedWordStart = _liveCaret?.wordStart;
  }

  void _onFocusChange() {
    _blurTimer?.cancel();
    if (!_codeFocus.hasFocus) {
      // On web a click inside the popup blurs the field before the press even
      // lands, which used to erase the row being clicked. Let the pointer
      // finish first; a click that really goes elsewhere closes the list.
      _blurTimer = Timer(const Duration(milliseconds: 220), () {
        if (mounted) {
          setState(_dismissPopup);
        }
      });
    }
    setState(() {});
  }

  Future<void> _init() async {
    final data = await _store.load();
    final prefs = await SharedPreferences.getInstance();
    if (!mounted) return;
    final cloud = _readCloudRef(prefs);
    final layout = _readLayout(prefs);
    setState(() {
      _files = [...data.files];
      _folders = [...data.folders];
      _cloudId = cloud.$1;
      if (cloud.$2.isNotEmpty) _cloudName.text = cloud.$2;
      _outputHeight = layout.$1;
      _outputCollapsed = layout.$2;
      _loading = false;
    });
    if (_files.isNotEmpty) _loadIntoEditor(_files.first);
  }

  static const _layoutKey = 'codepad.layout.v1';

  (double?, bool?) _readLayout(SharedPreferences prefs) {
    final raw = prefs.getString(_layoutKey);
    if (raw == null) return (null, null);
    try {
      final data = jsonDecode(raw);
      if (data is! Map) return (null, null);
      return ((data['height'] as num?)?.toDouble(), data['collapsed'] as bool?);
    } on FormatException {
      return (null, null);
    }
  }

  Future<void> _writeLayout() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(
      _layoutKey,
      jsonEncode({'height': _outputHeight, 'collapsed': _outputCollapsed}),
    );
  }

  static const _cloudKey = 'codepad.cloud.v1';

  /// Which account project this device tree is attached to. Without it the
  /// editor would create a second copy of the same work on every push.
  (int?, String) _readCloudRef(SharedPreferences prefs) {
    final raw = prefs.getString(_cloudKey);
    if (raw == null) return (null, '');
    try {
      final data = jsonDecode(raw);
      if (data is! Map) return (null, '');
      return (
        (data['id'] as num?)?.toInt(),
        (data['name'] ?? '') as String,
      );
    } on FormatException {
      return (null, '');
    }
  }

  Future<void> _writeCloudRef(int? id, String name) async {
    final prefs = await SharedPreferences.getInstance();
    if (id == null) {
      await prefs.remove(_cloudKey);
      return;
    }
    await prefs.setString(_cloudKey, jsonEncode({'id': id, 'name': name}));
  }

  Map<String, dynamic> _projectPayload(String name) => {
        'name': name,
        'folders': _folders,
        'files': [
          for (final f in _files)
            {
              'path': f.path,
              'language': f.language,
              'content': f.content,
              'stdin': f.stdin,
            }
        ],
      };

  Future<void> _pushProject() async {
    final name = _cloudName.text.trim();
    if (name.isEmpty) {
      _toast('Give the project a name before saving it to the account.');
      return;
    }
    if (_files.isEmpty) {
      _toast('There is nothing to save: the project has no files yet.');
      return;
    }
    if (api.token == null) {
      _toast('Sign in in the Users tab first - the project belongs to an account.');
      return;
    }
    setState(() => _cloudBusy = true);
    try {
      final id = _cloudId;
      final res = id == null
          ? await api.post('/api/projects', _projectPayload(name))
          : await api.put('/api/projects/$id', _projectPayload(name));
      final savedId = (res['id'] as num).toInt();
      await _writeCloudRef(savedId, name);
      setState(() => _cloudId = savedId);
      _toast('Saved "$name" to the account (${_files.length} files).');
    } on ApiException catch (e) {
      _toast(e.status == 404
          ? 'That project no longer exists on the account. Rename it and save again.'
          : 'Could not save: ${e.message}');
    } catch (_) {
      _toast('Cannot reach the server.');
    } finally {
      if (mounted) setState(() => _cloudBusy = false);
    }
  }

  /// The list on the account, so a phone can pick up the work started on the
  /// laptop instead of the student retyping it.
  Future<void> _pullProject() async {
    if (api.token == null) {
      _toast('Sign in in the Users tab first.');
      return;
    }
    try {
      final res = await api.get('/api/projects');
      final items = (res['items'] as List).cast<Map<String, dynamic>>();
      if (!mounted) return;
      if (items.isEmpty) {
        _toast('No project on this account yet. Save one first.');
        return;
      }
      final picked = await showPanelDialog<Map<String, dynamic>>(
        context: context,
        builder: (ctx) => SimpleDialog(
          title: const Text('Open from the account'),
          children: [
            for (final p in items)
              SimpleDialogOption(
                onPressed: () => Navigator.pop(ctx, p),
                child: ListTile(
                  dense: true,
                  contentPadding: EdgeInsets.zero,
                  leading: const Icon(Icons.cloud_outlined),
                  title: Text(p['name'] as String),
                  subtitle: Text('${p['files']} files · ${p['updated_at']}'),
                ),
              ),
          ],
        ),
      );
      if (picked == null) return;
      await _loadCloudProject(picked);
    } on ApiException catch (e) {
      _toast('Could not list the projects: ${e.message}');
    } catch (_) {
      _toast('Cannot reach the server.');
    }
  }

  Future<void> _loadCloudProject(Map<String, dynamic> row) async {
    final replace = await showPanelDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Open this project?'),
        content: Text(
            'The ${_files.length} file(s) on this device will be replaced by the '
            '${row['files']} file(s) of "${row['name']}". Nothing is lost on the '
            'account, but this device forgets its own copy.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Open')),
        ],
      ),
    );
    if (replace != true) return;
    try {
      final res = await api.get('/api/projects/${row['id']}');
      final files = (res['files'] as List? ?? [])
          .whereType<Map>()
          .map((e) => ProjectFile.fromMap(Map<String, dynamic>.from(e)))
          .toList();
      final folders = (res['folders'] as List? ?? []).whereType<String>().toList();
      setState(() {
        _files = files;
        _folders = folders;
        _currentPath = null;
        _cloudId = (res['id'] as num).toInt();
        _cloudName.text = res['name'] as String;
        _explorerSig = '';
      });
      await _writeCloudRef(_cloudId, res['name'] as String);
      _persist();
      if (files.isNotEmpty) {
        _loadIntoEditor(files.first);
      } else {
        _code.clear();
        _name.clear();
      }
      _toast('Opened "${res['name']}" (${files.length} files).');
    } on ApiException catch (e) {
      _toast('Could not open it: ${e.message}');
    } catch (_) {
      _toast('Cannot reach the server.');
    }
  }

  ProjectFile? get _current {
    final p = _currentPath;
    if (p == null) return null;
    for (final f in _files) {
      if (f.path == p) return f;
    }
    return null;
  }

  /// The language always follows the file extension typed in the name field.
  String get _language => languageForPath(normalizePath(_name.text));

  bool get _isHtml => _language == 'html';

  /// Unsaved work is a difference against the stored file, not a flag: a caret
  /// move or a re-opened file must never claim that there is something to save.
  bool get _dirty {
    final f = _current;
    if (f == null) {
      return _code.text.isNotEmpty || _name.text.trim().isNotEmpty;
    }
    return f.content != _code.text || normalizePath(_name.text) != f.name;
  }

  void _persist() => _store.save(ProjectData(files: _files, folders: _folders));

  void _toast(String msg) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
      content: Text(msg),
      behavior: SnackBarBehavior.floating,
    ));
  }

  void _replaceFile(ProjectFile f) {
    final i = _files.indexWhere((x) => x.path == f.path);
    if (i >= 0) {
      _files[i] = f;
    } else {
      _files.add(f);
      _files.sort((a, b) => a.path.compareTo(b.path));
    }
  }

  void _loadIntoEditor(ProjectFile f) {
    setState(() {
      _currentPath = f.path;
      _name.text = f.name;
      _code.text = f.content;
      _stdin.text = f.stdin;
      _lastRun = f.lastRun;
      _output = f.lastRun?.output;
      _preview = f.lastRun?.preview;
      // Which libraries a run carried is not stored with the file, so a cached
      // result must not claim the packages of the file that was open before.
      _lastLibs = const [];
      _outputIsHistory = f.lastRun != null;
      _showPreview = f.lastRun != null && f.language == 'html';
      _caret = null;
      _suggestions = const [];
      _popupDismissed = false;
      _dismissedWordStart = null;
      _forcePopup = false;
    });
    activeFile.value = ActiveFile(
        name: f.path,
        language: f.language,
        content: f.content,
        stdin: f.stdin);
    _runDiagnostics();
  }

  /// The buffer as a file, so analysis follows what is typed, not what is saved.
  ProjectFile? get _liveFile {
    final path = _currentPath ?? normalizePath(_name.text);
    if (path.isEmpty) return null;
    return ProjectFile(path: path, language: _language, content: _code.text);
  }

  void _runDiagnostics() {
    final f = _liveFile;
    if (f == null) {
      _diagnostics = const [];
      return;
    }
    final found = <Diagnostic>[
      ...findSyntaxErrors(f),
      ...findMissingImports(f, _files),
      ...findUndefinedNames(f, _files),
    ];
    if (f.language == 'html') {
      final missing = assembleHtml(f, _files).missing;
      found.addAll([
        for (final ref in missing)
          Diagnostic(message: '$ref is referenced but not in the project', severity: 1),
      ]);
    }
    if (mounted) setState(() => _diagnostics = found);
  }

  /// Move the caret to a reported line: "line 12" is only useful if the
  /// reader can get there without counting lines by eye.
  void _jumpToLine(int line) {
    final text = _code.text;
    final lines = text.split('\n');
    if (line < 1 || line > lines.length) return;
    var offset = 0;
    for (var i = 0; i < line - 1; i++) {
      offset += lines[i].length + 1;
    }
    setState(() {
      _code.value = TextEditingValue(
        text: text,
        selection: TextSelection.collapsed(offset: offset),
      );
    });
    _codeFocus.requestFocus();
  }

  /// The offsets of a snapshot always come from the live buffer, its position
  /// from the layout the field measured. A key pressed while that frame is
  /// finishing would otherwise be spliced over the old word range, eating or
  /// doubling the character just typed.
  CaretInfo? _liveSnapshot(CaretInfo reported) {
    final value = _code.value;
    if (!value.selection.isValid) return null;
    final at = value.selection.baseOffset.clamp(0, value.text.length);
    final w = wordAt(value.text, at);
    return CaretInfo(
      offset: at,
      textBefore: value.text.substring(0, at),
      word: w.word,
      wordStart: w.start,
      wordEnd: w.end,
      kind: w.kind,
      position: reported.position,
      lineHeight: reported.lineHeight,
    );
  }

  void _setCaret(CaretInfo info) {
    final live = _liveSnapshot(info);
    // Dropped snapshots are fine: the field emits a new one for every edit.
    if (live == null) return;
    if (_popupDismissed && _dismissedWordStart != live.wordStart) {
      // A different word is a different request: the list may come back.
      _popupDismissed = false;
      _dismissedWordStart = null;
    }
    final suggestions = _computeSuggestions(live);
    final same = _caret != null &&
        _caret!.offset == live.offset &&
        _caret!.wordStart == live.wordStart &&
        _caret!.wordEnd == live.wordEnd &&
        _caret!.position == live.position &&
        _sameSuggestions(_suggestions, suggestions);
    if (same) return;
    setState(() {
      _caret = live;
      _suggestions = suggestions;
      _selected = 0;
    });
  }

  bool _sameSuggestions(List<Suggestion> a, List<Suggestion> b) {
    if (a.length != b.length) return false;
    for (var i = 0; i < a.length; i++) {
      if (a[i].label != b[i].label || a[i].hint != b[i].hint) return false;
    }
    return true;
  }

  /// Caret re-measured on the current buffer; null when it no longer applies.
  CaretInfo? get _liveCaret => _caret?.rebase(_code.text);

  List<Suggestion> _computeSuggestions(CaretInfo info) {
    if (_popupDismissed && !_forcePopup) return const [];
    if (info.kind == CompleteKind.path) {
      final lower = info.word.toLowerCase();
      return _files
          .where((f) => f.path != _currentPath && f.name.toLowerCase().startsWith(lower))
          .map((f) => Suggestion(
                label: f.name,
                insert: f.name,
                hint: f.folder.isEmpty ? 'root' : f.folder,
              ))
          .toList();
    }
    // A single letter in code matches half the vocabulary, so the list waits
    // for two. Markup is different: '<' is already a request for a tag.
    final needed = (_language == 'html' || _language == 'css') ? 1 : 2;
    if (info.word.length < needed && !_forcePopup) return const [];
    return suggestionsFor(
      word: info.word,
      file: _liveFile,
      files: _files,
      before: info.textBefore,
    );
  }

  /// [content] with [line] added as an import, or null when it is already
  /// there. [shift] is how far text below the anchor moved and [importEnd] is
  /// the offset just past the added line, both in the new buffer.
  ({String text, int shift, int importEnd})? _withImport(String content, String line) {
    if (content.contains(line)) return null;
    final at = importOffset(content, _language);
    final head = content.substring(0, at);
    final tail = content.substring(at);
    // Both sides of the new line need a break of their own: the anchor sits
    // either after an import statement (which has no trailing newline) or at
    // the top of a file, where the code would end up glued to the import.
    final lead = head.isEmpty || head.endsWith('\n') ? '' : '\n';
    final trail = tail.isEmpty || tail.startsWith('\n') ? '' : '\n';
    return (
      text: '$head$lead$line$trail$tail',
      shift: lead.length + line.length + trail.length,
      importEnd: at + lead.length + line.length,
    );
  }

  void _accept(Suggestion s) {
    final reported = _caret;
    if (reported == null) return;
    final info = _liveSnapshot(reported);
    if (info == null) return;
    if (info.offset != reported.offset || info.word != reported.word) {
      // The list was built for a word the buffer no longer holds, so the range
      // it would replace is gone. Splicing anyway eats or duplicates text.
      setState(_dismissPopup);
      return;
    }
    // Live offsets, so a key typed in the frame the row was clicked on is not
    // spliced over a word range that no longer exists.
    final text = _code.text;
    final start = s.insert == info.word ? info.wordEnd : info.wordStart + s.insert.length;
    var next = text.replaceRange(info.wordStart, info.wordEnd, s.insert);

    var caretAt = start;
    final import = s.importLine;
    if (import != null) {
      final added = _withImport(next, import);
      if (added != null) {
        next = added.text;
        caretAt += added.shift;
      }
    }
    _blurTimer?.cancel();
    setState(() {
      _code.value = TextEditingValue(
        text: next,
        selection: TextSelection.collapsed(offset: caretAt),
      );
      _popupDismissed = true;
      _dismissedWordStart = wordAt(next, caretAt).start;
      _forcePopup = false;
      _selected = 0;
      _suggestions = const [];
    });
    _codeFocus.requestFocus();
    _runDiagnostics();
  }

  /// Tab walks the caret to the next four space column, the step the file
  /// templates indent with.
  /// Tab indents the line the caret sits on. Padding at the caret is what
  /// editors do mid-line, but at the end of a line it leaves blanks nobody can
  /// see, and the caret then looks like it moved past the text on its own.
  void _indent() {
    final value = _code.value;
    if (!value.selection.isValid) return;
    final text = value.text;
    final at = value.selection.extentOffset.clamp(0, text.length);
    final lineStart = at == 0 ? 0 : text.lastIndexOf('\n', at - 1) + 1;
    var content = lineStart;
    while (content < text.length &&
        (text[content] == ' ' || text[content] == '\t')) {
      content++;
    }
    final next = text.replaceRange(content, content, ' ' * 4);
    setState(() {
      _code.value = TextEditingValue(
        text: next,
        selection: TextSelection.collapsed(
            offset: (at + (content <= at ? 4 : 0)).clamp(0, next.length)),
      );
    });
  }

  /// Switching files with unsaved edits asks the user first.
  Future<void> _switchTo(ProjectFile f) async {
    if (f.path == _currentPath) {
      _scaffoldKey.currentState?.closeDrawer();
      return;
    }
    if (_dirty) {
      final action = await _askSaveChanges(_current?.name ?? 'this file');
      if (action == null) return;
      if (action == 'save') {
        if (!_save(silent: true)) return;
      }
    }
    _loadIntoEditor(f);
    _scaffoldKey.currentState?.closeDrawer();
  }

  Future<String?> _askSaveChanges(String fileName) {
    return showPanelDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Save changes to $fileName?'),
        content: const Text('Your edits are not stored on this device yet.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancel')),
          OutlinedButton(onPressed: () => Navigator.pop(ctx, 'discard'), child: const Text('Discard')),
          FilledButton(onPressed: () => Navigator.pop(ctx, 'save'), child: const Text('Save')),
        ],
      ),
    );
  }

  /// Persists the buffer under its name (creating or renaming the entry).
  bool _save({bool silent = false, String? path}) {
    final current = _current;
    final target = path ?? (() {
      final typed = normalizePath(_name.text);
      if (typed.isEmpty) return null;
      if (typed.contains('/')) return typed;
      final folder = current?.folder ?? '';
      return folder.isEmpty ? typed : '$folder/$typed';
    })();
    if (target == null) {
      if (!silent) _toast('Enter a file name first.');
      return false;
    }

    ProjectFile? existing;
    for (final f in _files) {
      if (f.path == target) existing = f;
    }
    final saved = ProjectFile(
      path: target,
      language: languageForPath(target),
      content: _code.text,
      lastRun: existing?.lastRun ?? current?.lastRun,
    );

    setState(() {
      if (current != null && current.path != target) {
        _files.removeWhere((x) => x.path == current.path);
      }
      _replaceFile(saved);
      _files.sort((a, b) => a.path.compareTo(b.path));
      _currentPath = target;
      _name.text = saved.name;
    });
    _persist();
    activeFile.value = ActiveFile(
        name: target,
        language: saved.language,
        content: saved.content,
        stdin: saved.stdin);
    if (!silent) _toast('Saved $target');
    return true;
  }

  Future<void> _newFile() async {
    final res = await showPanelDialog<_NewFileResult>(
      context: context,
      builder: (_) => _NewFileDialog(
        folders: _allFolders(),
        existingPaths: _files.map((f) => f.path).toSet(),
      ),
    );
    if (res == null) return;
    if (_dirty) {
      final action = await _askSaveChanges(_current?.name ?? 'this file');
      if (action == null) return;
      if (action == 'save' && !_save(silent: true)) return;
    }
    final f = ProjectFile(
      path: res.path,
      language: languageForPath(res.path),
      content: res.content,
    );
    setState(() {
      _replaceFile(f);
      if (f.folder.isNotEmpty && !_folders.contains(f.folder)) _folders.add(f.folder);
    });
    _persist();
    _loadIntoEditor(f);
    _scaffoldKey.currentState?.closeDrawer();
    _toast('Created ${f.path}');
  }

  Future<void> _newFolder() async {
    final name = await showPanelDialog<String>(
      context: context,
      builder: (_) => const _NewFolderDialog(),
    );
    if (name == null) return;
    final path = normalizePath(name);
    if (path.isEmpty) return;
    setState(() {
      if (!_folders.contains(path)) _folders.add(path);
      _collapsed.remove(path);
    });
    _persist();
    _toast('Folder $path created');
  }

  List<String> _allFolders() {
    final set = <String>{..._folders};
    for (final f in _files) {
      final parts = f.folder.split('/').where((s) => s.isNotEmpty).toList();
      var acc = <String>[];
      for (final p in parts) {
        acc.add(p);
        set.add(acc.join('/'));
      }
    }
    final out = set.toList()..sort();
    return out;
  }

  Future<void> _confirmDeleteFile(ProjectFile f) async {
    final ok = await showPanelDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Delete ${f.path}?'),
        content: const Text('This removes the file and its saved output from this device.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Delete')),
        ],
      ),
    );
    if (ok != true) return;
    setState(() {
      _files.removeWhere((x) => x.path == f.path);
      if (_currentPath == f.path) {
        if (_files.isNotEmpty) {
          _loadIntoEditor(_files.first);
        } else {
          _currentPath = null;
          _name.clear();
          _code.clear();
          _output = null;
          _preview = null;
          _lastRun = null;
          activeFile.value = null;
        }
      }
    });
    _persist();
    _toast('Deleted ${f.path}');
  }

  /// A free path for one device file: an existing name is never overwritten,
  /// because the copy on this device may be the only version a student has.
  String _sparePath(String name) {
    var path = normalizePath(name);
    if (path.isEmpty) path = 'imported.txt';
    if (!_files.any((f) => f.path == path)) return path;
    final dot = path.lastIndexOf('.');
    final stem = dot > 0 ? path.substring(0, dot) : path;
    final ext = dot > 0 ? path.substring(dot) : '';
    var n = 1;
    var candidate = '$stem-copy$ext';
    while (_files.any((f) => f.path == candidate)) {
      n++;
      candidate = '$stem-copy$n$ext';
    }
    return candidate;
  }

  /// Brings files from this device into the tree. Nothing leaves the phone, so
  /// this is the half of the hand-off that works without an account.
  Future<void> _import() async {
    try {
      final picked = await FilePicker.pickFiles(type: FileType.any);
      if (picked.isEmpty) return;
      if (_dirty) {
        final action = await _askSaveChanges(_current?.name ?? 'this file');
        if (action == null) return;
        if (action == 'save' && !_save(silent: true)) return;
      }
      final added = <String>[];
      for (final pf in picked) {
        final bytes = await pf.readAsBytes();
        final path = _sparePath(pf.name);
        final f = ProjectFile(
            path: path,
            language: languageForPath(path),
            content: utf8.decode(bytes, allowMalformed: true));
        _replaceFile(f);
        added.add(path);
      }
      if (added.isEmpty) {
        _toast('None of those files could be read.');
        return;
      }
      final first = _files.firstWhere((f) => f.path == added.first);
      _persist();
      _loadIntoEditor(first);
      _scaffoldKey.currentState?.closeDrawer();
      _toast(added.length == 1
          ? 'Imported ${added.first}'
          : 'Imported ${added.length} files from this device');
    } catch (e) {
      _toast('Import failed: $e');
    }
  }

  /// The root icon for the account: one tap, then the direction. A real merge
  /// needs a conflict policy the backend does not have yet, so the screen asks
  /// instead of guessing which copy of a file the learner wants to keep.
  Future<void> _syncWithAccount() async {
    final user = session.value?['username'];
    if (user == null || api.token == null) {
      _toast('No account is connected on this device. Sign in in the Users tab '
          'to sync, or import files from this device instead.');
      return;
    }
    final choice = await showPanelDialog<String>(
      context: context,
      builder: (ctx) => SimpleDialog(
        title: Text('Sync as $user'),
        children: [
          SimpleDialogOption(
            onPressed: () => Navigator.pop(ctx, 'push'),
            child: ListTile(
              dense: true,
              contentPadding: EdgeInsets.zero,
              leading: const Icon(Icons.cloud_upload_outlined),
              title: const Text('Send these files to the server'),
              subtitle: Text('${_files.length} file(s) on this device → account '
                  'project "${_cloudName.text.trim()}"'),
            ),
          ),
          SimpleDialogOption(
            onPressed: () => Navigator.pop(ctx, 'pull'),
            child: const ListTile(
              dense: true,
              contentPadding: EdgeInsets.zero,
              leading: Icon(Icons.cloud_download_outlined),
              title: Text('Take the files from the server'),
              subtitle: Text('pick a project of this account, this device follows'),
            ),
          ),
        ],
      ),
    );
    if (choice == 'push') await _pushProject();
    if (choice == 'pull') await _pullProject();
  }

  Future<void> _run() async {
    // Run implies Save.
    if (_currentPath == null) {
      final folder = _current?.folder ?? '';
      var name = normalizePath(_name.text);
      if (name.isEmpty) {
        name = _isHtml ? 'index.html' : 'main.py';
      }
      if (!name.contains('.')) name = '$name${kExtensions[_language] ?? '.txt'}';
      if (!_save(silent: true, path: folder.isEmpty ? name : '$folder/$name')) return;
    } else if (_dirty) {
      if (!_save(silent: true)) return;
    }
    final f = _current;
    if (f == null) return;

    if (f.language == 'css') {
      _toast('${f.name} is applied when you run an .html file that links it.');
      return;
    }
    if (f.language == 'html') {
      final sw = Stopwatch()..start();
      final assembled = assembleHtml(f, _files);
      sw.stop();
      final meta = <String>[
        if (assembled.inlined.isNotEmpty) 'inlined: ${assembled.inlined.join(', ')}',
        if (assembled.missing.isNotEmpty) 'missing: ${assembled.missing.join(', ')}',
        if (assembled.inlined.isEmpty && assembled.missing.isEmpty) 'no local css/js referenced',
      ];
      final result = RunResult(
        output: 'Preview built\n${meta.join('\n')}',
        exitCode: assembled.missing.isEmpty ? 0 : 1,
        durationMs: sw.elapsedMilliseconds,
        ranAt: DateTime.now(),
        preview: assembled.source,
      );
      setState(() {
        _replaceFile(f.copyWith(lastRun: result));
        _lastRun = result;
        _output = result.output;
        _preview = result.preview;
        _outputIsHistory = false;
        _showPreview = true;
        _lastLibs = const [];
      });
      _persist();
      return;
    }

    setState(() {
      _running = true;
      _output = null;
      _preview = null;
      _showPreview = false;
      _outputIsHistory = false;
      _lastLibs = const [];
    });
    final sw = Stopwatch()..start();
    try {
      final siblings = _files
          .where((x) => x.path != f.path && bundlesWith(f.language, x.language))
          .map((x) => {'name': x.name, 'content': x.content})
          .toList();
      final input = _stdin.text;
      final res = await api.post('/api/exec', {
        'language': f.language,
        'filename': f.name,
        'source': f.content,
        if (siblings.isNotEmpty) 'files': siblings,
        if (input.isNotEmpty) 'stdin': input,
      });
      sw.stop();
      final stdout = (res['stdout'] ?? '') as String;
      var stderr = (res['stderr'] ?? '') as String;
      final exit = (res['exit_code'] as num?)?.toInt() ?? 1;
      final libs = ((res['libs'] as List?) ?? const []).map((e) => '$e').toList();
      // The sandbox says what is missing; CodePad says what can be done about
      // it, in the same console, so the error is not the end of the message.
      if (stderr.isNotEmpty && exit != 0) {
        final guidance = runGuidance(f.language, stderr);
        if (guidance != null) stderr += guidance;
      }
      final result = RunResult(
        output: stdout + (stderr.isEmpty ? '' : '\n[stderr]\n$stderr'),
        exitCode: exit,
        durationMs: sw.elapsedMilliseconds,
        ranAt: DateTime.now(),
      );
      setState(() {
        _replaceFile(f.copyWith(lastRun: result));
        _lastRun = result;
        _output = result.output;
        _lastLibs = libs;
      });
      _persist();
    } on ApiException catch (e) {
      sw.stop();
      final hint = e.status == 401
          ? 'You are signed out. Open the Users tab and sign in, then Run again.'
          : 'Error: ${e.message}';
      if (e.status == 401) clearSession();
      _stashError(f, hint, sw.elapsedMilliseconds);
    } catch (_) {
      sw.stop();
      _stashError(f, 'Cannot reach the server. Is the backend running?', sw.elapsedMilliseconds);
    } finally {
      if (mounted) setState(() => _running = false);
    }
  }

  /// The console command that borrows a package for this account. A library is
  /// text on the server, never software on the phone, so nothing here needs to
  /// know what the package does - only that the next Run carries it.
  void _openLibraries() {
    showLibrariesPanel(
      context,
      language: _language,
      files: _files,
      currentPath: _currentPath,
    );
  }

  /// Somebody answered an invitation, or a new one arrived. Only the bell and the
  /// shared group of the tree depend on it, so a refresh that changed nothing is
  /// dropped: the editor must not repaint a buffer because a poll came back empty.
  void _onShares() {
    final sig = '${shares.unread}|'
        '${shares.readable.map((i) => '${i.projectId}:${i.path}').join()}'
        '|${shares.error ?? ''}';
    if (sig == _sharesSig || !mounted) return;
    _sharesSig = sig;
    setState(() => _explorerSig = '');
  }

  /// Handing this file to a classmate. A permission is granted against the copy on
  /// the account, so the buffer is saved and the tree pushed first: the alternative
  /// is a sheet that invites people to a file the server has never seen.
  Future<void> _openShare() async {
    if (api.token == null) {
      _toast('Sign in in the Users tab first - sharing is between accounts.');
      return;
    }
    if (_dirty && !_save(silent: true)) return;
    final path = _currentPath;
    if (path == null) return;
    await _pushProject();
    if (!mounted) return;
    final projectId = _cloudId;
    if (projectId == null) return;
    showShareFile(context, projectId: projectId, path: path);
  }

  /// ---------------------------------------------------------------- github
  ///
  /// The tree goes out as it stands on this device, so the buffer is written into
  /// it first: a push that quietly left the last edits behind would be worse than
  /// no push at all. Only path and text travel - a run result and the stdin box
  /// belong to CodePad, not to the repository.
  Future<void> _openGit() async {
    if (api.token == null) {
      _toast('Sign in in the Users tab first - CodePad is what talks to GitHub.');
      return;
    }
    if (_files.isEmpty) {
      _toast('There is nothing to push yet: this project has no files.');
      return;
    }
    if (_dirty && !_save(silent: true)) return;
    if (!mounted) return;
    final imported = await showGitSheet(context, files: _files);
    if (imported == null || !mounted) return;
    _mergeImport(imported);
  }

  /// An import is files arriving in this tree, under the same rules as a local
  /// one: a path that already exists is replaced by what GitHub holds, because the
  /// student just asked for that repository.
  void _mergeImport(GitImport g) {
    setState(() {
      for (final f in g.files) {
        _replaceFile(f);
        final folder = f.folder;
        if (folder.isNotEmpty && !_folders.contains(folder)) _folders.add(folder);
        _collapsed.remove(folder);
      }
      _explorerSig = '';
    });
    _persist();
    _loadIntoEditor(g.files.first);
    _toast('Brought ${g.files.length} file(s) from ${g.repo} · ${g.branch}'
        '${g.skipped.isEmpty ? '.' : ' · ${g.skipped.length} left out (not code CodePad opens).'}');
  }

  /// ------------------------------------------------------------ the assistant
  ///
  /// An answer only reaches the buffer when its fenced code is asked for, and then
  /// exactly where the caret stands. After that the file is dirty like any edited
  /// file: nothing is saved behind the student's back.
  void _insertFromAssistant(String block) {
    final value = _code.value;
    final at = value.selection.isValid
        ? value.selection.extentOffset.clamp(0, value.text.length)
        : value.text.length;
    final before = value.text.substring(0, at);
    final pad = before.isEmpty || before.endsWith('\n') ? '' : '\n';
    final text = '$pad$block\n';
    final next = value.text.replaceRange(at, at, text);
    setState(() {
      _code.value = TextEditingValue(
        text: next,
        selection: TextSelection.collapsed(offset: (at + text.length).clamp(0, next.length)),
      );
      _popupDismissed = true;
      _suggestions = const [];
    });
    _codeFocus.requestFocus();
    _runDiagnostics();
  }

  void _stashError(ProjectFile f, String message, int ms) {
    final result = RunResult(
      output: message,
      exitCode: 1,
      durationMs: ms,
      ranAt: DateTime.now(),
    );
    setState(() {
      _replaceFile(f.copyWith(lastRun: result));
      _lastRun = result;
      _output = result.output;
      _lastLibs = const [];
    });
    _persist();
  }

  IconData _iconFor(String lang) {
    switch (lang) {
      case 'html':
        return Icons.html;
      case 'css':
        return Icons.css;
      case 'javascript':
        return Icons.javascript;
      case 'python':
        return Icons.data_object;
      case 'cpp':
        return Icons.memory;
      case 'c':
        return Icons.memory;
      case 'java':
        return Icons.coffee;
      default:
        return Icons.insert_drive_file_outlined;
    }
  }

  // ---------------------------------------------------------------- explorer

  List<_Node> _tree() {
    final byFolder = <String, List<ProjectFile>>{};
    for (final f in _files) {
      byFolder.putIfAbsent(f.folder, () => []).add(f);
    }
    final folders = <String>{..._allFolders(), ...byFolder.keys}.toList()..sort();
    final nodes = <_Node>[];
    for (final folder in folders) {
      final depth = folder.isEmpty ? 0 : folder.split('/').length;
      nodes.add(_Node.header(folder, depth));
      if (_collapsed.contains(folder)) continue;
      final children = byFolder[folder] ?? const [];
      for (final f in children) {
        nodes.add(_Node.file(f, depth + 1));
      }
      if (children.isEmpty) nodes.add(_Node.empty(folder, depth + 1));
    }
    return nodes;
  }

  Widget _buildExplorer() {
    final sig = _explorerSignature();
    final cached = _explorerCache;
    if (cached != null && sig == _explorerSig) return cached;
    final drawer = _explorer();
    _explorerSig = sig;
    _explorerCache = drawer;
    return drawer;
  }

  /// What the tree shows: names, languages, run badges, the selection and
  /// which folders are folded. Typing in the editor changes none of it.
  String _explorerSignature() {
    final parts = [
      _currentPath ?? '',
      _folders.join(),
      _collapsed.join(),
      // The cloud button changes shape once a project is attached, and the
      // cached drawer would otherwise keep offering a first save forever.
      _cloudId?.toString() ?? 'none',
      for (final f in _files) '${f.path}:${f.language}:${f.content.length}:${f.lastRun?.ok}',
      // What was handed over lives outside this device's tree, but it is drawn in
      // it, so it belongs in the picture the cache keys on.
      for (final i in shares.readable) 'shared:${i.projectId}:${i.path}',
    ];
    return parts.join('|');
  }

  Widget _explorer() {
    final nodes = _tree();
    return Drawer(
      child: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 10, 4, 6),
              child: Row(
                children: [
                  Flexible(
                    child: Text('Project',
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.titleLarge),
                  ),
                  IconButton(
                      tooltip: 'New file',
                      visualDensity: VisualDensity.compact,
                      icon: const Icon(Icons.note_add_outlined),
                      onPressed: _newFile),
                  IconButton(
                      tooltip: 'New folder',
                      visualDensity: VisualDensity.compact,
                      icon: const Icon(Icons.create_new_folder_outlined),
                      onPressed: _newFolder),
                  _accountSyncButton(),
                  IconButton(
                      tooltip: 'Add files from this device',
                      visualDensity: VisualDensity.compact,
                      icon: const Icon(Icons.file_upload_outlined),
                      onPressed: _import),
                ],
              ),
            ),
            const Divider(height: 1),
            Expanded(child: _treeList(nodes)),
            const Divider(height: 1),
            _cloudSection(),
          ],
        ),
      ),
    );
  }

  /// Your files, then the ones a classmate shared with you. One list, not a
  /// section per source: a reader file is something to open, exactly like a local
  /// one - the difference is what happens after it opens, and that is said there.
  Widget _treeList(List<_Node> nodes) {
    final shared = shares.readable;
    if (nodes.isEmpty && shared.isEmpty) {
      return const Center(
        child: Padding(
          padding: EdgeInsets.all(24),
          child: Text(
            'No files yet.\nTap + to create one, or import.',
            textAlign: TextAlign.center,
          ),
        ),
      );
    }
    return ListView.builder(
      padding: const EdgeInsets.only(bottom: 12),
      itemCount: nodes.length + (shared.isEmpty ? 0 : 1 + shared.length),
      itemBuilder: (ctx, i) {
        if (i < nodes.length) return _buildNode(nodes[i]);
        if (shared.isEmpty) return const SizedBox.shrink();
        if (i == nodes.length) return _sharedHeader(shared.length);
        return _sharedRow(shared[i - nodes.length - 1]);
      },
    );
  }

  Widget _sharedHeader(int count) => Container(
        color: Theme.of(context).colorScheme.surfaceContainerHighest.withValues(alpha: .45),
        padding: const EdgeInsets.only(left: 8),
        child: ListTile(
          dense: true,
          leading: Icon(Icons.share_outlined,
              size: 18, color: Theme.of(context).colorScheme.primary),
          title: Text('Shared with me ($count)',
              style: const TextStyle(fontWeight: FontWeight.w600)),
        ),
      );

  /// A shared file is never copied into the local tree: it stays somebody else's
  /// code, opened read-only, so an edit or a push can not write it into this
  /// account's project by accident.
  Widget _sharedRow(Invitation i) => ListTile(
        dense: true,
        leading: Icon(_iconFor(i.language), size: 18),
        title: Text(i.path, overflow: TextOverflow.ellipsis),
        subtitle: Text('from ${i.owner} · read only'),
        onTap: () {
          _scaffoldKey.currentState?.closeDrawer();
          openSharedFile(context, projectId: i.projectId, path: i.path);
        },
      );

  /// The root icon for the account half of the hand-off. It is built from the
  /// session rather than from the cached drawer, so signing in or out in the
  /// Users tab changes what this row offers without the Editor rebuilding.
  Widget _accountSyncButton() {
    return ValueListenableBuilder<Map<String, dynamic>?>(
      valueListenable: session,
      builder: (context, user, _) {
        final connected = user != null && api.token != null;
        final scheme = Theme.of(context).colorScheme;
        return IconButton(
          tooltip: connected
              ? 'Sync as ${user['username']} - send these files to the server '
                  'or take them back'
              : 'No account connected - sign in in the Users tab to sync with '
                  'the server',
          visualDensity: VisualDensity.compact,
          icon: Icon(Icons.sync_outlined,
              color: connected ? scheme.primary : scheme.outline),
          onPressed: _syncWithAccount,
        );
      },
    );
  }
  /// The bridge between this device's tree and the account's copy of it. The
  /// files themselves keep living in the editor; only the hand-off goes here.
  Widget _cloudSection() {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 6, 8, 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _cloudName,
                  decoration: const InputDecoration(
                    isDense: true,
                    labelText: 'Account project',
                    border: OutlineInputBorder(),
                  ),
                ),
              ),
              IconButton(
                tooltip: _cloudId == null
                    ? 'Save this project to the account'
                    : 'Update the account copy',
                icon: _cloudBusy
                    ? const SizedBox(
                        height: 18, width: 18, child: CircularProgressIndicator(strokeWidth: 2))
                    : Icon(_cloudId == null ? Icons.cloud_upload_outlined : Icons.cloud_sync_outlined),
                onPressed: _cloudBusy ? null : _pushProject,
              ),
              IconButton(
                tooltip: 'Open a project from the account',
                icon: const Icon(Icons.cloud_download_outlined),
                onPressed: _cloudBusy ? null : _pullProject,
              ),
            ],
          ),
          const SizedBox(height: 4),
          Text(
            _cloudId == null
                ? 'Files live on this device until you save them to the account.'
                : 'Attached to account project #$_cloudId.',
            style: theme.textTheme.bodySmall,
          ),
        ],
      ),
    );
  }

  Widget _buildNode(_Node node) {
    if (node.isHeader) {
      final collapsed = _collapsed.contains(node.folder);
      return InkWell(
        onTap: () => setState(() {
          if (collapsed) {
            _collapsed.remove(node.folder);
          } else {
            _collapsed.add(node.folder);
          }
        }),
        child: Container(
          color: Theme.of(context).colorScheme.surfaceContainerHighest.withValues(alpha: .45),
          padding: EdgeInsets.only(left: 8.0 + node.depth * 8),
          child: ListTile(
            dense: true,
            leading: Icon(
              collapsed ? Icons.folder_outlined : Icons.folder_open_outlined,
              color: Theme.of(context).colorScheme.primary,
            ),
            title: Text(
              node.folder.isEmpty ? 'root' : node.folder,
              style: const TextStyle(fontWeight: FontWeight.w600),
            ),
            trailing: IconButton(
              tooltip: 'New file here',
              icon: const Icon(Icons.add, size: 18),
              onPressed: _newFile,
            ),
          ),
        ),
      );
    }
    if (node.isEmptyRow) {
      return ListTile(
        dense: true,
        contentPadding: EdgeInsets.only(left: 24.0 + node.depth * 20),
        leading: const Icon(Icons.description_outlined, size: 16, color: Colors.grey),
        title: Text('empty folder',
            style: TextStyle(fontSize: 12, color: Colors.grey.shade500)),
      );
    }
    final f = node.file!;
    final selected = f.path == _currentPath;
    final ran = f.lastRun;
    return ListTile(
      dense: true,
      selected: selected,
      selectedTileColor: Theme.of(context).colorScheme.primaryContainer.withValues(alpha: .35),
      contentPadding: EdgeInsets.only(left: 4.0 + node.depth * 20, right: 4),
      leading: Stack(
        clipBehavior: Clip.none,
        children: [
          Icon(_iconFor(f.language), color: selected ? Theme.of(context).colorScheme.primary : null),
          if (ran != null)
            Positioned(
              right: -3,
              bottom: -2,
              child: Icon(
                ran.ok ? Icons.check_circle : Icons.error,
                size: 12,
                color: ran.ok ? Colors.green.shade600 : Colors.red.shade600,
              ),
            ),
        ],
      ),
      title: Text(f.name, overflow: TextOverflow.ellipsis),
      subtitle: Text('${f.language} · ${f.content.length} chars'),
      onTap: () => _switchTo(f),
      trailing: IconButton(
        tooltip: 'Delete',
        icon: const Icon(Icons.delete_outline, size: 20),
        onPressed: () => _confirmDeleteFile(f),
      ),
    );
  }

  // -------------------------------------------------------------------- ui

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      key: _scaffoldKey,
      appBar: AppBar(
        title: Row(
          children: [
            Icon(_iconFor(_language), size: 20, color: theme.colorScheme.primary),
            const SizedBox(width: 8),
            Flexible(
              child: Text(_currentPath ?? 'Untitled',
                  overflow: TextOverflow.ellipsis, style: theme.textTheme.titleMedium),
            ),
            if (_dirty) ...[
              const SizedBox(width: 6),
              Icon(Icons.circle, size: 10, color: theme.colorScheme.tertiary),
            ],
          ],
        ),
        actions: [
          IconButton(
            tooltip: 'Files',
            icon: const Icon(Icons.folder_open),
            onPressed: () => _scaffoldKey.currentState?.openDrawer(),
          ),
          IconButton(
            tooltip: 'Share this file with a classmate',
            icon: const Icon(Icons.ios_share),
            onPressed: _openShare,
          ),
          IconButton(
            key: const Key('gitAction'),
            tooltip: 'Send this project to GitHub, or bring a repository in',
            icon: const Icon(Icons.account_tree_outlined),
            onPressed: _openGit,
          ),
          IconButton(
            tooltip: shares.unread == 0
                ? 'Invitations'
                : '${shares.unread} invitation${shares.unread == 1 ? '' : 's'} waiting',
            icon: Badge(
              isLabelVisible: shares.unread > 0,
              label: Text('${shares.unread}'),
              child: const Icon(Icons.notifications_none),
            ),
            onPressed: () => showShareInbox(context),
          ),
        ],
      ),
      drawer: _buildExplorer(),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : LayoutBuilder(builder: (context, box) {
              final phone = MediaQuery.sizeOf(context).width < 600;
              // On the phone the console starts put away: a two hundred pixel
              // output block on a small screen leaves a strip too narrow to
              // edit code in. Whatever the handle is set to is then respected.
              final collapsed = _outputCollapsed ?? phone;
              // Two fifths of the surface is the most the console may keep:
              // past that what is left of the code is too small to edit in,
              // which is the complaint the fold exists to answer.
              final tallest = math.max(kMinOutput, box.maxHeight * .4);
              final height = collapsed
                  ? kOutputHeader
                  : (_outputHeight ?? (_showPreview && _preview != null ? 300.0 : 200.0))
                      .clamp(kMinOutput, tallest);
              return Stack(
                children: [
                  Positioned.fill(
                    child: Column(
                      children: [
                        _toolbar(theme),
                        Expanded(child: _editor(theme)),
                        _statusBar(theme),
                        _problems(theme),
                        _outputHandle(theme, collapsed: collapsed, current: height, tallest: tallest),
                        _outputPanel(theme, collapsed: collapsed, height: height),
                      ],
                    ),
                  ),
                  // The assistant floats above the work instead of taking a place
                  // in it: a sixth bar would cost the editor its width on a phone,
                  // and a fixed corner would cover whatever the student is typing.
                  Positioned.fill(
                    child: AssistantButton(
                      code: () => _code.text,
                      language: _language,
                      filename: _currentPath,
                      onInsert: _insertFromAssistant,
                    ),
                  ),
                ],
              );
            }),
    );
  }

  /// Height of the console when it is folded: just its header row, which still
  /// carries the exit code and the run time, so a result is never invisible.
  static const double kOutputHeader = 54;
  static const double kMinOutput = 96;

  /// Grip between the code and the console: drag it to give the output more or
  /// less of the screen, tap it to fold the console away entirely.
  Widget _outputHandle(
    ThemeData theme, {
    required bool collapsed,
    required double current,
    required double tallest,
  }) {
    void apply(bool folded, double px) {
      setState(() {
        _outputCollapsed = folded;
        if (!folded) _outputHeight = px.clamp(kMinOutput, tallest);
      });
      _writeLayout();
    }

    return GestureDetector(
      key: const Key('outputHandle'),
      behavior: HitTestBehavior.opaque,
      onTap: () => apply(!collapsed, current),
      onVerticalDragUpdate: (d) => apply(false, current - d.delta.dy),
      child: MouseRegion(
        cursor: SystemMouseCursors.resizeRow,
        child: Container(
          height: 16,
          alignment: Alignment.center,
          child: Container(
            width: 44,
            height: 4,
            decoration: BoxDecoration(
              color: theme.colorScheme.outlineVariant,
              borderRadius: BorderRadius.circular(2),
            ),
          ),
        ),
      ),
    );
  }

  Widget _toolbar(ThemeData theme) {
    return Container(
      padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
      decoration: BoxDecoration(
        color: theme.colorScheme.surfaceContainerLow,
        border: Border(bottom: BorderSide(color: theme.dividerColor.withValues(alpha: .5))),
      ),
      child: Row(
        children: [
          DropdownButton<String>(
            value: _language,
            underline: const SizedBox.shrink(),
            items: kLanguages
                .map((l) => DropdownMenuItem(
                      value: l,
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(_iconFor(l), size: 16),
                          const SizedBox(width: 6),
                          Text(l),
                        ],
                      ),
                    ))
                .toList(),
            onChanged: (v) {
              if (v != null) _changeLanguage(v);
            },
          ),
          const SizedBox(width: 10),
          Expanded(
            child: TextField(
              controller: _name,
              style: const TextStyle(fontFamily: 'monospace', fontSize: 13),
              decoration: const InputDecoration(
                isDense: true,
                labelText: 'File name',
                hintText: 'main.py',
              ),
              onSubmitted: (_) => _save(),
            ),
          ),
          const SizedBox(width: 10),
          IconButton(
            tooltip: 'Save',
            visualDensity: VisualDensity.compact,
            onPressed: _save,
            icon: const Icon(Icons.save_outlined),
          ),
          FilledButton.icon(
            style: FilledButton.styleFrom(
              visualDensity: VisualDensity.compact,
              padding: const EdgeInsets.symmetric(horizontal: 12),
            ),
            onPressed: _running ? null : _run,
            icon: _running
                ? const SizedBox(
                    height: 16,
                    width: 16,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.play_arrow_rounded, size: 20),
            label: const Text('Run'),
          ),
        ],
      ),
    );
  }

  void _changeLanguage(String lang) {
    setState(() {
      final name = _name.text.trim();
      if (name.isEmpty) {
        _name.text = kDefaultName[lang] ?? 'main.txt';
        return;
      }
      final stem = name.contains('.') ? name.substring(0, name.lastIndexOf('.')) : name;
      _name.text = '$stem${kExtensions[lang] ?? ''}';
    });
  }

  Widget _editor(ThemeData theme) {
    return Container(
      margin: const EdgeInsets.fromLTRB(12, 10, 12, 0),
      decoration: BoxDecoration(
        color: const Color(0xFF0D1117),
        borderRadius: BorderRadius.circular(14),
        boxShadow: [
          BoxShadow(
            color: theme.colorScheme.primary.withValues(alpha: .12),
            blurRadius: 18,
            offset: const Offset(0, 6),
          ),
        ],
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(14),
        child: Focus(
          onKeyEvent: (node, event) {
            if (event is! KeyDownEvent) return KeyEventResult.ignored;
            if (event.logicalKey == LogicalKeyboardKey.escape) {
              setState(_dismissPopup);
              return KeyEventResult.handled;
            }
            if (HardwareKeyboard.instance.isControlPressed &&
                event.logicalKey == LogicalKeyboardKey.space) {
              setState(() {
                _forcePopup = true;
                _popupDismissed = false;
                final info = _liveCaret;
                _suggestions = info == null ? const [] : _computeSuggestions(info);
                _selected = 0;
              });
              return KeyEventResult.handled;
            }
            // Tab picks the highlighted row: on web the pointer can be a slow
            // way to reach a popup that follows every keystroke. With nothing to
            // accept it indents, because leaving the field on Tab would throw
            // the caret away from the line being written.
            if (event.logicalKey == LogicalKeyboardKey.tab) {
              if (_suggestions.isEmpty) {
                _indent();
              } else {
                _accept(_suggestions[_selected.clamp(0, _suggestions.length - 1)]);
              }
              return KeyEventResult.handled;
            }
            return KeyEventResult.ignored;
          },
          child: LayoutBuilder(builder: (context, box) {
            final caret = _liveCaret;
            // Keeps the panel's blurred shadow out of the layer that every
            // keystroke repaints.
            return RepaintBoundary(
              child: Stack(
                children: [
                  HighlightField(
                    controller: _code,
                    language: _language,
                    focusNode: _codeFocus,
                    scrollController: _scrollCtrl,
                    onCaret: _setCaret,
                  ),
                  if (_suggestions.isNotEmpty && caret != null)
                    Positioned(
                      left: caret.position.dx
                          .clamp(0.0, (box.maxWidth - 320).clamp(0.0, box.maxWidth)),
                      top: (caret.position.dy + caret.lineHeight + 4).clamp(
                          0.0, (box.maxHeight - 44).clamp(0.0, box.maxHeight)),
                      child: _suggestionPopup(AppTheme.panel),
                    ),
                ],
              ),
            );
          }),
        ),
      ),
    );
  }

  /// The completion list floats over dark code, so it gets the light popup surface
  /// like every other popup: the words are what the student is choosing, and they
  /// have to be readable at a glance.
  Widget _suggestionPopup(ThemeData theme) {
    final maxH = MediaQuery.sizeOf(context).height * .3;
    return Material(
      color: AppTheme.panelBackground,
      borderRadius: BorderRadius.circular(10),
      elevation: 8,
      shadowColor: const Color(0x66000000),
      child: ConstrainedBox(
        constraints: BoxConstraints(maxHeight: maxH, maxWidth: 320),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Flexible(
              child: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    for (var i = 0; i < _suggestions.length; i++)
                      _suggestionRow(theme, _suggestions[i], i == _selected),
                  ],
                ),
              ),
            ),
            Container(
              alignment: Alignment.centerRight,
              padding: const EdgeInsets.fromLTRB(10, 2, 10, 4),
              decoration: BoxDecoration(
                border: Border(top: BorderSide(color: theme.colorScheme.outlineVariant)),
              ),
              child: Text('Tab to accept',
                  style: theme.textTheme.labelSmall
                      ?.copyWith(color: const Color(0xFF57606A))),
            ),
          ],
        ),
      ),
    );
  }

  Widget _suggestionRow(ThemeData theme, Suggestion s, bool selected) {
    final row = Padding(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      child: Row(
        children: [
          Icon(
            s.importLine != null
                ? Icons.import_export
                : s.isSnippet
                    ? Icons.build_outlined
                    : Icons.tag,
            size: 14,
            color:
                s.importLine != null ? const Color(0xFFB45309) : const Color(0xFF1A7F37),
          ),
          const SizedBox(width: 8),
          Flexible(
            child: Text(
              s.label,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(
                fontFamily: kCodeFontFamily,
                fontSize: 13,
                color: Color(0xFF1F2933),
              ),
            ),
          ),
          if (s.hint != null) ...[
            const SizedBox(width: 8),
            Text(
              s.importLine != null ? 'needs import' : s.hint!,
              style: const TextStyle(fontSize: 11, color: Color(0xFF57606A)),
            ),
          ],
        ],
      ),
    );
    return MouseRegion(
      cursor: SystemMouseCursors.click,
      child: DecoratedBox(
        decoration: BoxDecoration(
          color: selected ? theme.colorScheme.primary.withValues(alpha: .22) : null,
        ),
        // Tap down, not tap up: the field loses focus while the press is held,
        // and an InkWell that could take focus used to drop the popup first.
        child: InkWell(
          canRequestFocus: false,
          onTapDown: (_) => _accept(s),
          onTap: () {},
          child: row,
        ),
      ),
    );
  }

  Widget _statusBar(ThemeData theme) {
    final info = _caret;
    final text = _code.text;
    final offset = (info?.offset ?? 0).clamp(0, text.length);
    final lines = text.substring(0, offset).split('\n');
    final label = _diagnostics.isEmpty
        ? 'no issues'
        : '${_diagnostics.length} issue${_diagnostics.length == 1 ? '' : 's'}';
    return Container(
      margin: const EdgeInsets.fromLTRB(12, 0, 12, 4),
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
      child: Row(
        children: [
          Icon(
            _diagnostics.isEmpty ? Icons.verified_outlined : Icons.report_problem_outlined,
            size: 14,
            color: _diagnostics.isEmpty ? Colors.green.shade400 : Colors.orange.shade400,
          ),
          const SizedBox(width: 6),
          Flexible(
            child: Text(label, style: theme.textTheme.labelSmall, overflow: TextOverflow.ellipsis),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Align(
              alignment: Alignment.centerRight,
              child: Text(
                'Ln ${lines.length}, Col ${lines.last.length + 1}   ·   ${text.length} chars   ·   $_language',
                style: theme.textTheme.labelSmall,
                overflow: TextOverflow.ellipsis,
              ),
            ),
          ),
        ],
      ),
    );
  }

  /// Diagnostics settle 350 ms after a pause in the middle of editing, so this
  /// strip always takes the same room: a panel that appears and disappears
  /// would push the line being typed up and down under the caret.
  static const double _problemsHeight = 52;

  Widget _problems(ThemeData theme) {
    return SizedBox(
      height: _problemsHeight,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(12, 4, 12, 0),
        child: _diagnostics.isEmpty
            ? Row(
                children: [
                  Icon(Icons.lightbulb_outline, size: 15, color: Colors.grey.shade500),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      'Nothing to fix here.  Ctrl+Space lists what you can type.',
                      style: theme.textTheme.labelSmall
                          ?.copyWith(color: Colors.grey.shade500),
                    ),
                  ),
                ],
              )
            : SingleChildScrollView(
                child: Container(
                  padding: const EdgeInsets.fromLTRB(10, 6, 6, 6),
                  decoration: BoxDecoration(
                    color: Colors.orange.withValues(alpha: .10),
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: Colors.orange.withValues(alpha: .35)),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      for (final d in _diagnostics)
                        Row(
                          children: [
                            Icon(Icons.help_outline, size: 15, color: Colors.orange.shade400),
                            const SizedBox(width: 6),
                            if (d.line != null)
                              TextButton(
                                style: TextButton.styleFrom(
                                  visualDensity: VisualDensity.compact,
                                  minimumSize: Size.zero,
                                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                                  padding: const EdgeInsets.symmetric(horizontal: 6),
                                ),
                                onPressed: () => _jumpToLine(d.line!),
                                child: Text('Ln ${d.line}',
                                    style: theme.textTheme.labelMedium),
                              ),
                            Expanded(
                              child: Text(d.message, style: theme.textTheme.labelMedium),
                            ),
                            if (d.importLine != null)
                              TextButton(
                                style: TextButton.styleFrom(
                                  visualDensity: VisualDensity.compact,
                                  padding: const EdgeInsets.symmetric(horizontal: 8),
                                ),
                                onPressed: () => _insertImport(d.importLine!),
                                child: const Text('Add import'),
                              ),
                          ],
                        ),
                    ],
                  ),
                ),
              ),
      ),
    );
  }

  void _insertImport(String line) {
    final added = _withImport(_code.text, line);
    if (added == null) return;
    setState(() {
      _code.value = TextEditingValue(
        text: added.text,
        selection: TextSelection.collapsed(offset: added.importEnd),
      );
    });
    _runDiagnostics();
    _toast('Added: $line');
  }

  Widget _outputPanel(ThemeData theme, {required bool collapsed, required double height}) {
    return Container(
      height: height,
      margin: const EdgeInsets.fromLTRB(12, 4, 12, 12),
      decoration: BoxDecoration(
        color: theme.colorScheme.surfaceContainerHighest.withValues(alpha: .5),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: theme.dividerColor.withValues(alpha: .6)),
      ),
      child: Column(
        children: [
          _outputHeader(theme, collapsed: collapsed),
          if (!collapsed && !(_showPreview && _preview != null) && needsStdin(_current?.language ?? ''))
            _stdinField(theme),
          if (!collapsed)
            Expanded(
              child: _showPreview && _preview != null
                  ? Padding(
                      padding: const EdgeInsets.fromLTRB(8, 0, 8, 8),
                      child: ClipRRect(
                        borderRadius: BorderRadius.circular(10),
                        child: HtmlPreview(source: _preview!),
                      ),
                    )
                  : Container(
                      width: double.infinity,
                      padding: const EdgeInsets.fromLTRB(12, 6, 12, 12),
                      child: SingleChildScrollView(
                        child: SelectableText(
                          _output ?? 'Output appears here after Run.',
                          style: TextStyle(
                            fontFamily: kCodeFontFamily,
                            fontSize: 13,
                            color: _lastRun != null && !_lastRun!.ok
                                ? theme.colorScheme.error
                                : theme.colorScheme.onSurface,
                          ),
                        ),
                      ),
                    ),
            ),
        ],
      ),
    );
  }

  Widget _outputHeader(ThemeData theme, {required bool collapsed}) {
    final r = _lastRun;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(
        border: Border(bottom: BorderSide(color: theme.dividerColor.withValues(alpha: .5))),
      ),
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.symmetric(horizontal: 4),
        child: Row(
          children: [
            if (_isHtml && _preview != null)
            SegmentedButton<bool>(
              style: const ButtonStyle(visualDensity: VisualDensity.compact),
              segments: const [
                ButtonSegment(value: false, label: Text('Log'), icon: Icon(Icons.terminal, size: 16)),
                ButtonSegment(value: true, label: Text('Page'), icon: Icon(Icons.visibility, size: 16)),
              ],
              selected: {_showPreview},
              onSelectionChanged: (s) => setState(() => _showPreview = s.first),
              showSelectedIcon: false,
            )
          else
            Icon(Icons.terminal, size: 18, color: theme.colorScheme.primary),
          const SizedBox(width: 8),
          if (r != null) ...[
            _chip(
              r.ok ? 'exit 0' : 'exit ${r.exitCode}',
              r.ok ? Colors.green.shade700 : theme.colorScheme.error,
              r.ok ? Icons.check_circle_outline : Icons.error_outline,
            ),
            const SizedBox(width: 6),
            _chip('${r.durationMs} ms', theme.colorScheme.onSurfaceVariant, Icons.timer_outlined),
            const SizedBox(width: 6),
            _chip(_timeLabel(r.ranAt), theme.colorScheme.onSurfaceVariant, Icons.schedule),
            if (_lastLibs.isNotEmpty) ...[
              const SizedBox(width: 6),
              _chip('libs: ${_lastLibs.join(', ')}',
                  theme.colorScheme.primary, Icons.inventory_2_outlined),
            ],
          ] else
            Text('No run yet', style: theme.textTheme.labelMedium),
          const SizedBox(width: 8),
          if (_outputIsHistory && r != null)
            Text('last result', style: theme.textTheme.labelSmall),
          // The console owns !install, so the entry point sits with it rather
          // than in the toolbar, which has no room left on a phone.
          IconButton(
            tooltip: 'Libraries (!install)',
            visualDensity: VisualDensity.compact,
            icon: const Icon(Icons.inventory_2_outlined, size: 18),
            onPressed: _openLibraries,
          ),
          if (r != null)
            IconButton(
              tooltip: 'Clear output',
              visualDensity: VisualDensity.compact,
              icon: const Icon(Icons.clear_all, size: 18),
              onPressed: () => setState(() {
                _output = null;
                _preview = null;
                _outputIsHistory = false;
              }),
            ),
          IconButton(
            tooltip: collapsed ? 'Open output' : 'Close output',
            visualDensity: VisualDensity.compact,
            icon: Icon(collapsed ? Icons.keyboard_arrow_up : Icons.keyboard_arrow_down, size: 20),
            onPressed: () {
              setState(() => _outputCollapsed = !collapsed);
              _writeLayout();
            },
          ),
          ],
        ),
      ),
    );
  }

  /// What the program reads from the keyboard on the next run. It lives on the
  /// file, so an exercise that asks for a name keeps its test values between
  /// runs instead of making the student retype them.
  Widget _stdinField(ThemeData theme) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 6, 12, 4),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.only(top: 14),
            child: Icon(Icons.keyboard_return,
                size: 16, color: theme.colorScheme.onSurfaceVariant),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: TextField(
              controller: _stdin,
              onChanged: _saveStdin,
              minLines: 1,
              maxLines: 3,
              style: const TextStyle(fontFamily: kCodeFontFamily, fontSize: 13),
              decoration: InputDecoration(
                isDense: true,
                labelText: 'Input (stdin)',
                hintText: 'one value per line: input(), scanf, nextLine()',
                hintStyle:
                    TextStyle(fontSize: 12, color: theme.colorScheme.onSurfaceVariant),
                border: const OutlineInputBorder(),
              ),
            ),
          ),
        ],
      ),
    );
  }

  void _saveStdin(String value) {
    final f = _current;
    if (f == null || f.stdin == value) return;
    _replaceFile(f.copyWith(stdin: value));
    _persist();
  }

  Widget _chip(String label, Color color, IconData icon) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: color.withValues(alpha: .12),
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: color.withValues(alpha: .35)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 13, color: color),
          const SizedBox(width: 4),
          Text(label, style: TextStyle(fontSize: 11, color: color, fontWeight: FontWeight.w600)),
        ],
      ),
    );
  }

  String _timeLabel(DateTime dt) {
    final now = DateTime.now();
    final sameDay = dt.year == now.year && dt.month == now.month && dt.day == now.day;
    String two(int n) => n.toString().padLeft(2, '0');
    final hhmm = '${two(dt.hour)}:${two(dt.minute)}:${two(dt.second)}';
    return sameDay ? hhmm : '${dt.day}/${dt.month} $hhmm';
  }
}

// ---------------------------------------------------------------------- model

class _Node {
  const _Node._(this.kind, this.folder, this.depth, this.file);
  factory _Node.header(String folder, int depth) => _Node._(0, folder, depth, null);
  factory _Node.file(ProjectFile f, int depth) => _Node._(1, f.folder, depth, f);
  factory _Node.empty(String folder, int depth) => _Node._(2, folder, depth, null);

  final int kind;
  final String folder;
  final int depth;
  final ProjectFile? file;

  bool get isHeader => kind == 0;
  bool get isEmptyRow => kind == 2;
}

class _NewFileResult {
  const _NewFileResult(this.path, this.content);
  final String path;
  final String content;
}

class _NewFileDialog extends StatefulWidget {
  const _NewFileDialog({required this.folders, required this.existingPaths});
  final List<String> folders;
  final Set<String> existingPaths;

  @override
  State<_NewFileDialog> createState() => _NewFileDialogState();
}

class _NewFileDialogState extends State<_NewFileDialog> {
  String _lang = 'python';
  String _folder = '';
  late final TextEditingController _name;

  @override
  void initState() {
    super.initState();
    _name = TextEditingController(text: kDefaultName[_lang]);
  }

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  void _langChanged(String l) => setState(() {
        _lang = l;
        _name.text = kDefaultName[l] ?? 'main.txt';
      });

  String get _path {
    var n = normalizePath(_name.text);
    if (n.isEmpty) return '';
    final expected = kExtensions[_lang];
    if (expected != null && !n.contains('.')) n = '$n$expected';
    return _folder.isEmpty ? n : '$_folder/$n';
  }

  bool get _exists => widget.existingPaths.contains(_path);

  @override
  Widget build(BuildContext context) {
    final options = <String>{'', ...widget.folders};
    return AlertDialog(
      title: const Text('New file'),
      content: SizedBox(
        width: 340,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            DropdownButton<String>(
              value: _lang,
              isExpanded: true,
              items: kLanguages.map((l) => DropdownMenuItem(value: l, child: Text(l))).toList(),
              onChanged: (v) {
                if (v != null) _langChanged(v);
              },
            ),
            const SizedBox(height: 8),
            DropdownButton<String>(
              value: options.contains(_folder) ? _folder : '',
              isExpanded: true,
              items: options
                  .map((f) => DropdownMenuItem(value: f, child: Text(f.isEmpty ? 'root' : f)))
                  .toList(),
              onChanged: (v) => setState(() => _folder = v ?? ''),
            ),
            const SizedBox(height: 8),
            TextField(
              controller: _name,
              autofocus: true,
              style: const TextStyle(fontFamily: 'monospace'),
              decoration: InputDecoration(
                labelText: 'File name',
                isDense: true,
                errorText: _path.isEmpty || _exists ? (_exists ? 'already exists' : 'required') : null,
              ),
              onChanged: (_) => setState(() {}),
            ),
            const SizedBox(height: 6),
            Text(_path.isEmpty ? '' : 'will create  $_path',
                style: Theme.of(context).textTheme.labelSmall),
          ],
        ),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
        FilledButton(
          onPressed: _path.isEmpty || _exists
              ? null
              : () => Navigator.pop(context, _NewFileResult(_path, kTemplates[_lang] ?? '')),
          child: const Text('Create'),
        ),
      ],
    );
  }
}

class _NewFolderDialog extends StatefulWidget {
  const _NewFolderDialog();
  @override
  State<_NewFolderDialog> createState() => _NewFolderDialogState();
}

class _NewFolderDialogState extends State<_NewFolderDialog> {
  final _name = TextEditingController();

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final path = normalizePath(_name.text);
    return AlertDialog(
      title: const Text('New folder'),
      content: TextField(
        controller: _name,
        autofocus: true,
        style: const TextStyle(fontFamily: 'monospace'),
        decoration: const InputDecoration(
          labelText: 'Folder path',
          hintText: 'assets or src/utils',
          isDense: true,
        ),
        onChanged: (_) => setState(() {}),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
        FilledButton(
          onPressed: path.isEmpty ? null : () => Navigator.pop(context, path),
          child: const Text('Create'),
        ),
      ],
    );
  }
}

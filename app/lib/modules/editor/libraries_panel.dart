import 'package:flutter/material.dart';
import '../../core/api_client.dart';
import '../../core/present.dart';
import '../../core/code_font.dart';
import '../../core/state.dart';
import 'project.dart';

/// Languages the Libraries panel can install for. html and css render on the
/// device, so they import nothing.
const kInstallLanguages = <String>['python', 'javascript', 'java', 'cpp', 'c'];

/// `120484` -> `120,484`, so a budget reads as a number and not as noise.
String formatChars(num value) {
  final s = value.toInt().toString();
  if (s.length <= 3) return s;
  final out = StringBuffer();
  for (var i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 == 0) out.write(',');
    out.write(s[i]);
  }
  return out.toString();
}

/// A package this account borrowed. It is not software on the phone: it is the
/// source text of the package, kept on the server for this account only, and it
/// dies two hours after the last Run that used it.
class InstalledLib {
  InstalledLib.fromJson(Map<String, dynamic> m)
      : name = (m['name'] ?? '') as String,
        version = (m['version'] ?? '') as String,
        language = (m['language'] ?? '') as String,
        files = (m['files'] as num?)?.toInt() ?? 0,
        cost = (m['cost'] as num?)?.toInt() ?? 0,
        minutesLeft = (m['minutes_left'] as num?)?.toInt() ?? 0,
        importable = ((m['importable'] as List?) ?? const []).map((e) => '$e').toList();

  final String name;
  final String version;
  final String language;
  final int files;

  /// Characters this library costs inside a submission, once packed.
  final int cost;
  final int minutesLeft;

  /// The names `import` / `require` actually accept. A wheel can be called
  /// one thing on PyPI and import as another.
  final List<String> importable;
}

class InstallRequest {
  const InstallRequest(this.name, this.version);
  final String name;
  final String? version;
}

/// `!install tabulate`, `!install tabulate 0.9.0`, `!install tabulate==0.9.0`
/// and a bare `tabulate` all mean the same thing. An error string comes back
/// instead of a request when the line cannot mean an install, so the panel can
/// say what to type rather than calling the server with garbage.
Object parseInstallCommand(String raw) {
  var line = raw.trim();
  if (line.isEmpty) return 'Type the package you want, for example !install tabulate';
  if (line.startsWith('!')) line = line.substring(1).trim();
  if (line.toLowerCase() == 'install') line = '';
  if (line.toLowerCase().startsWith('install ')) line = line.substring(8).trim();
  if (line.isEmpty) return 'After !install, write the package name: !install tabulate';

  final spaced = line.split(RegExp(r'\s+'));
  if (spaced.length > 1) return InstallRequest(spaced[0], spaced[1]);
  final eq = line.indexOf('==');
  if (eq > 0) return InstallRequest(line.substring(0, eq), line.substring(eq + 2));
  // `@` starts a scoped name, so it only separates a version after the first character.
  if (!line.startsWith('@') && line.contains('@')) {
    final at = line.indexOf('@');
    return InstallRequest(line.substring(0, at), line.substring(at + 1));
  }
  return InstallRequest(line, null);
}

/// Source files a Java or C/C++ library can be built from: a library in those
/// languages is your own source text, since the sandbox never accepts a jar or
/// a compiled object.
List<ProjectFile> libraryCandidates(
    List<ProjectFile> files, String language, String? skipPath) {
  final ext = switch (language) {
    'java' => '.java',
    'c' || 'cpp' => '.h',
    _ => null,
  };
  if (ext == null) return const [];
  return files.where((f) => f.path != skipPath && f.name.toLowerCase().endsWith(ext)).toList();
}

Future<void> showLibrariesPanel(
  BuildContext context, {
  required String language,
  List<ProjectFile> files = const [],
  String? currentPath,
}) {
  return showPanelSheet<void>(
    context: context,
    isScrollControlled: true,
    builder: (_) => _LibrariesPanel(language: language, files: files, currentPath: currentPath),
  );
}

class _LibrariesPanel extends StatefulWidget {
  const _LibrariesPanel({
    required this.language,
    required this.files,
    this.currentPath,
  });

  final String language;
  final List<ProjectFile> files;
  final String? currentPath;

  @override
  State<_LibrariesPanel> createState() => _LibrariesPanelState();
}

class _LibrariesPanelState extends State<_LibrariesPanel> {
  final _cmd = TextEditingController();
  late String _lang = kInstallLanguages.contains(widget.language) ? widget.language : 'python';
  List<InstalledLib> _libs = const [];
  Map<String, dynamic> _budget = const {};
  final Set<String> _picked = {};
  bool _busy = true;
  bool _working = false;
  String? _note;
  bool _noteOk = true;

  bool get _isSourceMode => _lang == 'java' || _lang == 'c' || _lang == 'cpp';

  List<ProjectFile> get _candidates =>
      libraryCandidates(widget.files, _lang, widget.currentPath);

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _cmd.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    if ((api.token ?? '').isEmpty) {
      setState(() {
        _busy = false;
        _note = 'Sign in first: a library belongs to your account, not to this phone.';
        _noteOk = false;
      });
      return;
    }
    try {
      final res = await api.get('/api/libs');
      final items = (res['items'] as List?) ?? const [];
      setState(() {
        _libs = items
            .whereType<Map>()
            .map((m) => InstalledLib.fromJson(Map<String, dynamic>.from(m)))
            .toList();
        _budget = Map<String, dynamic>.from((res['budget'] as Map?) ?? const {});
        _busy = false;
      });
    } on ApiException catch (e) {
      setState(() {
        _busy = false;
        _note = e.message;
        _noteOk = false;
      });
    } catch (_) {
      setState(() {
        _busy = false;
        _note = 'Cannot reach the server.';
        _noteOk = false;
      });
    }
  }

  void _fail(String message) => setState(() {
        _working = false;
        _noteOk = false;
        _note = message;
      });

  Future<void> _install() async {
    final parsed = parseInstallCommand(_cmd.text);
    if (parsed is String) return _fail(parsed);
    final req = parsed as InstallRequest;
    final body = <String, dynamic>{'language': _lang, 'name': req.name};
    if (req.version != null) body['version'] = req.version;

    if (_isSourceMode) {
      final chosen = _candidates.where((f) => _picked.contains(f.path)).toList();
      if (chosen.isEmpty) {
        return _fail('A ${_lang == 'java' ? 'Java' : 'C/C++'} library is source you already '
            'have: tick the ${_lang == 'java' ? '.java' : '.h'} file(s) below, then install '
            'them as ${req.name}.');
      }
      body['files'] =
          chosen.map((f) => {'path': f.name, 'content': f.content}).toList();
    }

    setState(() => _working = true);
    try {
      final res = await api.post('/api/libs', body);
      final packages = ((res['packages'] as List?) ?? const []).map((e) => '$e').join(', ');
      setState(() {
        _working = false;
        _noteOk = true;
        _note = '${req.name} is installed${packages.isEmpty ? '' : ' ($packages)'} and costs '
            '${formatChars(res['cost'] ?? 0)} characters of a submission. '
            'Run the file that imports it.';
        _cmd.clear();
        _picked.clear();
      });
      await _load();
    } on ApiException catch (e) {
      _fail(e.message);
    } catch (_) {
      _fail('Cannot reach the server.');
    }
  }

  Future<void> _renew(InstalledLib lib) => _act(
        () => api.post('/api/libs/${Uri.encodeComponent(lib.name)}/renew?language=${lib.language}'),
        '${lib.name} now lasts 2 hours longer.',
      );

  Future<void> _remove(InstalledLib lib) => _act(
        () => api.delete('/api/libs/${Uri.encodeComponent(lib.name)}?language=${lib.language}'),
        '${lib.name} removed. Type !install ${lib.name} to take it back.',
      );

  Future<void> _act(Future<Map<String, dynamic>> Function() call, String okMessage) async {
    setState(() => _working = true);
    try {
      await call();
      setState(() {
        _working = false;
        _noteOk = true;
        _note = okMessage;
      });
      await _load();
    } on ApiException catch (e) {
      _fail(e.message);
    } catch (_) {
      _fail('Cannot reach the server.');
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: SizedBox(
        height: MediaQuery.sizeOf(context).height * .82,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _header(theme),
            _command(theme),
            if (_note != null) _noteBar(theme),
            if (_isSourceMode) _sources(theme),
            const Divider(height: 1),
            Expanded(child: _list(theme)),
            _budgetBar(theme),
          ],
        ),
      ),
    );
  }

  Widget _header(ThemeData theme) => Padding(
        padding: const EdgeInsets.fromLTRB(16, 12, 8, 4),
        child: Row(
          children: [
            Icon(Icons.inventory_2_outlined, color: theme.colorScheme.primary),
            const SizedBox(width: 8),
            Expanded(child: Text('My libraries', style: theme.textTheme.titleMedium)),
            IconButton(
              tooltip: 'Refresh',
              icon: const Icon(Icons.refresh, size: 20),
              onPressed: _busy ? null : _load,
            ),
            IconButton(
              tooltip: 'Close',
              icon: const Icon(Icons.close),
              onPressed: () => Navigator.of(context).pop(),
            ),
          ],
        ),
      );

  Widget _command(ThemeData theme) => Padding(
        padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Wrap(
              spacing: 6,
              runSpacing: 4,
              children: kInstallLanguages
                  .map((l) => ChoiceChip(
                        label: Text(l),
                        selected: _lang == l,
                        onSelected: (_) => setState(() => _lang = l),
                      ))
                  .toList(),
            ),
            const SizedBox(height: 8),
            TextField(
              controller: _cmd,
              enabled: !_working,
              style: const TextStyle(fontFamily: kCodeFontFamily, fontSize: 14),
              textInputAction: TextInputAction.done,
              onSubmitted: (_) => _install(),
              decoration: InputDecoration(
                isDense: true,
                labelText: 'Install for this account',
                hintText: '!install tabulate',
                helperText: switch (_lang) {
                  'python' => 'pure-Python packages, from PyPI',
                  'javascript' => 'CommonJS packages, from npm',
                  _ => 'tick your own source files below, then install them',
                },
                helperStyle: const TextStyle(fontSize: 11),
                border: const OutlineInputBorder(),
                suffixIcon: FilledButton(
                  style: FilledButton.styleFrom(
                    visualDensity: VisualDensity.compact,
                    padding: const EdgeInsets.symmetric(horizontal: 14),
                  ),
                  onPressed: _working ? null : _install,
                  child: _working
                      ? const SizedBox(
                          height: 16,
                          width: 16,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Text('Install'),
                ),
              ),
            ),
          ],
        ),
      );

  Widget _noteBar(ThemeData theme) => Container(
        margin: const EdgeInsets.fromLTRB(16, 0, 16, 8),
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
        decoration: BoxDecoration(
          color: (_noteOk ? Colors.green : theme.colorScheme.error).withValues(alpha: .10),
          borderRadius: BorderRadius.circular(10),
        ),
        child: Text(
          _note!,
          style: TextStyle(
            fontSize: 12.5,
            color: _noteOk ? Colors.green.shade800 : theme.colorScheme.error,
          ),
        ),
      );

  /// A Java or C/C++ "library" is the student's own source files, offered here
  /// so a class written in one project can be reused in the next one.
  Widget _sources(ThemeData theme) {
    final items = _candidates;
    if (items.isEmpty) {
      return Padding(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
        child: Text(
          _lang == 'java'
              ? 'No .java file in this project besides the one you run.'
              : 'No .h file in this project besides the one you run.',
          style: theme.textTheme.labelMedium,
        ),
      );
    }
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('Tick the files that make up this library', style: theme.textTheme.labelMedium),
          const SizedBox(height: 2),
          ConstrainedBox(
            constraints: const BoxConstraints(maxHeight: 150),
            child: ListView(
              shrinkWrap: true,
              children: items
                  .map((f) => CheckboxListTile(
                        dense: true,
                        contentPadding: EdgeInsets.zero,
                        controlAffinity: ListTileControlAffinity.leading,
                        title: Text(f.path,
                            style: const TextStyle(fontFamily: kCodeFontFamily, fontSize: 13)),
                        value: _picked.contains(f.path),
                        onChanged: (on) => setState(() {
                          if (on ?? false) {
                            _picked.add(f.path);
                          } else {
                            _picked.remove(f.path);
                          }
                        }),
                      ))
                  .toList(),
            ),
          ),
        ],
      ),
    );
  }

  Widget _list(ThemeData theme) {
    if (_busy) return const Center(child: CircularProgressIndicator());
    if (_libs.isEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Text(
            'Nothing installed yet.\n\nThe server fetches the package, keeps it for your account '
            'only, and puts it inside your next Run. It disappears 2 hours after the last Run '
            'that used it.',
            textAlign: TextAlign.center,
            style: theme.textTheme.bodySmall,
          ),
        ),
      );
    }
    return ListView.separated(
      padding: const EdgeInsets.symmetric(vertical: 4),
      itemCount: _libs.length,
      separatorBuilder: (_, __) => const Divider(height: 1, indent: 16, endIndent: 16),
      itemBuilder: (_, i) => _row(theme, _libs[i]),
    );
  }

  Widget _row(ThemeData theme, InstalledLib lib) {
    final imports = lib.importable.take(4).join(', ');
    return ListTile(
      dense: true,
      isThreeLine: true,
      title: Text('${lib.name}  ${lib.version}',
          style: const TextStyle(fontFamily: kCodeFontFamily, fontSize: 13.5)),
      subtitle: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            '${lib.language} · ${lib.files} file${lib.files == 1 ? '' : 's'} · '
            '${formatChars(lib.cost)} chars',
            style: theme.textTheme.labelSmall,
          ),
          if (imports.isNotEmpty)
            Text('import $imports', style: theme.textTheme.labelSmall),
          Text('expires in ${lib.minutesLeft} min',
              style: TextStyle(
                fontSize: 11,
                color: lib.minutesLeft <= 15 ? theme.colorScheme.error : null,
              )),
        ],
      ),
      trailing: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          IconButton(
            tooltip: 'Keep it 2 hours longer',
            icon: const Icon(Icons.schedule, size: 18),
            onPressed: _working ? null : () => _renew(lib),
          ),
          IconButton(
            tooltip: 'Remove it',
            icon: const Icon(Icons.delete_outline, size: 18),
            onPressed: _working ? null : () => _remove(lib),
          ),
        ],
      ),
    );
  }

  Widget _budgetBar(ThemeData theme) => SafeArea(
        top: false,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
          decoration: BoxDecoration(
            color: theme.colorScheme.surfaceContainerHighest.withValues(alpha: .5),
            border: Border(top: BorderSide(color: theme.dividerColor.withValues(alpha: .5))),
          ),
          child: Text(
            '$_lang budget: ${formatChars(_budget['used'] ?? 0)} of '
            '${formatChars(_budget['packed_characters'] ?? 0)} characters · '
            '${_budget['packages'] ?? 5} packages per language · '
            '${_budget['idle_minutes'] ?? 120} min after the last Run',
            style: theme.textTheme.labelSmall,
          ),
        ),
      );
}

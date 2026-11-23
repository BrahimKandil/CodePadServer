import 'project.dart';

final _linkTag = RegExp(
  r'''<link\b[^>]*?rel=["']?stylesheet["']?[^>]*?>''',
  caseSensitive: false,
);
final _scriptTag = RegExp(
  r'''<script\b[^>]*?src=["']([^"']+)["'][^>]*?>\s*</script>''',
  caseSensitive: false,
);
final _href = RegExp(r'''href=["']([^"']+)["']''', caseSensitive: false);

bool _isRemote(String ref) =>
    ref.startsWith('http://') ||
    ref.startsWith('https://') ||
    ref.startsWith('//') ||
    ref.startsWith('data:');

ProjectFile? _resolve(String ref, ProjectFile entry, List<ProjectFile> files) {
  final clean = normalizePath(ref.split('#').first.split('?').first);
  if (clean.isEmpty) return null;
  for (final f in files) {
    if (f.path == clean) return f;
  }
  if (entry.folder.isNotEmpty) {
    final prefixed = '${entry.folder}/$clean';
    for (final f in files) {
      if (f.path == prefixed) return f;
    }
  }
  final base = clean.split('/').last;
  for (final f in files) {
    if (f.name == base) return f;
  }
  return null;
}

class AssembledHtml {
  const AssembledHtml({required this.source, required this.inlined, required this.missing});
  final String source;
  final List<String> inlined;
  final List<String> missing;
}

/// Builds a standalone page from an html entry file by inlining the project's
/// local .css and .js files, so the sandboxed preview can use them.
AssembledHtml assembleHtml(ProjectFile entry, List<ProjectFile> files) {
  final inlined = <String>[];
  final missing = <String>[];
  var html = entry.content;

  html = html.replaceAllMapped(_linkTag, (m) {
    final href = _href.firstMatch(m[0]!);
    final ref = href?.group(1) ?? '';
    if (ref.isEmpty || _isRemote(ref)) return m[0]!;
    final css = _resolve(ref, entry, files);
    if (css == null) {
      missing.add(ref);
      return m[0]!;
    }
    inlined.add(css.path);
    return '<style>\n/* inlined from ${css.path} */\n${css.content}\n</style>';
  });

  html = html.replaceAllMapped(_scriptTag, (m) {
    final ref = m.group(1) ?? '';
    if (ref.isEmpty || _isRemote(ref)) return m[0]!;
    final js = _resolve(ref, entry, files);
    if (js == null) {
      missing.add(ref);
      return m[0]!;
    }
    inlined.add(js.path);
    // "</script>" inside the embedded source would close the tag early.
    final safe = js.content.replaceAll('</script', '<\\/script');
    return '<script>\n/* inlined from ${js.path} */\n$safe\n</script>';
  });

  return AssembledHtml(source: html, inlined: inlined, missing: missing);
}

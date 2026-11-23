import 'dart:convert';
import 'package:shared_preferences/shared_preferences.dart';

class RunResult {
  const RunResult({
    required this.output,
    required this.exitCode,
    required this.durationMs,
    required this.ranAt,
    this.preview,
  });

  final String output;
  final int exitCode;
  final int durationMs;
  final DateTime ranAt;

  /// Assembled page for html files (entry + inlined css/js), cached so the
  /// preview survives a tab switch.
  final String? preview;

  bool get ok => exitCode == 0;

  Map<String, dynamic> toMap() => {
        'output': output,
        'exitCode': exitCode,
        'durationMs': durationMs,
        'ranAt': ranAt.toIso8601String(),
        if (preview != null) 'preview': preview,
      };

  factory RunResult.fromMap(Map<String, dynamic> m) => RunResult(
        output: (m['output'] ?? '') as String,
        exitCode: (m['exitCode'] as num?)?.toInt() ?? 1,
        durationMs: (m['durationMs'] as num?)?.toInt() ?? 0,
        ranAt: DateTime.tryParse((m['ranAt'] ?? '') as String) ??
            DateTime.fromMillisecondsSinceEpoch(0),
        preview: m['preview'] as String?,
      );
}

class ProjectFile {
  ProjectFile({
    required this.path,
    required this.language,
    required this.content,
    this.lastRun,
    this.stdin = '',
  });

  final String path;
  final String language;
  final String content;
  final RunResult? lastRun;

  /// Text fed to the program's standard input on the next run. It belongs to
  /// the file, not to the run: an exercise that reads `input()` keeps its test
  /// data the same way it keeps its source.
  final String stdin;

  String get name {
    final i = path.lastIndexOf('/');
    return i < 0 ? path : path.substring(i + 1);
  }

  String get folder {
    final i = path.lastIndexOf('/');
    return i < 0 ? '' : path.substring(0, i);
  }

  ProjectFile copyWith({String? content, RunResult? lastRun, String? stdin}) =>
      ProjectFile(
        path: path,
        language: language,
        content: content ?? this.content,
        lastRun: lastRun ?? this.lastRun,
        stdin: stdin ?? this.stdin,
      );

  Map<String, dynamic> toMap() => {
        'path': path,
        'language': language,
        'content': content,
        if (stdin.isNotEmpty) 'stdin': stdin,
        if (lastRun != null) 'lastRun': lastRun!.toMap(),
      };

  factory ProjectFile.fromMap(Map<String, dynamic> m) => ProjectFile(
        path: (m['path'] ?? m['name'] ?? 'main.txt') as String,
        language: (m['language'] ?? 'python') as String,
        content: (m['content'] ?? '') as String,
        stdin: (m['stdin'] ?? '') as String,
        lastRun: m['lastRun'] is Map
            ? RunResult.fromMap(Map<String, dynamic>.from(m['lastRun'] as Map))
            : null,
      );
}

class ProjectData {
  const ProjectData({required this.files, required this.folders});
  final List<ProjectFile> files;
  final List<String> folders;
}

const kLanguages = <String>[
  'python', 'javascript', 'html', 'css', 'java', 'cpp', 'c'
];

/// Languages whose files the sandbox compiles together as one project. C and
/// C++ share a group so a `.c` file can sit next to the `.h` it includes.
const kBundleGroups = <String, List<String>>{
  'c': ['c', 'cpp'],
  'cpp': ['c', 'cpp'],
};

/// True when a file written in [other] may travel with an entry file written
/// in [language]. The sandbox receives one bundle per run, so a project tree
/// is only as compilable as the files that get picked up here.
bool bundlesWith(String language, String other) {
  if (language == other) return true;
  return kBundleGroups[language]?.contains(other) ?? false;
}

const kExtensions = {
  'python': '.py',
  'javascript': '.js',
  'html': '.html',
  'css': '.css',
  'java': '.java',
  'cpp': '.cpp',
  'c': '.c',
};

const kDefaultName = {
  'python': 'main.py',
  'javascript': 'script.js',
  'html': 'index.html',
  'css': 'style.css',
  'java': 'Main.java',
  'cpp': 'main.cpp',
  'c': 'main.c',
};

const kTemplates = {
  'python': 'print("Hello from CodePad")\nfor i in range(3):\n    print(i)\n',
  'javascript': 'console.log("Hello from CodePad");\n',
  'html': '<!DOCTYPE html>\n<html>\n<head>\n  <title>Demo</title>\n  <link rel="stylesheet" href="style.css">\n</head>\n<body>\n  <h1 class="title">Hello CodePad</h1>\n  <button id="go">Click</button>\n  <script src="app.js"></script>\n</body>\n</html>\n',
  'css': 'body {\n  font-family: sans-serif;\n  background: #0f172a;\n  color: #e2e8f0;\n}\n\n.title { color: #2dd4bf; }\n',
  'java': 'public class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello CodePad");\n    }\n}\n',
  'cpp': '#include <iostream>\nint main() {\n    std::cout << "Hello CodePad" << std::endl;\n    return 0;\n}\n',
  'c': '#include <stdio.h>\nint main(void) {\n    printf("Hello CodePad\\n");\n    return 0;\n}\n',
};

String languageForPath(String path) {
  final base = path.split('/').last;
  final dot = base.lastIndexOf('.');
  final ext = dot < 0 ? '' : base.substring(dot + 1).toLowerCase();
  switch (ext) {
    case 'py':
      return 'python';
    case 'js':
    case 'mjs':
      return 'javascript';
    case 'html':
    case 'htm':
      return 'html';
    case 'css':
      return 'css';
    case 'java':
      return 'java';
    case 'h':
    case 'hh':
    case 'hpp':
    case 'hxx':
    case 'cpp':
    case 'cc':
    case 'cxx':
      return 'cpp';
    case 'c':
      return 'c';
    default:
      return 'python';
  }
}

/// Normalises a user typed path: trims, drops empty segments, keeps one root.
String normalizePath(String raw) {
  final parts = raw
      .trim()
      .replaceAll('\\', '/')
      .split('/')
      .where((s) => s.isNotEmpty && s != '.')
      .toList();
  return parts.join('/');
}

class FileStore {
  static const _key = 'codepad.project.v2';
  static const _legacyKey = 'codepad.files.v1';

  Future<ProjectData> load() async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_key) ?? prefs.getString(_legacyKey);
    if (raw == null) return const ProjectData(files: [], folders: []);
    try {
      final decoded = jsonDecode(raw);
      if (decoded is Map) {
        final files = (decoded['files'] as List? ?? [])
            .whereType<Map>()
            .map((e) => ProjectFile.fromMap(Map<String, dynamic>.from(e)))
            .toList();
        final folders = (decoded['folders'] as List? ?? [])
            .whereType<String>()
            .toList();
        return ProjectData(files: files, folders: folders);
      }
      // v1 payload: flat [{name, language, content}]
      final files = (decoded as List? ?? [])
          .whereType<Map>()
          .map((e) => ProjectFile.fromMap(Map<String, dynamic>.from(e)))
          .toList();
      return ProjectData(files: files, folders: []);
    } catch (_) {
      return const ProjectData(files: [], folders: []);
    }
  }

  Future<void> save(ProjectData data) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_key, jsonEncode({
      'files': data.files.map((f) => f.toMap()).toList(),
      'folders': data.folders,
    }));
  }

  Future<void> clear() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_key);
  }
}

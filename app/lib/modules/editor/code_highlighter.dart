import 'package:flutter/painting.dart';

/// Small hand written tokeniser: one alternation per language, first group
/// that matches decides the colour. Fast enough for the file sizes we edit.
/// Quote characters are written as \x22 / \x27 so the Dart raw strings stay
/// readable.
class CodeHighlighter {
  static const _comment = <String, String>{
    'python': r'(?<cmt>#[^\n]*)',
    'javascript': r'(?<cmt>//[^\n]*|/\*[\s\S]*?(?:\*/|$))',
    'css': r'(?<cmt>/\*[\s\S]*?(?:\*/|$))',
    'html': r'(?<cmt><!--[\s\S]*?(?:-->|$)|<![^>]*>)',
    'java': r'(?<cmt>//[^\n]*|/\*[\s\S]*?(?:\*/|$))',
    'cpp': r'(?<cmt>//[^\n]*|/\*[\s\S]*?(?:\*/|$))',
    'c': r'(?<cmt>//[^\n]*|/\*[\s\S]*?(?:\*/|$))',
  };

  static const _string = <String, String>{
    'python':
        r'(?<str>[rbfuRBFU]{0,2}(?:[\x27\x22]{3}[\s\S]*?(?:[\x27\x22]{3}|$)|[\x22](?:\\.|[^\\\x22\n])*[\x22]|[\x27](?:\\.|[^\\\x27\n])*[\x27]))',
    'javascript':
        r'(?<str>[\x22](?:\\.|[^\\\x22\n])*[\x22]|[\x27](?:\\.|[^\\\x27\n])*[\x27]|`(?:\\.|[^`\\])*`?)',
    'css':
        r'(?<str>[\x22](?:\\.|[^\\\x22\n])*[\x22]|[\x27](?:\\.|[^\\\x27\n])*[\x27])',
    'html': r'(?<str>[\x22][^\x22]*[\x22]|[\x27][^\x27]*[\x27])',
    'java': r'(?<str>[\x22](?:\\.|[^\\\x22\n])*[\x22]|[\x27](?:\\.|[^\\\x27\n])*[\x27])',
    'cpp': r'(?<str>[\x22](?:\\.|[^\\\x22\n])*[\x22]|[\x27](?:\\.|[^\\\x27\n])*[\x27])',
    'c': r'(?<str>[\x22](?:\\.|[^\\\x22\n])*[\x22]|[\x27](?:\\.|[^\\\x27\n])*[\x27])',
  };

  static const _tail = <String, String>{
    'python':
        r'|(?<num>\b(?:\d[\d_]*\.?[\d_]*(?:[eE][+-]?\d+)?|0[xXbBoO][0-9a-fA-F_]+)\b)'
        r'|(?<deco>@[\w.]+)'
        r'|(?<kw>\b(?:def|class|return|if|elif|else|for|while|in|not|and|or|import|from|as|with|try|except|finally|raise|lambda|yield|global|nonlocal|assert|pass|break|continue|del|is|None|True|False|async|await|match|case)\b)'
        r'|(?<bi>\b(?:print|len|range|int|str|float|list|dict|set|tuple|bool|open|input|sum|min|max|abs|round|enumerate|zip|map|filter|sorted|reversed|isinstance|type|super|self|Exception|ValueError|TypeError|KeyError|IndexError)\b)'
        r'|(?<fn>\b[A-Za-z_]\w*(?=\s*\())'
        r'|(?<cls>\b[A-Z]\w*\b)',
    'javascript':
        r'|(?<num>\b\d[\d_]*\.?\d*(?:[eE][+-]?\d+)?\b)'
        r'|(?<kw>\b(?:const|let|var|function|class|extends|new|return|if|else|for|while|do|switch|case|break|continue|of|in|typeof|instanceof|try|catch|finally|throw|async|await|yield|import|export|from|as|default|this|null|undefined|true|false)\b)'
        r'|(?<bi>\b(?:console|document|window|Math|JSON|Object|Array|String|Number|Boolean|Promise|Date|fetch|setTimeout|setInterval)\b)'
        r'|(?<fn>\b[A-Za-z_$][\w$]*(?=\s*\())'
        r'|(?<cls>\b[A-Z][\w$]*\b)',
    'css':
        r'|(?<hex>#[0-9a-fA-F]{3,8}\b)'
        r'|(?<at>@[a-zA-Z-]+)'
        r'|(?<prop>[a-zA-Z-]+(?=\s*:))'
        r'|(?<num>[-+]?\b\d*\.?\d+(?:px|em|rem|%|vh|vw|s|ms|deg)?\b)'
        r'|(?<var>[-\w]+(?=\())'
        r'|(?<sel>[.#][\w-]+)',
    'html':
        r'|(?<tag></?[a-zA-Z][\w-]*)'
        r'|(?<attr>[a-zA-Z-]+(?=\s*=))'
        r'|(?<ent>&[\w#]+;)',
    'java':
        r'|(?<num>\b\d[\d_]*\.?[dDfF]?\b)'
        r'|(?<kw>\b(?:public|private|protected|class|interface|extends|implements|static|final|void|return|if|else|for|while|do|switch|case|break|continue|new|try|catch|finally|throw|throws|import|package|this|super|null|true|false|int|long|double|float|boolean|char|byte|String|var)\b)'
        r'|(?<fn>\b[A-Za-z_]\w*(?=\s*\())'
        r'|(?<cls>\b[A-Z]\w*\b)',
    'cpp':
        r'|(?<pre>#\s*\w+)'
        r'|(?<num>\b\d[\d_]*\.?\d*(?:[eE][+-]?\d+)?[fFuUlL]*\b)'
        r'|(?<kw>\b(?:auto|int|long|short|char|float|double|bool|void|const|static|constexpr|class|struct|enum|public|private|protected|virtual|override|template|typename|namespace|using|new|delete|return|if|else|for|while|do|switch|case|break|continue|try|catch|throw|nullptr|true|false|std|size_t)\b)'
        r'|(?<fn>\b[A-Za-z_]\w*(?=\s*\())'
        r'|(?<cls>\b[A-Z]\w*\b)',
    'c':
        r'|(?<pre>#\s*\w+)'
        r'|(?<num>\b\d[\d_]*\.?\d*(?:[eE][+-]?\d+)?[fFuUlL]*\b)'
        r'|(?<kw>\b(?:auto|int|long|short|char|float|double|void|const|static|extern|register|volatile|signed|unsigned|struct|union|enum|typedef|sizeof|return|if|else|for|while|do|switch|case|break|continue|goto|default|NULL|true|false|size_t)\b)'
        r'|(?<fn>\b[A-Za-z_]\w*(?=\s*\())'
        r'|(?<cls>\b[A-Z]\w*\b)',
  };

  static final Map<String, RegExp> _patterns = {
    for (final lang in _comment.keys)
      lang: RegExp('${_comment[lang]}|${_string[lang]}${_tail[lang]}'),
  };

  static final Map<String, List<String>> _groupOrder = {
    for (final lang in _comment.keys)
      lang: [
        'cmt',
        'str',
        ..._tail[lang]!.split('?<').skip(1).map((s) => s.substring(0, s.indexOf('>'))),
      ],
  };

  static TextSpan span({
    required String source,
    required String language,
    required TextStyle base,
    required Map<String, TextStyle> colors,
  }) {
    final pattern = _patterns[language];
    if (pattern == null || source.isEmpty) {
      return TextSpan(text: source, style: base);
    }
    final order = _groupOrder[language]!;
    final children = <InlineSpan>[];
    var cursor = 0;
    for (final m in pattern.allMatches(source)) {
      if (m.start > cursor) {
        children.add(TextSpan(text: source.substring(cursor, m.start)));
      }
      String? kind;
      for (final name in order) {
        if (m.namedGroup(name) != null) {
          kind = name;
          break;
        }
      }
      children.add(TextSpan(text: m[0], style: kind == null ? null : colors[kind]));
      cursor = m.end;
    }
    if (cursor < source.length) {
      children.add(TextSpan(text: source.substring(cursor)));
    }
    return TextSpan(style: base, children: children);
  }
}

/// GitHub-dark leaning palette used by the editor and read-only panes.
const kCodePalette = <String, int>{
  'cmt': 0xFF8B949E,
  'str': 0xFFA5D6FF,
  'num': 0xFF79C8FF,
  'kw': 0xFFFF7B72,
  'bi': 0xFF7EE787,
  'fn': 0xFFD2A8FF,
  'cls': 0xFFF2CC8F,
  'deco': 0xFFE3B8FA,
  'pre': 0xFFFF7B72,
  'tag': 0xFF7EE787,
  'attr': 0xFF79C8FF,
  'ent': 0xFFA5D6FF,
  'hex': 0xFF79C8FF,
  'at': 0xFFD2A8FF,
  'prop': 0xFFFF7B72,
  'var': 0xFFFFA657,
  'sel': 0xFFF2CC8F,
};

/// Reused by the editor on every keystroke: the same face always yields the
/// same seventeen styles, so they are built once per text style.
///
/// Colour only, and only *on top of* the layer's own text style. A token style
/// that drops the family, the letter spacing or the size resolves a different
/// font than the transparent input above it, and the caret then stops sitting
/// on the coloured glyph - which is exactly what a per-character drift looks
/// like when measured.
final _styleCache = <TextStyle, Map<String, TextStyle>>{};

Map<String, TextStyle> codeStyles(TextStyle base) {
  final hit = _styleCache[base];
  if (hit != null) return hit;
  final out = kCodePalette.map((k, v) => MapEntry(k, base.copyWith(color: Color(v))));
  if (_styleCache.length > 8) _styleCache.clear();
  _styleCache[base] = out;
  return out;
}

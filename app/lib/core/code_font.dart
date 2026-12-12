/// The one monospace face the app ships. `pubspec.yaml` bundles it as
/// 'CodePad Mono' because a caret only lands where a glyph is painted when both
/// layers measure the same font, and a platform default would differ per device.
/// Lives here because the Editor paints code and the Admin monitor reads it, and
/// two modules must not import each other.
const String kCodeFontFamily = 'CodePad Mono';

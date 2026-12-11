// 把 material/backdrop 里的 12 张图加工成 App 用的背景资源，并生成深色模式版本。
//
// 用法（在 flutter 目录下）：
//   dart run tool/make_backdrops.dart
//
// 产物：
//   assets/images/backdrop/backdrop_XX.jpg       浅色模式用（长边压到 1600）
//   assets/images/backdrop/backdrop_XX_dark.jpg  深色模式用（同一张图的「夜色版」）
//   lib/theme/backdrop_data.dart                 每张图的亮度与主色（文字黑白翻转、背景取色用）
//
// 深色版不是简单压暗：先降饱和、再按曲线压到约四成亮度，
// 最后叠一层冷蓝偏移并把黑位抬到深海军蓝，夜里看是「同一张图的夜景」而不是灰片。
import 'dart:io';
import 'dart:math' as math;

import 'package:image/image.dart' as img;

const _sourceDir = r'C:\webflu\Citro-NEXT\material\backdrop';
const _outDir = 'assets/images/backdrop';
const _dataFile = 'lib/theme/backdrop_data.dart';
const _longEdge = 1600;
const _quality = 84;

double _lum(int r, int g, int b) {
  double ch(int v) {
    final x = v / 255;
    return x <= .03928 ? x / 12.92 : math.pow((x + .055) / 1.055, 2.4).toDouble();
  }

  return .2126 * ch(r) + .7152 * ch(g) + .0722 * ch(b);
}

int _clamp(double v) => v.round().clamp(0, 255);

img.Image _nightGrade(img.Image src) {
  final out = img.Image.from(src);
  for (var y = 0; y < out.height; y++) {
    for (var x = 0; x < out.width; x++) {
      final p = out.getPixel(x, y);
      final r = p.r.toDouble();
      final g = p.g.toDouble();
      final b = p.b.toDouble();
      // 1) 降饱和：往灰度靠 28%，保留一点原图的色彩性格。
      final gray = .2126 * r + .7152 * g + .0722 * b;
      var nr = gray + (r - gray) * .72;
      var ng = gray + (g - gray) * .72;
      var nb = gray + (b - gray) * .72;
      // 2) 压亮度：幂曲线 + 整体 0.34，高光留一点呼吸。
      nr = math.pow(nr / 255, 1.3).toDouble() * 255 * .34;
      ng = math.pow(ng / 255, 1.3).toDouble() * 255 * .34;
      nb = math.pow(nb / 255, 1.3).toDouble() * 255 * .34;
      // 3) 冷蓝偏移 + 抬黑位到深海军蓝。
      nr = nr * .86 + 3;
      ng = ng * .94 + 5;
      nb = nb * 1.12 + 12;      out.setPixelRgb(x, y, _clamp(nr), _clamp(ng), _clamp(nb));
    }
  }
  return out;
}

double _avgLuma(img.Image image) {
  final stepX = (image.width / 96).ceil().clamp(1, 64);
  final stepY = (image.height / 96).ceil().clamp(1, 64);
  var sum = 0.0;
  var n = 0;
  for (var y = 0; y < image.height; y += stepY) {
    for (var x = 0; x < image.width; x += stepX) {
      final p = image.getPixel(x, y);
      sum += _lum(p.r.toInt(), p.g.toInt(), p.b.toInt());
      n++;
    }
  }
  return n == 0 ? .5 : sum / n;
}

/// 与 lib/theme/ambient_palette.dart 的 extractAccentColor 同一套算法：
/// 取彩度最高的那 15% 像素做加权平均，跳过近黑 / 近白 / 几乎无彩度的像素。
///
/// 不用「整图平均」或「按彩度加权平均」：这批图是极浅的粉彩，底色占满整屏、
/// 彩度只有十几，整图平均出来永远是一片米白，强调色换哪张图都长一个样。
int _accent(img.Image image) {
  final stepX = (image.width / 96).ceil().clamp(1, 64);
  final stepY = (image.height / 96).ceil().clamp(1, 64);
  final samples = <(int, int, int, int)>[];
  for (var y = 0; y < image.height; y += stepY) {
    for (var x = 0; x < image.width; x += stepX) {
      final p = image.getPixel(x, y);
      final pr = p.r.toInt(), pg = p.g.toInt(), pb = p.b.toInt();
      final max = pr > pg ? (pr > pb ? pr : pb) : (pg > pb ? pg : pb);
      final min = pr < pg ? (pr < pb ? pr : pb) : (pg < pb ? pg : pb);
      final chroma = max - min;
      if (chroma < 8 || max < 40 || min > 244) continue;
      samples.add((chroma, pr, pg, pb));
    }
  }
  if (samples.isEmpty) return 0xFF808080;
  final sorted = samples.map((s) => s.$1).toList()..sort();
  final threshold =
      sorted[(sorted.length * .85).floor().clamp(0, sorted.length - 1)];
  var r = 0.0, g = 0.0, b = 0.0, n = 0.0;
  for (final (chroma, pr, pg, pb) in samples) {
    if (chroma < threshold) continue;
    final w = chroma.toDouble();
    r += pr * w;
    g += pg * w;
    b += pb * w;
    n += w;
  }
  if (n == 0) return 0xFF808080;
  final ar = (r / n).round().clamp(0, 255);
  final ag = (g / n).round().clamp(0, 255);
  final ab = (b / n).round().clamp(0, 255);
  return 0xFF000000 | (ar << 16) | (ag << 8) | ab;
}

void main() {
  final sources = Directory(_sourceDir)
      .listSync()
      .whereType<File>()
      .where((f) => f.path.toLowerCase().endsWith('.jpg'))
      .toList()
    ..sort((a, b) => a.path.compareTo(b.path));
  if (sources.length != 12) {
    stderr.writeln('需要 12 张图，实际 ${sources.length} 张');
    exit(1);
  }

  Directory(_outDir).createSync(recursive: true);
  final rows = <String>[];
  for (var i = 0; i < sources.length; i++) {
    final raw = sources[i].readAsBytesSync();
    final decoded = img.decodeImage(raw);
    if (decoded == null) {
      stderr.writeln('无法解码 ${sources[i].path}');
      exit(1);
    }
    final oriented = img.bakeOrientation(decoded);
    final longest = oriented.width > oriented.height
        ? oriented.width
        : oriented.height;
    final resized = longest > _longEdge
        ? img.copyResize(
            oriented,
            width: oriented.width >= oriented.height
                ? _longEdge
                : (oriented.width * _longEdge / longest).round(),
            height: oriented.width >= oriented.height
                ? (oriented.height * _longEdge / longest).round()
                : _longEdge,
            interpolation: img.Interpolation.linear,
          )
        : oriented;

    final name = 'backdrop_${(i + 1).toString().padLeft(2, '0')}';
    File('$_outDir/$name.jpg')
        .writeAsBytesSync(img.encodeJpg(resized, quality: _quality));
    final dark = _nightGrade(resized);
    File('$_outDir/${name}_dark.jpg')
        .writeAsBytesSync(img.encodeJpg(dark, quality: _quality));

    final luma = _avgLuma(resized);
    final darkLuma = _avgLuma(dark);
    final accent = _accent(resized);
    rows.add(
      '  (light: \'$name.jpg\', dark: \'${name}_dark.jpg\', '
      'luma: ${luma.toStringAsFixed(3)}, darkLuma: ${darkLuma.toStringAsFixed(3)}, '
      'accent: 0x${accent.toRadixString(16).toUpperCase().padLeft(8, '0')}),',
    );
    stdout.writeln('$name  luma=$luma  darkLuma=$darkLuma  accent=0x'
        '${accent.toRadixString(16).toUpperCase()}');
  }

  File(_dataFile).writeAsStringSync('''
// 由 tool/make_backdrops.dart 生成，勿手改。
//
// 12 张背景图的资源名与统计值：
//   luma / darkLuma —— 整图平均亮度（0..1），决定压在背景上的文字走黑还是白；
//   accent          —— 整图主色（按彩度加权），交给 AmbientPalette 派生主题强调色。
typedef CitroBackdropInfo = ({
  String light,
  String dark,
  double luma,
  double darkLuma,
  int accent,
});

const List<CitroBackdropInfo> kCitroBackdrops = [
${rows.join('\n')}
];
''');
  stdout.writeln('已写入 $_dataFile');
}

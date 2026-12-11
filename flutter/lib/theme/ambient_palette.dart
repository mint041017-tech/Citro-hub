import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import 'tokens.dart';

/// 全局主题色随首页背景图取色。
///
/// 背景图解码时提取一个主色（[seed]），由它派生整套 [CitroColors]：
/// **只有强调色一族**（accent / accent2 / accentLt / accentInk / onAccent /
/// hl / hlInk / tintBlue）换到主色的色相，并抬成 iOS 式的饱和强调色；
/// 页面底、材质底、内嵌中性色、语义色与文字色一律保持主题固定令牌。
///
/// 浅色 / 深色各派生一份；还没取到主色时退回默认青瓷令牌。
class AmbientPalette {
  AmbientPalette._();

  static CitroColors? _light;
  static CitroColors? _dark;

  /// 当前主色（ARGB 整数）；同一张图重复解码时据此跳过重算。
  static int? _seed;

  /// 每次主色变化 +1，供外层（main）决定是否重建主题。
  static final ValueNotifier<int> revision = ValueNotifier(0);

  static CitroColors get light => _light ?? CitroColors.light;
  static CitroColors get dark => _dark ?? CitroColors.darkColors;

  /// 用背景图主色派生主题；[seed] 为 null 回到默认令牌。
  static void apply(Color? seed) {
    if (seed == null) {
      if (_seed == null) return;
      _seed = null;
      _light = null;
      _dark = null;
      revision.value++;
      return;
    }
    if (seed.toARGB32() == _seed) return;
    _seed = seed.toARGB32();
    final hsl = HSLColor.fromColor(seed);
    // 几乎无彩色的图（灰雾 / 黑夜 / 纯白）派生出来只会发脏，直接用默认。
    if (hsl.saturation < 0.08) {
      _light = null;
      _dark = null;
    } else {
      _light = _derive(CitroColors.light, hsl);
      _dark = _derive(CitroColors.darkColors, hsl);
    }
    revision.value++;
  }

  static double _c(num v, num lo, num hi) => v.clamp(lo, hi).toDouble();

  /// WCAG 对比度。
  static double _contrast(Color a, Color b) {
    final la = a.computeLuminance() + .05;
    final lb = b.computeLuminance() + .05;
    return la > lb ? la / lb : lb / la;
  }

  static CitroColors _derive(CitroColors base, HSLColor seed) {
    final dark = base.dark;
    // 黄 / 黄绿（约 45°–110°）压暗后会变成橄榄 / 军绿，很脏。
    // 这段色相整体往琥珀方向挪 18°：米色、奶黄、暖灰的背景图会得到
    // 一组焦糖 / 琥珀色，而不是一片土黄。
    final yellowish0 = seed.hue >= 45 && seed.hue <= 110;
    final hue = yellowish0 ? (seed.hue - 18) % 360 : seed.hue;
    // iOS 式强调色要「亮而饱和」：饱和度抬到 0.45–0.80，
    // 明度固定在可放白字的区间，换任何背景都是同一档存在感。
    // 黄 / 黄绿（约 45°–100°）在高饱和下会发「荧光」，收到 0.62 以内。
    // 低饱和的图（米色、灰调插画）也要给出有存在感的色块：饱和度下限 0.50。
    final yellowish = yellowish0 || (hue >= 35 && hue <= 100);
    final sat = _c(seed.saturation * 1.4, 0.50, yellowish ? 0.70 : 0.82);

    Color hsl(double s, double l, [double a = 1]) =>
        HSLColor.fromAHSL(a, hue, _c(s, 0, 1), _c(l, 0, 1)).toColor();

    // 浅色：主按钮文字必须达到普通文本 AA（4.5:1）。先选对比更高的
    // 深字或白字，再按需要压暗强调色；黄色系因此不会只剩一块亮色。
    // 深色：强调色放在近黑底上，保持亮色即可。
    final darkInk = const Color(0xFF050607);
    var lightL = .50;
    while (!dark && lightL > .28) {
      final candidate = hsl(sat, lightL);
      final best = math.max(
        _contrast(candidate, const Color(0xFFFFFFFF)),
        _contrast(candidate, darkInk),
      );
      if (best >= 4.5) break;
      lightL -= .02;
    }
    final accent = dark ? hsl(sat * .85, .64) : hsl(sat, .68);
    final accent2 = dark ? hsl(sat * .80, .60) : hsl(sat, lightL);
    final accentLt = dark ? hsl(sat * .45, .19) : hsl(sat * .70, .92);
    final accentInk = dark ? hsl(sat * .60, .82) : hsl(sat * .90, .20);
    final onAccent = dark
        ? darkInk
        : (_contrast(accent2, const Color(0xFFFFFFFF)) >=
                  _contrast(accent2, darkInk)
              ? const Color(0xFFFFFFFF)
              : darkInk);

    // 只让「强调色一族」跟着背景走：页面底、材质底、内嵌中性色一律保持
    // 主题固定令牌，否则换一张背景图整页底色、卡片底色都会跟着漂。
    return base.copyWith(
      accent: accent,
      accent2: accent2,
      accentLt: accentLt,
      accentInk: accentInk,
      onAccent: onAccent,
      hl: accent.withAlpha(dark ? 0x40 : 0x40),
      hlInk: accent.withAlpha(dark ? 0x66 : 0xCC),
      tintBlue: accent.withAlpha(dark ? 0x29 : 0x24),
    );
  }
}

/// 从解码后的背景图里提取主色。
///
/// 不是「整图平均」，也不是「按彩度加权平均」——这批背景图是极浅的粉彩，
/// 底色占满整屏、彩度只有十几，整图平均出来永远是一片米白，强调色换哪张图
/// 都长一个样。这里取**彩度最高的那 15% 像素**做平均：底色米白、点缀灰蓝
/// 圆点的图，主色就是圆点的蓝，而不是底色的白。
///
/// 近黑 / 近白 / 几乎无彩度的像素不参与；没有任何像素入选时返回 null。
/// 网格采样（最长边约 96 步），大图也不逐像素扫。
Color? extractAccentColor(
  int width,
  int height,
  (int, int, int) Function(int x, int y) pixelAt,
) {
  if (width <= 0 || height <= 0) return null;
  final stepX = (width / 96).ceil().clamp(1, 64);
  final stepY = (height / 96).ceil().clamp(1, 64);
  final samples = <(int, int, int, int)>[];
  for (var y = 0; y < height; y += stepY) {
    for (var x = 0; x < width; x += stepX) {
      final (pr, pg, pb) = pixelAt(x, y);
      final max = pr > pg ? (pr > pb ? pr : pb) : (pg > pb ? pg : pb);
      final min = pr < pg ? (pr < pb ? pr : pb) : (pg < pb ? pg : pb);
      final chroma = max - min;
      // 彩度太低（灰）或明度极端（黑 / 白）的像素不参与。
      if (chroma < 8 || max < 40 || min > 244) continue;
      samples.add((chroma, pr, pg, pb));
    }
  }
  if (samples.isEmpty) return null;
  final sorted = samples.map((s) => s.$1).toList()..sort();
  // 彩度最高的 15%：底色面积再大也压不过它。
  final threshold = sorted[(sorted.length * .85).floor().clamp(0, sorted.length - 1)];
  var r = 0.0, g = 0.0, b = 0.0, n = 0.0;
  for (final (chroma, pr, pg, pb) in samples) {
    if (chroma < threshold) continue;
    final w = chroma.toDouble();
    r += pr * w;
    g += pg * w;
    b += pb * w;
    n += w;
  }
  if (n == 0) return null;
  return Color.fromRGBO(r ~/ n, g ~/ n, b ~/ n, 1);
}

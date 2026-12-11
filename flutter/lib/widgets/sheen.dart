/// 表面上的「一点玻璃」：一层从左上斜下来的薄亮 + 一道上亮下隐的亮边。
///
/// 卡片 / 面板本体仍是实心表面（文字对比度不变），这里只给它附着玻璃的质感：
/// 纯白页面上只是让顶部比底部亮一点点，背景图上才看得出通透。
///
/// 只画在表面范围内，不吃点击、不进语义树。
library;

import 'package:material_ui/material_ui.dart';

import '../theme/app_theme.dart';

class CitroSurfaceSheen extends StatelessWidget {
  const CitroSurfaceSheen({super.key, required this.radius});

  final BorderRadius radius;

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final light = c.dark ? const Color(0x12FFFFFF) : const Color(0x26FFFFFF);
    final rim = c.dark ? const Color(0x38FFFFFF) : const Color(0x99FFFFFF);
    return CustomPaint(
      painter: _SheenPainter(radius: radius, light: light, rim: rim),
    );
  }
}

class _SheenPainter extends CustomPainter {
  const _SheenPainter({
    required this.radius,
    required this.light,
    required this.rim,
  });

  final BorderRadius radius;
  final Color light;
  final Color rim;

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) return;
    final rect = Offset.zero & size;
    final rrect = radius.toRRect(rect);
    // 斜向薄亮：左上角最亮，往右下很快收干净。
    // 直接画进圆角矩形，不做 save + 抗锯齿裁剪 —— 每张卡每帧少一次 AA clip，
    // Android 上几十张卡一起滚时差别很明显。
    canvas.drawRRect(
      rrect,
      Paint()
        ..shader = LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [light, light.withValues(alpha: 0)],
        ).createShader(rect),
    );
    // 亮边：上缘最亮，往下渐隐 —— 玻璃「被光照到上沿」的读法。
    final inner = rrect.deflate(.5);
    if (inner.width <= 0 || inner.height <= 0) return;
    canvas.drawRRect(
      inner,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1
        ..shader = LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [rim, rim.withValues(alpha: 0)],
        ).createShader(rect),
    );
  }

  @override
  bool shouldRepaint(covariant _SheenPainter old) =>
      old.radius != radius || old.light != light || old.rim != rim;
}

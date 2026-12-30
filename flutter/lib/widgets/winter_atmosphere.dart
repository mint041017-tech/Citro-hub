import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter/scheduler.dart' show SchedulerPhase;
import 'package:material_ui/material_ui.dart';

import '../services/platform.dart' as platform;
import '../services/winter_shake_service.dart';
import '../theme/motion.dart';

/// 冬日氛围只在四个 Tab 主页面开启，二级页面关闭飘雪与雪冠（同时暂停传感器与动画省资源）。
class WinterAtmosphereGate {
  WinterAtmosphereGate._();

  static const mainTabRoutes = <String>{'/home', '/plan', '/games', '/trash'};
  static final ValueNotifier<bool> onMainTabs = ValueNotifier<bool>(true);
  static bool _routeIsMainTab = true;
  static bool _shellActive = true;
  static bool _bound = false;

  static void _sync() {
    final next = _shellActive && _routeIsMainTab;
    if (onMainTabs.value == next) return;
    if (WidgetsBinding.instance.schedulerPhase ==
        SchedulerPhase.persistentCallbacks) {
      scheduleMicrotask(() {
        final now = _shellActive && _routeIsMainTab;
        if (onMainTabs.value != now) onMainTabs.value = now;
      });
    } else {
      onMainTabs.value = next;
    }
  }

  static void setShellActive(bool active) {
    _shellActive = active;
    _sync();
  }

  static void updateForRoute(String? name) {
    if (name == null) return;
    final raw = name.split('?').first.trim();
    if (raw.isEmpty) return;
    final path = raw.startsWith('/') ? raw : '/$raw';
    _routeIsMainTab = mainTabRoutes.contains(path);
    _sync();
  }

  static void initFromListenable(ValueListenable<String?> pageName) {
    updateForRoute(pageName.value);
    if (_bound) return;
    _bound = true;
    pageName.addListener(() => updateForRoute(pageName.value));
  }
}

/// 雪冠默认厚度上限（像素，未乘随机起伏与生长系数）。
/// 薄薄一层即可读作积雪，积满也不会盖住卡片上沿的文字与图标。
const double kWinterSnowCapThickness = 6;

/// 把一块圆角表面包上贴合圆角、可累积也可抖落的雪冠。
Widget withWinterSnowCap(
  Widget child, {
  required double radius,
  double thickness = kWinterSnowCapThickness,
  int seed = 0,
}) {
  final p = thickness + 8;
  final overhang = thickness + 6;
  final height = overhang + radius + thickness + 16;
  return Stack(
    fit: StackFit.passthrough,
    clipBehavior: Clip.none,
    children: [
      child,
      ValueListenableBuilder<bool>(
        valueListenable: WinterAtmosphereGate.onMainTabs,
        builder: (context, on, _) {
          if (!on) return const SizedBox.shrink();
          return Positioned(
            left: -p,
            right: -p,
            top: -overhang,
            height: height,
            child: WinterSnowCap(
              radius: radius,
              thickness: thickness,
              seed: seed,
              overhang: overhang,
              sidePad: p,
            ),
          );
        },
      ),
    ],
  );
}

class WinterSnowCap extends StatefulWidget {
  final double radius;
  final double thickness;
  final int seed;
  final double overhang;
  final double sidePad;
  final Duration duration;
  final bool forceAnimation;

  const WinterSnowCap({
    super.key,
    required this.radius,
    required this.thickness,
    this.seed = 0,
    this.overhang = 18,
    this.sidePad = 18,
    this.duration = const Duration(seconds: 22),
    this.forceAnimation = false,
  });

  @override
  State<WinterSnowCap> createState() => WinterSnowCapState();
}

class WinterSnowCapState extends State<WinterSnowCap>
    with TickerProviderStateMixin {
  static const double initialGrowth = 0.12;

  late final AnimationController _grow;
  late final AnimationController _shed;
  late final Listenable _repaint;

  bool _reduced = false;
  bool _started = false;
  bool _shedding = false;
  double _fromGrowth = 1;
  int _lastShakeSeen = 0;

  double _growLevel() => initialGrowth + (1 - initialGrowth) * _grow.value;

  /// 当前雪冠视觉厚度系数（0..1）：测试可读，painter 每帧调用。
  double get growth {
    if (_reduced) return 1.0;
    if (platform.isTest && !widget.forceAnimation) return 0.72;
    if (_shedding) {
      final u = _shed.value;
      final drop = Curves.easeIn.transform((u / 0.4).clamp(0.0, 1.0));
      return _fromGrowth + (initialGrowth * 0.35 - _fromGrowth) * drop;
    }
    return _growLevel();
  }

  double get _jiggle {
    if (_reduced || !_shedding) return 0;
    final u = _shed.value;
    if (u > 0.6) return 0;
    final decay = (1 - u / 0.6).clamp(0.0, 1.0);
    return math.sin(u * math.pi * 18) * decay * 4.5;
  }

  double get _clumpProgress => _shedding && !_reduced ? _shed.value : -1;

  @override
  void initState() {
    super.initState();
    _grow = AnimationController(vsync: this, duration: widget.duration);
    _shed = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 880),
    );
    _repaint = Listenable.merge([_grow, _shed]);
    _shed.addStatusListener(_onShedStatus);
    WinterShakeService.instance.shakes.addListener(_onGlobalShake);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _reduced = CitroMotion.reduced(context);
    if (!_started) {
      _started = true;
      _lastShakeSeen = WinterShakeService.instance.shakes.value;
      if (_reduced || (platform.isTest && !widget.forceAnimation)) {
        _grow.value = 1;
      } else {
        _grow.forward(from: 0);
      }
    }
  }

  void _onGlobalShake() {
    if (!mounted) return;
    final n = WinterShakeService.instance.shakes.value;
    if (n == _lastShakeSeen) return;
    _lastShakeSeen = n;
    shakeOff();
  }

  /// 抖落当前积雪并立即开始重新累积。
  void shakeOff() {
    if (!mounted) return;
    _fromGrowth = _currentRawGrowth();
    _shedding = true;
    _grow.stop();
    if (platform.isTest && !widget.forceAnimation) {
      // 非交互快照测试不破坏固定画面
      _shedding = false;
      return;
    }
    _shed.forward(from: 0);
  }

  double _currentRawGrowth() {
    if (_reduced) return 1;
    if (_shedding) {
      final u = _shed.value;
      final drop = Curves.easeIn.transform((u / 0.4).clamp(0.0, 1.0));
      return _fromGrowth + (initialGrowth * 0.35 - _fromGrowth) * drop;
    }
    return _reduced ? 1 : _growLevel();
  }

  void _onShedStatus(AnimationStatus status) {
    if (status == AnimationStatus.completed && mounted) {
      _shedding = false;
      _grow.forward(from: 0);
    }
  }

  @override
  void dispose() {
    WinterShakeService.instance.shakes.removeListener(_onGlobalShake);
    _shed.removeStatusListener(_onShedStatus);
    _grow.dispose();
    _shed.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return IgnorePointer(
      child: ExcludeSemantics(
        child: RepaintBoundary(
          child: CustomPaint(
            isComplex: false,
            willChange: true,
            painter: _WinterSnowCapPainter(
              radius: widget.radius,
              thickness: widget.thickness,
              seed: widget.seed,
              overhang: widget.overhang,
              sidePad: widget.sidePad,
              repaint: _repaint,
              growthOf: () => growth,
              jiggleOf: () => _jiggle,
              clumpProgressOf: () => _clumpProgress,
            ),
          ),
        ),
      ),
    );
  }
}

class _Pt {
  const _Pt(this.p, this.nx, this.ny);
  final Offset p;
  final double nx;
  final double ny;
}

class _WinterSnowCapPainter extends CustomPainter {
  _WinterSnowCapPainter({
    required this.radius,
    required this.thickness,
    required this.seed,
    required this.overhang,
    required this.sidePad,
    required Listenable repaint,
    required this.growthOf,
    required this.jiggleOf,
    required this.clumpProgressOf,
  }) : super(repaint: repaint) {
    final rng = math.Random(seed * 7919 + 31);
    _jitter = List<double>.generate(64, (_) => rng.nextDouble() * 2 - 1);
    final r2 = math.Random(seed * 13 + 7);
    _clumps = List<_Clump>.generate(
      16,
      (_) => _Clump(
        x: r2.nextDouble(),
        delay: r2.nextDouble() * 0.22,
        size: 2.6 + r2.nextDouble() * 3.4,
        sway: (r2.nextDouble() * 2 - 1) * 26,
        spin: (r2.nextDouble() * 2 - 1) * 5,
      ),
    );
  }

  final double radius;
  final double thickness;
  final int seed;
  final double overhang;
  final double sidePad;
  final double Function() growthOf;
  final double Function() jiggleOf;
  final double Function() clumpProgressOf;
  late final List<double> _jitter;
  late final List<_Clump> _clumps;

  @override
  void paint(Canvas canvas, Size size) {
    final cardW = size.width - sidePad * 2;
    if (cardW <= radius * 2 + 8 || size.height <= overhang + 4) return;

    final g = growthOf().clamp(0.0, 1.0);
    final r = math.min(radius, cardW / 2 - 2);
    final cx1 = sidePad + r;
    final cx2 = sidePad + cardW - r;
    final cy = overhang + r;
    const inset = 1.5;
    final rin = math.max(2.0, r - inset);

    final curve = <_Pt>[];
    const arcSteps = 10;
    for (var i = 0; i <= arcSteps; i++) {
      final a = math.pi + 0.3 + (math.pi / 2 - 0.3) * (i / arcSteps);
      final nx = math.cos(a);
      final ny = math.sin(a);
      curve.add(_Pt(Offset(cx1 + rin * nx, cy + rin * ny), nx, ny));
    }
    final straightW = math.max(4.0, cx2 - cx1);
    final topSteps = math.max(6, (straightW / 18).round()).clamp(6, 36);
    for (var i = 1; i <= topSteps; i++) {
      final u = i / topSteps;
      curve.add(_Pt(Offset(cx1 + straightW * u, overhang + inset), 0, -1));
    }
    for (var i = 1; i <= arcSteps; i++) {
      final a = math.pi * 1.5 + (math.pi / 2 - 0.3) * (i / arcSteps);
      final nx = math.cos(a);
      final ny = math.sin(a);
      curve.add(_Pt(Offset(cx2 + rin * nx, cy + rin * ny), nx, ny));
    }

    final inner = <Offset>[];
    final outer = <Offset>[];
    for (var i = 0; i < curve.length; i++) {
      final t = i / (curve.length - 1);
      final s = curve[i];
      inner.add(s.p);
      final envelope = 0.2 + 0.8 * math.pow(math.sin(math.pi * t), 0.55);
      final wave = 1 + _jitter[i % _jitter.length] * 0.2;
      final thick = math.max(0.0, thickness * wave * envelope * g);
      outer.add(s.p + Offset(s.nx * thick, s.ny * thick));
    }

    canvas.save();
    final jx = jiggleOf();
    if (jx != 0) canvas.translate(jx, 0);

    final band = _bandPath(outer, inner);
    canvas.save();
    // 冷蓝底影随雪冠厚度等比收窄（10px 雪时为 1.8px）。
    canvas.translate(0, thickness * 0.18);
    canvas.drawPath(band, Paint()..color = const Color(0x425A8CA8));
    canvas.restore();

    canvas.drawPath(
      band,
      Paint()
        ..shader =
            LinearGradient(
              begin: Alignment.topCenter,
              end: Alignment.bottomCenter,
              colors: const [
                Color(0xFFFFFFFF),
                Color(0xFFF5FCFF),
                Color(0xFFD2EAF7),
              ],
              stops: const [0, 0.62, 1],
            ).createShader(
              Rect.fromLTRB(
                0,
                overhang - thickness * g - 4,
                size.width,
                overhang + r,
              ),
            ),
    );

    final outerStroke = Path()..moveTo(outer.first.dx, outer.first.dy);
    for (var i = 1; i < outer.length; i++) {
      final prev = outer[i - 1];
      final cur = outer[i];
      outerStroke.quadraticBezierTo(
        prev.dx,
        prev.dy,
        (prev.dx + cur.dx) / 2,
        (prev.dy + cur.dy) / 2,
      );
    }
    outerStroke.lineTo(outer.last.dx, outer.last.dy);
    canvas.drawPath(
      outerStroke,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.1
        ..strokeCap = StrokeCap.round
        ..color = const Color(0xE6FFFFFF),
    );

    final innerStroke = Path()..moveTo(inner.first.dx, inner.first.dy);
    for (var i = 1; i < inner.length; i++) {
      innerStroke.lineTo(inner[i].dx, inner[i].dy);
    }
    canvas.drawPath(
      innerStroke,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 0.8
        ..color = const Color(0x557FAEC8),
    );
    canvas.restore();

    // 抖落碎雪：雪块从卡片上沿剥离、受重力加速下坠并旋转淡出
    final cp = clumpProgressOf();
    if (cp >= 0 && cp < 1) {
      for (final c in _clumps) {
        final u = ((cp - c.delay) / (1 - c.delay)).clamp(0.0, 1.0);
        if (u <= 0 || u >= 1) continue;
        final px = sidePad + cardW * (0.08 + c.x * 0.84) + c.sway * u;
        final py = overhang + 3 + u * u * 135;
        final alpha = (1 - u) * 0.95;
        final paint = Paint()..color = Color.fromRGBO(250, 253, 255, alpha);
        final rim = Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = 0.8
          ..color = Color.fromRGBO(130, 178, 208, alpha * 0.6);
        canvas.save();
        canvas.translate(px, py);
        canvas.rotate(c.spin * u);
        canvas.drawCircle(Offset.zero, c.size * (1 - u * 0.35), paint);
        canvas.drawCircle(
          Offset(c.size * 0.65, -c.size * 0.35),
          c.size * 0.62 * (1 - u * 0.3),
          paint,
        );
        canvas.drawCircle(Offset.zero, c.size, rim);
        canvas.restore();
      }
    }
  }

  Path _bandPath(List<Offset> outer, List<Offset> inner) {
    final p = Path()..moveTo(outer.first.dx, outer.first.dy);
    for (var i = 1; i < outer.length; i++) {
      final prev = outer[i - 1];
      final cur = outer[i];
      p.quadraticBezierTo(
        prev.dx,
        prev.dy,
        (prev.dx + cur.dx) / 2,
        (prev.dy + cur.dy) / 2,
      );
    }
    p.lineTo(outer.last.dx, outer.last.dy);
    p.lineTo(inner.last.dx, inner.last.dy);
    for (var i = inner.length - 2; i >= 0; i--) {
      final cur = inner[i];
      final next = inner[i + 1];
      p.quadraticBezierTo(
        next.dx,
        next.dy,
        (next.dx + cur.dx) / 2,
        (next.dy + cur.dy) / 2,
      );
    }
    p.lineTo(inner.first.dx, inner.first.dy);
    p.close();
    return p;
  }

  @override
  bool shouldRepaint(covariant _WinterSnowCapPainter oldDelegate) =>
      oldDelegate.radius != radius ||
      oldDelegate.thickness != thickness ||
      oldDelegate.seed != seed ||
      oldDelegate.overhang != overhang ||
      oldDelegate.sidePad != sidePad;
}

class _Clump {
  const _Clump({
    required this.x,
    required this.delay,
    required this.size,
    required this.sway,
    required this.spin,
  });

  final double x;
  final double delay;
  final double size;
  final double sway;
  final double spin;
}

class WinterSnowfallOverlay extends StatefulWidget {
  const WinterSnowfallOverlay({super.key});

  @override
  State<WinterSnowfallOverlay> createState() => _WinterSnowfallOverlayState();
}

class _WinterSnowfallOverlayState extends State<WinterSnowfallOverlay>
    with TickerProviderStateMixin {
  late final AnimationController _controller;
  late final AnimationController _burst;
  late final List<_Flake> _flakes;
  int _lastShakeSeen = 0;
  bool _shakeRetained = true;

  @override
  void initState() {
    super.initState();
    _controller = AnimationController(
      vsync: this,
      duration: const Duration(seconds: 28),
    );
    _burst = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1600),
    );
    _lastShakeSeen = WinterShakeService.instance.shakes.value;
    WinterShakeService.instance.shakes.addListener(_onShakeBurst);
    WinterShakeService.instance.retain();
    WinterAtmosphereGate.onMainTabs.addListener(_onGateChanged);
    if (!WinterAtmosphereGate.onMainTabs.value) {
      _shakeRetained = true;
      _onGateChanged();
    }

    final rng = math.Random(20261224);
    _flakes = List<_Flake>.generate(76, (i) {
      return _Flake(
        x: rng.nextDouble(),
        y0: rng.nextDouble(),
        speed: 0.65 + rng.nextDouble() * 0.7,
        radius: i % 3 == 0
            ? 2.6 + rng.nextDouble() * 0.6
            : 3.4 + rng.nextDouble() * 1.5,
        sway: 5 + rng.nextDouble() * 14,
        freq: 1.4 + rng.nextDouble() * 2.0,
        phase: rng.nextDouble() * math.pi * 2,
        alpha: 0.76 + rng.nextDouble() * 0.24,
      );
    });
  }

  void _onGateChanged() {
    final on = WinterAtmosphereGate.onMainTabs.value;
    if (on) {
      if (!_shakeRetained) {
        WinterShakeService.instance.retain();
        _shakeRetained = true;
      }
      _lastShakeSeen = WinterShakeService.instance.shakes.value;
      if (!CitroMotion.reduced(context) && !_controller.isAnimating) {
        _controller.repeat();
      }
    } else {
      _burst.stop();
      if (_controller.isAnimating) _controller.stop();
      if (_shakeRetained) {
        WinterShakeService.instance.release();
        _shakeRetained = false;
      }
    }
  }

  void _onShakeBurst() {
    if (!mounted || !WinterAtmosphereGate.onMainTabs.value) return;
    final n = WinterShakeService.instance.shakes.value;
    if (n == _lastShakeSeen) return;
    _lastShakeSeen = n;
    if (!CitroMotion.reduced(context)) _burst.forward(from: 0);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final reduced = CitroMotion.reduced(context);
    if (reduced || !WinterAtmosphereGate.onMainTabs.value) {
      if (_controller.isAnimating) _controller.stop();
    } else if (!_controller.isAnimating) {
      _controller.repeat();
    }
  }

  @override
  void dispose() {
    WinterAtmosphereGate.onMainTabs.removeListener(_onGateChanged);
    WinterShakeService.instance.shakes.removeListener(_onShakeBurst);
    if (_shakeRetained) WinterShakeService.instance.release();
    _controller.dispose();
    _burst.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final dark = Theme.of(context).brightness == Brightness.dark;
    return IgnorePointer(
      child: ExcludeSemantics(
        child: ValueListenableBuilder<bool>(
          valueListenable: WinterAtmosphereGate.onMainTabs,
          builder: (context, on, _) {
            if (!on) return const SizedBox.expand();
            return RepaintBoundary(
              child: CustomPaint(
                size: Size.infinite,
                painter: _WinterSnowfallPainter(
                  progress: _controller,
                  burst: _burst,
                  flakes: _flakes,
                  dark: dark,
                ),
              ),
            );
          },
        ),
      ),
    );
  }
}

class _Flake {
  const _Flake({
    required this.x,
    required this.y0,
    required this.speed,
    required this.radius,
    required this.sway,
    required this.freq,
    required this.phase,
    required this.alpha,
  });

  final double x;
  final double y0;
  final double speed;
  final double radius;
  final double sway;
  final double freq;
  final double phase;
  final double alpha;
}

class _WinterSnowfallPainter extends CustomPainter {
  _WinterSnowfallPainter({
    required this.progress,
    required this.burst,
    required this.flakes,
    required this.dark,
  }) : super(repaint: Listenable.merge([progress, burst]));

  final AnimationController progress;
  final AnimationController burst;
  final List<_Flake> flakes;
  final bool dark;

  @override
  void paint(Canvas canvas, Size size) {
    if (size.width <= 0 || size.height <= 0) return;
    final count = size.width < 600 ? 34 : (size.width < 1100 ? 48 : 64);
    final t = progress.value * 3.2;
    final fill = Paint()..style = PaintingStyle.fill;
    final rim = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 0.85;
    final spanW = size.width + 48;
    final spanH = size.height + 32;

    for (var i = 0; i < count; i++) {
      final f = flakes[i];
      final u = (f.y0 + t * f.speed) % 1.0;
      final y = u * spanH - 16;
      final sway = math.sin((t * f.freq + f.phase) * 1.7) * f.sway;
      var x = (f.x * spanW + sway + t * 26) % spanW;
      x -= 24;

      final r = f.radius * (size.width < 600 ? 0.95 : 1.0);
      if (dark) {
        fill.color = Color.fromRGBO(226, 244, 255, f.alpha * 0.85);
        if (r > 3.1) {
          canvas.drawCircle(
            Offset(x, y),
            r * 2.2,
            Paint()..color = Color.fromRGBO(160, 220, 255, f.alpha * 0.10),
          );
        }
        canvas.drawCircle(Offset(x, y), r, fill);
      } else {
        canvas.drawCircle(
          Offset(x, y + 0.8),
          r + 1.6,
          Paint()..color = Color.fromRGBO(122, 164, 196, 0.22 * f.alpha),
        );
        fill.color = Color.fromRGBO(255, 255, 255, 0.96);
        canvas.drawCircle(Offset(x, y), r, fill);
        rim.color = const Color.fromRGBO(126, 172, 206, 0.65);
        rim.strokeWidth = 1.0;
        canvas.drawCircle(Offset(x, y), r, rim);
      }
    }

    // 摇晃抖雪时的漫天飞雪团（抛洒弧线 + 重力下坠）
    if (burst.status == AnimationStatus.forward ||
        burst.value > 0 && burst.value < 1) {
      final bu = burst.value;
      if (bu < 1) {
        for (var i = 0; i < 64; i++) {
          final delay = (i % 8) * 0.025;
          final u = ((bu - delay) / (1 - delay)).clamp(0.0, 1.0);
          if (u <= 0 || u >= 1) continue;
          final f = flakes[i % flakes.length];
          final startX = f.x * size.width;
          final vx = (i.isEven ? 1 : -1) * (35 + (i * 17 % 90)) * (f.sway / 12);
          final x = startX + vx * u;
          final y =
              size.height * (0.2 + (i % 5) * 0.08) +
              u * u * size.height * 0.85 -
              u * 90;
          final r = 2.2 + (i % 4) * 1.1;
          fill.color = Color.fromRGBO(255, 255, 255, (1 - u) * 0.9);
          canvas.drawCircle(Offset(x, y), r, fill);
        }
      }
    }
  }

  @override
  bool shouldRepaint(covariant _WinterSnowfallPainter oldDelegate) =>
      oldDelegate.progress != progress ||
      oldDelegate.dark != dark ||
      oldDelegate.flakes != flakes;
}

/// 桌面端（Windows / Linux，无 Flutter GPU）的液态玻璃光学管线。
///
/// 解决的历史问题：`liquid_glass_widgets` 的 standard 路径在 Windows 的
/// Impeller(OpenGL ES) 上走 `ImageFilter.shader` / `BackdropFilter`，每帧回读
/// 整块背景既慢，又会在 `SetInheritedOpacity` 上触发引擎断言后原生崩溃。
///
/// 这里换一条不依赖引擎 shader filter 的路：
/// 1. [CitroBackdropRegion] 把背景层（壁纸）包成 RepaintBoundary；
/// 2. 玻璃 RenderObject 在 paint 时用 `toImageSync` 抓一张 GPU 纹理（不回读
///    CPU），只在尺寸 / DPR / 背景换图时刷新；
/// 3. 自己的 [FragmentProgram]（`shaders/citro_glass.frag`）做 SDF 斜面折射、
///    逐通道色散、磨砂与边缘高光，用普通 `canvas.drawRRect` 画出来。
///
/// 玻璃 RenderObject 自己是 RepaintBoundary，所以 `FlutterFragCoord()` 以玻璃
/// 左上角为原点（物理像素），着色器里的坐标全部是局部坐标，与窗口位置无关。
library;

import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/rendering.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter/widgets.dart';

/// 一次捕获的结果：背景纹理 + 玻璃左上角在纹理里的像素位置。
@immutable
class CitroGlassCapture {
  const CitroGlassCapture({required this.image, required this.origin});

  final ui.Image image;
  final Offset origin;
}

/// 背景捕获 + 着色器程序的全局单例。
class CitroGlassOptics {
  CitroGlassOptics._();

  static final CitroGlassOptics instance = CitroGlassOptics._();

  /// 着色器资源路径（与 pubspec.yaml 的 `shaders:` 一致）。
  static const String shaderAsset = 'shaders/citro_glass.frag';

  /// 背景捕获的兜底保鲜期：超过这个时间强制重抓一次，防止漏掉没触发
  /// [invalidate] 的背景变化（比如系统主题切换后重建了背景层）。
  static const Duration _maxStale = Duration(seconds: 2);

  final GlobalKey _regionKey = GlobalKey(debugLabel: 'citro-glass-backdrop');

  RenderRepaintBoundary? _boundary;
  ui.FragmentProgram? _program;
  ui.Image? _image;
  double _imageDpr = 0;
  Size _imageLogicalSize = Size.zero;
  DateTime _capturedAt = DateTime.fromMillisecondsSinceEpoch(0);
  bool _forceRefresh = false;
  bool _loading = false;
  bool _failed = false;
  int _settleFrames = 0;
  final Set<RenderObject> _painters = <RenderObject>{};

  /// 边界挂上 / 程序加载完 / 背景换图时 +1，玻璃表面据此重建或重绘。
  final ValueNotifier<int> revision = ValueNotifier<int>(0);

  /// 背景层 RepaintBoundary 的 key，[CitroBackdropRegion] 绑定在它上面。
  GlobalKey get regionKey => _regionKey;

  /// 着色器与背景层都就绪，可以走 GPU 折射。
  bool get isReady {
    final boundary = _boundary;
    return _program != null && boundary != null && boundary.attached;
  }

  /// 已加载的着色器程序（未就绪为 null）。
  ui.FragmentProgram? get program => _program;

  /// 由 [CitroBackdropRegion] 首帧后调用：记下背景边界并开始加载着色器。
  void attachRegion() {
    final renderObject = _regionKey.currentContext?.findRenderObject();
    if (renderObject is RenderRepaintBoundary &&
        !identical(renderObject, _boundary)) {
      _boundary = renderObject;
      _dropCapture();
      revision.value++;
    }
    _ensureProgram();
  }

  /// 由 [CitroBackdropRegion] dispose 时调用。
  void detachRegion() {
    final boundary = _boundary;
    if (boundary != null && !boundary.attached) {
      _boundary = null;
      _dropCapture();
      revision.value++;
    }
  }

  /// 背景图切换 / 明暗切换后调用：丢掉旧捕获，下一帧重抓，并在接下来
  /// 约 0.7 秒（40 帧）里持续跟随（覆盖 600ms 的 AnimatedSwitcher 过渡）。
  void invalidate() {
    _dropCapture();
    _forceRefresh = true;
    if (_painters.isEmpty) return;
    _settleFrames = 40;
    _repaintPainters();
    _scheduleSettle();
  }

  void addPainter(RenderObject painter) => _painters.add(painter);

  void removePainter(RenderObject painter) => _painters.remove(painter);

  Future<void> _ensureProgram() async {
    if (_program != null || _loading || _failed) return;
    _loading = true;
    try {
      _program = await ui.FragmentProgram.fromAsset(shaderAsset);
      revision.value++;
    } catch (error) {
      _failed = true;
      debugPrint('CitroGlassOptics: 着色器加载失败，退回平板玻璃：$error');
    } finally {
      _loading = false;
    }
  }

  void _dropCapture() {
    _image?.dispose();
    _image = null;
    _imageDpr = 0;
    _imageLogicalSize = Size.zero;
  }

  void _repaintPainters() {
    for (final painter in _painters.toList(growable: false)) {
      painter.markNeedsPaint();
    }
  }

  void _scheduleSettle() {
    SchedulerBinding.instance.addPostFrameCallback((_) {
      if (_settleFrames <= 0 || _painters.isEmpty) {
        _settleFrames = 0;
        _forceRefresh = false;
        return;
      }
      _settleFrames--;
      _forceRefresh = true;
      // markNeedsPaint 会请求下一帧，形成约 0.7 秒的短刷新循环；
      // 没有玻璃在屏上时自动停下。
      _repaintPainters();
      _scheduleSettle();
    });
  }

  /// 玻璃 RenderObject 在 paint 里调用：返回本帧可用的背景捕获。
  ///
  /// 抓不到（背景层还没画完首帧 / 未挂载 / 尺寸为 0）返回 null，调用方退成
  /// 矢量渐变兜底。
  CitroGlassCapture? capture({required RenderBox glass, required double dpr}) {
    final boundary = _boundary;
    if (_program == null || boundary == null || !boundary.attached) return null;
    if (!glass.attached || !boundary.hasSize || boundary.size.isEmpty) {
      return null;
    }
    final size = boundary.size;
    final stale = DateTime.now().difference(_capturedAt) > _maxStale;
    final needsCapture =
        _image == null ||
        _imageDpr != dpr ||
        _imageLogicalSize != size ||
        _forceRefresh ||
        stale;
    if (needsCapture) {
      // debugNeedsPaint 只在 debug 下有值，release 下直接按已画过处理。
      var boundaryNeedsPaint = false;
      assert(() {
        boundaryNeedsPaint = boundary.debugNeedsPaint;
        return true;
      }());
      if (boundaryNeedsPaint) {
        if (_image == null) return null;
      } else {
        try {
          final next = boundary.toImageSync(pixelRatio: dpr);
          _image?.dispose();
          _image = next;
          _imageDpr = dpr;
          _imageLogicalSize = size;
          _capturedAt = DateTime.now();
          _forceRefresh = false;
        } catch (error) {
          debugPrint('CitroGlassOptics: 背景捕获失败：$error');
          return null;
        }
      }
    }
    final image = _image;
    if (image == null) return null;
    try {
      final glassOrigin = glass.localToGlobal(Offset.zero);
      final boundaryOrigin = boundary.localToGlobal(Offset.zero);
      return CitroGlassCapture(
        image: image,
        origin: (glassOrigin - boundaryOrigin) * _imageDpr,
      );
    } catch (_) {
      return null;
    }
  }
}

/// 背景捕获区域：把背景层包成 RepaintBoundary 并登记到 [CitroGlassOptics]。
///
/// 只应出现在铺了背景图的页面（`CitroBackground(backdrop: true)`）；纯色
/// 二级页没有它，玻璃自动退回平板玻璃。
class CitroBackdropRegion extends StatefulWidget {
  const CitroBackdropRegion({super.key, required this.child});

  final Widget child;

  @override
  State<CitroBackdropRegion> createState() => _CitroBackdropRegionState();
}

class _CitroBackdropRegionState extends State<CitroBackdropRegion> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) CitroGlassOptics.instance.attachRegion();
    });
  }

  @override
  void dispose() {
    CitroGlassOptics.instance.detachRegion();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return RepaintBoundary(
      key: CitroGlassOptics.instance.regionKey,
      child: widget.child,
    );
  }
}

/// 着色器玻璃的视觉参数（全部为逻辑像素 / 0..1，渲染对象里乘 dpr）。
@immutable
class CitroGlassShaderSpec {
  const CitroGlassShaderSpec({
    required this.radius,
    required this.top,
    required this.bottom,
    required this.border,
    required this.shadow,
    required this.refraction,
    required this.bevel,
    required this.dispersion,
    required this.frost,
    required this.blurRadius,
    required this.saturation,
    required this.rimLight,
    required this.rimShade,
  });

  final double radius;
  final Color top;
  final Color bottom;
  final Color border;
  final Color shadow;
  final double refraction;
  final double bevel;
  final double dispersion;
  final double frost;
  final double blurRadius;
  final double saturation;
  final double rimLight;
  final double rimShade;

  @override
  bool operator ==(Object other) =>
      other is CitroGlassShaderSpec &&
      other.radius == radius &&
      other.top == top &&
      other.bottom == bottom &&
      other.border == border &&
      other.shadow == shadow &&
      other.refraction == refraction &&
      other.bevel == bevel &&
      other.dispersion == dispersion &&
      other.frost == frost &&
      other.blurRadius == blurRadius &&
      other.saturation == saturation &&
      other.rimLight == rimLight &&
      other.rimShade == rimShade;

  @override
  int get hashCode => Object.hash(
    radius,
    top,
    bottom,
    border,
    shadow,
    refraction,
    bevel,
    dispersion,
    frost,
    blurRadius,
    saturation,
    rimLight,
    rimShade,
  );
}

/// GPU 折射玻璃表面：替代桌面端的 [_CitroFlatGlass]。
///
/// 与平板玻璃同签名（圆角、着色、内边距），只是把「渐变 + 描边」换成
/// 「背景纹理折射 + 色散 + 磨砂 + 边缘高光 + 描边」。
class CitroGlassShaderSurface extends StatelessWidget {
  const CitroGlassShaderSurface({
    super.key,
    required this.child,
    required this.borderRadius,
    required this.spec,
    required this.dpr,
    this.width,
    this.height,
    this.padding,
  });

  final Widget child;
  final BorderRadius borderRadius;
  final CitroGlassShaderSpec spec;
  final double dpr;
  final double? width;
  final double? height;
  final EdgeInsetsGeometry? padding;

  @override
  Widget build(BuildContext context) {
    final content = SizedBox(
      width: width,
      height: height,
      child: padding == null ? child : Padding(padding: padding!, child: child),
    );
    // 外投影与平板玻璃的 citroFlatGlassShadow 保持同一组参数。
    return DecoratedBox(
      decoration: BoxDecoration(
        borderRadius: borderRadius,
        boxShadow: [
          BoxShadow(color: spec.shadow, blurRadius: 18, offset: const Offset(0, 6)),
        ],
      ),
      child: _CitroGlassShaderBox(
        dpr: dpr,
        spec: spec,
        borderRadius: borderRadius,
        child: content,
      ),
    );
  }
}

class _CitroGlassShaderBox extends SingleChildRenderObjectWidget {
  const _CitroGlassShaderBox({
    required this.dpr,
    required this.spec,
    required this.borderRadius,
    required super.child,
  });

  final double dpr;
  final CitroGlassShaderSpec spec;
  final BorderRadius borderRadius;

  @override
  RenderCitroGlassShader createRenderObject(BuildContext context) =>
      RenderCitroGlassShader(dpr, spec, borderRadius);

  @override
  void updateRenderObject(
    BuildContext context,
    RenderCitroGlassShader renderObject,
  ) {
    renderObject
      ..dpr = dpr
      ..spec = spec
      ..borderRadius = borderRadius;
  }
}

/// 玻璃的绘制对象。自己是 RepaintBoundary：FlutterFragCoord 以自身左上角
/// 为原点（物理像素），着色器不用关心玻璃在窗口里的位置。
class RenderCitroGlassShader extends RenderProxyBox {
  RenderCitroGlassShader(this._dpr, this._spec, this._borderRadius);

  double _dpr;
  set dpr(double value) {
    if (_dpr == value) return;
    _dpr = value;
    markNeedsPaint();
  }

  CitroGlassShaderSpec _spec;
  set spec(CitroGlassShaderSpec value) {
    if (identical(_spec, value) || _spec == value) return;
    _spec = value;
    markNeedsPaint();
  }

  BorderRadius _borderRadius;
  set borderRadius(BorderRadius value) {
    if (_borderRadius == value) return;
    _borderRadius = value;
    markNeedsPaint();
  }

  ui.FragmentShader? _shader;

  @override
  bool get isRepaintBoundary => true;

  @override
  void attach(PipelineOwner owner) {
    super.attach(owner);
    CitroGlassOptics.instance.addPainter(this);
  }

  @override
  void detach() {
    CitroGlassOptics.instance.removePainter(this);
    super.detach();
  }

  @override
  void dispose() {
    CitroGlassOptics.instance.removePainter(this);
    _shader?.dispose();
    _shader = null;
    super.dispose();
  }

  @override
  void paint(PaintingContext context, Offset offset) {
    if (!size.isEmpty) {
      final canvas = context.canvas;
      final rect = Offset.zero & size;
      final radius = _resolveRadius(rect);
      final rrect = RRect.fromRectAndRadius(rect, Radius.circular(radius));
      final optics = CitroGlassOptics.instance;
      final capture = optics.capture(glass: this, dpr: _dpr);
      final program = optics.program;

      canvas.save();
      canvas.translate(offset.dx, offset.dy);
      if (capture != null && program != null) {
        final shader = _shader ??= program.fragmentShader();
        _applyUniforms(shader, capture, rect);
        canvas.drawRRect(
          rrect,
          Paint()
            ..isAntiAlias = true
            ..shader = shader,
        );
      } else {
        // 背景层首帧还没画完 / 未挂载：一帧矢量渐变兜底，不闪空白。
        canvas.drawRRect(
          rrect,
          Paint()
            ..isAntiAlias = true
            ..shader = ui.Gradient.linear(rect.topLeft, rect.bottomRight, [
              _spec.top,
              _spec.bottom,
            ]),
        );
      }
      // 发丝描边：与平板玻璃同一条边线，保证纯色底上也读得出轮廓。
      canvas.drawRRect(
        rrect.deflate(0.5),
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1
          ..color = _spec.border,
      );
      canvas.restore();
    }
    super.paint(context, offset);
  }

  double _resolveRadius(Rect rect) {
    // 着色器只支持单一圆角半径：非对称圆角按最大圆角近似（与原生路径一致）。
    final b = _borderRadius;
    final maxRadius = math.max(
      math.max(b.topLeft.x, b.topRight.x),
      math.max(
        math.max(b.bottomLeft.x, b.bottomRight.x),
        math.max(b.topLeft.y, b.bottomLeft.y),
      ),
    );
    return maxRadius.clamp(0.0, rect.shortestSide / 2);
  }

  void _applyUniforms(
    ui.FragmentShader shader,
    CitroGlassCapture capture,
    Rect rect,
  ) {
    final spec = _spec;
    final dpr = _dpr;
    final w = rect.width * dpr;
    final h = rect.height * dpr;
    // 槽位顺序与 shaders/citro_glass.frag 的 uniform 声明一致：
    // uSize(0-1) uOrigin(2-3) uImageSize(4-5) uRadius(6) uRefraction(7)
    // uBevel(8) uDispersion(9) uFrost(10) uBlurRadius(11) uSaturation(12)
    // uRimLight(13) uRimShade(14) uTintTop(15-18) uTintBottom(19-22)
    shader
      ..setFloat(0, w)
      ..setFloat(1, h)
      ..setFloat(2, capture.origin.dx)
      ..setFloat(3, capture.origin.dy)
      ..setFloat(4, capture.image.width.toDouble())
      ..setFloat(5, capture.image.height.toDouble())
      ..setFloat(6, _resolveRadius(rect) * dpr)
      ..setFloat(7, spec.refraction * dpr)
      ..setFloat(8, spec.bevel * dpr)
      ..setFloat(9, spec.dispersion)
      ..setFloat(10, spec.frost)
      ..setFloat(11, spec.blurRadius * dpr)
      ..setFloat(12, spec.saturation)
      ..setFloat(13, spec.rimLight)
      ..setFloat(14, spec.rimShade)
      ..setFloat(15, spec.top.r)
      ..setFloat(16, spec.top.g)
      ..setFloat(17, spec.top.b)
      ..setFloat(18, spec.top.a)
      ..setFloat(19, spec.bottom.r)
      ..setFloat(20, spec.bottom.g)
      ..setFloat(21, spec.bottom.b)
      ..setFloat(22, spec.bottom.a)
      ..setImageSampler(0, capture.image, filterQuality: ui.FilterQuality.low);
  }
}
import 'dart:async';
import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart' show compute, debugPrint, kIsWeb;
import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart' show NetworkAssetBundle, rootBundle;
import 'package:http/http.dart' as http;
import 'package:image/image.dart' as img;

import '../services/background_cache.dart';
import '../services/home_background_store.dart';
import '../theme/ambient_palette.dart';
import '../theme/app_theme.dart';
import '../theme/day_cycle.dart';
import '../theme/glass.dart';

/// 背景图的信息：资源、原始尺寸、底部提取色、主色、平均亮度。
///
/// 只放小的元数据：网络图的原始字节另存在 [_CitroBlendImageState._bytesCache]
/// 里（有总量上限），避免缓存地图无限增长。
class _BgInfo {
  final String asset;
  final Size size;
  final Color bottom;

  /// 整图主色（按彩度加权）。
  final Color accent;

  /// 整图平均亮度（0..1）：自定义背景用它决定文字走黑还是白。
  final double luma;

  const _BgInfo(this.asset, this.size, this.bottom, this.accent, [this.luma = .5]);
}

/// 把背景图按「不放大、不裁切」的方式铺在顶部，下方用提取色混色过渡。
///
/// 图只占上半部（按原始比例缩到屏宽，绝不放大），
/// 未覆盖的下方区域从图底颜色渐变到主题底，避免直接一刀切。
class CitroBlendImage extends StatefulWidget {
  const CitroBlendImage({
    super.key,
    this.networkUrl,
    this.asset,
    this.bytes,
    this.cover = false,
    this.ratio3x4 = false,
    this.lowRes = false,
    this.washMin,
    this.washColor,
  });

  /// 低清柔化模式下的自适应罩面：最低透明度（null = 不加罩面）。
  /// 实际透明度按背景图明暗往上加，见 [_CitroBlendImageState.washAlpha]。
  final double? washMin;

  /// 罩面颜色，默认页面底色 [CitroColors.bg]。
  final Color? washColor;

  /// 低清模式：只解码约 40px 宽的缩略图，再由 GPU 双三次放大铺满。
  ///
  /// 放大后的效果就是一张极重的高斯模糊，但没有任何逐帧滤镜开销——
  /// 页面级沉浸背景用它，四端（含 Web、入门安卓）都能稳帧。
  final bool lowRes;

  /// 背景图下边缘相对屏幕顶部的距离（像素）。
  ///
  /// 首页用它决定卡片区的起始高度：卡片区正好从图的下边缘开始。
  static final ValueNotifier<double> bottomEdge = ValueNotifier(0);

  /// 网络图地址；为空时用 [asset] 或时段背景图。
  final String? networkUrl;

  /// 包内资源路径（assets/card/...）；优先于 [networkUrl]。
  final String? asset;

  /// 用户自定义背景的原始字节；非空时优先于 [asset] / [networkUrl]。
  final Uint8List? bytes;

  /// 铺满整个容器（cover）而不是按屏宽缩到顶部（scaleDown）。
  ///
  /// 首页左右分栏时左栏是个窄高的面板，scaleDown 会只占上半截、
  /// 下半截露底色；cover 才能铺满整个「卡片背景」面板。
  final bool cover;

  /// 图片按 3:4 居中摆放：完整可见、不裁切，多余区域露底色。
  final bool ratio3x4;

  /// 系统内存紧张时由 App 主动清空内存缓存；磁盘缓存不受影响。
  static void clearMemory() => _CitroBlendImageState.clearMemory();

  @override
  State<CitroBlendImage> createState() => _CitroBlendImageState();
}

class _CitroBlendImageState extends State<CitroBlendImage> {
  /// 解码结果按资源地址缓存：计划 / 游戏 / 社区共用同一张背景，
  /// 不能每进一页就重解码一次。
  static final Map<String, _BgInfo> _cache = {};

  /// 网络图的原始字节缓存：磁盘命中后在这里再放一份，
  /// 上屏直接用 [Image.memory]，不再走网络。
  static final Map<String, Uint8List> _bytesCache = {};
  static int _bytesCacheTotal = 0;
  static const int _bytesCacheMaxEntries = 12;
  static const int _bytesCacheMaxBytes = 32 << 20;

  /// 同一张网络图可能被预取和下载同时请求，合并成一次。
  static final Map<String, Future<Uint8List>> _networkInFlight = {};

  // ---------------------------------------------------------------------------
  // 预模糊背景（页面级沉浸背景用）
  // ---------------------------------------------------------------------------

  /// 预先算好的「柔化背景」PNG：按资源地址缓存，每张图只算一次。
  static final Map<String, Uint8List> _softCache = {};
  static final Map<String, Future<Uint8List?>> _softInFlight = {};

  /// 每算好一张柔化图 +1。
  static final ValueNotifier<int> _softRevision = ValueNotifier(0);

  /// 自定义背景量完暗部 / 亮部后 +1，外面据此重算罩面。
  static ValueNotifier<int> get softRevision => _softRevision;

  /// 每张柔化图的明暗统计：(最暗四分之一的平均色, 最亮四分之一的平均色)。
  /// 罩面按它自适应：浅色模式看「暗部」，深色模式看「亮部」——字最容易
  /// 看不清的，正是落在这些区域上的灰字。
  static final Map<String, (Color, Color)> _softStats = {};

  static double _lum(int r, int g, int b) {
    double ch(int v) {
      final x = v / 255;
      return x <= .03928
          ? x / 12.92
          : math.pow((x + .055) / 1.055, 2.4).toDouble();
    }

    return .2126 * ch(r) + .7152 * ch(g) + .0722 * ch(b);
  }

  static (Color, Color) _measure(img.Image im) {
    final px = <(double, int, int, int)>[];
    for (var y = 0; y < im.height; y += 2) {
      for (var x = 0; x < im.width; x += 2) {
        final p = im.getPixel(x, y);
        final r = p.r.toInt(), g = p.g.toInt(), b = p.b.toInt();
        px.add((_lum(r, g, b), r, g, b));
      }
    }
    px.sort((a, b) => a.$1.compareTo(b.$1));
    Color avg(Iterable<(double, int, int, int)> it) {
      var r = 0, g = 0, b = 0, n = 0;
      for (final e in it) {
        r += e.$2;
        g += e.$3;
        b += e.$4;
        n++;
      }
      if (n == 0) return const Color(0xFF808080);
      return Color.fromARGB(255, r ~/ n, g ~/ n, b ~/ n);
    }

    final q = math.max(1, px.length ~/ 4);
    return (avg(px.take(q)), avg(px.skip(px.length - q)));
  }

  /// 自适应罩面的透明度：至少 [min]；再往上加，直到「图 + 罩面」的合成
  /// 亮度落进可读区间——浅色模式暗部合成后亮度 ≥ 0.55，深色模式亮部
  /// 合成后亮度 ≤ 0.22。深色只比浅色略压暗，不再压到近黑。
  static double washAlpha(
    String key,
    Color wash,
    bool dark,
    double min, {
    double max = .96,
  }) {
    final stats = _softStats[key];
    if (stats == null) return min;
    final probe = dark ? stats.$2 : stats.$1;
    int mix(double a, double w, double p) => (a * w + (1 - a) * p).round();
    for (var a = min; a < max; a += .02) {
      final r = mix(a, wash.r * 255, probe.r * 255);
      final g = mix(a, wash.g * 255, probe.g * 255);
      final b = mix(a, wash.b * 255, probe.b * 255);
      final l = _lum(r, g, b);
      if (dark ? l <= .22 : l >= .55) return a;
    }
    return max;
  }

  /// 取一张背景图的柔化版本：浏览器 / 引擎原生解码成 48px 宽的缩略图，
  /// 双三次放大到 192px 再做一次高斯模糊，编码成小 PNG。
  ///
  /// 整个过程只处理约 4 万像素、几毫秒，结果缓存；上屏后就是一张静态
  /// 图片，没有任何逐帧滤镜——Web、入门安卓、Windows 都不额外掉帧。
  static Future<Uint8List?> softFor(String key) {
    final hit = _softCache[key];
    if (hit != null) return Future.value(hit);
    return _softInFlight[key] ??= _makeSoft(key)
        .whenComplete(() => _softInFlight.remove(key));
  }

  static Future<Uint8List?> _makeSoft(String key) async {
    try {
      final Uint8List data = key.startsWith('http')
          ? await _loadNetworkBytes(key)
          : (await rootBundle.load(key)).buffer.asUint8List();
      final codec = await ui.instantiateImageCodec(data, targetWidth: 48);
      final frame = await codec.getNextFrame();
      final image = frame.image;
      final w = image.width;
      final h = image.height;
      final raw = await image.toByteData(format: ui.ImageByteFormat.rawRgba);
      image.dispose();
      codec.dispose();
      if (raw == null || w == 0 || h == 0) return null;
      final small = img.Image.fromBytes(
        width: w,
        height: h,
        bytes: raw.buffer,
        numChannels: 4,
      );
      final big = img.copyResize(
        small,
        width: 192,
        interpolation: img.Interpolation.cubic,
      );
      final soft = img.gaussianBlur(big, radius: 10);
      final out = Uint8List.fromList(img.encodePng(soft, level: 1));
      _softStats[key] = _measure(soft);
      _softCache[key] = out;
      _softRevision.value++;
      return out;
    } catch (e, st) {
      debugPrint('[citro-soft] $key failed: $e\n$st');
      return null;
    }
  }

  static void _putBytes(String key, Uint8List bytes) {
    final old = _bytesCache.remove(key);
    if (old != null) _bytesCacheTotal -= old.lengthInBytes;
    _bytesCache[key] = bytes;
    _bytesCacheTotal += bytes.lengthInBytes;
    while ((_bytesCache.length > _bytesCacheMaxEntries ||
            _bytesCacheTotal > _bytesCacheMaxBytes) &&
        _bytesCache.isNotEmpty) {
      final first = _bytesCache.keys.first;
      final removed = _bytesCache.remove(first);
      if (removed != null) _bytesCacheTotal -= removed.lengthInBytes;
    }
  }

  /// 同一张背景可能被当前页和预取同时请求，合并成一次解码。
  static final Map<String, Future<_BgInfo>> _inFlight = {};

  /// 等待一张背景图解码完成并落盘缓存；登录页进入主界面用它来挡一帧。
  static Future<_BgInfo> ensureReady(String key) {
    final hit = _cache[key];
    if (hit != null) return Future<_BgInfo>.value(hit);
    final existing = _inFlight[key];
    if (existing != null) return existing;
    final future = _decode(key);
    _inFlight[key] = future;
    unawaited(future.then((info) => _cache[key] = info, onError: (_) {}));
    unawaited(
      future.then(
        (_) => _inFlight.remove(key),
        onError: (_) => _inFlight.remove(key),
      ),
    );
    return future;
  }

  /// 只清内存：磁盘上的字节和元数据保留，下次启动仍然命中。
  static void clearMemory() {
    _cache.clear();
    _bytesCache.clear();
    _bytesCacheTotal = 0;
    _networkInFlight.clear();
    _inFlight.clear();
  }

  Future<_BgInfo>? _future;

  @override
  void initState() {
    super.initState();
    // 低清柔化模式只需要 48px 缩略图（softFor 自己解码），不做整图解码：
    // 整图用 package:image 在主线程解，2K 图在 Web / 低端机上要卡好几秒。
    if (!widget.lowRes) _future = _load();
  }

  @override
  void didUpdateWidget(CitroBlendImage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.lowRes) return;
    if (oldWidget.networkUrl != widget.networkUrl ||
        oldWidget.asset != widget.asset ||
        oldWidget.bytes != widget.bytes ||
        oldWidget.lowRes) {
      _future = _load();
    }
  }

  Future<_BgInfo> _load() {
    final bytes = widget.bytes;
    if (bytes != null) return infoForBytes(bytes);
    final key =
        widget.asset ??
        widget.networkUrl ??
        CitroTimeBackground.assetFor(DateTime.now());
    return ensureReady(key);
  }

  /// 自定义背景没有缓存键，直接从字节里解尺寸、底部色、主色和平均亮度。
  /// 解码和取色都放到 isolate，避免选图/启动时卡住主 isolate。
  static Future<_BgInfo> infoForBytes(Uint8List data) async {
    final meta = await compute(_infoForBytesSync, data);
    // 暗部 / 亮部四分位平均色：给自定义背景的自适应罩面用（读得清字）。
    if (meta.length > 6) {
      _softStats['custom'] = (Color(meta[5].toInt()), Color(meta[6].toInt()));
      _softRevision.value++;
    }
    return _BgInfo(
      'custom',
      Size(meta[0], meta[1]),
      Color(meta[2].toInt()),
      Color(meta[3].toInt()),
      meta.length > 4 ? meta[4] : .5,
    );
  }

  /// 只返回可跨 isolate 的原始数值：宽、高、底部色、主色、平均亮度、
  /// 暗部四分位平均色、亮部四分位平均色。
  static List<double> _infoForBytesSync(Uint8List data) {
    final decoded = img.decodeImage(data);
    if (decoded == null) {
      final base = CitroTimeBackground.baseColor().toARGB32().toDouble();
      return [0, 0, base, base, .5, base, base];
    }
    final bottom = _sampleBottom(decoded);
    final accent =
        extractAccentColor(decoded.width, decoded.height, (x, y) {
          final p = decoded.getPixel(x, y);
          return (p.r.toInt(), p.g.toInt(), p.b.toInt());
        })?.toARGB32() ??
        bottom.toARGB32();
    // 平均亮度：网格采样整图，和取主色同一档步长。
    var luma = 0.0;
    var n = 0;
    final stepX = (decoded.width / 64).ceil().clamp(1, 64);
    final stepY = (decoded.height / 64).ceil().clamp(1, 64);
    for (var y = 0; y < decoded.height; y += stepY) {
      for (var x = 0; x < decoded.width; x += stepX) {
        final p = decoded.getPixel(x, y);
        luma += _lum(p.r.toInt(), p.g.toInt(), p.b.toInt());
        n++;
      }
    }
    // 暗部 / 亮部：先缩到 64px 宽再量，整图逐像素排序太费内存。
    final small = img.copyResize(
      decoded,
      width: math.min(64, decoded.width),
      interpolation: img.Interpolation.average,
    );
    final (dark, bright) = _measure(small);
    return [
      decoded.width.toDouble(),
      decoded.height.toDouble(),
      bottom.toARGB32().toDouble(),
      accent.toDouble(),
      n == 0 ? .5 : luma / n,
      dark.toARGB32().toDouble(),
      bright.toARGB32().toDouble(),
    ];
  }

  static Future<_BgInfo> _decode(String key) async {
    // 磁盘缓存先命中：宽高、底部色、主色已知，不用再解码一次。
    final meta = await BackgroundCache.readMeta(key);
    if (meta != null) {
      unawaited(BackgroundCache.touch(key));
      if (key.startsWith('http')) {
        Uint8List? bytes;
        try {
          bytes = await BackgroundCache.readBytes(key);
          // 元数据在、字节不在（清理删过 / 上次没下完）：补一次下载。
          bytes ??= await _loadNetworkBytes(key);
        } catch (_) {}
        if (bytes != null) _putBytes(key, bytes);
      }
      final bottom = Color.fromRGBO(meta.r, meta.g, meta.b, 1);
      return _BgInfo(
        key,
        Size(meta.w.toDouble(), meta.h.toDouble()),
        bottom,
        meta.ar == null || meta.ag == null || meta.ab == null
            ? bottom
            : Color.fromRGBO(meta.ar!, meta.ag!, meta.ab!, 1),
      );
    }
    try {
      // 网络图字节先落内存缓存：解码失败时 Flutter 还能自己再解一次。
      final Uint8List data;
      if (key.startsWith('http')) {
        data = await _loadNetworkBytes(key);
        _putBytes(key, data);
      } else {
        data = (await rootBundle.load(key)).buffer.asUint8List();
      }
      final decoded = img.decodeImage(data);
      if (decoded != null) {
        final bottom = _sampleBottom(decoded);
        final accent =
            extractAccentColor(decoded.width, decoded.height, (x, y) {
              final p = decoded.getPixel(x, y);
              return (p.r.toInt(), p.g.toInt(), p.b.toInt());
            })?.toARGB32() ??
            bottom.toARGB32();
        unawaited(
          BackgroundCache.writeMeta(
            key,
            decoded.width,
            decoded.height,
            bottom.r.toInt(),
            bottom.g.toInt(),
            bottom.b.toInt(),
            ar: (accent >> 16) & 0xFF,
            ag: (accent >> 8) & 0xFF,
            ab: accent & 0xFF,
          ),
        );
        return _BgInfo(
          key,
          Size(decoded.width.toDouble(), decoded.height.toDouble()),
          bottom,
          Color(accent),
        );
      }
    } catch (_) {}
    return _BgInfo(
      key,
      Size.zero,
      CitroTimeBackground.baseColor(),
      CitroTimeBackground.baseColor(),
    );
  }

  /// 网络图字节：先读磁盘缓存，没有再下载并写回。
  static Future<Uint8List> _loadNetworkBytes(String url) async {
    final cached = await BackgroundCache.readBytes(url);
    if (cached != null && cached.isNotEmpty) {
      unawaited(BackgroundCache.touch(url));
      return cached;
    }
    final existing = _networkInFlight[url];
    if (existing != null) return existing;
    final future = _fetchNetworkBytes(url);
    _networkInFlight[url] = future;
    unawaited(
      future.then(
        (_) => _networkInFlight.remove(url),
        onError: (_) => _networkInFlight.remove(url),
      ),
    );
    return future;
  }

  static Future<Uint8List> _fetchNetworkBytes(String url) async {
    // Web 上没有 dart:io 的 HttpClient（NetworkAssetBundle 会抛
    // Platform._version），走 http 包；字节缓存与解码逻辑保持一致。
    final bytes = kIsWeb
        ? await http
              .readBytes(Uri.parse(url))
              .timeout(const Duration(seconds: 12))
        : (await NetworkAssetBundle(Uri.parse(url))
                  .load(url)
                  .timeout(const Duration(seconds: 12)))
              .buffer
              .asUint8List();
    if (bytes.isEmpty) throw Exception('background image is empty');
    unawaited(BackgroundCache.writeBytes(url, bytes));
    return bytes;
  }

  /// 取底部 15% 的平均色，作为下方混色的起点。
  static Color _sampleBottom(img.Image decoded) {
    final w = decoded.width;
    final h = decoded.height;
    if (w == 0 || h == 0) return CitroTimeBackground.baseColor();
    var r = 0, g = 0, b = 0, n = 0;
    final y0 = (h * 0.85).floor();
    for (var y = y0; y < h; y++) {
      for (var x = 0; x < w; x += 3) {
        final p = decoded.getPixel(x, y);
        r += p.r.toInt();
        g += p.g.toInt();
        n++;
        b += p.b.toInt();
      }
    }
    if (n == 0) return CitroTimeBackground.baseColor();
    return Color.fromRGBO(r ~/ n, g ~/ n, b ~/ n, 1);
  }

  Widget _softBuild(BuildContext context) {
    final c = context.c;
    final custom = widget.bytes;
    if (custom != null) {
      final image = Image.memory(
        custom,
        fit: BoxFit.cover,
        width: double.infinity,
        height: double.infinity,
        cacheWidth: 48,
        gaplessPlayback: true,
        filterQuality: FilterQuality.high,
      );
      final min = widget.washMin;
      if (min == null) return ColoredBox(color: c.bg, child: image);
      // 自定义背景和内置图走同一套自适应罩面：按图的暗部 / 亮部往上加，
      // 直到「图 + 罩面」读得清字（统计由 infoForBytes 写入）。
      final wash = widget.washColor ?? c.bg;
      return ColoredBox(
        color: c.bg,
        child: ValueListenableBuilder<int>(
          valueListenable: _softRevision,
          builder: (context, _, _) => Stack(
            fit: StackFit.expand,
            children: [
              image,
              ColoredBox(
                color: wash.withValues(
                  alpha: washAlpha('custom', wash, c.dark, min, max: .74),
                ),
              ),
            ],
          ),
        ),
      );
    }
    final key =
        widget.asset ??
        widget.networkUrl ??
        CitroTimeBackground.assetFor(DateTime.now());
    if (_softCache[key] == null) unawaited(softFor(key));
    // 柔化图算好后通过 [_softRevision] 通知所有在等的背景重建，
    // 不依赖单个 State 的回调（页面转场时 State 会被替换）。
    return ValueListenableBuilder<int>(
      valueListenable: _softRevision,
      builder: (context, _, _) {
        final soft = _softCache[key];
        final image = soft == null
            ? const SizedBox.expand()
            : Image.memory(
                soft,
                fit: BoxFit.cover,
                width: double.infinity,
                height: double.infinity,
                gaplessPlayback: true,
                filterQuality: FilterQuality.medium,
              );
        final min = widget.washMin;
        if (min == null) return ColoredBox(color: c.bg, child: image);
        // 自适应罩面直接压在柔化图上：所有沉浸背景共用这一套，可读性一致。
        final wash = widget.washColor ?? c.bg;
        final a = washAlpha(key, wash, c.dark, min);
        return ColoredBox(
          color: c.bg,
          child: Stack(
            fit: StackFit.expand,
            children: [
              image,
              ColoredBox(color: wash.withValues(alpha: a)),
            ],
          ),
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    if (widget.lowRes) return _softBuild(context);
    return FutureBuilder<_BgInfo>(
      future: _future,
      builder: (context, snap) {
        final info = snap.data;
        final size = info?.size ?? Size.zero;
        final url = widget.networkUrl;
        final asset = widget.asset;
        final custom = widget.bytes;
        // 图按原始比例缩到屏宽（不放大），下边缘就是卡片区的起点。
        if (size != Size.zero) {
          final screenW = MediaQuery.sizeOf(context).width;
          final screenH = MediaQuery.sizeOf(context).height;
          final displayW = math.min(size.width, screenW);
          // 图再高也不超过视口的 65%，给卡片区留位置（超出的部分自然被裁掉）。
          final displayH = math.min(
            size.height * (displayW / size.width),
            screenH * 0.55,
          );
          WidgetsBinding.instance.addPostFrameCallback((_) {
            if (CitroBlendImage.bottomEdge.value != displayH) {
              CitroBlendImage.bottomEdge.value = displayH;
            }
          });
        }
        // 图没盖到的下方区域用奶米 #F9EDD7，和卡片区连成一整块。
        // 网络图优先用缓存字节上屏（MemoryImage），避免二次下载。
        final bytes = url != null ? _bytesCache[url] : null;
        // ratio3x4：图片完整可见（contain）并居中，其余区域露底色。
        final fit = widget.cover
            ? BoxFit.cover
            : (widget.ratio3x4 ? BoxFit.contain : BoxFit.scaleDown);
        final alignment = widget.cover || widget.ratio3x4
            ? Alignment.center
            : Alignment.topCenter;
        // 图没盖到的下方区域用奶米 #F9EDD7，和卡片区连成一整块。
        // 网络图优先用缓存字节上屏（MemoryImage），避免二次下载。
        final decodeW = widget.lowRes ? 40 : 512;
        final quality = widget.lowRes
            ? FilterQuality.high
            : FilterQuality.medium;
        Widget? placed;
        if (custom != null) {
          placed = Image.memory(
            custom,
            fit: fit,
            alignment: alignment,
            cacheWidth: decodeW,
            filterQuality: quality,
            errorBuilder: (_, _, _) => const SizedBox.shrink(),
          );
        } else if (asset != null) {
          placed = Image.asset(
            asset,
            fit: fit,
            alignment: alignment,
            cacheWidth: decodeW,
            filterQuality: quality,
            errorBuilder: (_, _, _) => const SizedBox.shrink(),
          );
        } else if (url != null && bytes != null) {
          placed = Image.memory(
            bytes,
            fit: fit,
            alignment: alignment,
            cacheWidth: decodeW,
            filterQuality: quality,
            errorBuilder: (_, _, _) => const SizedBox.shrink(),
          );
        } else if (url != null && info != null) {
          placed = Image.network(
            url,
            fit: fit,
            alignment: alignment,
            cacheWidth: decodeW,
            filterQuality: quality,
            errorBuilder: (_, _, _) => const SizedBox.shrink(),
          );
        } else if (url != null) {
          // 还在解码 / 下载：先露底色，避免 Image.network 重复下一次。
          placed = const SizedBox.shrink();
        } else {
          placed = Image.asset(
            info?.asset ?? CitroTimeBackground.assetFor(DateTime.now()),
            fit: fit,
            alignment: alignment,
            cacheWidth: decodeW,
            filterQuality: quality,
            errorBuilder: (_, _, _) => const SizedBox.shrink(),
          );
        }
        if (widget.ratio3x4) {
          placed = Center(
            child: AspectRatio(aspectRatio: 3 / 4, child: placed),
          );
        }
        return ColoredBox(
          color: context.c.bg,
          child: Stack(fit: StackFit.expand, children: [placed]),
        );
      },
    );
  }
}

/// 随时段变化的柔光背景图（清晨 / 白天 / 傍晚 / 夜晚）。
///
/// 首页、计划、游戏、社区共用这一套：图很柔，只负责给页面一点情绪，
/// 跨小时自动换。没有别的效果（模糊由外层 [CitroAmbientBackground] 加）。
class CitroTimeBackground extends StatefulWidget {
  const CitroTimeBackground({super.key});

  /// 四个时段的背景图资源；首页双击切换没有卡面时用这一组兜底。
  static const List<String> assets = [
    'assets/images/backgrounds/dawn.webp',
    'assets/images/backgrounds/day.webp',
    'assets/images/backgrounds/dusk.webp',
    'assets/images/backgrounds/night.webp',
  ];

  static String assetFor(DateTime now) {
    final h = now.hour;
    if (h >= 5 && h < 8) return assets[0];
    if (h >= 8 && h < 17) return assets[1];
    if (h >= 17 && h < 20) return assets[2];
    return assets[3];
  }

  /// 背景图还没解码出来时的底色，顺便保证任何主题下都不会闪黑。
  static Color baseColor() {
    final h = DateTime.now().hour;
    if (h >= 5 && h < 8) return const Color(0xFFFDE3C8);
    if (h >= 8 && h < 17) return const Color(0xFFFAEEDC);
    if (h >= 17 && h < 20) return const Color(0xFFF8C4A8);
    return const Color(0xFF2A2E40);
  }

  @override
  State<CitroTimeBackground> createState() => _CitroTimeBackgroundState();
}

class _CitroTimeBackgroundState extends State<CitroTimeBackground> {
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    // 每分钟看一眼，跨小时就换图。
    _timer = Timer.periodic(const Duration(minutes: 1), (_) {
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return const CitroBlendImage();
  }
}



/// 环境背景：`material/backdrop` 里的 12 张图随机轮换（启动随机一张，
/// 首页双击再随机换一张），深色模式用每张图配套的夜色版；
/// 用户在设置页换的自定义图优先。
///
/// 2026-12-10 起不再有卡面随机背景与时段背景图那套旧机制。
/// 旧的模糊 / 罩面 / 压暗参数保留在构造函数里只为兼容调用点。
class CitroAmbientBackground extends StatefulWidget {
  /// 是否对背景图做高斯模糊（不再生效）。
  final bool blurred;

  /// 模糊强度（sigma，不再生效）。
  final double blurSigma;

  /// 是否铺一层主题自适应的罩面（不再生效）。
  final bool scrim;

  /// 强制使用深色罩面（不再生效）。
  final bool darkScrim;

  /// 深色模式下再压暗一档（不再生效）。
  final double dim;

  /// 背景图铺满容器。
  final bool cover;

  /// 背景图按 3:4 居中摆放。
  final bool ratio3x4;

  /// 低清放大当模糊用。
  final bool lowRes;

  /// 自适应罩面。
  final double? washMin;
  final Color? washColor;

  const CitroAmbientBackground({
    super.key,
    this.blurred = false,
    this.blurSigma = 18,
    this.scrim = true,
    this.darkScrim = false,
    this.dim = 0,
    this.cover = false,
    this.ratio3x4 = false,
    this.lowRes = false,
    this.washMin,
    this.washColor,
  });

  /// 兼容旧测试：背景改成 12 张图轮换，这个字段不再影响画面。
  static String? debugTimeAsset;

  /// 兼容旧调用点：背景图上不再额外压暗。
  static const double darkBackdropDim = .35;
  static const double lightBackdropDim = .07;
  static const double lightScrimDim = .05;

  /// 进入主界面前把自定义背景读回来（登录页等待用）。
  static Future<void> prepare({BuildContext? context}) =>
      _CitroAmbientBackgroundState.prepare(context: context);

  /// 把当前背景图预载进内存缓存。
  static void precache(BuildContext context) =>
      _CitroAmbientBackgroundState.precache(context);

  /// 设置页换背景：把用户选的图设为整页自定义背景。
  static Future<void> setCustom(Uint8List bytes) =>
      _CitroAmbientBackgroundState.setCustom(bytes);

  /// 恢复默认：回到 12 张图的轮换。
  static void clearCustom() => _CitroAmbientBackgroundState.clearCustom();

  /// 首页双击：随机换一张背景（自定义图会被退回内置轮换）。
  static void switchRandom() => _CitroAmbientBackgroundState.switchRandom();

  @override
  State<CitroAmbientBackground> createState() => _CitroAmbientBackgroundState();
}

class _CitroAmbientBackgroundState extends State<CitroAmbientBackground> {
  /// 用户在设置页换的自定义图；非空时优先于轮换图。
  static Uint8List? _customBytes;
  static Future<void>? _customLoad;

  /// 自定义图变化时 +1，所有 [CitroAmbientBackground] 一起重建。
  static final ValueNotifier<int> _revision = ValueNotifier(0);

  /// 同步「有没有自定义图」与「背景偏不偏暗」两个全局开关。
  static void _sync() {
    citroBackdropActive.value = _customBytes != null;
    CitroDayCycle.customActive = _customBytes != null;
    if (_customBytes == null) {
      _applyPalette();
    }
    CitroDayCycle.sync();
  }

  /// 背景取色：主题强调色一族跟着当前背景图走。
  static void _applyPalette() {
    AmbientPalette.apply(Color(CitroDayCycle.backdrop.accent));
  }

  /// 启动时从 Application Support 读回自定义背景。
  static Future<void> ensureCustomLoaded() => _customLoad ??= _readCustom();

  static Future<void> _readCustom() async {
    try {
      final bytes = await HomeBackgroundStore.read();
      if (bytes == null || bytes.isEmpty) {
        _sync();
        return;
      }
      _customBytes = bytes;
      _sync();
      _revision.value++;
      unawaited(_applyCustomInfo(bytes));
    } catch (_) {
      // 读失败就当没有自定义背景，轮换图照常显示。
      _sync();
    }
  }

  /// 量一张自定义图的暗部 / 亮部（自适应罩面用）与主色。
  static Future<void> _applyCustomInfo(Uint8List bytes) async {
    try {
      final info = await _CitroBlendImageState.infoForBytes(bytes);
      if (!identical(_customBytes, bytes)) return;
      CitroDayCycle.sync();
      AmbientPalette.apply(info.accent);
    } catch (_) {}
  }

  /// 设置页换图：压缩、立即上屏，并持久化到 Application Support。
  static Future<void> setCustom(Uint8List raw) async {
    final bytes = await compute(_compressBackground, raw);
    _customBytes = bytes;
    _sync();
    _revision.value++;
    await HomeBackgroundStore.write(bytes);
    await _applyCustomInfo(bytes);
  }

  /// 恢复 12 张图轮换。
  static void clearCustom() {
    if (_customBytes == null) {
      _sync();
      return;
    }
    _customBytes = null;
    _sync();
    _revision.value++;
    unawaited(HomeBackgroundStore.clear());
  }

  /// 首页双击：随机换一张背景。
  ///
  /// 换的是 12 张内置图里随机的一张（一定与当前不同）；如果当前是自定义图，
  /// 先退回内置轮换再换，双击永远有反馈。
  static void switchRandom() {
    if (_customBytes != null) {
      _customBytes = null;
      unawaited(HomeBackgroundStore.clear());
      _revision.value++;
    }
    CitroDayCycle.nextRandom();
    _sync();
  }

  /// 大图解码、旋转、缩放、JPEG 编码都在后台 isolate 完成。
  static Uint8List _compressBackground(Uint8List raw) {
    final decoded = img.decodeImage(raw);
    if (decoded == null) throw const FormatException('无法读取这张背景图');
    final source = img.bakeOrientation(decoded);
    final longest = math.max(source.width, source.height);
    final resized = longest > 2000
        ? img.copyResize(
            source,
            width: math.max(1, (source.width * 2000 / longest).round()),
            height: math.max(1, (source.height * 2000 / longest).round()),
            interpolation: img.Interpolation.linear,
          )
        : source;
    return Uint8List.fromList(img.encodeJpg(resized, quality: 88));
  }

  static Future<void>? _prepareFuture;

  /// 登录页进入主界面前调用：把自定义背景读回来。
  static Future<void> prepare({BuildContext? context}) {
    final existing = _prepareFuture;
    if (existing != null) return existing;
    final future = ensureCustomLoaded();
    _prepareFuture = future;
    if (context != null) {
      return future.then((_) {
        if (context.mounted) precache(context);
      });
    }
    return future;
  }

  /// 把当前背景图提前塞进 Flutter 的 [ImageCache]，首帧不再现场解码。
  static void precache(BuildContext context) {
    if (!context.mounted) return;
    final custom = _customBytes;
    if (custom != null) {
      unawaited(precacheImage(MemoryImage(custom), context, onError: (_, _) {}));
      return;
    }
    final asset = 'assets/images/backdrop/${CitroDayCycle.backdrop.light}';
    unawaited(precacheImage(AssetImage(asset), context, onError: (_, _) {}));
  }

  @override
  void initState() {
    super.initState();
    _revision.addListener(_onRevision);
    // 跨档换图时主题色也要跟着重新取色。
    CitroDayCycle.revision.addListener(_onTick);
    unawaited(ensureCustomLoaded());
  }

  void _onTick() {
    if (_customBytes == null) _applyPalette();
  }

  void _onRevision() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    _revision.removeListener(_onRevision);
    CitroDayCycle.revision.removeListener(_onTick);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    // 分钟级刷新：跨档时换图；自定义图换图时也走同一个 builder。
    return ValueListenableBuilder<int>(
      valueListenable: CitroDayCycle.revision,
      builder: (context, _, _) {
        final custom = _customBytes;
        if (custom != null) return _customBackdrop(custom);
        final info = CitroDayCycle.backdrop;
        final name = context.c.dark ? info.dark : info.light;
        // 图还没解码完时先垫一层主题底色，避免首帧闪黑 / 闪透明。
        // 整屏背景单独成层：页面内容（卡片倾斜、切 Tab、滚动）重绘时不用跟着
        // 重新光栅化这张全屏图，Android 上省下的最多。
        return RepaintBoundary(
          child: ColoredBox(
            color: context.c.bg,
            child: AnimatedSwitcher(
              duration: const Duration(milliseconds: 600),
              child: Image.asset(
                'assets/images/backdrop/$name',
                key: ValueKey(name),
                fit: BoxFit.cover,
                width: double.infinity,
                height: double.infinity,
                gaplessPlayback: true,
                errorBuilder: (_, _, _) => const SizedBox.shrink(),
              ),
            ),
          ),
        );
      },
    );
  }

  Widget _customBackdrop(Uint8List bytes) {
    final c = context.c;
    // 自定义图一律铺一层**自适应罩面**：按图的暗部（浅色模式）/ 亮部（深色
    // 模式）往上加主题底色，直到「图 + 罩面」读得清字。内置的 12 张图是专门
    // 调过的柔光图，自定义图什么都有 —— 不铺罩面就会出现大片的字看不清。
    return RepaintBoundary(
      child: ValueListenableBuilder<int>(
        valueListenable: _CitroBlendImageState.softRevision,
        builder: (context, _, _) {
          final a = _CitroBlendImageState.washAlpha(
            'custom',
            c.bg,
            c.dark,
            0,
            max: .74,
          );
          return Stack(
            fit: StackFit.expand,
            children: [
              Image.memory(
                bytes,
                fit: BoxFit.cover,
                width: double.infinity,
                height: double.infinity,
                gaplessPlayback: true,
                errorBuilder: (_, _, _) => const SizedBox.shrink(),
              ),
              if (a > 0) ColoredBox(color: c.bg.withValues(alpha: a)),
            ],
          );
        },
      ),
    );
  }
}

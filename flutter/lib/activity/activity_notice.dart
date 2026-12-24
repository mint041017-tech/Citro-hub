import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';

import '../app_keys.dart';
import '../pages/in_app_web.dart';
import '../services/platform.dart' as platform;
import '../services/prefs.dart';
import '../theme/app_theme.dart';
import '../theme/tokens.dart';
import '../widgets/modal.dart';
import 'activity_model.dart';

class ActivityNoticePoint {
  final String title;
  final String desc;

  const ActivityNoticePoint({required this.title, this.desc = ''});

  factory ActivityNoticePoint.fromJson(Object? raw) {
    if (raw is String) return ActivityNoticePoint(title: raw.trim());
    if (raw is Map) {
      return ActivityNoticePoint(
        title: '${raw['title'] ?? ''}'.trim(),
        desc: '${raw['desc'] ?? ''}'.trim(),
      );
    }
    return const ActivityNoticePoint(title: '');
  }
}

/// 远程下发的启动活动指引弹窗配置（`notice.json`）。
///
/// 只需修改 `version` 就能让所有用户再次收到弹窗；`enabled: false` 立即停止推送。
class ActivityNoticeConfig {
  final String version;
  final bool enabled;
  final String title;
  final String subtitle;
  final String emoji;
  final String accentHex;
  final String softHex;
  final String imageUrl;
  final List<ActivityNoticePoint> points;
  final String primaryText;
  final String primaryRoute;
  final String primaryActivityKey;
  final String primaryUrl;
  final String secondaryText;
  final String footer;

  const ActivityNoticeConfig({
    required this.version,
    required this.title,
    this.enabled = true,
    this.subtitle = '',
    this.emoji = '❄️',
    this.accentHex = '#B8432A',
    this.softHex = '#FCEBE6',
    this.imageUrl = '',
    this.points = const [],
    this.primaryText = '去看看',
    this.primaryRoute = '',
    this.primaryActivityKey = '',
    this.primaryUrl = '',
    this.secondaryText = '稍后再看',
    this.footer = '',
  });

  factory ActivityNoticeConfig.fromJson(Map<String, dynamic> j) {
    final version = _s(j['version'], '', 64);
    final title = _s(j['title'], '', 40);
    if (version.isEmpty) {
      throw const FormatException('activity notice requires version');
    }
    if (title.isEmpty) {
      throw const FormatException('activity notice requires title');
    }
    final pts = <ActivityNoticePoint>[];
    final rawPoints = j['points'];
    if (rawPoints is List) {
      for (final item in rawPoints.take(6)) {
        final p = ActivityNoticePoint.fromJson(item);
        if (p.title.isNotEmpty) pts.add(p);
      }
    }
    final route = _s(j['primaryRoute'], '', 120);
    final url = _s(j['primaryUrl'], '', 512);
    final rawText = j['primaryText'];
    final trimmedPrimary = rawText is String ? rawText.trim() : '';
    final primaryText = trimmedPrimary.isNotEmpty
        ? (trimmedPrimary.length > 20
              ? trimmedPrimary.substring(0, 20)
              : trimmedPrimary)
        : (route.isNotEmpty || url.isNotEmpty ? '去看看' : '知道啦');
    final rawSec = j['secondaryText'];
    return ActivityNoticeConfig(
      version: version,
      title: title,
      enabled: j['enabled'] is bool ? j['enabled'] as bool : true,
      subtitle: _s(j['subtitle'], '', 80),
      emoji: _s(j['emoji'], '❄️', 8),
      accentHex: _s(j['accentHex'], '#B8432A', 16),
      softHex: _s(j['softHex'], '#FCEBE6', 16),
      imageUrl: _s(j['imageUrl'], '', 512),
      points: pts,
      primaryText: primaryText,
      primaryRoute: route,
      primaryActivityKey: _s(j['primaryActivityKey'], '', 24),
      primaryUrl: url,
      secondaryText: rawSec is String ? _s(rawSec, '', 20) : '稍后再看',
      footer: _s(j['footer'], '', 100),
    );
  }

  Color get accent => parseActivityColor(accentHex, const Color(0xFFB8432A));
  Color get soft =>
      parseActivityColor(softHex, const Color(0xFFFCEBE6)).withValues(alpha: 1);

  bool get hasPrimaryTarget => primaryRoute.isNotEmpty || primaryUrl.isNotEmpty;

  static String _s(Object? v, String fallback, int maxLen) {
    final s = (v is String ? v : '${v ?? ''}').trim();
    if (s.isEmpty || s == 'null') return fallback;
    return s.length <= maxLen ? s : s.substring(0, maxLen);
  }
}

class ActivityNoticeService {
  ActivityNoticeService({
    http.Client? client,
    String? manifestUrl,
    bool loadCache = true,
  }) : _client = client ?? http.Client(),
       _ownsClient = client == null,
       manifestUrl = manifestUrl ?? defaultManifestUrl {
    if (loadCache) _restoreCache();
  }

  static final ActivityNoticeService instance = ActivityNoticeService._shared();
  ActivityNoticeService._shared() : this();

  static const defaultManifestUrl = String.fromEnvironment(
    'NOTICE_MANIFEST_URL',
    defaultValue: 'https://obs.citro.cn/activity/notice.json',
  );

  static const mainTabPaths = <String>{'/home', '/plan', '/games', '/trash'};

  final http.Client _client;
  final bool _ownsClient;
  final String manifestUrl;

  ActivityNoticeConfig? _cached;
  ActivityNoticeConfig? get cached => _cached;

  DateTime? _lastAttempt;
  Future<ActivityNoticeConfig?>? _inflight;
  static const minInterval = Duration(seconds: 60);

  static bool _launchChecked = false;
  bool _dialogOpen = false;

  void _restoreCache() {
    try {
      final raw = Prefs.getString(PrefKeys.activityNoticeCache);
      if (raw == null || raw.isEmpty) return;
      final decoded = jsonDecode(raw);
      if (decoded is Map<String, dynamic>) {
        _cached = ActivityNoticeConfig.fromJson(decoded);
      }
    } catch (_) {}
  }

  void _saveCache(String raw, ActivityNoticeConfig cfg) {
    _cached = cfg;
    try {
      unawaited(
        Future<void>.sync(
          () => Prefs.setString(PrefKeys.activityNoticeCache, raw),
        ).catchError((_) {}),
      );
    } catch (_) {}
  }

  Uri _bustedUri() {
    final base = Uri.parse(manifestUrl);
    final q = Map<String, String>.from(base.queryParameters);
    q['_cb'] = DateTime.now().microsecondsSinceEpoch.toString();
    return base.replace(queryParameters: q);
  }

  Future<ActivityNoticeConfig?> fetchLatest({bool force = false}) {
    final running = _inflight;
    if (running != null) return running;
    final last = _lastAttempt;
    if (!force &&
        last != null &&
        DateTime.now().difference(last) < minInterval) {
      return Future<ActivityNoticeConfig?>.value(_cached);
    }
    _lastAttempt = DateTime.now();
    final future = _doFetch();
    _inflight = future;
    return future.whenComplete(() {
      if (identical(_inflight, future)) _inflight = null;
    });
  }

  Future<ActivityNoticeConfig?> _doFetch() async {
    try {
      final res = await _client
          .get(_bustedUri())
          .timeout(const Duration(seconds: 8));
      if (res.statusCode != 200) return _cached;
      final decoded = jsonDecode(utf8.decode(res.bodyBytes));
      if (decoded is! Map<String, dynamic>) return _cached;
      final cfg = ActivityNoticeConfig.fromJson(decoded);
      _saveCache(utf8.decode(res.bodyBytes), cfg);
      return cfg;
    } catch (_) {
      return _cached;
    }
  }

  bool shouldShow(ActivityNoticeConfig? cfg) {
    if (cfg == null || !cfg.enabled) return false;
    try {
      final seen = Prefs.getString(PrefKeys.activityNoticeSeenVersion);
      return cfg.version != seen;
    } catch (_) {
      return true;
    }
  }

  void markSeen(String version) {
    try {
      unawaited(
        Future<void>.sync(
          () => Prefs.setString(PrefKeys.activityNoticeSeenVersion, version),
        ).catchError((_) {}),
      );
    } catch (_) {}
  }

  /// 首次进入新版 App 后静默检查一次；避开启动动画、权限弹窗、更新弹窗与二级页面。
  Future<void> checkAndShowOnLaunch(BuildContext context) async {
    if (platform.isTest || _launchChecked) return;
    _launchChecked = true;
    await Future<void>.delayed(const Duration(milliseconds: 1600));
    if (!context.mounted) return;
    if (!_canPresentOn(context)) {
      await Future<void>.delayed(const Duration(milliseconds: 4200));
      if (!context.mounted || !_canPresentOn(context)) return;
    }
    final cfg = await fetchLatest();
    if (!context.mounted || !shouldShow(cfg) || _dialogOpen) return;
    if (!_canPresentOn(context)) return;
    markSeen(cfg!.version);
    await showNow(context, cfg);
  }

  bool _canPresentOn(BuildContext context) {
    if (!context.mounted) return false;
    final route = citroActiveRoute.value;
    if (route != null && route.isNotEmpty) {
      final path = route.split('?').first;
      if (!mainTabPaths.contains(path)) return false;
    }
    final nav = Navigator.of(context, rootNavigator: true);
    if (nav.canPop()) return false;
    return true;
  }

  Future<void> showNow(BuildContext context, ActivityNoticeConfig cfg) async {
    if (_dialogOpen) return;
    _dialogOpen = true;
    final hostContext = context;
    try {
      await showCitroDialog<void>(
        context,
        dismissible: true,
        builder: (dialogCtx) => ActivityNoticeDialog(
          config: cfg,
          onPrimary: () => _handlePrimary(dialogCtx, hostContext, cfg),
          onSecondary: () {
            final nav = Navigator.of(dialogCtx);
            if (nav.canPop()) nav.pop();
          },
        ),
      );
    } finally {
      _dialogOpen = false;
    }
  }

  void _handlePrimary(
    BuildContext dialogCtx,
    BuildContext hostContext,
    ActivityNoticeConfig cfg,
  ) {
    final rootNav = Navigator.of(hostContext, rootNavigator: true);
    if (Navigator.of(dialogCtx).canPop()) Navigator.of(dialogCtx).pop();
    if (cfg.primaryUrl.startsWith('http://') ||
        cfg.primaryUrl.startsWith('https://')) {
      if (hostContext.mounted) {
        unawaited(openCitroPage(hostContext, cfg.primaryUrl, title: cfg.title));
      }
      return;
    }
    if (cfg.primaryRoute.isNotEmpty) {
      unawaited(
        Future<void>.delayed(Duration.zero, () {
          rootNav.pushNamed(
            cfg.primaryRoute,
            arguments: cfg.primaryActivityKey.isNotEmpty
                ? <String, Object?>{'key': cfg.primaryActivityKey}
                : null,
          );
        }),
      );
    }
  }

  void dispose() {
    if (_ownsClient) _client.close();
  }
}

class ActivityNoticeDialog extends StatelessWidget {
  final ActivityNoticeConfig config;
  final VoidCallback onPrimary;
  final VoidCallback onSecondary;

  const ActivityNoticeDialog({
    super.key,
    required this.config,
    required this.onPrimary,
    required this.onSecondary,
  });

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final accent = config.accent;
    final soft = config.soft;
    return PaperDialog(
      maxWidth: 412,
      showClose: true,
      padding: const EdgeInsets.fromLTRB(20, 40, 20, 20),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
                colors: [
                  soft,
                  Color.alphaBlend(accent.withValues(alpha: .10), soft),
                ],
              ),
              borderRadius: BorderRadius.circular(20),
              border: Border.all(color: accent.withValues(alpha: .16)),
            ),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  width: 48,
                  height: 48,
                  decoration: BoxDecoration(
                    color: Colors.white.withValues(alpha: .78),
                    borderRadius: BorderRadius.circular(15),
                  ),
                  child: Center(
                    child: Text(
                      config.emoji,
                      style: const TextStyle(fontSize: 26, height: 1),
                    ),
                  ),
                ),
                const SizedBox(width: 13),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        config.title,
                        style: context.heading(
                          size: 20,
                          color: c.ink,
                          height: 1.2,
                          letterSpacing: -.3,
                        ),
                      ),
                      if (config.subtitle.isNotEmpty) ...[
                        const SizedBox(height: 5),
                        Text(
                          config.subtitle,
                          style: context.body(
                            size: 12.5,
                            color: c.inkSoft,
                            height: 1.4,
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
              ],
            ),
          ),
          if (config.imageUrl.startsWith('http://') ||
              config.imageUrl.startsWith('https://')) ...[
            const SizedBox(height: 12),
            ClipRRect(
              borderRadius: BorderRadius.circular(16),
              child: Image.network(
                config.imageUrl,
                height: 148,
                width: double.infinity,
                fit: BoxFit.cover,
                errorBuilder: (_, _, _) => const SizedBox.shrink(),
              ),
            ),
          ],
          if (config.points.isNotEmpty) ...[
            const SizedBox(height: 14),
            Container(
              padding: const EdgeInsets.fromLTRB(14, 14, 14, 14),
              decoration: BoxDecoration(
                color: c.surface2,
                borderRadius: BorderRadius.circular(18),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  for (var i = 0; i < config.points.length; i++) ...[
                    if (i > 0) const SizedBox(height: 12),
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Container(
                          width: 23,
                          height: 23,
                          decoration: BoxDecoration(
                            color: soft,
                            shape: BoxShape.circle,
                          ),
                          child: Center(
                            child: Text(
                              '${i + 1}',
                              style: context.body(
                                size: 11.5,
                                weight: CitroType.strong,
                                color: accent,
                                height: 1,
                              ),
                            ),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                config.points[i].title,
                                style: context.heading(
                                  size: 14.5,
                                  color: c.ink,
                                  height: 1.25,
                                ),
                              ),
                              if (config.points[i].desc.isNotEmpty) ...[
                                const SizedBox(height: 3),
                                Text(
                                  config.points[i].desc,
                                  style: context.body(
                                    size: 12.5,
                                    color: c.inkSoft,
                                    height: 1.45,
                                  ),
                                ),
                              ],
                            ],
                          ),
                        ),
                      ],
                    ),
                  ],
                ],
              ),
            ),
          ],
          const SizedBox(height: 18),
          if (config.secondaryText.isNotEmpty) ...[
            Row(
              crossAxisAlignment: CrossAxisAlignment.center,
              children: [
                Expanded(
                  child: SizedBox(
                    height: 48,
                    child: OutlinedButton(
                      onPressed: onSecondary,
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size(0, 48),
                        padding: const EdgeInsets.symmetric(horizontal: 8),
                        foregroundColor: c.ink2,
                        side: BorderSide(color: c.line),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(999),
                        ),
                      ),
                      child: Text(
                        config.secondaryText,
                        maxLines: 1,
                        softWrap: false,
                        overflow: TextOverflow.visible,
                        textAlign: TextAlign.center,
                        style: context.body(size: 13, weight: CitroType.medium),
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: SizedBox(
                    height: 48,
                    child: _PrimaryButton(
                      text: config.primaryText,
                      accent: accent,
                      onTap: onPrimary,
                    ),
                  ),
                ),
              ],
            ),
          ] else
            SizedBox(
              width: double.infinity,
              height: 48,
              child: _PrimaryButton(
                text: config.primaryText,
                accent: accent,
                onTap: onPrimary,
              ),
            ),
          if (config.footer.isNotEmpty) ...[
            const SizedBox(height: 10),
            Text(
              config.footer,
              textAlign: TextAlign.center,
              style: context.body(size: 11, color: c.inkSoft, height: 1.3),
            ),
          ],
        ],
      ),
    );
  }
}

class _PrimaryButton extends StatelessWidget {
  final String text;
  final Color accent;
  final VoidCallback onTap;

  const _PrimaryButton({
    required this.text,
    required this.accent,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return FilledButton(
      onPressed: onTap,
      style: FilledButton.styleFrom(
        minimumSize: const Size(0, 48),
        padding: const EdgeInsets.symmetric(horizontal: 8),
        backgroundColor: accent,
        foregroundColor: Colors.white,
        elevation: 0,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(999)),
      ),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.center,
        mainAxisSize: MainAxisSize.min,
        children: [
          Flexible(
            child: Text(
              text,
              maxLines: 1,
              softWrap: false,
              overflow: TextOverflow.visible,
              style: context.body(
                size: 13.5,
                weight: CitroType.strong,
                color: Colors.white,
              ),
            ),
          ),
          const SizedBox(width: 4),
          const Icon(
            Icons.arrow_forward_rounded,
            size: 15,
            color: Colors.white,
          ),
        ],
      ),
    );
  }
}

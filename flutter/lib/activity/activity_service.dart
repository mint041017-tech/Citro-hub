import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import '../services/prefs.dart';
import 'activity_model.dart';

/// 活动配置热更新总线：从远程拉取 `current.json`，缓存最近一次成功结果。
///
/// 更新时机：
/// - 首页活动卡片挂载时静默拉一次（60 秒内节流，不阻塞首帧）；
/// - 点击卡片时立即强刷（异步，不卡跳转）；
/// - 全屏活动页下拉或点顶栏刷新按钮时强制刷新。
class ActivityService extends ChangeNotifier {
  ActivityService({
    http.Client? client,
    String? manifestUrl,
    bool loadCache = true,
  }) : _client = client ?? http.Client(),
       _ownsClient = client == null,
       manifestUrl = manifestUrl ?? defaultManifestUrl {
    _manifest = ActivityManifest.fallback;
    if (loadCache) _restoreCache();
  }

  static final ActivityService instance = ActivityService._shared();
  ActivityService._shared() : this();

  static const defaultManifestUrl = String.fromEnvironment(
    'ACTIVITY_MANIFEST_URL',
    defaultValue: 'https://obs.citro.cn/activity/current.json',
  );

  final http.Client _client;
  final bool _ownsClient;
  final String manifestUrl;

  late ActivityManifest _manifest;
  ActivityManifest get manifest => _manifest;

  bool _usingRemote = false;
  bool get usingRemote => _usingRemote;

  bool _refreshing = false;
  bool get refreshing => _refreshing;

  DateTime? _lastAttempt;
  Future<bool>? _inflight;

  static const minInterval = Duration(seconds: 60);

  void _restoreCache() {
    try {
      final raw = Prefs.getString(PrefKeys.activityManifestCache);
      if (raw == null || raw.isEmpty) return;
      final decoded = jsonDecode(raw);
      if (decoded is Map<String, dynamic>) {
        _manifest = ActivityManifest.fromJson(decoded);
        _usingRemote = true;
      }
    } catch (_) {
      // 未初始化 Prefs、旧缓存损坏或字段不合法时静默退回内置清单。
    }
  }

  void _saveCache(String raw) {
    try {
      unawaited(
        Future<void>.sync(
          () => Prefs.setString(PrefKeys.activityManifestCache, raw),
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

  /// 返回 true 表示本次拉到了新的远程配置；网络失败/超时/数据非法返回 false。
  Future<bool> refresh({bool force = false}) {
    final running = _inflight;
    if (running != null) return running;
    final last = _lastAttempt;
    if (!force &&
        last != null &&
        DateTime.now().difference(last) < minInterval) {
      return Future<bool>.value(false);
    }
    _lastAttempt = DateTime.now();
    final future = _doRefresh();
    _inflight = future;
    return future.whenComplete(() {
      if (identical(_inflight, future)) _inflight = null;
    });
  }

  Future<bool> _doRefresh() async {
    _refreshing = true;
    notifyListeners();
    try {
      // 注意不能自定义 cache-control 等非简单请求头：跨域会触发 OPTIONS 预检，
      // 而 OBS / 静态 Nginx 对预检常不返回 CORS 头导致整次请求被拦。靠 _cb 查询参数防缓存即可。
      final res = await _client
          .get(_bustedUri())
          .timeout(const Duration(seconds: 8));
      if (res.statusCode != 200) return false;
      final raw = utf8.decode(res.bodyBytes);
      final decoded = jsonDecode(raw);
      if (decoded is! Map<String, dynamic>) return false;
      final next = ActivityManifest.fromJson(decoded);
      _manifest = next;
      _usingRemote = true;
      _saveCache(raw);
      return true;
    } catch (_) {
      return false;
    } finally {
      _refreshing = false;
      notifyListeners();
    }
  }

  @visibleForTesting
  void applyForTest(ActivityManifest manifest) {
    _manifest = manifest;
    _usingRemote = true;
    notifyListeners();
  }

  @override
  void dispose() {
    if (_ownsClient) _client.close();
    super.dispose();
  }
}

import 'dart:async';
import 'dart:js_interop';
import 'dart:ui_web' as ui_web;

import 'package:material_ui/material_ui.dart';
import 'package:web/web.dart' as web;

import 'activity_auth_payload.dart';

/// Flutter Web 端全屏活动 H5 容器（同源或允许 iframe 的 H5 直接嵌入，自动投递 Citro 登录态）。
class ActivityWebEmbed extends StatefulWidget {
  final String url;
  final VoidCallback? onLoaded;

  const ActivityWebEmbed({super.key, required this.url, this.onLoaded});

  @override
  State<ActivityWebEmbed> createState() => _ActivityWebEmbedState();
}

class _ActivityWebEmbedState extends State<ActivityWebEmbed> {
  late final String _viewType =
      'citro-activity-${DateTime.now().microsecondsSinceEpoch}';
  late final web.HTMLIFrameElement _iframe;
  late final JSFunction _loadListener;
  final List<Timer> _timers = [];
  String _authScript = '';

  @override
  void initState() {
    super.initState();
    _authScript = buildActivityAuthScript();
    _iframe = web.HTMLIFrameElement()
      ..style.border = 'none'
      ..style.width = '100%'
      ..style.height = '100%'
      ..title = 'Citro 活动';
    _loadListener = (() {
      _deliverAuth();
      _scheduleFollowUps();
      widget.onLoaded?.call();
    }).toJS;
    _iframe.addEventListener('load', _loadListener);
    _iframe.src = widget.url;
    ui_web.platformViewRegistry.registerViewFactory(
      _viewType,
      (int viewId) => _iframe,
    );
    _scheduleFollowUps();
  }

  void _scheduleFollowUps() {
    for (final t in _timers) {
      t.cancel();
    }
    _timers.clear();
    for (final ms in [150, 400, 1000, 2200]) {
      _timers.add(
        Timer(Duration(milliseconds: ms), () {
          if (mounted) _deliverAuth();
        }),
      );
    }
  }

  void _deliverAuth() {
    final script = _authScript.isEmpty
        ? buildActivityAuthScript()
        : _authScript;
    if (script.isEmpty) return;
    try {
      final win = _iframe.contentWindow;
      if (win != null) {
        final token = activityAuthToken();
        final name = activityAuthName();
        final origin = Uri.tryParse(widget.url)?.origin ?? '';
        win.postMessage(
          <String, Object?>{
            '__citroAuth': 1,
            'token': token,
            'userName': name,
          }.jsify(),
          (origin.isEmpty ? '*' : origin).toJS,
        );
      }
    } catch (_) {}
  }

  @override
  void didUpdateWidget(covariant ActivityWebEmbed oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.url != widget.url) {
      _authScript = buildActivityAuthScript();
      _iframe.src = widget.url;
      _scheduleFollowUps();
    }
  }

  @override
  void dispose() {
    for (final t in _timers) {
      t.cancel();
    }
    _iframe.removeEventListener('load', _loadListener);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return HtmlElementView(viewType: _viewType);
  }
}

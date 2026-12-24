import 'dart:collection';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';

import 'activity_auth_payload.dart';

/// 原生端全屏活动 H5 容器（无地址栏沉浸展示，自动同步 Citro 登录态）。
class ActivityWebEmbed extends StatefulWidget {
  final String url;
  final VoidCallback? onLoaded;

  const ActivityWebEmbed({super.key, required this.url, this.onLoaded});

  @override
  State<ActivityWebEmbed> createState() => _ActivityWebEmbedState();
}

class _ActivityWebEmbedState extends State<ActivityWebEmbed> {
  InAppWebViewController? _controller;
  late String _authScript;

  @override
  void initState() {
    super.initState();
    _authScript = buildActivityAuthScript();
  }

  @override
  void didUpdateWidget(covariant ActivityWebEmbed oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.url != widget.url) {
      _controller?.loadUrl(urlRequest: URLRequest(url: WebUri(widget.url)));
    }
  }

  void _injectAuth(InAppWebViewController? c) {
    if (c == null || _authScript.isEmpty) return;
    c.evaluateJavascript(source: _authScript);
  }

  @override
  Widget build(BuildContext context) {
    final userScripts = _authScript.isEmpty
        ? null
        : UnmodifiableListView<UserScript>([
            UserScript(
              source: _authScript,
              injectionTime: UserScriptInjectionTime.AT_DOCUMENT_START,
              contentWorld: ContentWorld.PAGE,
              forMainFrameOnly: true,
            ),
          ]);
    return InAppWebView(
      initialUrlRequest: URLRequest(url: WebUri(widget.url)),
      initialUserScripts: userScripts,
      onWebViewCreated: (c) => _controller = c,
      onLoadStart: (c, _) => _injectAuth(c),
      onLoadStop: (c, _) {
        _injectAuth(c);
        widget.onLoaded?.call();
      },
      initialSettings: InAppWebViewSettings(
        javaScriptEnabled: true,
        domStorageEnabled: true,
        supportZoom: false,
        mediaPlaybackRequiresUserGesture: false,
        allowsInlineMediaPlayback: true,
        transparentBackground: false,
      ),
    );
  }
}

import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:material_ui/material_ui.dart';

import '../services/platform.dart' as platform;
import 'game_web_shell.dart';
import 'winter_web_shell.dart';

/// 极夜拾光：原生端（Android / Windows / iOS / macOS）WebView 内联同一套 HTML/JS 资源。
/// 标题、分数胶囊、模式分段器、排行榜与正在玩统一交给 GameScaffold。
class GameWinterPage extends StatefulWidget {
  const GameWinterPage({super.key});

  @override
  State<GameWinterPage> createState() => _GameWinterPageState();
}

class _GameWinterPageState extends State<GameWinterPage>
    with WebBootState<GameWinterPage>, WinterWebShellState<GameWinterPage> {
  static const _assetDir = 'assets/gwinter';
  static Future<String>? _sharedBundle;

  InAppWebViewController? _web;
  String? _html;
  String _mode = 'story';
  bool _loadRequested = false;

  static const _disableSelectionScript = '''
(function () {
  document.documentElement.style.userSelect = 'none';
  document.documentElement.style.webkitUserSelect = 'none';
  document.documentElement.style.webkitTouchCallout = 'none';
  if (window.__citroWinterSelectionGuard) return;
  window.__citroWinterSelectionGuard = true;
  ['contextmenu', 'selectstart', 'dragstart'].forEach(function (type) {
    document.addEventListener(type, function (event) {
      event.preventDefault();
    }, { passive: false });
  });
})();
''';

  @override
  String get winterMode => _mode;

  @override
  void initState() {
    super.initState();
    resetWinterDisplay(_mode);
    if (platform.isTest) return;
    unawaited(_prepare());
  }

  Future<String> _buildHtml() {
    return _sharedBundle ??= () async {
      final index = await rootBundle.loadString('$_assetDir/index.html');
      final css = await rootBundle.loadString('$_assetDir/styles.css');
      return assembleWinterInlineHtml(
        indexHtml: index,
        css: css,
        loadScript: (path) => rootBundle.loadString(path),
      );
    }();
  }

  Future<void> _prepare() async {
    if (mounted) resetBoot();
    try {
      final html = await _buildHtml();
      if (!mounted) return;
      _html = html;
      final web = _web;
      if (web != null && !_loadRequested) await _loadInto(web, html);
    } catch (e) {
      _sharedBundle = null;
      markBootFailed(e);
    }
  }

  Future<void> _loadInto(InAppWebViewController web, String html) async {
    _loadRequested = true;
    resetBoot();
    await web.loadData(
      data: html,
      mimeType: 'text/html',
      encoding: 'utf-8',
      baseUrl: WebUri('https://winter.local/?shell=standard&mode=$_mode'),
    );
  }

  void _restart() {
    final web = _web;
    final html = _html;
    if (web != null && html != null) {
      unawaited(_loadInto(web, html));
    } else {
      unawaited(_prepare());
    }
  }

  void _changeMode(String next) {
    if (next != 'story' && next != 'endless') return;
    if (next == _mode && _html != null) return;
    setState(() {
      _mode = next;
      resetWinterDisplay(next);
    });
    if (!platform.isTest) _restart();
  }

  void _retry() {
    _loadRequested = false;
    unawaited(_prepare());
  }

  @override
  void dispose() {
    disposeWinterShell();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return buildWinterShell(
      context,
      onRestart: _restart,
      onModeChanged: _changeMode,
      board: LayoutBuilder(
        builder: (context, cons) {
          final mq = MediaQuery.sizeOf(context);
          final compact = mq.width <= 600 && mq.height > mq.width;
          final size = WinterBoardMetrics.boardSizeFor(
            maxWidth: cons.maxWidth,
            maxHeight: WinterBoardMetrics.stageHeightBudget(mq),
            fillHeight: mq.width > mq.height || !compact,
          );
          return SizedBox(
            width: size.width,
            height: size.height,
            child: platform.isTest
                ? winterTestBody(context)
                : _webPanel(context),
          );
        },
      ),
    );
  }

  Widget _webPanel(BuildContext context) {
    final panel = Stack(
      children: [
        Positioned.fill(
          child: InAppWebView(
            initialSettings: InAppWebViewSettings(
              javaScriptEnabled: true,
              domStorageEnabled: true,
              mediaPlaybackRequiresUserGesture: false,
              allowsInlineMediaPlayback: true,
              hardwareAcceleration: true,
              transparentBackground: false,
              supportZoom: false,
              isTextInteractionEnabled: false,
              disableContextMenu: true,
              allowsLinkPreview: false,
              safeBrowsingEnabled: false,
              disableVerticalScroll: true,
              disableHorizontalScroll: true,
              disableLongPressContextMenuOnLinks: true,
              useOnDownloadStart: false,
              allowFileAccess: false,
              allowContentAccess: false,
            ),
            onWebViewCreated: (controller) {
              _web = controller;
              controller.addJavaScriptHandler(
                handlerName: 'citroScore',
                callback: (args) async {
                  final body = args.isNotEmpty && args.first is Map
                      ? Map<String, dynamic>.from(args.first as Map)
                      : <String, dynamic>{};
                  return submitWinterScore(body);
                },
              );
              controller.addJavaScriptHandler(
                handlerName: 'citroLiveState',
                callback: (args) {
                  final body = args.isNotEmpty && args.first is Map
                      ? Map<String, dynamic>.from(args.first as Map)
                      : <String, dynamic>{};
                  applyWinterLive(body);
                  return true;
                },
              );
              final html = _html;
              if (html != null && !_loadRequested) {
                unawaited(_loadInto(controller, html));
              }
            },
            onLoadStop: (controller, _) {
              markBootReady();
              unawaited(
                controller.evaluateJavascript(source: _disableSelectionScript),
              );
              unawaited(
                controller.evaluateJavascript(
                  source:
                      "window.__citroWinterCommand && window.__citroWinterCommand('standard', '$_mode');",
                ),
              );
            },
            onReceivedError: (_, request, error) {
              if (!mounted || request.isForMainFrame != true) return;
              markBootFailed(error.description);
            },
          ),
        ),
        if (loading && bootError == null)
          const Positioned.fill(
            child: GameWebLinearBoot(
              label: '正在点亮冬日灯塔…',
              subtitle: '极夜拾光 · 冬日灯火小游戏',
            ),
          ),
        if (bootError != null)
          Positioned.fill(
            child: GameWebBootError(
              title: '雪原暂时没有载入',
              message: bootError!,
              retryLabel: '重试',
              onRetry: _retry,
              messageMaxLines: 3,
            ),
          ),
      ],
    );
    return ClipRRect(borderRadius: BorderRadius.circular(16), child: panel);
  }
}

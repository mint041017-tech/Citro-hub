import 'package:flutter/material.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:url_launcher/url_launcher.dart';

import '../theme/app_theme.dart';
import '../theme/tokens.dart';
import '../theme/crisp_page_route.dart';
import '../utils/links.dart';
import '../widgets/modal.dart';
import '../widgets/paper.dart';

Future<void> openInAppPage(
  BuildContext context,
  String url, {
  String? title,
  bool crispExit = false,
}) {
  return Navigator.of(context).push(
    crispExit
        ? CitroCrispPageRoute<void>(
            builder: (_) => InAppWebPage(url: url, title: title),
          )
        : MaterialPageRoute<void>(
            builder: (_) => InAppWebPage(url: url, title: title),
          ),
  );
}

class InAppWebPage extends StatefulWidget {
  final String url;
  final String? title;

  const InAppWebPage({super.key, required this.url, this.title});

  @override
  State<InAppWebPage> createState() => _InAppWebPageState();
}

class _InAppWebPageState extends State<InAppWebPage> {
  InAppWebViewController? _controller;
  double _progress = 0;
  bool _loading = true;
  String? _error;

  static const _linkGuard = '''
(function(){
  if (window.__citroLinkGuard) return;
  window.__citroLinkGuard = true;
  var isDownload = function(u){
    return /\\.(exe|zip|7z|apk|msi)(\\?|#|\$)/i.test(String(u || ''));
  };
  var external = function(u){
    if (window.flutter_inappwebview) {
      window.flutter_inappwebview.callHandler('citroDownload', String(u));
    }
  };
  document.addEventListener('click', function(e){
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    var href = a.href || '';
    if (isDownload(href)) {
      e.preventDefault();
      e.stopPropagation();
      external(href);
      return;
    }
    if (a.target === '_blank') a.target = '_self';
  }, true);
  var open = window.open;
  window.open = function(u){
    if (!u) return null;
    var href = String(u);
    if (isDownload(href)) {
      external(href);
      return null;
    }
    window.location.href = href;
    return null;
  };
})();
''';

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final host = Uri.tryParse(widget.url)?.host ?? widget.url;
    return Scaffold(
      backgroundColor: c.surface,
      body: SafeArea(
        bottom: false,
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(10, 8, 12, 8),
              child: LayoutBuilder(
                builder: (context, box) {
                  final compactButtons = box.maxWidth < 520;
                  final centerInset = compactButtons ? 92.0 : 118.0;
                  return SizedBox(
                    height: 46,
                    child: Stack(
                      alignment: Alignment.center,
                      children: [
                        Padding(
                          padding: EdgeInsets.symmetric(
                            horizontal: centerInset,
                          ),
                          child: Column(
                            mainAxisAlignment: MainAxisAlignment.center,
                            crossAxisAlignment: CrossAxisAlignment.center,
                            children: [
                              Text(
                                widget.title?.trim().isNotEmpty == true
                                    ? widget.title!.trim()
                                    : host,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                textAlign: TextAlign.center,
                                style: context.heading(size: 16, color: c.ink),
                              ),
                              const SizedBox(height: 1),
                              Text(
                                widget.url,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                textAlign: TextAlign.center,
                                style: context.body(
                                  size: 11,
                                  color: c.inkSoft.withAlpha(190),
                                ),
                              ),
                            ],
                          ),
                        ),
                        Align(
                          alignment: Alignment.centerLeft,
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              _PageButton(
                                icon: AppIcons.arrowLeft,
                                label: '返回',
                                showLabel: !compactButtons,
                                onTap: () => Navigator.of(context).pop(),
                              ),
                              const SizedBox(width: 6),
                              _PageButton(
                                icon: AppIcons.refresh,
                                label: '刷新',
                                showLabel: !compactButtons,
                                circle: true,
                                onTap: () {
                                  setState(() => _error = null);
                                  _controller?.reload();
                                },
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  );
                },
              ),
            ),
            SizedBox(
              height: 2,
              child: _loading && _error == null
                  ? LinearProgressIndicator(
                      value: _progress > 0 && _progress < 1 ? _progress : null,
                      minHeight: 2,
                      color: c.accent,
                      backgroundColor: c.line.withValues(
                        alpha: c.line.a * (70) / 255,
                      ),
                    )
                  : const SizedBox.shrink(),
            ),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(8, 0, 8, 8),
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    color: c.surface2,
                    borderRadius: BorderRadius.circular(CitroColors.radii.card),
                    border: Border.all(color: c.line),
                  ),
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(
                      CitroColors.radii.card - 1,
                    ),
                    child: Stack(
                      children: [
                        Positioned.fill(
                          child: InAppWebView(
                            initialUrlRequest: URLRequest(
                              url: WebUri(widget.url),
                            ),
                            initialSettings: InAppWebViewSettings(
                              javaScriptEnabled: true,
                              domStorageEnabled: true,
                              mediaPlaybackRequiresUserGesture: false,
                              allowsInlineMediaPlayback: true,
                              supportZoom: true,
                              useShouldOverrideUrlLoading: true,
                              javaScriptCanOpenWindowsAutomatically: false,
                              supportMultipleWindows: false,
                              transparentBackground: false,
                              allowFileAccess: false,
                              allowContentAccess: false,
                            ),
                            onWebViewCreated: (controller) {
                              _controller = controller;
                              controller.addJavaScriptHandler(
                                handlerName: 'citroDownload',
                                callback: (args) async {
                                  final value = args.isEmpty
                                      ? null
                                      : args.first?.toString();
                                  final uri = value == null
                                      ? null
                                      : Uri.tryParse(value);
                                  // 页面内容不可信，只允许跳 http/https，
                                  // 避免被 intent://、file:// 等自定义 scheme 带出应用。
                                  if (uri == null ||
                                      (uri.scheme != 'http' &&
                                          uri.scheme != 'https')) {
                                    return false;
                                  }
                                  try {
                                    await launchUrl(
                                      uri,
                                      mode: LaunchMode.externalApplication,
                                    );
                                  } catch (_) {
                                    return false;
                                  }
                                  return true;
                                },
                              );
                            },
                            onLoadStart: (_, _) {
                              if (!mounted) return;
                              setState(() {
                                _loading = true;
                                _error = null;
                              });
                            },
                            onProgressChanged: (_, progress) {
                              if (!mounted) return;
                              setState(() {
                                _progress = progress / 100;
                                if (progress >= 100) _loading = false;
                              });
                            },
                            onLoadStop: (controller, _) async {
                              if (!mounted) return;
                              setState(() {
                                _loading = false;
                                _error = null;
                              });
                              try {
                                await controller.evaluateJavascript(
                                  source: _linkGuard,
                                );
                              } catch (_) {}
                            },
                            onReceivedError: (_, request, error) {
                              if (!mounted) return;
                              if (request.isForMainFrame == true) {
                                setState(() {
                                  _error = error.description;
                                  _loading = false;
                                });
                              }
                            },
                            shouldOverrideUrlLoading: (_, action) async {
                              final uri = action.request.url;
                              if (uri == null) {
                                return NavigationActionPolicy.ALLOW;
                              }
                              final value = uri.toString();
                              if (isDownloadLink(value)) {
                                if (uri.scheme != 'http' &&
                                    uri.scheme != 'https') {
                                  return NavigationActionPolicy.CANCEL;
                                }
                                try {
                                  await launchUrl(
                                    uri,
                                    mode: LaunchMode.externalApplication,
                                  );
                                } catch (_) {
                                  // 没有可处理的下载器/浏览器时静默取消。
                                }
                                return NavigationActionPolicy.CANCEL;
                              }
                              final scheme = uri.scheme.toLowerCase();
                              // 页面内容不可信：禁止 intent/file/content 等
                              // 可能启动任意组件或读本地文件的 scheme。
                              const blocked = {
                                'intent',
                                'file',
                                'content',
                                'android-app',
                                'javascript',
                              };
                              if (blocked.contains(scheme)) {
                                return NavigationActionPolicy.CANCEL;
                              }
                              if (scheme != 'http' &&
                                  scheme != 'https' &&
                                  scheme != 'about' &&
                                  scheme != 'blob' &&
                                  scheme != 'data') {
                                try {
                                  await launchUrl(
                                    uri,
                                    mode: LaunchMode.externalApplication,
                                  );
                                } catch (_) {
                                  // 没有可处理的下载器/浏览器时静默取消。
                                }
                                return NavigationActionPolicy.CANCEL;
                              }
                              // 站外网页交给系统浏览器：WebView 只浏览自家域与合作工具站，
                              // 避免被外部页面借内置浏览器做钓鱼/注入。
                              final host = uri.host.toLowerCase();
                              final ownSite =
                                  host == 'chimu-claw.xyz' ||
                                  host.endsWith('.chimu-claw.xyz') ||
                                  // 屏幕分享（Cloudflare Worker 自定义域）
                                  host == 'mint1017.cn' ||
                                  host.endsWith('.mint1017.cn') ||
                                  host == 'localhost' ||
                                  host == '127.0.0.1' ||
                                  // 合作工具站：这些页面自身会再跳外链，
                                  // 交给系统浏览器会让内嵌页变成死胡同。
                                  host == 'shuntou.top' ||
                                  host.endsWith('.shuntou.top') ||
                                  host == 'shijiao.xingpaste.com' ||
                                  host == 'mslab.gg' ||
                                  host.endsWith('.mslab.gg');
                              if ((scheme == 'http' || scheme == 'https') &&
                                  !ownSite) {
                                try {
                                  await launchUrl(
                                    uri,
                                    mode: LaunchMode.externalApplication,
                                  );
                                } catch (_) {
                                  // 没有可处理的下载器/浏览器时静默取消。
                                }
                                return NavigationActionPolicy.CANCEL;
                              }
                              return NavigationActionPolicy.ALLOW;
                            },
                          ),
                        ),
                        if (_loading && _error == null)
                          Positioned.fill(
                            child: ColoredBox(
                              color: c.surface,
                              child: Center(
                                child: SizedBox(
                                  width: 26,
                                  height: 26,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2.4,
                                    color: c.accent,
                                  ),
                                ),
                              ),
                            ),
                          ),
                        if (_error != null)
                          Positioned.fill(
                            child: ColoredBox(
                              color: c.surface,
                              child: Center(
                                child: Padding(
                                  padding: const EdgeInsets.all(24),
                                  child: Column(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Text(
                                        '页面没有加载出来',
                                        style: context.heading(
                                          size: 18,
                                          color: c.ink,
                                        ),
                                      ),
                                      const SizedBox(height: 6),
                                      Text(
                                        _error!,
                                        maxLines: 3,
                                        overflow: TextOverflow.ellipsis,
                                        textAlign: TextAlign.center,
                                        style: context.body(
                                          size: 12,
                                          color: c.inkSoft,
                                          height: 1.5,
                                        ),
                                      ),
                                      const SizedBox(height: 14),
                                      AccentButton(
                                        text: '重试',
                                        onTap: () {
                                          setState(() {
                                            _error = null;
                                            _loading = true;
                                          });
                                          _controller?.reload();
                                        },
                                      ),
                                    ],
                                  ),
                                ),
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _PageButton extends StatelessWidget {
  final String icon;
  final String label;
  final VoidCallback onTap;

  /// 窄屏时只留图标，避免顶栏按钮挤掉居中的标题。
  final bool showLabel;

  /// 只显示图标的圆形按钮。
  final bool circle;

  const _PageButton({
    required this.icon,
    required this.label,
    required this.onTap,
    this.showLabel = true,
    this.circle = false,
  });

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final glyph = AppIcon(strokeSvg(icon, width: 2.2), size: 15, color: c.ink2);
    return Semantics(
      button: true,
      label: label,
      child: Pressable(
        onTap: onTap,
        child: CitroGlassPanel(
          height: 34,
          width: circle ? 34 : null,
          padding: circle
              ? EdgeInsets.zero
              : const EdgeInsets.symmetric(horizontal: 10),
          borderRadius: BorderRadius.circular(
            circle ? 17 : CitroColors.radii.chip,
          ),
          child: circle
              ? Center(child: glyph)
              : Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    glyph,
                    if (showLabel) ...[
                      const SizedBox(width: 3),
                      Text(
                        label,
                        style: context.body(
                          size: 12,
                          weight: FontWeight.w700,
                          color: c.ink2,
                        ),
                      ),
                    ],
                  ],
                ),
        ),
      ),
    );
  }
}

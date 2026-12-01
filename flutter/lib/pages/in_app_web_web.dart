import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

/// Web 构建本身就在浏览器里，新标签页可避开第三方站点的 iframe 拦截。
Future<void> openInAppPage(
  BuildContext context,
  String url, {
  String? title,
  bool crispExit = false,
}) async {
  final uri = Uri.tryParse(url);
  // 只允许 http/https，避免调用方把 intent:/file: 等 scheme 带进浏览器。
  if (uri == null || (uri.scheme != 'http' && uri.scheme != 'https')) {
    return;
  }
  try {
    await launchUrl(uri, mode: LaunchMode.externalApplication);
  } catch (_) {
    // 浏览器拦截/无法打开时静默失败。
  }
}

final _downloadPattern = RegExp(
  r'\.(exe|zip|7z|apk|msi)(\?|#|$)',
  caseSensitive: false,
);

bool isDownloadLink(String url) => _downloadPattern.hasMatch(url);

String? normalizeWebUrl(String raw) {
  final value = raw.trim();
  if (value.isEmpty) return null;
  final uri = Uri.tryParse(value);
  if (uri == null) return null;
  if (uri.hasScheme) {
    // 只接受 http/https：页面/搜索/短链内容不可信，不能让
    // javascript:/file:/intent: 等协议流到 launchUrl。
    final scheme = uri.scheme.toLowerCase();
    return (scheme == 'http' || scheme == 'https') ? uri.toString() : null;
  }
  return 'https://$value';
}

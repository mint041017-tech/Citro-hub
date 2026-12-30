import 'dart:collection';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:path_provider/path_provider.dart';
import 'package:share_plus/share_plus.dart';

import '../services/platform.dart' as platform;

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
  BytesBuilder? _videoBuilder;
  String _videoName = 'Citro-2027.mp4';
  String _videoMime = 'video/mp4';

  Future<Object?> _handleSaveVideo(List<dynamic> args) async {
    final map = args.isNotEmpty && args.first is Map
        ? Map<String, dynamic>.from(args.first as Map)
        : <String, dynamic>{};
    final action = map['action']?.toString() ?? '';
    if (action == 'begin') {
      _videoBuilder = BytesBuilder(copy: false);
      _videoName = (map['name']?.toString().trim().isNotEmpty ?? false)
          ? map['name'].toString()
          : 'Citro-2027.mp4';
      _videoMime = map['mimeType']?.toString() ?? 'video/mp4';
      return true;
    }
    if (action == 'chunk') {
      final b64 = map['data']?.toString() ?? '';
      if (_videoBuilder == null || b64.isEmpty) return false;
      _videoBuilder!.add(base64Decode(b64));
      return true;
    }
    if (action == 'cancel') {
      _videoBuilder = null;
      return true;
    }
    if (action != 'end' || _videoBuilder == null) {
      return {'ok': false, 'message': '数据不完整，请重新导出'};
    }
    final bytes = _videoBuilder!.takeBytes();
    _videoBuilder = null;
    final ext = _videoMime.contains('webm') ? 'webm' : 'mp4';
    final safeName = _videoName.replaceAll(RegExp(r'[\\/:*?"<>|]'), '_');
    final fileName = safeName.toLowerCase().endsWith('.$ext')
        ? safeName
        : '$safeName.$ext';

    try {
      if (platform.isWindows || platform.isMacOS || platform.isLinux) {
        final saved = await FilePicker.saveFile(
          fileName: fileName,
          bytes: bytes,
          mimeType: _videoMime,
        );
        if (saved == null) return {'ok': true, 'mode': 'cancelled'};
        return {
          'ok': true,
          'mode': 'saved',
          'path': saved.isScheme('file') ? saved.toFilePath() : saved.toString(),
        };
      }

      if (!kIsWeb && (platform.isAndroid || platform.isIOS)) {
        final dir = await getTemporaryDirectory();
        final prefix = dir.path.endsWith(Platform.pathSeparator)
            ? dir.path
            : '${dir.path}${Platform.pathSeparator}';
        try {
          await for (final entity in Directory(prefix).list()) {
            if (entity is File &&
                entity.path.split(Platform.pathSeparator).last.startsWith('citro-2027-share-')) {
              await entity.delete().catchError((_) => entity);
            }
          }
        } catch (_) {}
        final tempFile = File('${prefix}citro-2027-share-${DateTime.now().millisecondsSinceEpoch}.$ext');
        await tempFile.writeAsBytes(bytes, flush: true);
        await SharePlus.instance.share(
          ShareParams(
            files: [
              XFile(tempFile.path, mimeType: _videoMime, name: fileName),
            ],
            fileNameOverrides: [fileName],
            text: '我的 2027 跨年烟火短片',
          ),
        );
        return {'ok': true, 'mode': 'shared'};
      }
    } catch (e) {
      return {'ok': false, 'message': '保存失败：$e'};
    }
    return {'ok': false, 'message': '当前平台暂不支持直接保存'};
  }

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
      onWebViewCreated: (c) {
        _controller = c;
        c.addJavaScriptHandler(
          handlerName: 'citroSaveVideo',
          callback: _handleSaveVideo,
        );
      },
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

import 'dart:async';
import 'dart:js_interop';
import 'dart:ui_web' as ui_web;

import 'package:material_ui/material_ui.dart';
import 'package:web/web.dart' as web;

import 'game_web_shell.dart';
import 'winter_web_shell.dart';

/// 极夜拾光：Flutter Web 用同源 iframe 加载打包在 assets 下的同一份游戏资源，
/// 成绩提交通过 postMessage 交给 Flutter 的 AppState.submitScore 上报云端。
class GameWinterPage extends StatefulWidget {
  const GameWinterPage({super.key});

  @override
  State<GameWinterPage> createState() => _GameWinterPageState();
}

class _GameWinterPageState extends State<GameWinterPage>
    with WebBootState<GameWinterPage>, WinterWebShellState<GameWinterPage> {
  final String _viewType =
      'citro-winter-${DateTime.now().microsecondsSinceEpoch}';
  late final web.HTMLIFrameElement _iframe;
  late final JSFunction _messageListener;
  String _mode = 'story';
  @override
  String get winterMode => _mode;

  @override
  void initState() {
    super.initState();
    resetWinterDisplay(_mode);
    _iframe = web.HTMLIFrameElement()
      ..style.border = 'none'
      ..style.width = '100%'
      ..style.height = '100%'
      ..title = '极夜拾光';
    _iframe.addEventListener(
      'load',
      ((web.Event _) {
        if (mounted) markBootReady();
      }).toJS,
    );
    ui_web.platformViewRegistry.registerViewFactory(
      _viewType,
      (int viewId) => _iframe,
    );
    _messageListener = ((web.MessageEvent event) => _onMessage(event)).toJS;
    web.window.addEventListener('message', _messageListener);
    _loadIframe();
  }

  Uri _gameUri() {
    final base = Uri.base.resolve('assets/assets/gwinter/index.html');
    return base.replace(queryParameters: {'shell': 'standard', 'mode': _mode});
  }

  void _loadIframe() {
    resetBoot();
    _iframe.src = _gameUri().toString();
  }

  void _restart() {
    _loadIframe();
  }

  void _changeMode(String next) {
    if (next != 'story' && next != 'endless') return;
    if (next == _mode) return;
    setState(() {
      _mode = next;
      resetWinterDisplay(next);
    });
    _loadIframe();
  }

  void _post(Map<String, Object?> data) {
    _iframe.contentWindow?.postMessage(data.jsify(), '*'.toJS);
  }

  Future<void> _onMessage(web.MessageEvent event) async {
    if (event.source != null && event.source != _iframe.contentWindow) return;
    final data = event.data?.dartify();
    if (data is! Map) return;

    // 实时状态（火绒桥 reportLive 的 iframe 通道）
    if (data['__citroWinter'] == 1 && data['type'] == 'live') {
      applyWinterLive(data);
      return;
    }

    // 标准 Citro 请求/回复桥（与极限刹车一致）
    if (data['__citro'] != 1) return;
    final id = data['id'];
    final name = '${data['name'] ?? ''}';
    final rawArgs = data['args'];
    final args = rawArgs is List ? rawArgs : const <Object?>[];
    Object? result;
    try {
      switch (name) {
        case 'citroScore':
          final body = args.isNotEmpty && args.first is Map
              ? Map<dynamic, dynamic>.from(args.first as Map)
              : const <String, dynamic>{};
          result = await submitWinterScore(body);
          break;
        case 'citroLiveState':
          if (args.isNotEmpty && args.first is Map) {
            applyWinterLive(Map<dynamic, dynamic>.from(args.first as Map));
          }
          result = true;
          break;
        default:
          result = null;
      }
    } catch (_) {
      result = null;
    }
    if (!mounted) return;
    _post({'__citroReply': 1, 'id': id, 'result': result});
  }

  @override
  void dispose() {
    web.window.removeEventListener('message', _messageListener);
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
            child: ClipRRect(
              borderRadius: BorderRadius.circular(16),
              child: Stack(
                children: [
                  Positioned.fill(child: HtmlElementView(viewType: _viewType)),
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
                        onRetry: _restart,
                        messageMaxLines: 3,
                      ),
                    ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }
}

import 'dart:async';
import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import '../state/app_state.dart';
import '../theme/app_theme.dart';
import '../widgets/paper.dart';
import 'game_common.dart' show showGameLeaderboard;
import 'game_ui.dart'
    show GameActionButton, GameIcons, GameScorePill, GameScaffold, GameSegTabs;

/// 极夜拾光（冬日灯火）各端共享的棋盘视口尺寸与成绩桥接纯逻辑。
class WinterBoardMetrics {
  const WinterBoardMetrics._();

  static const double maxBoardWidth = 1280;
  static const double maxBoardHeight = 920;
  static const double minBoardHeight = 220;
  static const double portraitRatio = 1.42;

  /// 与 GameScaffold 的 board 槽位配合：宽度有界、高度无界。
  /// fillHeight=true 时横向铺满中心列、纵向铺满可用舞台高度；手机竖屏按比例放大并受可用高度收底。
  static Size boardSizeFor({
    required double maxWidth,
    double maxHeight = double.infinity,
    bool fillHeight = false,
  }) {
    final w = math.max(0.0, math.min(maxWidth, maxBoardWidth)).toDouble();
    double h;
    if (fillHeight) {
      h = maxHeight.isFinite
          ? math.min(math.max(0.0, maxHeight), maxBoardHeight)
          : math.min(w * 0.76, maxBoardHeight);
    } else {
      final byWidth = w * portraitRatio;
      h = maxHeight.isFinite
          ? math.min(byWidth, math.max(0.0, maxHeight))
          : byWidth;
    }
    return Size(w, h.clamp(0.0, maxBoardHeight).toDouble());
  }

  /// 由屏幕尺寸推算 GameScaffold 扣除顶栏/HUD/操作行/正在玩后的可用舞台高度。
  static double stageHeightBudget(Size screen) {
    final landscape = screen.width > screen.height;
    if (landscape) return math.max(240.0, screen.height - 172);
    final compact = screen.width <= 600 && screen.height > screen.width;
    return math.max(280.0, screen.height - (compact ? 276 : 300));
  }

  static String rankKeyForMode(String mode) =>
      mode == 'endless' ? 'winter:endless' : 'winter:story';
}

/// 把 gwinter 的 index.html / styles.css / js/*.js 内联成单页 HTML，
/// 供原生 WebView 通过 loadData(baseUrl:) 离线运行；不依赖任何远程脚本。
Future<String> assembleWinterInlineHtml({
  required String indexHtml,
  required String css,
  required Future<String> Function(String assetPath) loadScript,
}) async {
  const guard = '''
<script>
(function(){
  try { localStorage.setItem('__citro_t','1'); localStorage.removeItem('__citro_t'); }
  catch (e) {
    var m = {};
    try { Object.defineProperty(window, 'localStorage', { value: {
      getItem: function(k){ return (k in m) ? m[k] : null; },
      setItem: function(k,v){ m[k] = String(v); },
      removeItem: function(k){ delete m[k]; },
      clear: function(){ m = {}; },
      key: function(i){ return Object.keys(m)[i] || null; },
      get length(){ return Object.keys(m).length; }
    }, configurable: true }); } catch (_) {}
  }
})();
</script>
''';

  String safeJs(String s) =>
      s.replaceAll(RegExp(r'</script', caseSensitive: false), r'<\/script');

  var html = indexHtml.replaceAll(RegExp(r'<link rel="icon"[^>]*>'), '');
  html = html.replaceFirst(
    RegExp(r'<link rel="stylesheet" href="styles\.css[^"]*">'),
    '<style>${css.replaceAll('</style', r'<\/style')}</style>',
  );
  if (!html.contains('<style>')) {
    html = html.replaceFirst('</head>', '<style>$css</style>\n</head>');
  }

  final scriptTag = RegExp(r'<script src="([^"]+)" defer></script>');
  final tags = scriptTag
      .allMatches(html)
      .map((m) => m.group(0)!)
      .toSet()
      .toList();
  if (tags.isEmpty) throw StateError('极夜拾光脚本列表为空');
  for (final tag in tags) {
    final src = scriptTag.firstMatch(tag)!.group(1)!.split('?').first;
    final code = safeJs(await loadScript('assets/gwinter/$src'));
    html = html.replaceFirst(tag, '<script>\n$code\n</script>');
  }
  html = html.replaceFirst('<head>', '<head>\n$guard');
  if (RegExp(r'<script[^>]+\bsrc=').hasMatch(html) ||
      html.contains('href="styles.css')) {
    throw StateError('极夜拾光资源内联不完整');
  }
  return html;
}

/// 极夜拾光两端共用外壳状态：标准 GameScaffold + 三夜/无尽分榜 + 正在玩。
mixin WinterWebShellState<T extends StatefulWidget> on State<T> {
  static const List<(String, String)> modeItems = [
    ('story', '三夜旅途'),
    ('endless', '无尽雪原'),
  ];

  int _score = 0;
  int _best = 0;
  bool _submitting = false;
  final ValueNotifier<String> _liveProgress = ValueNotifier<String>('准备入雪');

  int get winterScore => _score;
  int get winterBest => _best;
  ValueNotifier<String> get liveProgress => _liveProgress;

  /// 子类返回当前模式（'story' | 'endless'）。
  String get winterMode;

  static int asInt(dynamic value) =>
      value is num ? value.toInt() : int.tryParse('$value') ?? 0;

  void resetWinterDisplay(String mode) {
    _score = 0;
    _best = AppState.instance.localBest(
      WinterBoardMetrics.rankKeyForMode(mode),
    );
    _liveProgress.value = '准备入雪';
  }

  bool applyWinterLive(Map<dynamic, dynamic> data) {
    final s = math.max(0, asInt(data['score']));
    final b = math.max(
      AppState.instance.localBest(
        WinterBoardMetrics.rankKeyForMode('${data['mode'] ?? winterMode}'),
      ),
      math.max(asInt(data['best']), s),
    );
    final progress = '${data['progress'] ?? ''}'.trim();
    if (progress.isNotEmpty && _liveProgress.value != progress) {
      _liveProgress.value = progress;
    }
    final nextStage = '${data['nightLabel'] ?? ''}'.trim();
    if (s == _score &&
        b == _best &&
        (nextStage.isEmpty || nextStage == _stageCache)) {
      return false;
    }
    if (nextStage.isNotEmpty) _stageCache = nextStage;
    if (mounted) {
      setState(() {
        _score = s;
        _best = b;
      });
    }
    return true;
  }

  String _stageCache = '';

  String get stageLabel => _stageCache.isEmpty ? '第一夜' : _stageCache;

  Future<Map<String, Object?>> submitWinterScore(
    Map<dynamic, dynamic> body, {
    Future<Map<String, dynamic>> Function(String game, int score)?
    scoreSubmitter,
  }) async {
    final mode = body['mode'] == 'endless' || body['game'] == 'winter:endless'
        ? 'endless'
        : 'story';
    final score = math.max(0, asInt(body['score']));
    final rankKey = WinterBoardMetrics.rankKeyForMode(mode);
    if (score <= 0) {
      unawaited(AppState.instance.noteGameRound());
      return {'ok': true, 'empty': true, 'rank': 0, 'score': 0};
    }
    if (_submitting) {
      return {'ok': false, 'busy': true, 'err': '正在提交'};
    }
    _submitting = true;
    try {
      final submit = scoreSubmitter ?? AppState.instance.submitScore;
      final res = await submit(rankKey, score);
      final ok = res['ok'] == true || res['ok'] == null && res['err'] == null;
      if (mounted) {
        setState(() {
          _score = math.max(_score, score);
          _best = math.max(_best, math.max(asInt(res['best']), score));
        });
        if (ok) {
          final rank = asInt(res['rank']);
          AppToast.show(
            context,
            rank > 0 ? '已计入云端排行榜 · 第 $rank 名' : '成绩已同步到云端',
          );
        }
      }
      return {
        'ok': ok,
        if (res['err'] != null) 'err': res['err'],
        'best': res['best'] ?? score,
        'rank': res['rank'] ?? 0,
        'improved': res['improved'] == true,
        'score': score,
      };
    } finally {
      _submitting = false;
    }
  }

  List<Widget> winterPills() => [
    GameScorePill(label: '分数', value: '$_score', bump: _score > 0),
    GameScorePill(label: '最高分', value: '$_best'),
    GameScorePill(label: '夜次', value: stageLabel, minWidth: 86),
  ];

  Widget buildWinterShell(
    BuildContext context, {
    required VoidCallback onRestart,
    required ValueChanged<String> onModeChanged,
    required Widget board,
  }) {
    return GameScaffold(
      gameKey: 'gwinter',
      title: '极夜拾光',
      rankGame: 'winter',
      rankDifficulties: modeItems,
      rankInitial: winterMode,
      showLive: true,
      liveProgress: _liveProgress,
      contentMaxWidth: 1280,
      onBack: () => Navigator.maybePop(context),
      above: [
        GameSegTabs<String>(
          items: modeItems,
          value: winterMode,
          onChanged: onModeChanged,
        ),
      ],
      pills: winterPills(),
      actions: [
        GameActionButton(
          label: '重开',
          icon: GameIcons.refresh,
          onTap: onRestart,
        ),
        GameActionButton(
          label: '排行榜',
          icon: GameIcons.trophy,
          onTap: () => showGameLeaderboard(
            context,
            game: 'winter',
            title: '极夜拾光',
            difficulties: modeItems,
            initial: winterMode,
          ),
        ),
      ],
      boardGap: 12,
      board: board,
    );
  }

  Widget winterTestBody(BuildContext context) {
    final c = context.c;
    return Container(
      decoration: BoxDecoration(
        color: c.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: c.line),
      ),
      alignment: Alignment.center,
      child: Text(
        '极夜拾光 · 冬日灯火',
        style: context.heading(size: 20, color: c.ink),
      ),
    );
  }

  void disposeWinterShell() => _liveProgress.dispose();
}

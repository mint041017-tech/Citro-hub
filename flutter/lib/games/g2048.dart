import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import '../services/game_sfx.dart';
import '../state/app_state.dart';
import '../theme/app_theme.dart';
import '../theme/tokens.dart';
import 'game_identity.dart';
import 'game_random.dart';
import 'game_ui.dart';
import 'game_common.dart' show showGameLeaderboard;
import '../theme/glass.dart';
import '../widgets/paper.dart';

/// 2048 —— 1:1 复刻原版 Web：index.html 1745 行区 + styles/citro-games.css 第 7 节
/// 移动端实测（390×844）：棋盘 335.39×335.39、cell 74.09、gap 7、pad 8、tile 圆角 10。
class Game2048Page extends StatefulWidget {
  const Game2048Page({super.key});
  @override
  State<Game2048Page> createState() => _Game2048PageState();
}

class _Tile {
  _Tile(this.id, this.value, this.index);
  final int id;
  int value;
  int index;
  bool pop = false;
  bool spawn = false;
}

class _Game2048PageState extends State<Game2048Page> {
  final math.Random _rnd = GameRandom.create();
  final List<_Tile> _tiles = [];
  int _nextId = 1;
  List<_Tile>? _undoTiles;
  int? _undoScore;
  int _score = 0;
  int _best = 0;
  bool _over = false;
  bool _won = false;
  bool _submitted = false;
  final _focus = FocusNode();

  @override
  void initState() {
    super.initState();
    _best = AppState.instance.localBest('2048');
    _newGame();
  }

  @override
  void dispose() {
    _focus.dispose();
    super.dispose();
  }

  /// 16 格 → 数值（预览/撤销用）
  List<int> get _grid {
    final g = List<int>.filled(16, 0);
    for (final t in _tiles) {
      if (t.index >= 0) g[t.index] = t.value;
    }
    return g;
  }

  void _newGame() {
    _tiles
      ..clear()
      ..addAll(_tilesFromGrid(List.filled(16, 0)));
    _score = 0;
    _over = false;
    _won = false;
    _submitted = false;
    _undoTiles = null;
    _undoScore = null;
    _spawn();
    _spawn();
    setState(() {});
    _focus.requestFocus();
  }

  List<_Tile> _tilesFromGrid(List<int> g) {
    final out = <_Tile>[];
    for (var i = 0; i < 16; i++) {
      if (g[i] != 0) out.add(_Tile(_nextId++, g[i], i));
    }
    return out;
  }

  void _spawn() {
    final empty = <int>[];
    final used = {for (final t in _tiles) t.index};
    for (var i = 0; i < 16; i++) {
      if (!used.contains(i)) empty.add(i);
    }
    if (empty.isEmpty) return;
    final i = empty[_rnd.nextInt(empty.length)];
    final t = _Tile(_nextId++, _rnd.nextInt(10) == 0 ? 4 : 2, i)..spawn = true;
    _tiles.add(t);
  }

  bool _move(int dx, int dy) {
    if (_over) return false;
    final beforeTiles = [for (final t in _tiles) _Tile(t.id, t.value, t.index)];
    final beforeScore = _score;
    var moved = false;
    var mergedAny = false;
    final result = List<_Tile?>.filled(16, null);
    final removed = <_Tile>[];
    for (var line = 0; line < 4; line++) {
      final lineTiles = <_Tile>[];
      for (var k = 0; k < 4; k++) {
        final x = dx != 0 ? (dx > 0 ? 3 - k : k) : line;
        final y = dy != 0 ? (dy > 0 ? 3 - k : k) : line;
        for (final t in _tiles) {
          if (t.index == y * 4 + x) lineTiles.add(t);
        }
      }
      final merged = <_Tile>[];
      for (var i = 0; i < lineTiles.length; i++) {
        final cur = lineTiles[i];
        if (i + 1 < lineTiles.length && lineTiles[i + 1].value == cur.value) {
          final next = lineTiles[i + 1];
          cur.value *= 2;
          cur.pop = true;
          _score += cur.value;
          if (cur.value == 2048) _won = true;
          removed.add(next);
          merged.add(cur);
          // 关键修复：贴墙原位合并（如 [2,2] 向左）时 index 没变，
          // 旧实现 moved 仍为 false → 被合并的那块没被移除、棋盘出现
          // 幽灵方块并持续翻倍（用户反馈的「卡死/数据错乱」来源）。
          // 合并本身就改变了棋盘，必须计为有效移动。
          mergedAny = true;
          i++;
        } else {
          merged.add(cur);
        }
      }
      for (var k = 0; k < 4; k++) {
        final x = dx != 0 ? (dx > 0 ? 3 - k : k) : line;
        final y = dy != 0 ? (dy > 0 ? 3 - k : k) : line;
        final idx = y * 4 + x;
        if (k < merged.length) {
          final t = merged[k];
          if (t.index != idx) moved = true;
          t.index = idx;
          result[idx] = t;
        } else {
          result[idx] = null;
        }
      }
    }
    moved = moved || mergedAny;
    if (!moved) return false;
    _tiles.removeWhere(removed.contains);
    _undoTiles = beforeTiles;
    _undoScore = beforeScore;
    // 清掉上一轮的动画标记
    for (final t in _tiles) {
      t.spawn = false;
      t.pop = false;
    }
    _spawn();
    if (!_canMove()) _over = true;
    if (_score > _best) {
      _best = _score;
      AppState.instance.saveLocalBest('2048', _best);
    }
    if (mergedAny) {
      GameSfx.merge();
    } else {
      GameSfx.move();
    }
    if (_over) {
      GameSfx.lose();
      _submit();
    } else if (_won) {
      GameSfx.win();
      _submit();
    }
    setState(() {});
    return true;
  }

  bool _canMove() {
    final g = _grid;
    for (var i = 0; i < 16; i++) {
      if (g[i] == 0) return true;
      final x = i % 4, y = i ~/ 4;
      if (x < 3 && g[i] == g[i + 1]) return true;
      if (y < 3 && g[i] == g[i + 4]) return true;
    }
    return false;
  }

  void _undo() {
    if (_undoTiles == null) return;
    GameSfx.tap();
    setState(() {
      _tiles
        ..clear()
        ..addAll([for (final t in _undoTiles!) _Tile(t.id, t.value, t.index)]);
      _score = _undoScore ?? _score;
      _undoTiles = null;
      _undoScore = null;
      _over = false;
    });
  }

  Future<void> _submit() async {
    if (_submitted) return;
    _submitted = true;
    await AppState.instance.submitScore('2048', _score);
  }

  void _key(LogicalKeyboardKey key) {
    if (key == LogicalKeyboardKey.arrowLeft) _move(-1, 0);
    if (key == LogicalKeyboardKey.arrowRight) _move(1, 0);
    if (key == LogicalKeyboardKey.arrowUp) _move(0, -1);
    if (key == LogicalKeyboardKey.arrowDown) _move(0, 1);
    if (key == LogicalKeyboardKey.keyA) _move(-1, 0);
    if (key == LogicalKeyboardKey.keyD) _move(1, 0);
    if (key == LogicalKeyboardKey.keyW) _move(0, -1);
    if (key == LogicalKeyboardKey.keyS) _move(0, 1);
  }

  @override
  Widget build(BuildContext context) {
    final dots = <int, ({int value, int index, bool pop, bool spawn})>{};
    for (final t in _tiles) {
      dots[t.id] = (value: t.value, index: t.index, pop: t.pop, spawn: t.spawn);
    }
    return KeyboardListener(
      focusNode: _focus,
      autofocus: true,
      onKeyEvent: (e) {
        if (e is KeyDownEvent) _key(e.logicalKey);
      },
      child: Game2048View(
        score: _score,
        best: _best,
        tiles: dots,
        canUndo: _undoTiles != null,
        overlayTitle: _over ? '游戏结束' : (_won ? '2048！' : null),
        overlayDesc: _over || _won ? '本局得分 $_score' : null,
        onSwipe: (dx, dy) => _move(dx, dy),
        onUndo: _undo,
        onNew: _newGame,
        onRank: () => showGameLeaderboard(
          context,
          game: '2048',
          title: '2048',
          aiSplit: true,
        ),
      ),
    );
  }
}

/* ============================================================
   纯视觉层（可在 golden 测试里用固定数据渲染）
   ============================================================ */
class Game2048View extends StatelessWidget {
  const Game2048View({
    super.key,
    required this.score,
    required this.best,
    this.grid = const <int>[],
    this.tiles,
    this.canUndo = false,
    this.overlayTitle,
    this.overlayDesc,
    this.onSwipe,
    this.onUndo,
    this.onNew,
    this.onRank,
  });

  final int score;
  final int best;

  /// 预览用：16 格数值（与 [tiles] 二选一）。
  final List<int> grid;

  /// 运行时：带 id 的方块（支持滑动动画）。
  final Map<int, ({int value, int index, bool pop, bool spawn})>? tiles;

  final bool canUndo;
  final String? overlayTitle;
  final String? overlayDesc;
  final void Function(int dx, int dy)? onSwipe;
  final VoidCallback? onUndo;
  final VoidCallback? onNew;
  final VoidCallback? onRank;

  @override
  Widget build(BuildContext context) {
    return GameScaffold(
      gameKey: 'g2048',
      title: '2048',
      rankAiSplit: true,
      pills: [
        GameScorePill(label: '分数', value: '$score', bump: score > 0),
        GameScorePill(label: '最高分', value: '$best'),
      ],
      actions: [
        GameActionButton(
          label: '撤销',
          icon: GameIcons.undo,
          enabled: canUndo,
          onTap: onUndo,
        ),
        GameActionButton(
          label: '新游戏',
          primary: true,
          icon: GameIcons.refresh,
          onTap: onNew,
        ),
        GameActionButton(label: '排行榜', icon: GameIcons.trophy, onTap: onRank),
      ],
      // 棋盘按内容区宽度算：横屏扣除左右侧栏、平板扣除 rail 之后都自动跟上，
      // 不再读整屏宽度（那样横屏必然裁切）。
      board: LayoutBuilder(
        builder: (context, constraints) {
          final w = constraints.maxWidth.isFinite
              ? constraints.maxWidth
              : 360.0;
          final bs = math.min(w * .94, 500.0);
          return _BoardSwipe(
            key: const ValueKey('g2048-board'),
            onSwipe: onSwipe,
            child: _Board24(
              width: bs,
              grid: grid,
              tiles: tiles,
              overlayTitle: overlayTitle,
              overlayDesc: overlayDesc,
              onRetry: onNew,
            ),
          );
        },
      ),
    );
  }
}

/// 棋盘滑动手势：直接声明水平/垂直拖动识别器，占住手势竞技场。
///
/// 旧实现用 `GestureDetector.onPanEnd`：棋盘在 GameScaffold 的
/// [SingleChildScrollView] 里，外层滚动的垂直拖动识别器会先把手势判给自己，
/// 竖滑变成滚页面、棋盘不动（移动端反馈的「滑动跟页面滚动冲突」）。
/// 这里换成两个方向的拖动识别器——棋盘的识别器在命中路径上更靠内，
/// 竞技场里先拿到 accepted，页面不再抢；普通的点击（结算浮层的
/// 「再来一局」）不受影响，拖动识别器不会赢下没有位移的 tap。
class _BoardSwipe extends StatefulWidget {
  const _BoardSwipe({super.key, this.onSwipe, required this.child});

  final void Function(int dx, int dy)? onSwipe;
  final Widget child;

  @override
  State<_BoardSwipe> createState() => _BoardSwipeState();
}

class _BoardSwipeState extends State<_BoardSwipe> {
  /// 原版 web 以 touch 位移 > 10px 判一次有效滑动（index.html 2048 区）。
  static const double _minSwipe = 10;

  double _dx = 0;
  double _dy = 0;

  void _reset() {
    _dx = 0;
    _dy = 0;
  }

  void _onDragStart(DragStartDetails _) => _reset();

  void _onDragUpdate(DragUpdateDetails d) {
    _dx += d.delta.dx;
    _dy += d.delta.dy;
  }

  void _commit({required Axis axis}) {
    final dx = _dx;
    final dy = _dy;
    _reset();
    final onSwipe = widget.onSwipe;
    if (onSwipe == null) return;
    // 胜出的识别器决定轴向：竖滑只判上下，横滑只判左右。
    if (axis == Axis.horizontal) {
      if (dx.abs() < _minSwipe || dx == 0) return;
      onSwipe(dx > 0 ? 1 : -1, 0);
    } else {
      if (dy.abs() < _minSwipe || dy == 0) return;
      onSwipe(0, dy > 0 ? 1 : -1);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (widget.onSwipe == null) return widget.child;
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onHorizontalDragStart: _onDragStart,
      onHorizontalDragUpdate: _onDragUpdate,
      onHorizontalDragEnd: (_) => _commit(axis: Axis.horizontal),
      onHorizontalDragCancel: _reset,
      onVerticalDragStart: _onDragStart,
      onVerticalDragUpdate: _onDragUpdate,
      onVerticalDragEnd: (_) => _commit(axis: Axis.vertical),
      onVerticalDragCancel: _reset,
      child: widget.child,
    );
  }
}

class _Board24 extends StatelessWidget {
  const _Board24({
    required this.width,
    required this.grid,
    required this.tiles,
    required this.overlayTitle,
    required this.overlayDesc,
    required this.onRetry,
  });

  final double width;
  final List<int> grid;
  final Map<int, ({int value, int index, bool pop, bool spawn})>? tiles;
  final String? overlayTitle;
  final String? overlayDesc;
  final VoidCallback? onRetry;

  static const double pad = 8;
  static const double gap = 7;

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final id = GameIdentityScope.of(context);
    final cell = (width - 2 - pad * 2 - gap * 3) / 4;
    final children = <Widget>[];
    // 16 个空格子
    for (var i = 0; i < 16; i++) {
      final col = i % 4, row = i ~/ 4;
      children.add(
        Positioned(
          left: 1 + pad + col * (cell + gap),
          top: 1 + pad + row * (cell + gap),
          width: cell,
          height: cell,
          child: DecoratedBox(
            decoration: BoxDecoration(
              // 凹槽用身份色浅端，和数字块同一色系，整盘看起来是一套。
              color: id.soft.withAlpha(120),
              borderRadius: BorderRadius.circular(CitroColors.radii.small),
            ),
          ),
        ),
      );
    }
    // 数字块
    if (tiles != null) {
      for (final e in tiles!.entries) {
        final t = e.value;
        final col = t.index % 4, row = t.index ~/ 4;
        children.add(
          AnimatedPositioned(
            key: ValueKey(e.key),
            duration: const Duration(milliseconds: 160),
            curve: Curves.easeOutCubic,
            left: 1 + pad + col * (cell + gap),
            top: 1 + pad + row * (cell + gap),
            width: cell,
            height: cell,
            child: _Tile24(
              value: t.value,
              cell: cell,
              pop: t.pop,
              spawn: t.spawn,
            ),
          ),
        );
      }
    } else {
      for (var i = 0; i < 16; i++) {
        if (i >= grid.length || grid[i] == 0) continue;
        final col = i % 4, row = i ~/ 4;
        children.add(
          Positioned(
            left: 1 + pad + col * (cell + gap),
            top: 1 + pad + row * (cell + gap),
            width: cell,
            height: cell,
            child: _Tile24(value: grid[i], cell: cell),
          ),
        );
      }
    }
    // 结算浮层
    children.add(
      Positioned.fill(
        child: IgnorePointer(
          ignoring: overlayTitle == null,
          child: AnimatedOpacity(
            duration: const Duration(milliseconds: 260),
            opacity: overlayTitle == null ? 0 : 1,
            child: CitroGlassPanel(
              borderRadius: BorderRadius.circular(CitroColors.radii.card),
              material: CitroGlassMaterial.regular,
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Text(
                    overlayTitle ?? '',
                    style: context.heading(
                      size: CitroType.display,
                      color: (overlayTitle ?? '').contains('2048')
                          ? id.primaryInk
                          : id.deep,
                    ),
                  ),
                  const SizedBox(height: 8),
                  Text(
                    overlayDesc ?? '',
                    style: context.body(size: CitroType.meta, color: c.ink2),
                  ),
                  const SizedBox(height: 10),
                  GameActionButton(
                    label: '再来一局',
                    primary: true,
                    onTap: onRetry,
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
    return SizedBox(
      width: width,
      height: width,
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          // 底板：纯白卡 + 大圆角 + 柔和阴影
          Positioned(
            left: 0,
            top: 0,
            width: width,
            height: width,
            child: DecoratedBox(
              decoration: BoxDecoration(
                color: c.surface,
                borderRadius: BorderRadius.circular(CitroColors.radii.card),
                border: Border.all(color: id.primary.withAlpha(60)),
                boxShadow: CitroColors.shadows.card(c),
              ),
            ),
          ),
          ...children,
        ],
      ),
    );
  }
}

class _Tile24 extends StatelessWidget {
  const _Tile24({
    required this.value,
    required this.cell,
    this.pop = false,
    this.spawn = false,
  });

  final int value;
  final double cell;
  final bool pop;
  final bool spawn;

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final style = _tileStyle(context, value);
    final fs = switch (value) {
      >= 1024 => cell * 0.27,
      >= 512 => cell * 0.32,
      >= 128 => cell * 0.34,
      _ => cell * 0.42,
    };
    Widget tile = Container(
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: style.$1,
        gradient: style.$3,
        borderRadius: BorderRadius.circular(CitroColors.radii.small),
        // 同色阶相邻方块用一圈极淡的亮边分开，深色下尤其需要。
        border: Border.all(color: c.line),
        boxShadow: style.$5 ? CitroColors.shadows.sm(c) : null,
      ),
      child: Text(
        '$value',
        style: context.hand(
          size: fs,
          weight: CitroType.strong,
          color: style.$2,
        ),
      ),
    );
    if (spawn) {
      // web .g-tile.new：appear 200ms（scale 0.4→1 + 淡入）
      tile = TweenAnimationBuilder<double>(
        tween: Tween(begin: 0, end: 1),
        duration: const Duration(milliseconds: 200),
        curve: Curves.easeOut,
        builder: (ctx, s, child) => Opacity(
          opacity: (0.4 + 0.6 * s).clamp(0, 1),
          child: Transform.scale(scale: 0.4 + 0.6 * s, child: child),
        ),
        child: tile,
      );
    } else if (pop) {
      // web .g-tile.merged：pop 220ms（scale 1→1.18→1 的脉冲）。
      // 旧实现是 Tween(1.0→1.0) 的占位，等于没有动画（用户反馈）。
      tile = TweenAnimationBuilder<double>(
        tween: Tween(begin: 0, end: 1),
        duration: const Duration(milliseconds: 220),
        curve: Curves.linear,
        builder: (ctx, s, child) => Transform.scale(
          scale: 1 + 0.18 * math.sin(math.pi * s.clamp(0.0, 1.0)),
          child: child,
        ),
        child: tile,
      );
    }
    return tile;
  }

  (Color, Color, Gradient?, bool, bool) _tileStyle(
    BuildContext context,
    int v,
  ) {
    final id = GameIdentityScope.of(context);
    // 身份色阶：纸白 → 浅端 → 主色 → 深端，数值越大越沉。
    // 数字跟着底色走：浅端到主色实底用 deep（主色 #E08A2E 偏亮，
    // 纸白 onPrimary 只有 2.6:1）；更深的底色用 paper。
    // 深浅主题同一套色阶：bg(.50) 是浅橘，配 onPrimary（纸白）只有 1.8:1，
    // 深色下数字也只能压在浅底上用 deep。
    Color bg(double lerp) => Color.lerp(id.soft, id.primary, lerp)!;
    return switch (v) {
      2 => (id.soft, id.deep, null, false, false),
      4 => (bg(.30), id.deep, null, false, false),
      8 => (bg(.50), id.deep, null, false, false),
      16 => (bg(.50), id.deep, null, false, false),
      32 => (id.primary, id.deep, null, false, true),
      64 => (id.primary, id.deep, null, false, true),
      128 => (
        Color.lerp(id.primary, id.deep, .35)!,
        id.onPrimary,
        null,
        false,
        true,
      ),
      256 => (
        Color.lerp(id.primary, id.deep, .35)!,
        id.onPrimary,
        null,
        false,
        true,
      ),
      512 => (id.deep, GameIdentity.paper, null, false, true),
      _ => (id.deep, GameIdentity.paper, null, false, true),
    };
  }
}

import 'package:flutter/foundation.dart' show compute;

import '../game_random.dart';
import 'sudoku_kernel.dart';

/// 一次出题的结果：题目本身，以及真正用上的种子。
///
/// 种子必须跟着题目一起回来——暂停后恢复对局要靠它重放同一道题
/// （`sudoku_resume.dart` 的 fingerprint 校验依赖这个一致性）。
class SudokuGenResult {
  const SudokuGenResult(this.puzzle, this.seed);

  final SudokuPuzzle puzzle;
  final int seed;
}

/// 出题的 isolate 入口，必须是顶层函数。
///
/// 参数用 `Map<String, Object>` 而不是直接传 [SudokuModeSpec]：isolate 里只需要
/// 模式 key 和难度 key 就能在本地解析出同一份目录，少传一层状态。
SudokuGenResult _generateInBackground(Map<String, Object> args) {
  final mode = sudokuModeByKey(args['mode']! as String);
  final difficultyKey = args['difficulty']! as String;
  final difficulty = SudokuDifficulty.values.firstWhere(
    (d) => d.key == difficultyKey,
  );
  final base = args['seed']! as int;
  final attempts = args['attempts']! as int;

  SudokuPuzzle? puzzle;
  var usedSeed = base;
  for (var attempt = 0; attempt < attempts; attempt++) {
    final seed = base + attempt;
    puzzle = SudokuEngine.generate(mode, difficulty, seed: seed);
    usedSeed = seed;
    if (puzzle.difficultyMet) break;
  }
  if (puzzle == null) {
    throw StateError('生成结果为空');
  }
  return SudokuGenResult(puzzle, usedSeed);
}

/// 数独出题的后台调度。
///
/// 出题是纯计算但很重：实测 generation 单次 6–174 ms（classic/expert 58 ms、
/// killer/expert 66 ms、cube3d/expert 174 ms），未达档还要重试最多 3 次。
/// 直接放在 UI 线程会在 `_loadPuzzle` 里卡住转场动画，手机上最坏接近 1 s。
///
/// 这里把整轮（含重试）丢进 isolate，只把成品题拿回主线程。
/// Web 端 `compute` 退化为同线程执行，行为仍然正确（只是不省那点时间）。
class SudokuTask {
  const SudokuTask._();

  /// 测试开关：widget 测试的假时钟不会推进 isolate 的回调，`compute` 永远
  /// 不 resolve。测试里置 true 走同线程路径，与 `Sfx.testMode` 同一套做法。
  static bool inlineGeneration = false;

  /// 后台出一道题。
  ///
  /// [seed] 非空时只按这个种子出一次（恢复对局必须严格复现）；
  /// 为空时按 [attempts] 次尝试直到 `difficultyMet`，与原先的主线程循环逐字等价。
  static Future<SudokuGenResult> generate(
    SudokuModeSpec mode,
    SudokuDifficulty difficulty, {
    int? seed,
    int attempts = 3,
  }) {
    // 种子在主 isolate 里定下来：GameRandom.debugSeed 是 isolate 内的静态量，
    // 带不进子 isolate。这样测试播种仍然能复现整页 golden。
    final base =
        seed ?? GameRandom.debugSeed ?? GameRandom.create().nextInt(1 << 31);
    final args = <String, Object>{
      'mode': mode.key,
      'difficulty': difficulty.key,
      'seed': base,
      'attempts': seed == null ? attempts : 1,
    };
    if (inlineGeneration) {
      return Future<SudokuGenResult>.value(_generateInBackground(args));
    }
    return compute(_generateInBackground, args);
  }
}
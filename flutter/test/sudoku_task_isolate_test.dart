// 数独出题后台化的回归测试。
//
// 这里刻意**不开** `SudokuTask.inlineGeneration`：要验证的就是生产实际走的
// isolate 路径。widget 测试的假时钟不推进 isolate 回调，所以用 `runAsync`
// 让真实事件循环跑起来。
import 'package:citro/games/sudoku/sudoku_modes.dart';
import 'package:citro/games/sudoku/sudoku_task.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  setUpAll(() {
    SudokuTask.inlineGeneration = false;
  });

  testWidgets('isolate generation returns a playable puzzle', (tester) async {
    await tester.runAsync(() async {
      final mode = sudokuModeByKey('classic');
      final result = await SudokuTask.generate(
        mode,
        SudokuDifficulty.expert,
      );
      final puzzle = result.puzzle;
      expect(puzzle.cellCount, 81);
      expect(puzzle.givens.length, 81);
      expect(puzzle.givens.where((v) => v != 0), isNotEmpty);
      expect(puzzle.regionOf.length, 81);
      expect(puzzle.units.length, 27);
      // 用上的种子必须能重放出同一道题——暂停恢复依赖这个契约。
      final replay = await SudokuTask.generate(
        mode,
        SudokuDifficulty.expert,
        seed: result.seed,
      );
      expect(replay.puzzle.givens, puzzle.givens);
      expect(replay.puzzle.solution, puzzle.solution);
    });
  });

  testWidgets('cube3d survives the isolate round trip', (tester) async {
    await tester.runAsync(() async {
      final result = await SudokuTask.generate(
        sudokuModeByKey('cube3d'),
        SudokuDifficulty.hard,
        seed: 2026,
      );
      final puzzle = result.puzzle;
      expect(puzzle.isCube3d, isTrue);
      expect(puzzle.cellCount, 217);
      expect(puzzle.cubeFaces.length, 3);
      // 共享边格在两个面上返回同一个全局索引，这是 3D 玩法的基础。
      expect(puzzle.cubeFaces.first.sharedEdgeCells, isNotEmpty);
    });
  });
}
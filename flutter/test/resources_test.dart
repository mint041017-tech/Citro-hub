import 'package:citro/data/resources.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('home shortcut tools point at live entries', () {
    expect(kTools.map((t) => t.name), ['玩法抽签', '视野live']);
    final play = kTools.firstWhere((t) => t.name == '玩法抽签');
    expect(play.hash, '#/play');
    final live = kTools.firstWhere((t) => t.name == '视野live');
    expect(live.url, 'https://shijiao.xingpaste.com/');
  });
}

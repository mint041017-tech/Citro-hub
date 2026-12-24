import 'package:citro/widgets/home_layout.dart';
import 'package:flutter_test/flutter_test.dart';

/// 明细里的卡片是否和已摆放的卡片重叠（同一行同列区间相交）。
bool _overlapsAny(List<HomeSlot> slots, HomeSlot target) {
  for (final other in slots) {
    if (identical(other, target)) continue;
    if (other.row < target.bottom &&
        target.row < other.bottom &&
        other.col < target.right &&
        target.col < other.right) {
      return true;
    }
  }
  return false;
}

void main() {
  test('默认布局覆盖常驻卡片且互不重叠', () {
    for (final form in HomeForm.values) {
      final slots = homeSlots(form);
      // 小游戏 / 资源是按条目挂的卡片，不在默认布局里；
      // 日历 / 待办 / 记账已经搬去「计划」页。
      const skip = {
        HomeCardId.game,
        HomeCardId.calendar,
        HomeCardId.todo,
        HomeCardId.ledger,
      };
      final core = HomeCardId.values.where((id) => !skip.contains(id)).toSet();
      expect(slots.map((s) => s.id).toSet(), core);
      for (final slot in slots) {
        expect(slot.col, greaterThanOrEqualTo(0));
        expect(slot.row, greaterThanOrEqualTo(0));
        expect(slot.right, lessThanOrEqualTo(form.columns));
        expect(_overlapsAny(slots, slot), isFalse, reason: '${slot.id} 重叠');
      }
    }
  });

  test('人格测试与卡面收藏和其他卡片同宽、两行高，不单独缩放', () {
    for (final form in HomeForm.values) {
      final slots = homeSlots(form);
      final checkin = slots.firstWhere((s) => s.id == HomeCardId.checkin);
      for (final id in const [HomeCardId.mbti, HomeCardId.cardCollection]) {
        final slot = slots.firstWhere((s) => s.id == id);
        expect(slot.w, checkin.w, reason: '$form $id 宽度应与打卡卡一致');
        expect(slot.h, 2, reason: '$form $id 应压到两行高');
        expect(slot.h, lessThan(checkin.h), reason: '$form $id 应比打卡卡矮');
      }
    }
  });

  test('天气与视野 live 不在首页栅格内，新卡片位置按约定落位', () {
    for (final form in HomeForm.values) {
      final slots = homeSlots(form);
      expect(slots.any((s) => s.item == 'tool:视野live'), isFalse);

      HomeSlot byId(HomeCardId id) => slots.firstWhere((s) => s.id == id);
      final checkin = byId(HomeCardId.checkin);
      final mood = byId(HomeCardId.mood);
      final cook = byId(HomeCardId.cook);
      final tingyu = byId(HomeCardId.tingyu);
      final mbti = byId(HomeCardId.mbti);
      final activity = byId(HomeCardId.activity);
      final cards = byId(HomeCardId.cardCollection);
      final play = slots.firstWhere(
        (s) => s.id == HomeCardId.res && s.item == 'tool:玩法抽签',
      );

      // 打卡 + 心情（原天气位置）
      expect(checkin.row, 0);
      expect(mood.row, checkin.row);
      expect(mood.col, checkin.right);
      // 食谱日记（听隅同尺寸，原心情位置）+ 听隅
      expect(cook.col, 0);
      expect(cook.row, 3);
      expect(cook.w, tingyu.w);
      expect(cook.h, tingyu.h);
      expect(cook.h, checkin.h);
      expect(cook.right, tingyu.col);
      expect(tingyu.row, cook.row);
      // 测试 + 活动卡片（原卡面收藏的右列位置）
      expect(activity.col, mbti.right);
      expect(activity.row, mbti.row);
      expect(activity.h, mbti.h);
      // 卡面收藏移到原视野 live 位置（玩法抽签左边）
      expect(cards.col, 0);
      expect(cards.col, play.col - cards.w);
      expect(cards.row, play.row);
    }
  });

  test('栅格总高度等于最后一行卡片的下缘', () {
    for (final form in HomeForm.values) {
      final slots = homeSlots(form);
      final rows = slots.map((s) => s.bottom).reduce((a, b) => a > b ? a : b);
      expect(
        homeGridHeight(form, slots),
        rows * (form.rowUnit + form.gap) - form.gap,
      );
    }
  });
}

import 'package:citro/services/prefs.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('clearAccountData 清游戏/抽卡数据，但保留设备偏好', () async {
    SharedPreferences.setMockInitialValues(<String, Object>{
      PrefKeys.token: 't',
      PrefKeys.authUser: 'alice',
      PrefKeys.gameBest: 42,
      PrefKeys.gameBestTime: 123,
      PrefKeys.playRecords: 'records',
      PrefKeys.playCooldown: 99,
      PrefKeys.cardsOwned: <String>['a'],
      PrefKeys.cardsIndexCache: 'cache',
      PrefKeys.cardOwner: 'alice',
      PrefKeys.theme: 'dark',
      PrefKeys.weatherCity: '惠州',
      PrefKeys.notificationsEnabled: true,
    });
    await Prefs.init();
    await Prefs.clearAccountData();

    expect(Prefs.getString(PrefKeys.token), isNull);
    expect(Prefs.getString(PrefKeys.authUser), isNull);
    expect(Prefs.getInt(PrefKeys.gameBest), 0);
    expect(Prefs.getInt(PrefKeys.gameBestTime), 0);
    expect(Prefs.getString(PrefKeys.playRecords), isNull);
    expect(Prefs.getInt(PrefKeys.playCooldown), 0);
    expect(Prefs.getStringList(PrefKeys.cardsOwned), isEmpty);
    expect(Prefs.getString(PrefKeys.cardsIndexCache), isNull);
    expect(Prefs.getString(PrefKeys.cardOwner), isNull);

    expect(Prefs.getString(PrefKeys.theme), 'dark');
    expect(Prefs.getString(PrefKeys.weatherCity), '惠州');
    expect(Prefs.getBool(PrefKeys.notificationsEnabled), isTrue);
  });

  test('shouldStop 已失效时不再继续删除新会话数据', () async {
    SharedPreferences.setMockInitialValues(<String, Object>{
      PrefKeys.token: 'new-token',
      PrefKeys.gameBest: 7,
    });
    await Prefs.init();
    await Prefs.clearAccountData(shouldStop: () => true);

    expect(Prefs.getString(PrefKeys.token), 'new-token');
    expect(Prefs.getInt(PrefKeys.gameBest), 7);
  });
}

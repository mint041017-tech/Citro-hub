import 'package:citro/data/resources.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('mods and self-hosted tools use the current OBS links', () {
    for (final mod in kMods) {
      expect(mod.url, startsWith('https://obs.citro.cn/MOD/'));
    }
    for (final tool in kTools) {
      final urls = [
        if (tool.url != null) tool.url!,
        for (final version in tool.versions) version.url,
      ];
      for (final url in urls) {
        expect(
          url,
          isNot(contains('123pan.cn')),
          reason: '${tool.name} still points at the retired 123pan link',
        );
        if (url.contains('obs.citro.cn') ||
            url.contains('myhuaweicloud.com')) {
          expect(url, startsWith('https://'));
        }
      }
    }
  });

  test('client drivers use the listed download hosts', () {
    for (final driver in kDriversClient) {
      expect(driver.url, startsWith('https://obs.citro.cn/'));
    }
  });
}

// 食谱封面裁切：解码与裁切都已挪到 isolate，这里验证两个入口本身的结果，
// 以及 `compute` 往返时 `img.Image` 能正常传递。
//
// 背景：`_CoverCropDialog` 以前在 `initState` 里同步 `img.decodeImage`，
// 一张 2304×4096 的手机原图实测 380–550 ms，主线程会卡住转场动画。
import 'dart:typed_data';

import 'package:citro/overlays/cook_editor.dart';
import 'package:flutter/foundation.dart' show compute;
import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as img;

/// 造一张可预测的渐变色图，避免依赖仓库里的二进制素材。
Uint8List _sampleJpeg({int width = 640, int height = 960}) {
  final im = img.Image(width: width, height: height);
  for (var y = 0; y < height; y++) {
    for (var x = 0; x < width; x++) {
      im.setPixelRgb(x, y, (x * 255 ~/ width), (y * 255 ~/ height), 128);
    }
  }
  return Uint8List.fromList(img.encodeJpg(im, quality: 92));
}

void main() {
  test('decodeCoverImage decodes a real JPEG', () {
    final decoded = decodeCoverImage(_sampleJpeg());
    expect(decoded, isNotNull);
    expect(decoded!.width, 640);
    expect(decoded.height, 960);
  });

  test('decodeCoverImage returns null for garbage instead of throwing', () {
    expect(decodeCoverImage(Uint8List.fromList([1, 2, 3, 4])), isNull);
  });

  test('cropCoverImage produces a square JPEG capped at 1200px', () {
    final source = decodeCoverImage(_sampleJpeg())!;
    final out = cropCoverImage(<String, Object>{
      'src': source,
      'left': 0,
      'top': 160,
      'side': 640,
    });
    expect(out.length, greaterThan(1000));
    // 解回来确认是正方形、边长没超上限。
    final cropped = img.decodeImage(out)!;
    expect(cropped.width, cropped.height);
    expect(cropped.width, lessThanOrEqualTo(1200));
  });

  test('cropCoverImage clamps a tiny crop up to the 400px floor', () {
    final source = decodeCoverImage(_sampleJpeg())!;
    final out = cropCoverImage(<String, Object>{
      'src': source,
      'left': 10,
      'top': 10,
      'side': 64,
    });
    final resized = img.decodeImage(out)!;
    expect(resized.width, 400);
    expect(resized.height, 400);
  });

  testWidgets('both steps survive an isolate round trip via compute', (
    tester,
  ) async {
    await tester.runAsync(() async {
      final source = await compute(decodeCoverImage, _sampleJpeg());
      expect(source, isNotNull);
      final cropped = await compute(cropCoverImage, <String, Object>{
        'src': source!,
        'left': 0,
        'top': 0,
        'side': 320,
      });
      final decoded = img.decodeImage(cropped);
      expect(decoded, isNotNull);
      expect(decoded!.width, decoded.height);
    });
  });
}
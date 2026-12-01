import 'dart:typed_data';

import 'home_background_store_stub.dart'
    if (dart.library.io) 'home_background_store_io.dart'
    as impl;

/// 用户自定义的首页背景。
///
/// 单独放在 Application Support 里，而不是走 [BackgroundCache] 的缓存目录：
/// 系统清缓存不应该把用户选的背景一起清掉。
class HomeBackgroundStore {
  const HomeBackgroundStore._();

  static Future<Uint8List?> read() => impl.read();

  static Future<void> write(Uint8List bytes) => impl.write(bytes);

  static Future<void> clear() => impl.clear();
}

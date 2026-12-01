import 'dart:typed_data';

/// Web / 无文件系统平台：自定义背景只在本进程内生效，不落盘。
Future<Uint8List?> read() async => null;

Future<void> write(Uint8List bytes) async {}

Future<void> clear() async {}

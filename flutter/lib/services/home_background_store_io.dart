import 'dart:io';
import 'dart:typed_data';

import 'package:path_provider/path_provider.dart';

Future<File?> _file() async {
  try {
    final dir = await getApplicationSupportDirectory();
    if (!await dir.exists()) await dir.create(recursive: true);
    return File('${dir.path}${Platform.pathSeparator}home-background.jpg');
  } catch (_) {
    return null;
  }
}

Future<Uint8List?> read() async {
  try {
    final file = await _file();
    if (file == null || !await file.exists()) return null;
    final bytes = await file.readAsBytes();
    return bytes.isEmpty ? null : bytes;
  } catch (_) {
    return null;
  }
}

Future<void> write(Uint8List bytes) async {
  if (bytes.isEmpty) return;
  try {
    final file = await _file();
    if (file == null) return;
    // 先写临时文件再 rename，避免写到一半被杀进程留下半张图。
    final tmp = File('${file.path}.tmp');
    await tmp.writeAsBytes(bytes, flush: true);
    await tmp.rename(file.path);
  } catch (_) {
    // 自定义背景写失败只影响下次启动，不阻断本次显示。
  }
}

Future<void> clear() async {
  try {
    final file = await _file();
    if (file != null && await file.exists()) await file.delete();
  } catch (_) {}
}

import 'dart:async';

import 'package:flutter/services.dart';

const EventChannel _channel = EventChannel('com.chimu.crew/winter_shake');

Stream<List<double>> rawAccelerationStream() {
  late StreamController<List<double>> controller;
  StreamSubscription<dynamic>? sub;
  controller = StreamController<List<double>>(
    onListen: () {
      sub = _channel.receiveBroadcastStream().listen(
        (dynamic data) {
          if (data is List && data.length >= 4) {
            final x = (data[0] as num?)?.toDouble();
            final y = (data[1] as num?)?.toDouble();
            final z = (data[2] as num?)?.toDouble();
            final t = (data[3] as num?)?.toDouble();
            if (x != null && y != null && z != null && t != null) {
              controller.add([x, y, z, t]);
            }
          }
        },
        onError: (_) {
          // Windows 等无加速度传感器平台插件不存在：静默视为不支持。
        },
      );
    },
    onCancel: () async {
      await sub?.cancel();
      sub = null;
    },
  );
  return controller.stream;
}

Future<bool> requestMotionPermissionIfNeeded() async => true;

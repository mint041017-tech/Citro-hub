import 'dart:async';
import 'dart:js_interop';

import 'package:web/web.dart' as web;

@JS('DeviceMotionEvent')
extension type _DeviceMotionEventCtor._(JSObject _) implements JSObject {
  external static JSFunction? get requestPermission;
}

double? _axis(
  web.DeviceMotionEventAcceleration? a,
  double? Function(web.DeviceMotionEventAcceleration) pick,
) {
  return a == null ? null : pick(a);
}

Stream<List<double>> rawAccelerationStream() {
  late StreamController<List<double>> controller;
  JSFunction? listener;

  controller = StreamController<List<double>>(
    onListen: () {
      listener = ((web.DeviceMotionEvent event) {
        if (controller.isClosed) return;
        final linear = event.acceleration;
        final grav = event.accelerationIncludingGravity;
        double? x = _axis(linear, (a) => a.x);
        double? y = _axis(linear, (a) => a.y);
        double? z = _axis(linear, (a) => a.z);
        if (x == null || y == null || z == null) {
          x = _axis(grav, (a) => a.x);
          y = _axis(grav, (a) => a.y);
          z = _axis(grav, (a) => a.z);
        }
        if (x == null || y == null || z == null) return;
        controller.add(<double>[
          x,
          y,
          z,
          DateTime.now().millisecondsSinceEpoch.toDouble(),
        ]);
      }).toJS;
      web.window.addEventListener('devicemotion', listener!);
    },
    onCancel: () {
      final l = listener;
      if (l != null) web.window.removeEventListener('devicemotion', l);
      listener = null;
    },
  );
  return controller.stream;
}

Future<bool> requestMotionPermissionIfNeeded() async {
  try {
    final fn = _DeviceMotionEventCtor.requestPermission;
    if (fn == null) return true;
    final result = fn.callAsFunction(globalContext);
    if (result case final JSPromise<JSAny?> promise) {
      final val = await promise.toDart;
      return val?.dartify() == 'granted';
    }
    return result?.dartify() == 'granted';
  } catch (_) {
    return false;
  }
}

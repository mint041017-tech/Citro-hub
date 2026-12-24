import '../services/prefs.dart';
import '../state/app_state.dart';

String activityAuthToken() {
  try {
    return (Prefs.getString(PrefKeys.token) ?? '').trim();
  } catch (_) {
    return '';
  }
}

String activityAuthName() {
  try {
    return AppState.instance.displayName.trim();
  } catch (_) {
    return '';
  }
}

/// 原生 WebView 与 Web iframe 共用的页面内登录态注入脚本。
String buildActivityAuthScript({String? token, String? name}) {
  final t = (token ?? activityAuthToken()).trim();
  final n = (name ?? activityAuthName()).trim();
  if (t.isEmpty) return '';
  return '''
(function(){
  var t = ${_jsString(t)};
  var n = ${_jsString(n)};
  try { localStorage.setItem('citro_card_token', t); } catch(e){}
  try { localStorage.setItem('flutter.chimu_auth_token', JSON.stringify(t)); } catch(e){}
  window.__CITRO_TOKEN__ = t;
  window.__CITRO_USER_NAME__ = n;
  window.postMessage({ __citroAuth: 1, token: t, userName: n }, '*');
})();
''';
}

String _jsString(String s) {
  final buf = StringBuffer('"');
  for (final code in s.codeUnits) {
    switch (code) {
      case 0x22:
        buf.write(r'\"');
      case 0x5C:
        buf.write(r'\\');
      case 0x0A:
        buf.write(r'\n');
      case 0x0D:
        buf.write(r'\r');
      case 0x2028:
        buf.write(r'\u2028');
      case 0x2029:
        buf.write(r'\u2029');
      default:
        if (code < 0x20) {
          buf.write('\\u${code.toRadixString(16).padLeft(4, '0')}');
        } else {
          buf.writeCharCode(code);
        }
    }
  }
  buf.write('"');
  return buf.toString();
}

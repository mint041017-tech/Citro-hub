// 由 tool/make_backdrops.dart 生成，勿手改。
//
// 12 张背景图的资源名与统计值：
//   luma / darkLuma —— 整图平均亮度（0..1），决定压在背景上的文字走黑还是白；
//   accent          —— 整图主色（按彩度加权），交给 AmbientPalette 派生主题强调色。
typedef CitroBackdropInfo = ({
  String light,
  String dark,
  double luma,
  double darkLuma,
  int accent,
});

const List<CitroBackdropInfo> kCitroBackdrops = [
  (light: 'backdrop_01.jpg', dark: 'backdrop_01_dark.jpg', luma: 0.853, darkLuma: 0.079, accent: 0xFFF9F0E7),
  (light: 'backdrop_02.jpg', dark: 'backdrop_02_dark.jpg', luma: 0.716, darkLuma: 0.066, accent: 0xFFE2D4EC),
  (light: 'backdrop_03.jpg', dark: 'backdrop_03_dark.jpg', luma: 0.727, darkLuma: 0.067, accent: 0xFFC7D8E5),
  (light: 'backdrop_04.jpg', dark: 'backdrop_04_dark.jpg', luma: 0.765, darkLuma: 0.068, accent: 0xFFFBD79A),
  (light: 'backdrop_05.jpg', dark: 'backdrop_05_dark.jpg', luma: 0.856, darkLuma: 0.079, accent: 0xFFF3E8E8),
  (light: 'backdrop_06.jpg', dark: 'backdrop_06_dark.jpg', luma: 0.858, darkLuma: 0.079, accent: 0xFFECEAE6),
  (light: 'backdrop_07.jpg', dark: 'backdrop_07_dark.jpg', luma: 0.864, darkLuma: 0.080, accent: 0xFFFCDCA6),
  (light: 'backdrop_08.jpg', dark: 'backdrop_08_dark.jpg', luma: 0.715, darkLuma: 0.064, accent: 0xFFFACBC9),
  (light: 'backdrop_09.jpg', dark: 'backdrop_09_dark.jpg', luma: 0.856, darkLuma: 0.079, accent: 0xFFF9CFD0),
  (light: 'backdrop_10.jpg', dark: 'backdrop_10_dark.jpg', luma: 0.854, darkLuma: 0.079, accent: 0xFFD3DDC1),
  (light: 'backdrop_11.jpg', dark: 'backdrop_11_dark.jpg', luma: 0.711, darkLuma: 0.065, accent: 0xFFCFDBB6),
  (light: 'backdrop_12.jpg', dark: 'backdrop_12_dark.jpg', luma: 0.700, darkLuma: 0.064, accent: 0xFFF9F0E7),
];

// patch_android_plugins.mjs — Flutter 3.50 / AGP 9 下给第三方 Android 插件打构建兼容补丁
//
// 背景：Flutter 3.50 把 Android 构建要求抬到 Gradle >= 9.3.1、AGP >= 9.1.1，
// 而项目里若干插件仍是 AGP 8 时代的 android/build.gradle：
//   - getDefaultProguardFile('proguard-android.txt') 在 AGP 9 被禁用（含 -dontoptimize）
//   - lintOptions 改名 lint
//   - 少数插件按 AGP 9 的内置 Kotlin 判断条件性地不 apply kotlin 插件，
//     但本工程 android.builtInKotlin=false（老插件需要 kotlin-android 插件），两边要求相反
//
// 这些都是构建脚本层面的改写，不改插件任何 Dart/Java/Kotlin 代码，也不改版本号。
// 每次 pub get 之后跑一次（build.js 会自动调用），幂等。
import fs from 'node:fs';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const depsFile = path.join(dir, '.flutter-plugins-dependencies');
if (!fs.existsSync(depsFile)) {
  console.error(`找不到 ${depsFile}，先跑 flutter pub get`);
  process.exit(1);
}

const deps = JSON.parse(fs.readFileSync(depsFile, 'utf8'));
const androidPlugins = deps.plugins?.android ?? [];
if (!Array.isArray(androidPlugins) || androidPlugins.length === 0) {
  console.log('没有 Android 插件，跳过');
  process.exit(0);
}

/** 所有插件通用：AGP 9 不再接受 proguard-android.txt 与 lintOptions */
function patchCommon(text) {
  let out = text;
  out = out.replace(/proguard-android\.txt/g, 'proguard-android-optimize.txt');
  out = out.replace(/(\n\s*)lintOptions\s*\{/g, '$1lint {');
  return out;
}

/** file_picker 11.x：AGP 9 时条件跳过 kotlin 插件与 kotlinOptions，但本工程关了内置 Kotlin */
function patchFilePicker(text) {
  let out = text.replace(
    /if\s*\(!isAgp9OrAbove\)\s*\{\s*\n\s*apply plugin: 'org\.jetbrains\.kotlin\.android'\s*\n\}/,
    "apply plugin: 'org.jetbrains.kotlin.android'",
  );
  // 同因：内置 Kotlin 下 jvmTarget 走 kotlin{};，强制 kotlin 插件后必须保留 kotlinOptions
  out = out.replace(
    /if\s*\(!isAgp9OrAbove\)\s*\{\s*\n(\s*kotlinOptions \{[\s\S]*?\n\s*\})\s*\n\s*\}/,
    '$1',
  );
  return out;
}

let changed = 0;
for (const plugin of androidPlugins) {
  const root = plugin.path;
  if (!root) continue;
  const gradleFile = path.join(root, 'android', 'build.gradle');
  const gradleKts = path.join(root, 'android', 'build.gradle.kts');
  const file = fs.existsSync(gradleFile) ? gradleFile : fs.existsSync(gradleKts) ? gradleKts : null;
  if (!file) continue;

  const before = fs.readFileSync(file, 'utf8');
  let after = patchCommon(before);
  if (plugin.name === 'file_picker') after = patchFilePicker(after);
  if (after === before) continue;

  fs.writeFileSync(file, after);
  const fixups = [];
  if (before.includes('proguard-android.txt')) fixups.push('proguard-optimize');
  if (/\n\s*lintOptions\s*\{/.test(before)) fixups.push('lint');
  if (after !== before && plugin.name === 'file_picker' && /isAgp9OrAbove/.test(before)) fixups.push('kotlin-plugin');
  console.log(`  patched ${plugin.name}: ${fixups.join(', ')}`);
  changed += 1;
}

console.log(changed === 0 ? 'AGP 9 插件补丁：无需改动' : `AGP 9 插件补丁：${changed} 个插件已处理`);

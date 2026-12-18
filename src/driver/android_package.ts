// Empaquetado de apps Android NativeActivity en APK.
//
// Usa las herramientas del Android SDK directamente (aapt2, zip, zipalign,
// apksigner) para evitar Gradle y mantener la build determinista. Raíz y
// etiqueta vienen de [android] en pengu.toml.

import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { PlatformResult } from "./platform.ts";
import { find_executable, is_directory, is_file } from "./platform.ts";
import type { AndroidToolchain } from "./android.ts";

export interface AndroidSdkTools {
  readonly sdk_root: string;
  readonly build_tools: string;
  readonly aapt2: string;
  readonly zipalign: string;
  readonly apksigner: string;
  readonly android_jar: string;
  readonly platform_api: number;
}

export interface AndroidSdkOptions {
  readonly sdk?: string;
  readonly api: number;
  readonly env?: NodeJS.ProcessEnv;
}

function version_key(value: string): number[] {
  return value.split(/[^0-9]+/).filter((part) => part.length > 0).map(Number);
}

function sort_versions(values: readonly string[]): string[] {
  return [...values].sort((a, b) => {
    const ak = version_key(a);
    const bk = version_key(b);
    const length = Math.max(ak.length, bk.length);
    for (let index = 0; index < length; index += 1) {
      const diff = (ak[index] ?? 0) - (bk[index] ?? 0);
      if (diff !== 0) return diff;
    }
    return a.localeCompare(b);
  });
}

function exe(name: string): string {
  return process.platform === "win32" ? `${name}.exe` : name;
}

function batch(name: string): string {
  return process.platform === "win32" ? `${name}.bat` : name;
}

export function resolve_android_sdk_tools(options: AndroidSdkOptions): PlatformResult<AndroidSdkTools> {
  const env = options.env ?? process.env;
  const roots: string[] = [];
  if (options.sdk !== undefined && options.sdk.trim() !== "") roots.push(options.sdk.trim());
  for (const value of [env.ANDROID_HOME, env.ANDROID_SDK_ROOT]) {
    if (value !== undefined && value.trim() !== "") roots.push(value.trim());
  }
  const root = roots.find((candidate) => is_directory(candidate));
  if (root === undefined) {
    return { ok: false, message: "no se encontró el Android SDK; define ANDROID_HOME o ANDROID_SDK_ROOT" };
  }
  const build_tools_dir = join(root, "build-tools");
  if (!is_directory(build_tools_dir)) {
    return { ok: false, message: "el Android SDK no contiene build-tools" };
  }
  const versions = sort_versions(readdirSync(build_tools_dir).filter((entry) => is_directory(join(build_tools_dir, entry))));
  let build_tools: string | undefined;
  let aapt2: string | undefined;
  let zipalign: string | undefined;
  let apksigner: string | undefined;
  for (const version of versions.reverse()) {
    const dir = join(build_tools_dir, version);
    const candidate_aapt2 = join(dir, exe("aapt2"));
    const candidate_zipalign = join(dir, exe("zipalign"));
    const candidate_apksigner = join(dir, batch("apksigner"));
    if (is_file(candidate_aapt2) && is_file(candidate_zipalign) && is_file(candidate_apksigner)) {
      build_tools ??= dir;
      aapt2 ??= candidate_aapt2;
      zipalign ??= candidate_zipalign;
      apksigner ??= candidate_apksigner;
    }
  }
  if (build_tools === undefined || aapt2 === undefined || zipalign === undefined || apksigner === undefined) {
    return {
      ok: false,
      message: "faltan aapt2, zipalign o apksigner en Android SDK build-tools",
    };
  }
  const platforms_dir = join(root, "platforms");
  if (!is_directory(platforms_dir)) {
    return { ok: false, message: "el Android SDK no contiene platforms" };
  }
  const platforms = readdirSync(platforms_dir)
    .filter((entry) => /^android-\d+$/.test(entry) && is_file(join(platforms_dir, entry, "android.jar")))
    .map((entry) => ({ name: entry, api: Number(entry.slice("android-".length)) }));
  if (platforms.length === 0) {
    return { ok: false, message: "no se encontró ningún platform android.jar en el Android SDK" };
  }
  const exact = platforms.find((item) => item.api === options.api);
  const selected = exact ?? [...platforms].sort((a, b) => b.api - a.api)[0]!;
  return {
    ok: true,
    value: {
      sdk_root: root,
      build_tools,
      aapt2,
      zipalign,
      apksigner,
      android_jar: join(platforms_dir, selected.name, "android.jar"),
      platform_api: selected.api,
    },
  };
}

export interface AndroidGlueResult {
  readonly ok: boolean;
  readonly object?: string;
  readonly message?: string;
}

export function compile_android_native_glue(toolchain: AndroidToolchain, out_dir: string): AndroidGlueResult {
  const glue_dir = join(toolchain.ndk_root, "sources", "android", "native_app_glue");
  const glue_source = join(glue_dir, "android_native_app_glue.c");
  if (!is_file(glue_source)) {
    return { ok: false, message: `el NDK no contiene native_app_glue en «${glue_dir}»` };
  }
  mkdirSync(out_dir, { recursive: true });
  const object = join(out_dir, "android_native_app_glue.o");
  const compiler = toolchain.compiler.replace(/clang\+\+(\.cmd)?$/i, "clang$1");
  const result = spawnSync(
    compiler,
    ["-c", "-fPIC", "-O1", "-I" + glue_dir, "-o", object, glue_source],
    { encoding: "utf8" },
  );
  if (result.status !== 0) {
    return { ok: false, message: (result.stderr ?? "").trim().slice(-4000) || "no se compiló android_native_app_glue.c" };
  }
  return { ok: true, object };
}

export interface AndroidApkOptions {
  readonly toolchain: AndroidToolchain;
  readonly tools: AndroidSdkTools;
  readonly api: number;
  readonly package_name: string;
  readonly label: string;
  readonly orientation: string;
  readonly library_path: string;
  readonly output_path: string;
  readonly assets_dir?: string;
  readonly work_dir: string;
  readonly env?: NodeJS.ProcessEnv;
}

export interface AndroidApkResult {
  readonly ok: boolean;
  readonly apk?: string;
  readonly message?: string;
}

function xml_escape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function orientation_attr(value: string): string {
  switch (value) {
    case "landscape":
      return ' android:screenOrientation="landscape"';
    case "portrait":
      return ' android:screenOrientation="portrait"';
    case "sensor":
      return ' android:screenOrientation="fullSensor"';
    default:
      return "";
  }
}

function run(command: string, args: readonly string[], options: { cwd?: string; env?: NodeJS.ProcessEnv } = {}): { ok: boolean; output: string } {
  const shell = /\.(bat|cmd)$/i.test(command);
  const result = spawnSync(command, [...args], { encoding: "utf8", cwd: options.cwd, env: options.env ?? process.env, shell });
  if (result.status === 0) return { ok: true, output: "" };
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`.trim();
  return { ok: false, output: output.slice(-4000) || `${command} falló` };
}

export function package_android_apk(options: AndroidApkOptions): AndroidApkResult {
  const staging = join(options.work_dir, "apk-staging");
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  const manifest = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<manifest xmlns:android="http://schemas.android.com/apk/res/android"',
    `    package="${xml_escape(options.package_name)}">`,
    `    <uses-sdk android:minSdkVersion="${options.api}" android:targetSdkVersion="${Math.max(options.api, options.tools.platform_api)}" />`,
    '    <uses-feature android:glEsVersion="0x00020000" android:required="true" />',
    `    <application android:label="${xml_escape(options.label)}" android:hasCode="false">`,
    `        <activity android:name="android.app.NativeActivity" android:exported="true"${orientation_attr(options.orientation)}`,
    '            android:configChanges="orientation|keyboardHidden|screenSize|smallestScreenSize|screenLayout|keyboard|navigation">',
    '            <meta-data android:name="android.app.lib_name" android:value="main" />',
    '            <intent-filter>',
    '                <action android:name="android.intent.action.MAIN" />',
    '                <category android:name="android.intent.category.LAUNCHER" />',
    '            </intent-filter>',
    '        </activity>',
    '    </application>',
    '</manifest>',
    '',
  ].join("\n");
  const manifest_path = join(staging, "AndroidManifest.xml");
  writeFileSync(manifest_path, manifest, "utf8");

  const lib_dir = join(staging, "lib", options.toolchain.abi);
  mkdirSync(lib_dir, { recursive: true });
  cpSync(options.library_path, join(lib_dir, "libmain.so"));

  const assets_args: string[] = [];
  if (options.assets_dir !== undefined && options.assets_dir !== "") {
    if (!is_directory(options.assets_dir)) {
      return { ok: false, message: `no existe el directorio de assets Android «${options.assets_dir}»` };
    }
    const assets_stage = join(staging, "assets");
    cpSync(options.assets_dir, assets_stage, { recursive: true });
    assets_args.push("-A", assets_stage);
  }

  const unaligned = join(staging, "unaligned.apk");
  const aapt = run(options.tools.aapt2, [
    "link",
    "-o",
    unaligned,
    "-I",
    options.tools.android_jar,
    "--manifest",
    manifest_path,
    "--min-sdk-version",
    String(options.api),
    "--target-sdk-version",
    String(Math.max(options.api, options.tools.platform_api)),
    ...assets_args,
  ]);
  if (!aapt.ok) return { ok: false, message: `aapt2 rechazó el APK: ${aapt.output}` };

  const zip = run("zip", ["-q", "-r", unaligned, "lib"], { cwd: staging });
  if (!zip.ok) return { ok: false, message: `no se pudieron añadir las librerías nativas: ${zip.output}` };

  const aligned = join(staging, "aligned.apk");
  const align = run(options.tools.zipalign, ["-f", "4", unaligned, aligned]);
  if (!align.ok) return { ok: false, message: `zipalign falló: ${align.output}` };

  const keystore = join(options.work_dir, "debug.keystore");
  if (!existsSync(keystore)) {
    const keytool = find_executable("keytool", options.env) ?? "keytool";
    const generated = run(keytool, [
      "-genkeypair",
      "-keystore",
      keystore,
      "-storepass",
      "android",
      "-alias",
      "androiddebugkey",
      "-keypass",
      "android",
      "-keyalg",
      "RSA",
      "-keysize",
      "2048",
      "-validity",
      "10000",
      "-dname",
      "CN=Android Debug,O=Android,C=US",
    ], { env: options.env });
    if (!generated.ok) return { ok: false, message: `no se pudo generar el keystore de depuración: ${generated.output}` };
  }

  const signed = join(staging, "signed.apk");
  const sign = run(options.tools.apksigner, [
    "sign",
    "--ks",
    keystore,
    "--ks-pass",
    "pass:android",
    "--key-pass",
    "pass:android",
    "--out",
    signed,
    aligned,
  ], { env: options.env });
  if (!sign.ok) return { ok: false, message: `apksigner falló: ${sign.output}` };

  mkdirSync(dirname(options.output_path), { recursive: true });
  cpSync(signed, options.output_path);
  return { ok: true, apk: options.output_path };
}

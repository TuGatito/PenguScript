// E2E: [android] package="apk" empaqueta una NativeActivity real.
// Se salta si faltan NDK, Android SDK o las herramientas de build-tools.

import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compile_file } from "../../src/driver/compile.ts";
import { resolve_android } from "../../src/driver/android.ts";
import { resolve_android_sdk_tools } from "../../src/driver/android_package.ts";

const android = resolve_android({ abi: "arm64-v8a", api: 24 });
const sdk = resolve_android_sdk_tools({ api: 24 });

describe("Android APK", () => {
  test.skipIf(!android.ok || !sdk.ok)("empaqueta un APK firmado con NativeActivity", () => {
    const dir = mkdtempSync(join(tmpdir(), "pengu_apk_"));
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(
      join(dir, "pengu.toml"),
      [
        "[package]",
        'name = "apk-app"',
        'version = "0.1.0"',
        'type = "bin"',
        'kind = "cpp"',
        'entry = "src/main.pengu"',
        "",
        "[android]",
        'package = "apk"',
        'application_id = "org.example.apkapp"',
        'label = "APK App"',
        "",
      ].join("\n"),
    );
    writeFileSync(join(dir, "src", "main.pengu"), "main = ->\n  0\n");
    const result = compile_file(join(dir, "src", "main.pengu"), {
      platform: "android",
      android_abi: "arm64-v8a",
      android_api: 24,
    });
    if (!result.ok) throw new Error(result.diagnostics.map((item) => item.message + " " + item.notes.join(" ")).join("\n"));
    expect(result.binary_path?.endsWith(".apk")).toBe(true);
    expect(result.android_application_id).toBe("org.example.apkapp");
    expect(existsSync(result.binary_path!)).toBe(true);
    expect(readFileSync(result.binary_path!).subarray(0, 2).toString("latin1")).toBe("PK");
  });
});

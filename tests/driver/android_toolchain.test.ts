import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolve_android } from "../../src/driver/android.ts";

function fake_ndk(version = "30.0.16248370", abis: readonly string[] = ["aarch64-linux-android24"]): string {
  const root = mkdtempSync(join(tmpdir(), "pengu_ndk_"));
  writeFileSync(join(root, "source.properties"), `Pkg.Revision = ${version}\n`);
  mkdirSync(join(root, "meta"), { recursive: true });
  writeFileSync(join(root, "meta", "platforms.json"), '{"min":21,"max":37}\n');
  const bin = join(root, "toolchains", "llvm", "prebuilt", "linux-x86_64", "bin");
  mkdirSync(bin, { recursive: true });
  for (const abi of abis) writeFileSync(join(bin, `${abi}-clang++`), "");
  return root;
}

describe("toolchain Android", () => {
  test("resuelve el wrapper del NDK y la versión", () => {
    const root = fake_ndk();
    const result = resolve_android({
      ndk: root,
      abi: "arm64-v8a",
      api: 24,
      host_platform: "linux",
      host_arch: "x86_64",
      env: {},
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.version).toBe("30.0.16248370");
    expect(result.value.compiler.endsWith("aarch64-linux-android24-clang++")).toBe(true);
    expect(result.value.ndk_root).toBe(root);
  });

  test("usa ANDROID_HOME/ndk/<versión> cuando no hay variable directa", () => {
    const sdk = mkdtempSync(join(tmpdir(), "pengu_sdk_"));
    mkdirSync(join(sdk, "ndk"), { recursive: true });
    const installed = join(sdk, "ndk", "30.0.16248370");
    mkdirSync(installed, { recursive: true });
    writeFileSync(join(installed, "source.properties"), "Pkg.Revision = 30.0.16248370\n");
    mkdirSync(join(installed, "meta"), { recursive: true });
    writeFileSync(join(installed, "meta", "platforms.json"), '{"min":21,"max":37}\n');
    const bin = join(installed, "toolchains", "llvm", "prebuilt", "linux-x86_64", "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "aarch64-linux-android24-clang++"), "");
    const result = resolve_android({
      abi: "arm64-v8a",
      api: 24,
      host_platform: "linux",
      host_arch: "x86_64",
      env: { ANDROID_HOME: sdk },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.ndk_root).toBe(installed);
  });

  test("rechaza API fuera del rango del NDK", () => {
    const root = fake_ndk();
    const result = resolve_android({
      ndk: root,
      abi: "arm64-v8a",
      api: 40,
      host_platform: "linux",
      host_arch: "x86_64",
      env: {},
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain("40");
    expect(result.message).toContain("21..37");
  });

  test("rechaza un NDK anterior a r29", () => {
    const root = fake_ndk("28.2.13676358");
    const result = resolve_android({
      ndk: root,
      abi: "arm64-v8a",
      api: 24,
      host_platform: "linux",
      host_arch: "x86_64",
      env: {},
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain("demasiado antiguo");
  });

  test("falla de forma accionable si no encuentra el wrapper", () => {
    const root = fake_ndk("30.0.16248370", []);
    const result = resolve_android({
      ndk: root,
      abi: "arm64-v8a",
      api: 24,
      host_platform: "linux",
      host_arch: "x86_64",
      env: {},
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain("aarch64-linux-android24-clang++");
  });
});

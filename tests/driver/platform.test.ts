import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_ANDROID_ABI,
  DEFAULT_ANDROID_API,
  DEFAULT_PLATFORM,
  parse_android_abi,
  parse_android_abis,
  parse_android_api,
  parse_platform,
  parse_target_arch,
  parse_target_os,
} from "../../src/driver/platform.ts";
import { find_executable } from "../../src/driver/platform.ts";

describe("plataforma del backend C++", () => {
  test("host es el valor por defecto", () => {
    expect(DEFAULT_PLATFORM).toBe("host");
    expect(parse_platform(undefined)).toEqual({ ok: true, value: "host" });
    expect(parse_platform("")).toEqual({ ok: true, value: "host" });
  });

  test("acepta las plataformas conocidas sin distinguir mayúsculas", () => {
    expect(parse_platform("android")).toEqual({ ok: true, value: "android" });
    expect(parse_platform("Emscripten")).toEqual({ ok: true, value: "emscripten" });
    expect(parse_platform("HOST")).toEqual({ ok: true, value: "host" });
  });

  test("rechaza una plataforma desconocida", () => {
    const result = parse_platform("wasm");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain("wasm");
    expect(result.message).toContain("android");
    expect(result.message).toContain("emscripten");
  });

  test("ABI y API de Android", () => {
    expect(DEFAULT_ANDROID_ABI).toBe("arm64-v8a");
    expect(DEFAULT_ANDROID_API).toBe(24);
    expect(parse_android_abi(undefined)).toEqual({ ok: true, value: "arm64-v8a" });
    expect(parse_android_abi("ARM64-V8A")).toEqual({ ok: true, value: "arm64-v8a" });
    expect(parse_android_abi("armv7a").ok).toBe(false);
    expect(parse_android_abis(undefined)).toEqual({ ok: true, value: ["arm64-v8a"] });
    expect(parse_android_abis("all")).toEqual({
      ok: true,
      value: ["arm64-v8a", "armeabi-v7a", "x86_64", "x86"],
    });
    expect(parse_android_abis("ARM64-V8A, armeabi-v7a,arm64-v8a")).toEqual({
      ok: true,
      value: ["arm64-v8a", "armeabi-v7a"],
    });
    expect(parse_android_abis("armv7a").ok).toBe(false);
    expect(parse_android_abis(",").ok).toBe(false);
    expect(parse_android_api(undefined)).toEqual({ ok: true, value: 24 });
    expect(parse_android_api("21")).toEqual({ ok: true, value: 21 });
    expect(parse_android_api("20").ok).toBe(false);
    expect(parse_android_api("veinticuatro").ok).toBe(false);
  });

  test("SO y arquitectura de destino", () => {
    expect(parse_target_os(undefined)).toEqual({ ok: true, value: undefined });
    expect(parse_target_os("Windows")).toEqual({ ok: true, value: "windows" });
    expect(parse_target_os("freebsd")).toEqual({ ok: true, value: "freebsd" });
    expect(parse_target_os("plan9").ok).toBe(false);
    expect(parse_target_arch(undefined)).toEqual({ ok: true, value: undefined });
    expect(parse_target_arch("amd64")).toEqual({ ok: true, value: "x86_64" });
    expect(parse_target_arch("arm64")).toEqual({ ok: true, value: "aarch64" });
    expect(parse_target_arch("wasm")).toEqual({ ok: true, value: "wasm32" });
    expect(parse_target_arch("mips").ok).toBe(false);
  });

  test("find_executable encuentra un archivo del PATH", () => {
    const dir = mkdtempSync(join(tmpdir(), "pengu_path_"));
    const binary = join(dir, process.platform === "win32" ? "tool.exe" : "tool");
    writeFileSync(binary, "");
    expect(find_executable("tool", { PATH: dir })).toBe(binary);
  });
});

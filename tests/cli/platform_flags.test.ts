import { describe, expect, test } from "bun:test";
import { parse_args } from "../../src/cli/args.ts";
import { read_platform_options } from "../../src/cli/platform_options.ts";

function options(argv: readonly string[], target: "cpp" | "js" = "cpp", command: "build" | "run" = "build") {
  return read_platform_options(parse_args([command, "main.pengu", ...argv]), target, command);
}

describe("opciones de plataforma del CLI", () => {
  test("sin flags usa host y los valores por defecto", () => {
    const result = options([]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.platform).toBe("host");
    expect(result.value.android_abi).toBe("arm64-v8a");
    expect(result.value.android_api).toBe(24);
    expect(result.value.threads).toBe(false);
  });

  test("acepta Android con ABI y API", () => {
    const result = options(["--platform", "android", "--android-abi", "armeabi-v7a", "--android-api", "21"]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.platform).toBe("android");
    expect(result.value.android_abi).toBe("armeabi-v7a");
    expect(result.value.android_abis).toEqual(["armeabi-v7a"]);
    expect(result.value.android_api).toBe(21);
  });

  test("varias ABIs solo se admiten en build", () => {
    const build = options(["--platform", "android", "--android-abi", "all"]);
    expect(build.ok).toBe(true);
    if (!build.ok) return;
    expect(build.value.android_abis).toHaveLength(4);
    expect(build.value.android_abi).toBe("arm64-v8a");
    const run = options(["--platform", "android", "--android-abi", "all"], "cpp", "run");
    expect(run.ok).toBe(false);
    if (!run.ok) expect(run.message).toContain("pengu build");
    const list = options(["--platform", "android", "--android-abi", "x86_64,x86"], "cpp", "build");
    expect(list.ok).toBe(true);
    if (list.ok) expect(list.value.android_abis).toEqual(["x86_64", "x86"]);
  });

  test("acepta Emscripten con --threads", () => {
    const result = options(["--platform", "emscripten", "--threads"]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.threads).toBe(true);
  });

  test("rechaza platform con target js", () => {
    const result = options(["--platform", "android"], "js");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain("--target js");
  });

  test("rechaza flags que no corresponden a la plataforma", () => {
    const android = options(["--android-abi", "x86_64"]);
    expect(android.ok).toBe(false);
    if (!android.ok) expect(android.message).toContain("--platform android");
    const emscripten = options(["--platform", "android", "--threads"]);
    expect(emscripten.ok).toBe(false);
    if (!emscripten.ok) expect(emscripten.message).toContain("--platform emscripten");
    const node = options(["--platform", "emscripten", "--node", "node"]);
    expect(node.ok).toBe(false);
    if (!node.ok) expect(node.message).toContain("pengu run");
  });

  test("--device solo se admite en run con Android", () => {
    const build = options(["--platform", "android", "--device", "serial"], "cpp", "build");
    expect(build.ok).toBe(false);
    if (!build.ok) expect(build.message).toContain("pengu run");
    const run = options(["--platform", "android", "--device", "serial"], "cpp", "run");
    expect(run.ok).toBe(true);
    if (!run.ok) return;
    expect(run.value.device).toBe("serial");
  });
});

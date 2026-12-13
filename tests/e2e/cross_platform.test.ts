// E2E de plataformas: Emscripten produce JS+WASM y Android produce ELF.
//
// No descarga toolchains: si faltan, el test se salta con un motivo visible.
// La ejecución en un dispositivo real solo ocurre con PENGU_ANDROID_RUN=1.

import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { compile_file } from "../../src/driver/compile.ts";
import { resolve_android } from "../../src/driver/android.ts";
import { resolve_emscripten } from "../../src/driver/emscripten.ts";
import { find_executable } from "../../src/driver/platform.ts";
import { run_build } from "../../src/cli/build_command.ts";
import { parse_args } from "../../src/cli/args.ts";

const emscripten = resolve_emscripten();
const android = resolve_android({ abi: "arm64-v8a", api: 24 });
const node = find_executable("node");

const source = `invoke "std/io"
invoke "std/os"

main = ->
  io::println("platform=#{os::platform()} arch=#{os::arch()}")
  0
`;

function temp_source(): string {
  const dir = mkdtempSync(join(tmpdir(), "pengu_cross_"));
  const file = join(dir, "main.pengu");
  writeFileSync(file, source);
  return file;
}

function native_project(native_toml: string): string {
  const dir = mkdtempSync(join(tmpdir(), "pengu_cross_native_"));
  mkdirSync(join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "native"), { recursive: true });
  writeFileSync(join(dir, "native", "root.c"), "#error el [native] raíz no debe compilarse en cross\n");
  writeFileSync(join(dir, "native", "target.c"), "int pengu_target_marker(void) { return 1; }\n");
  writeFileSync(join(dir, "native", "arch.c"), "int pengu_arch_marker(void) { return 2; }\n");
  writeFileSync(
    join(dir, "pengu.toml"),
    [
      "[package]",
      'name = "cross-native"',
      'version = "0.1.0"',
      'type = "bin"',
      'kind = "cpp"',
      'entry = "src/main.pengu"',
      "",
      "[native]",
      'c_sources = ["native/root.c"]',
      "",
      native_toml,
      "",
    ].join("\n"),
  );
  writeFileSync(join(dir, "src", "main.pengu"), "main = ->\n  0\n");
  return join(dir, "src", "main.pengu");
}

const previous_cache = process.env.PENGU_CACHE_DIR;
afterAll(() => {
  if (previous_cache === undefined) delete process.env.PENGU_CACHE_DIR;
  else process.env.PENGU_CACHE_DIR = previous_cache;
});

describe("plataformas cruzadas", () => {
  test.skipIf(!emscripten.ok || node === undefined)("Emscripten genera JS+WASM y se ejecuta con Node", () => {
    if (!emscripten.ok) return;
    const result = compile_file(temp_source(), { platform: "emscripten" });
    if (!result.ok) throw new Error(result.diagnostics.map((item) => item.code + ": " + item.message).join("\n"));
    expect(result.platform).toBe("emscripten");
    expect(result.binary_path?.endsWith(".cjs")).toBe(true);
    expect(result.wasm_path?.endsWith(".wasm")).toBe(true);
    expect(result.artifacts?.length).toBe(2);
    const run = spawnSync(node!, [result.binary_path!], { encoding: "utf8" });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("platform=emscripten arch=wasm32");
  });

  test.skipIf(!emscripten.ok)("Emscripten genera HTML, JS y WASM con --out .html", () => {
    if (!emscripten.ok) return;
    const out = join(mkdtempSync(join(tmpdir(), "pengu_cross_html_")), "app.html");
    const result = compile_file(temp_source(), { platform: "emscripten", out });
    if (!result.ok) throw new Error(result.diagnostics.map((item) => item.code + ": " + item.message).join("\n"));
    expect(result.binary_path?.endsWith("app.html")).toBe(true);
    expect(result.js_path?.endsWith("app.js")).toBe(true);
    expect(result.wasm_path?.endsWith("app.wasm")).toBe(true);
    expect(result.artifacts?.length).toBe(3);
    expect(readFileSync(result.binary_path!, "utf8")).toContain("app.js");
  });

  test.skipIf(!emscripten.ok)("el CLI copia HTML, JS y WASM al --out", () => {
    if (!emscripten.ok) return;
    const dir = mkdtempSync(join(tmpdir(), "pengu_cross_html_cli_"));
    const out = join(dir, "app.html");
    const built = run_build(
      parse_args(["build", temp_source(), "--platform", "emscripten", "--out", out]),
    );
    expect(built.exit_code).toBe(0);
    expect(existsSync(out)).toBe(true);
    expect(existsSync(join(dir, "app.js"))).toBe(true);
    expect(existsSync(join(dir, "app.wasm"))).toBe(true);
    expect(readFileSync(out, "utf8")).toContain("app.js");
  });

  test.skipIf(!android.ok)("Android compila un ELF para arm64-v8a", () => {
    if (!android.ok) return;
    const result = compile_file(temp_source(), {
      platform: "android",
      android_abi: "arm64-v8a",
      android_api: 24,
    });
    if (!result.ok) throw new Error(result.diagnostics.map((item) => item.code + ": " + item.message).join("\n"));
    expect(result.platform).toBe("android");
    expect(result.binary_path?.endsWith("program")).toBe(true);
    const header = readFileSync(result.binary_path!).subarray(0, 4).toString("latin1");
    expect(header).toBe("\u007fELF");
  });

  test.skipIf(!android.ok)("Android arma v7a compila un ELF de 32 bits", () => {
    if (!android.ok) return;
    const result = compile_file(temp_source(), {
      platform: "android",
      android_abi: "armeabi-v7a",
      android_api: 24,
    });
    if (!result.ok) throw new Error(result.diagnostics.map((item) => item.code + ": " + item.message).join("\n"));
    const header = readFileSync(result.binary_path!).subarray(0, 5);
    expect(header[4]).toBe(1);
  });

  test("--target js rechaza una plataforma cruzada", () => {
    const result = compile_file(temp_source(), { target: "js", platform: "android" });
    expect(result.ok).toBe(false);
    expect(result.diagnostics[0]?.code).toBe("E0813");
  });

  test.skipIf(!android.ok)("Android ignora [native] raíz y compila [native.android]", () => {
    if (!android.ok) return;
    const file = native_project(
      '[native.android]\nc_sources = ["native/target.c"]\n\n[native.android.arm64-v8a]\nc_sources = ["native/arch.c"]\n',
    );
    const result = compile_file(file, {
      platform: "android",
      android_abi: "arm64-v8a",
      android_api: 24,
    });
    if (!result.ok) throw new Error(result.diagnostics.map((item) => item.code + ": " + item.message).join("\n"));
    expect(result.binary_path?.endsWith("program")).toBe(true);
    expect(result.native_plan?.objects.length).toBe(2);
    expect(readFileSync(result.binary_path!).subarray(0, 4).toString("latin1")).toBe("\u007fELF");
  });

  test.skipIf(!android.ok)("Android compila varias ABIs en un directorio --out", () => {
    if (!android.ok) return;
    const dir = mkdtempSync(join(tmpdir(), "pengu_cross_multi_"));
    const built = run_build(
      parse_args([
        "build",
        temp_source(),
        "--platform",
        "android",
        "--android-abi",
        "arm64-v8a,armeabi-v7a",
        "--android-api",
        "24",
        "--out",
        dir,
      ]),
    );
    expect(built.exit_code).toBe(0);
    const arm64 = join(dir, "main-arm64-v8a");
    const armv7 = join(dir, "main-armeabi-v7a");
    expect(readFileSync(arm64).subarray(0, 4).toString("latin1")).toBe("\u007fELF");
    const armv7_header = readFileSync(armv7).subarray(0, 5);
    expect(armv7_header[4]).toBe(1);
  });

  test.skipIf(!emscripten.ok || node === undefined)("Emscripten compila [native.emscripten] y ejecuta con Node", () => {
    if (!emscripten.ok) return;
    const file = native_project('[native.emscripten]\nc_sources = ["native/target.c"]\n');
    const result = compile_file(file, { platform: "emscripten" });
    if (!result.ok) throw new Error(result.diagnostics.map((item) => item.code + ": " + item.message).join("\n"));
    const run = spawnSync(node!, [result.binary_path!], { encoding: "utf8" });
    expect(run.status).toBe(0);
  });

  test.skipIf(!emscripten.ok)("Emscripten rechaza shared_libs y pide .a", () => {
    if (!emscripten.ok) return;
    const file = native_project('[native.emscripten]\nshared_libs = ["lib/libx.so"]\n');
    const root = dirname(dirname(file));
    mkdirSync(join(root, "lib"), { recursive: true });
    writeFileSync(join(root, "lib", "libx.so"), "");
    const result = compile_file(file, { platform: "emscripten" });
    expect(result.ok).toBe(false);
    expect(result.diagnostics[0]?.code).toBe("E0810");
    expect(result.diagnostics[0]?.notes.join(" ")).toContain(".a");
  });
});

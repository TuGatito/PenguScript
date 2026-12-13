// Arca: recursos embebidos con la API de handle.
//
// Las pruebas compilan y ejecutan programas reales. No se limitan a comprobar
// que el checker acepte `std/arca`: los datos tienen que llegar al binario,
// conservar NUL y Unicode, y respetar la caché.

import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { compile_file, emit_cpp_file } from "../../src/driver/compile.ts";
import { find_cxx } from "../../src/driver/toolchain.ts";
import { find_executable } from "../../src/driver/platform.ts";
import { resolve_emscripten } from "../../src/driver/emscripten.ts";
import { resolve_android, resolve_adb, select_device, run_android } from "../../src/driver/android.ts";
import { parse_args } from "../../src/cli/args.ts";
import { run_build } from "../../src/cli/build_command.ts";

const projects: string[] = [];

afterAll(() => {
  // Los directorios viven en /tmp; el sistema los limpia. No se borran aquí
  // para conservar artefactos si una prueba falla.
});

function project(name: string, manifest: string, files: Readonly<Record<string, string | Uint8Array>>): string {
  const root = mkdtempSync(join(tmpdir(), `pengu_arca_${name}_`));
  projects.push(root);
  writeFileSync(join(root, "pengu.toml"), manifest);
  for (const [path, content] of Object.entries(files)) {
    const absolute = join(root, path);
    mkdirSync(join(absolute, ".."), { recursive: true });
    writeFileSync(absolute, content);
  }
  return root;
}

function manifest(extra = ""): string {
  return [
    "[package]",
    'name = "arca-demo"',
    'version = "0.1.0"',
    'type = "bin"',
    'kind = "cpp"',
    'entry = "src/main.pengu"',
    "",
    extra,
  ].join("\n");
}

function compile_error(result: ReturnType<typeof compile_file>): string {
  return result.diagnostics.map((item) => `${item.code}: ${item.message}`).join("\n") + "\n" + result.output;
}

function run(binary: string): string {
  const result = spawnSync(binary, [], { encoding: "utf8" });
  expect(result.status).toBe(0);
  return result.stdout;
}

describe("arca embebido", () => {
  test("expone texto, binario, vacío, NUL y Unicode en orden", () => {
    const root = project("basic", manifest('[arca]\ndir = "resources"\n'), {
      "src/main.pengu": `invoke "std/io"
invoke "std/arca"

main = -> void
  io::println("count=#{arca::count()}")
  for asset in arca::assets()
    io::println("#{asset.name().value_or("?")}:#{asset.size().value_or(0)}")
  const hello = arca::find("hello.txt").value()
  io::println("text=#{hello.text().value_or("?")}")
  const nul = arca::find("nul.bin").value()
  io::println("nul=#{#nul.view().value()}")
  const empty = arca::find("empty.txt").value()
  io::println("empty=#{empty.size().value()}")
  const unicode = arca::find("sub/á.txt").value()
  io::println("unicode=#{unicode.text().value_or("?")}")
  io::println("forged=#{arca::Asset(999).valid()}")
  0
`,
      "resources/hello.txt": "hello arca",
      "resources/nul.bin": new Uint8Array([0, 1, 0, 2, 0]),
      "resources/empty.txt": "",
      "resources/sub/á.txt": "café ☕",
    });
    const result = compile_file(join(root, "src/main.pengu"));
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(compile_error(result));
    const output = run(result.binary_path!);
    expect(output).toBe(
      [
        "count=4",
        "empty.txt:0",
        "hello.txt:10",
        "nul.bin:5",
        "sub/á.txt:9",
        "text=hello arca",
        "nul=5",
        "empty=0",
        "unicode=café ☕",
        "forged=false",
        "",
      ].join("\n"),
    );
  });

  test("text distingue UTF-8 inválido; view y bytes conservan los bytes", () => {
    const root = project("binary", manifest('[arca]\ndir = "resources"\n'), {
      "src/main.pengu": `invoke "std/io"
invoke "std/arca"

main = -> void
  const bad = arca::find("bad.bin").value()
  io::println("text=#{bad.text().is_none()} view=#{#bad.view().value()} bytes=#{#bad.bytes().value()}")
  0
`,
      "resources/bad.bin": new Uint8Array([0xff, 0xfe]),
    });
    const result = compile_file(join(root, "src/main.pengu"));
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(compile_error(result));
    expect(run(result.binary_path!)).toBe("text=true view=2 bytes=2\n");
  });

  test("cambiar un recurso invalida la caché", () => {
    const root = project("cache", manifest('[arca]\ndir = "resources"\n'), {
      "src/main.pengu": `invoke "std/io"
invoke "std/arca"

main = -> void
  const data = arca::find("data.txt").value()
  io::println(data.text().value_or("?"))
  0
`,
      "resources/data.txt": "one",
    });
    const source = join(root, "src/main.pengu");
    const first = compile_file(source);
    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error(compile_error(first));
    expect(first.reused).not.toBe(true);
    expect(run(first.binary_path!)).toBe("one\n");

    const second = compile_file(source);
    expect(second.ok).toBe(true);
    if (!second.ok) throw new Error(compile_error(second));
    expect(second.reused).toBe(true);
    expect(run(second.binary_path!)).toBe("one\n");

    writeFileSync(join(root, "resources/data.txt"), "two");
    const third = compile_file(source);
    expect(third.ok).toBe(true);
    if (!third.ok) throw new Error(compile_error(third));
    expect(third.reused).not.toBe(true);
    expect(run(third.binary_path!)).toBe("two\n");
  });

  test("auto comprime LZ4 y deja intactos los binarios sin ganancia", () => {
    const text = "lorem ipsum dolor sit amet ".repeat(120);
    const random = new Uint8Array(64);
    for (let index = 0; index < random.length; index += 1) random[index] = (index * 73 + 19) % 256;
    const root = project("lz4", manifest('[arca]\ndir = "resources"\ncompress = "auto"\n'), {
      "src/main.pengu": `invoke "std/io"
invoke "std/arca"

main = -> void
  const big = arca::find("big.txt").value()
  io::println("text=#{big.text().value_or("?").starts_with("lorem ipsum")}")
  io::println("size=#{big.size().value()} view=#{#big.view().value()} view2=#{#big.view().value()}")
  const bin = arca::find("random.bin").value()
  io::println("bin=#{#bin.bytes().value()}")
  0
`,
      "resources/big.txt": text,
      "resources/random.bin": random,
    });
    const source = join(root, "src/main.pengu");
    const result = compile_file(source);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(compile_error(result));
    expect(result.arca_assets?.compressed).toBe(1);
    expect(result.arca_assets?.original_size).toBeGreaterThan(result.arca_assets?.stored_size ?? 0);
    const output = run(result.binary_path!);
    expect(output).toBe(`text=true\nsize=${text.length} view=${text.length} view2=${text.length}\nbin=64\n`);
    expect(readFileSync(join(result.cache_dir!, "arca", "000000.bin")).length).toBeLessThan(text.length);
    expect(readFileSync(join(result.cache_dir!, "arca", "000001.bin")).length).toBe(64);

    const cached = compile_file(source);
    expect(cached.ok).toBe(true);
    if (!cached.ok) throw new Error(compile_error(cached));
    expect(cached.reused).toBe(true);

    writeFileSync(join(root, "pengu.toml"), manifest('[arca]\ndir = "resources"\ncompress = "none"\n'));
    const raw = compile_file(source);
    expect(raw.ok).toBe(true);
    if (!raw.ok) throw new Error(compile_error(raw));
    expect(raw.reused).not.toBe(true);
    expect(run(raw.binary_path!)).toBe(`text=true\nsize=${text.length} view=${text.length} view2=${text.length}\nbin=64\n`);
  });

  test("max usa DEFLATE y genera el decoder completo", () => {
    const text = "deflate deflate deflate deflate ".repeat(80);
    const root = project("deflate", manifest('[arca]\ndir = "resources"\ncompress = "max"\n'), {
      "src/main.pengu": `invoke "std/io"
invoke "std/arca"

main = -> void
  const big = arca::find("big.txt").value()
  io::println("text=#{big.text().value_or("?").starts_with("deflate")}")
  io::println("size=#{big.size().value()} view=#{#big.view().value()} bytes=#{#big.bytes().value()}")
  const bad = arca::find("bad.bin").value()
  io::println("bad=#{bad.text().is_none()} view=#{#bad.view().value()}")
  0
`,
      "resources/big.txt": text,
      "resources/bad.bin": new Uint8Array([0xff, 0xfe]),
    });
    const result = compile_file(join(root, "src/main.pengu"));
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(compile_error(result));
    expect(result.arca_assets?.compressed).toBe(1);
    expect(readFileSync(result.arca_assets!.codec_path, "utf8")).toContain("class BitReader");
    expect(readFileSync(join(result.cache_dir!, "arca", "000001.bin")).length).toBeLessThan(text.length);
    expect(run(result.binary_path!)).toBe(
      `text=true\nsize=${text.length} view=${text.length} bytes=${text.length}\nbad=true view=2\n`,
    );
  });

  test("max decodifica bloques fijos, dinámicos y binarios", () => {
    const small = "abc".repeat(20);
    const mixed = new Uint8Array(4096);
    for (let index = 0; index < mixed.length; index += 1) mixed[index] = index % 251;
    let sum = 0;
    for (const value of mixed) sum = (sum + value) % 1000000007;
    const root = project("deflate-mixed", manifest('[arca]\ndir = "resources"\ncompress = "max"\n'), {
      "src/main.pengu": `invoke "std/io"
invoke "std/arca"

main = -> void
  const short = arca::find("small.txt").value()
  io::println("small=#{short.text().value_or("?")}")
  const binary = arca::find("mixed.bin").value()
  mut total = 0
  for value in binary.bytes().value()
    total = (total + value) % 1000000007
  io::println("mixed=#{total} len=#{#binary.bytes().value()}")
  0
`,
      "resources/small.txt": small,
      "resources/mixed.bin": mixed,
    });
    const result = compile_file(join(root, "src/main.pengu"));
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(compile_error(result));
    expect(result.arca_assets?.compressed).toBe(2);
    expect(run(result.binary_path!)).toBe(`small=${small}\nmixed=${sum} len=4096\n`);
  });

  test("--emit-cpp copia el catálogo y el C++ compila a mano", () => {
    const compiler = find_cxx();
    if (compiler === undefined) return;
    const root = project("emit", manifest('[arca]\ndir = "resources"\n'), {
      "src/main.pengu": `invoke "std/io"
invoke "std/arca"

main = -> void
  io::println(arca::find("hello.txt").value().text().value_or("?"))
  0
`,
      "resources/hello.txt": "hello",
    });
    const built = run_build(parse_args(["build", join(root, "src/main.pengu"), "--emit-cpp"]));
    expect(built.exit_code).toBe(0);
    const generated = join(root, "src");
    expect(readFileSync(join(generated, "arca_assets.cpp"), "utf8")).toContain("ARCA_ENTRIES");
    expect(readFileSync(join(generated, "arca_assets.s"), "utf8")).toContain('.incbin "arca/000000.bin"');
    expect(readFileSync(join(generated, "arca/000000.bin"), "utf8")).toBe("hello");

    const binary = join(generated, "manual");
    const manual = spawnSync(
      compiler,
      ["-std=c++20", "main.cpp", "arca_assets.cpp", "arca_codec.cpp", "arca_assets.s", "-o", binary],
      { cwd: generated, encoding: "utf8" },
    );
    expect(manual.status).toBe(0);
    expect(run(binary)).toBe("hello\n");
  });

  test("el assembly cambia de formato para Emscripten y Android", () => {
    const root = project("formats", manifest('[arca]\ndir = "resources"\n'), {
      "src/main.pengu": `invoke "std/arca"

main = -> void
  arca::count()
  0
`,
      "resources/hello.txt": "hello",
    });
    const source = join(root, "src/main.pengu");
    const wasm = emit_cpp_file(source, { out: join(root, "wasm"), platform: "emscripten" });
    expect(wasm.ok).toBe(true);
    if (!wasm.ok) throw new Error(compile_error(wasm));
    expect(readFileSync(join(root, "wasm/arca_assets.s"), "utf8")).toContain('.section .rodata,"",@');

    const android = emit_cpp_file(source, { out: join(root, "android"), platform: "android" });
    expect(android.ok).toBe(true);
    if (!android.ok) throw new Error(compile_error(android));
    expect(readFileSync(join(root, "android/arca_assets.s"), "utf8")).toContain(".section .rodata");
  });

  test("std/arca sin [arca] es E0814", () => {
    const root = project("missing", manifest(), {
      "src/main.pengu": `invoke "std/arca"

main = -> void
  arca::count()
  0
`,
    });
    const result = compile_file(join(root, "src/main.pengu"));
    expect(result.ok).toBe(false);
    expect(result.diagnostics.map((item) => item.code)).toContain("E0814");
  });

  test("--target js con Arca es E0817", () => {
    const root = project("js", manifest('[arca]\ndir = "resources"\n'), {
      "src/main.pengu": `invoke "std/arca"

main = -> void
  arca::count()
  0
`,
      "resources/hello.txt": "hello",
    });
    const result = compile_file(join(root, "src/main.pengu"), { target: "js" });
    expect(result.ok).toBe(false);
    expect(result.diagnostics.map((item) => item.code)).toContain("E0817");
  });
});

describe("arca en plataformas cruzadas", () => {
  const emscripten = resolve_emscripten();
  const node = find_executable("node");
  test.skipIf(!emscripten.ok || node === undefined)("Emscripten ejecuta recursos DEFLATE con Node", () => {
    const text = "hello arca ".repeat(40);
    const root = project("wasm", manifest('[arca]\ndir = "resources"\ncompress = "max"\n'), {
      "src/main.pengu": `invoke "std/io"
invoke "std/arca"

main = -> void
  const asset = arca::find("hello.txt").value()
  io::println("ok=#{asset.text().value_or("?").starts_with("hello arca")} len=#{asset.size().value()}")
  0
`,
      "resources/hello.txt": text,
    });
    const built = compile_file(join(root, "src/main.pengu"), {
      platform: "emscripten",
      out: join(root, "app.cjs"),
    });
    if (!built.ok) throw new Error(compile_error(built));
    const run = spawnSync(node!, [built.binary_path!], { encoding: "utf8" });
    expect(run.status).toBe(0);
    expect(run.stdout).toBe(`ok=true len=${text.length}\n`);
  });

  const android = resolve_android({ abi: "arm64-v8a", api: 24 });
  test.skipIf(!android.ok)("Android compila recursos para las tres ABIs", () => {
    const root = project("android", manifest('[arca]\ndir = "resources"\ncompress = "auto"\n'), {
      "src/main.pengu": `invoke "std/arca"

main = -> void
  arca::count()
  0
`,
      "resources/hello.txt": "hello arca ".repeat(40),
    });
    for (const abi of ["arm64-v8a", "armeabi-v7a", "x86_64"] as const) {
      const built = compile_file(join(root, "src/main.pengu"), {
        platform: "android",
        android_abi: abi,
        android_api: 24,
      });
      if (!built.ok) throw new Error(`${abi}\n${compile_error(built)}`);
      expect(built.binary_path).toBeDefined();
      expect(readFileSync(built.binary_path!).subarray(0, 4).toString("binary")).toBe("\x7fELF");
    }
  });

  const adb = resolve_adb(undefined);
  const device = adb.ok ? select_device(adb.value, undefined) : adb;
  const can_run = process.env.PENGU_ANDROID_RUN === "1" && adb.ok && device.ok;
  test.skipIf(!can_run)("Android ejecuta los recursos en un dispositivo", () => {
    if (!adb.ok || !device.ok) throw new Error("adb o dispositivo no disponibles");
    const root = project("android-run", manifest('[arca]\ndir = "resources"\ncompress = "auto"\n'), {
      "src/main.pengu": `invoke "std/arca"
invoke "std/os"

main = -> void
  if arca::find("hello.txt").value().text().value_or("?") != "${"hello arca ".repeat(40)}"
    os::exit(1)
  0
`,
      "resources/hello.txt": "hello arca ".repeat(40),
    });
    const built = compile_file(join(root, "src/main.pengu"), {
      platform: "android",
      android_abi: "arm64-v8a",
      android_api: 24,
    });
    if (!built.ok) throw new Error(compile_error(built));
    const executed = run_android({
      adb: adb.value,
      device: device.value,
      args: [],
      binary_path: built.binary_path!,
    });
    expect(executed.exit_code).toBe(0);
  });
});

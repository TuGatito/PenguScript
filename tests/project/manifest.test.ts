// Manifiesto tipado: defaults retrocompatibles, targets, nativos y dependencias.
// Los errores usan E0310 y conservan la línea del valor culpable.

import { describe, expect, test } from "bun:test";
import { CODES } from "../../src/diagnostics/codes.ts";
import type { Manifest } from "../../src/project/manifest.ts";
import { parse_manifest } from "../../src/project/manifest.ts";

function ok(text: string): Manifest {
  const result = parse_manifest("pengu.toml", text);
  if (!result.ok) {
    throw new Error(result.diagnostics.map((item) => item.code + ": " + item.message).join("\n"));
  }
  return result.manifest;
}

function codes(text: string): readonly string[] {
  const result = parse_manifest("pengu.toml", text);
  return result.ok ? [] : result.diagnostics.map((item) => item.code);
}

function messages(text: string): readonly string[] {
  const result = parse_manifest("pengu.toml", text);
  return result.ok ? [] : result.diagnostics.map((item) => item.message);
}

const MINIMAL = `
[package]
name = "demo"
version = "0.1.0"
entry = "src/main.pengu"
`;

describe("manifiesto", () => {
  test("un manifiesto mínimo sigue siendo bin/pengu", () => {
    const manifest = ok(MINIMAL);
    expect(manifest.package.type).toBe("bin");
    expect(manifest.package.kind).toBe("pengu");
    expect(manifest.targets.size).toBe(0);
    expect(manifest.native.include_dirs).toEqual([]);
    expect(manifest.dependencies.size).toBe(0);
    expect(manifest.dev_dependencies.size).toBe(0);
  });

  test("acepta una librería cpp con nativos por SO y arquitectura", () => {
    const manifest = ok(`
[package]
name = "mi-cpp-lib"
version = "1.2.3"
type = "lib"
kind = "cpp"
entry = "src/lib.pengu"

[native]
include_dirs = ["native/include"]
lib_dirs = ["native/lib"]
c_sources = ["native/src/demo.c"]
static_libs = ["native/lib/libdemo.a"]
shared_libs = ["native/lib/libdemo.so"]
links = ["m"]

[native.linux]
lib_dirs = ["native/lib/linux"]

[native.linux.x86_64]
static_libs = ["native/lib/linux-x86_64/libdemo.a"]

[native.windows.x86_64]
shared_libs = ["native/lib/win-x64/demo.dll"]
`);
    expect(manifest.package.type).toBe("lib");
    expect(manifest.package.kind).toBe("cpp");
    expect(manifest.native.include_dirs).toEqual(["native/include"]);
    expect(manifest.native.c_sources).toEqual(["native/src/demo.c"]);
    const linux = manifest.native.platforms.get("linux");
    expect(linux?.lib_dirs).toEqual(["native/lib/linux"]);
    expect(linux?.architectures.get("x86_64")?.static_libs).toEqual([
      "native/lib/linux-x86_64/libdemo.a",
    ]);
    const windows = manifest.native.platforms.get("windows");
    expect(windows?.architectures.get("x86_64")?.shared_libs).toEqual(["native/lib/win-x64/demo.dll"]);
  });

  test("acepta un híbrido con sus dos capas", () => {
    const manifest = ok(`
[package]
name = "mi-hybrid"
version = "0.1.0"
type = "lib"
kind = "hybrid"
entry = "src/core.pengu"

[targets.cpp]
entry = "src/cpp.pengu"

[targets.js]
entry = "src/js.pengu"

[native]
c_sources = ["native/src/demo.c"]
`);
    expect(manifest.targets.get("cpp")?.entry).toBe("src/cpp.pengu");
    expect(manifest.targets.get("js")?.entry).toBe("src/js.pengu");
    expect(manifest.native.c_sources).toEqual(["native/src/demo.c"]);
  });

  test("lee dependencias runtime y de desarrollo", () => {
    const manifest = ok(`
[package]
name = "app"
version = "0.1.0"
entry = "src/main.pengu"

[dependencies.mi-util]
git = "github:usuario/mi-util"
ref = "v1.0.0"
subpath = "packages/util"

[dev-dependencies.mi-test]
git = "https://github.com/usuario/mi-test.git"
`);
    expect(manifest.dependencies.get("mi-util")?.git).toBe("github:usuario/mi-util");
    expect(manifest.dependencies.get("mi-util")?.ref).toBe("v1.0.0");
    expect(manifest.dependencies.get("mi-util")?.version).toBe("");
    expect(manifest.dependencies.get("mi-util")?.subpath).toBe("packages/util");
    expect(manifest.dev_dependencies.get("mi-test")?.ref).toBe("");
    expect(manifest.dev_dependencies.get("mi-test")?.version).toBe("");
    expect(manifest.dev_dependencies.get("mi-test")?.subpath).toBe(".");
  });

  test("acepta un rango semver y lo expone sin normalizar", () => {
    const manifest = ok(`
[package]
name = "app"
version = "0.1.0"
entry = "src/main.pengu"

[dependencies.mi-util]
git = "github:usuario/mi-util"
version = "^1.2.0"
`);
    expect(manifest.dependencies.get("mi-util")?.version).toBe("^1.2.0");
    expect(manifest.dependencies.get("mi-util")?.ref).toBe("");
  });

  test("acepta [registry] y dependencias por versión sin git", () => {
    const manifest = ok(`
[package]
name = "app"
version = "0.1.0"
entry = "src/main.pengu"

[registry]
url = "file:///tmp/registro"

[dependencies.mi-util]
version = "^1.0.0"
`);
    expect(manifest.registry?.url).toBe("file:///tmp/registro");
    expect(manifest.dependencies.get("mi-util")?.git).toBe("");
    expect(manifest.dependencies.get("mi-util")?.version).toBe("^1.0.0");
  });

  test("una dependencia sin git ni version se rechaza", () => {
    const text = `
[package]
name = "app"
version = "0.1.0"
entry = "src/main.pengu"

[dependencies.mi-util]
subpath = "."
`;
    expect(codes(text)).toContain(CODES.manifest_invalid);
    expect(messages(text).join("\n")).toContain("necesita «git» o «version»");
  });

  test("ref sin git se rechaza porque el registro resuelve por rango", () => {
    const text = `
[package]
name = "app"
version = "0.1.0"
entry = "src/main.pengu"

[dependencies.mi-util]
ref = "v1.0.0"
`;
    expect(codes(text)).toContain(CODES.manifest_invalid);
    expect(messages(text).join("\n")).toContain("exige «git»");
  });

  test("ref y version son exclusivas", () => {
    const text = `
[package]
name = "app"
version = "0.1.0"
entry = "src/main.pengu"

[dependencies.mi-util]
git = "github:usuario/mi-util"
ref = "v1.0.0"
version = "^1.0.0"
`;
    expect(codes(text)).toContain(CODES.manifest_invalid);
    expect(messages(text).join("\n")).toContain("exclusivas");
  });

  test("rechaza un rango semver no soportado", () => {
    const text = `
[package]
name = "app"
version = "0.1.0"
entry = "src/main.pengu"

[dependencies.mi-util]
git = "github:usuario/mi-util"
version = ">=1.2.0 <2.0.0"
`;
    expect(codes(text)).toContain(CODES.manifest_invalid);
    expect(messages(text).join("\n")).toContain("rango de versión no válido");
  });

  test("el manifiesto del repositorio sigue siendo válido", () => {
    const text = `
# Manifiesto del repositorio.
[package]
name = "penguscript"
version = "0.1.0"
entry = "examples/010_hello/main.pengu"
`;
    const manifest = ok(text);
    expect(manifest.package.name).toBe("penguscript");
    expect(manifest.package.kind).toBe("pengu");
  });

  test("reporta TOML roto con E0309", () => {
    expect(codes("[package\nname = \"demo\"\n")).toContain(CODES.manifest_syntax);
  });

  test("rechaza claves y tablas desconocidas con E0310", () => {
    expect(codes("[package]\nname = \"demo\"\nversion = \"0.1.0\"\nentry = \"src/main.pengu\"\n\n[otra]\nx = 1\n")).toContain(
      CODES.manifest_invalid,
    );
    expect(codes("[package]\nname = \"demo\"\nversion = \"0.1.0\"\nentry = \"src/main.pengu\"\nautor = \"yo\"\n")).toContain(
      CODES.manifest_invalid,
    );
  });

  test("exige la tabla package y sus claves", () => {
    expect(codes("[otra]\nx = 1\n")).toContain(CODES.manifest_invalid);
    expect(codes("[package]\nname = \"demo\"\nversion = \"0.1.0\"\n")).toContain(CODES.manifest_invalid);
  });

  test("valida nombre, versión, tipo y kind", () => {
    const bad_name = "[package]\nname = \"Demo\"\nversion = \"0.1.0\"\nentry = \"src/main.pengu\"\n";
    const bad_version = "[package]\nname = \"demo\"\nversion = \"1\"\nentry = \"src/main.pengu\"\n";
    const bad_type = "[package]\nname = \"demo\"\nversion = \"0.1.0\"\ntype = \"app\"\nentry = \"src/main.pengu\"\n";
    const bad_kind = "[package]\nname = \"demo\"\nversion = \"0.1.0\"\nkind = \"wasm\"\nentry = \"src/main.pengu\"\n";
    for (const text of [bad_name, bad_version, bad_type, bad_kind]) {
      expect(codes(text)).toContain(CODES.manifest_invalid);
    }
  });

  test("rechaza un entry absoluto o que sale del paquete", () => {
    for (const entry of ["/tmp/main.pengu", "../main.pengu", "src/../../main.pengu", "src\\\\main.pengu"]) {
      const text = "[package]\nname = \"demo\"\nversion = \"0.1.0\"\nentry = \"" + entry + "\"\n";
      expect(codes(text)).toContain(CODES.manifest_invalid);
    }
  });

  test("un híbrido exige type lib y las dos capas", () => {
    const missing = `
[package]
name = "demo"
version = "0.1.0"
type = "lib"
kind = "hybrid"
entry = "src/core.pengu"
`;
    expect(messages(missing).join("\n")).toContain("targets.cpp");
    const bin = `
[package]
name = "demo"
version = "0.1.0"
type = "bin"
kind = "hybrid"
entry = "src/main.pengu"
`;
    expect(codes(bin)).toContain(CODES.manifest_invalid);
  });

  test("native solo se admite en cpp/hybrid", () => {
    const text = `
[package]
name = "demo"
version = "0.1.0"
type = "lib"
kind = "js"
entry = "src/lib.pengu"

[native]
include_dirs = ["include"]
`;
    expect(messages(text).join("\n")).toContain("solo se admite");
  });

  test("acepta linkage en [native] y sus capas", () => {
    const manifest = ok(`
[package]
name = "mi-app"
version = "0.1.0"
type = "bin"
kind = "cpp"
entry = "src/main.pengu"

[native]
linkage = "system"

[native.linux]
linkage = "static-runtime"
`);
    expect(manifest.native.linkage).toBe("system");
    expect(manifest.native.platforms.get("linux")?.linkage).toBe("static-runtime");
  });

  test("rechaza linkage desconocido o de tipo incorrecto", () => {
    for (const value of ['"dynamic"', "true"]) {
      const text = `
[package]
name = "mi-app"
version = "0.1.0"
type = "bin"
kind = "cpp"
entry = "src/main.pengu"

[native]
linkage = ${value}
`;
      expect(codes(text)).toContain(CODES.manifest_invalid);
    }
  });

  test("acepta capas nativas de Android y Emscripten con sus arquitecturas", () => {
    const manifest = ok(`
[package]
name = "mi-cpp-lib"
version = "1.2.3"
type = "lib"
kind = "cpp"
entry = "src/lib.pengu"

[native.android]
c_sources = ["native/android.c"]

[native.android.arm64-v8a]
static_libs = ["native/android-arm64/libdemo.a"]

[native.emscripten]
static_libs = ["native/wasm/libdemo.a"]

[native.emscripten.wasm32]
links = ["m"]
`);
    const android = manifest.native.platforms.get("android");
    expect(android?.c_sources).toEqual(["native/android.c"]);
    expect(android?.architectures.get("arm64-v8a")?.static_libs).toEqual([
      "native/android-arm64/libdemo.a",
    ]);
    const emscripten = manifest.native.platforms.get("emscripten");
    expect(emscripten?.static_libs).toEqual(["native/wasm/libdemo.a"]);
    expect(emscripten?.architectures.get("wasm32")?.links).toEqual(["m"]);
  });

  test("rechaza sistemas operativos y arquitecturas desconocidos", () => {
    const bad_os = `
[package]
name = "demo"
version = "0.1.0"
type = "lib"
kind = "cpp"
entry = "src/lib.pengu"

[native.plan9]
lib_dirs = ["lib"]
`;
    expect(messages(bad_os).join("\n")).toContain("sistema operativo desconocido");
    const bad_arch = `
[package]
name = "demo"
version = "0.1.0"
type = "lib"
kind = "cpp"
entry = "src/lib.pengu"

[native.linux.riscv]
lib_dirs = ["lib"]
`;
    expect(messages(bad_arch).join("\n")).toContain("arquitectura desconocida");
  });

  test("rechaza dependencias con forma plana, alias inválido o subpath inseguro", () => {
    const flat = `
[package]
name = "demo"
version = "0.1.0"
entry = "src/main.pengu"

[dependencies]
foo = "github:usuario/foo"
`;
    expect(codes(flat)).toContain(CODES.manifest_invalid);
    const bad_alias = `
[package]
name = "demo"
version = "0.1.0"
entry = "src/main.pengu"

[dependencies.Foo]
git = "github:usuario/foo"
`;
    expect(codes(bad_alias)).toContain(CODES.manifest_invalid);
    const bad_subpath = `
[package]
name = "demo"
version = "0.1.0"
entry = "src/main.pengu"

[dependencies.foo]
git = "github:usuario/foo"
subpath = "../fuera"
`;
    expect(codes(bad_subpath)).toContain(CODES.manifest_invalid);
  });

  test("rechaza dependencias duplicadas y de sí mismo", () => {
    const duplicated = `
[package]
name = "demo"
version = "0.1.0"
entry = "src/main.pengu"

[dependencies.foo]
git = "github:usuario/foo"

[dev-dependencies.foo]
git = "github:usuario/foo"
`;
    expect(codes(duplicated)).toContain(CODES.manifest_invalid);
    const self = `
[package]
name = "demo"
version = "0.1.0"
entry = "src/main.pengu"

[dependencies.demo]
git = "github:usuario/demo"
`;
    expect(codes(self)).toContain(CODES.manifest_invalid);
  });

  test("el error de un valor lleva la línea correcta", () => {
    const text = "[package]\nname = \"demo\"\nversion = \"1\"\nentry = \"src/main.pengu\"\n";
    const result = parse_manifest("pengu.toml", text);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const diagnostic = result.diagnostics.find((item) => item.message.includes("versión"));
    expect(diagnostic?.span.start.line).toBe(3);
  });

  test("acepta la metadata de un binding nativo y sus archivos generados", () => {
    const checksum = "sha256:" + "a".repeat(64);
    const manifest = ok(`
[package]
name = "bridge"
version = "0.1.0"
type = "lib"
kind = "cpp"
entry = "src/lib.pengu"

[binding]
upstream = "bridge"
version = "1.2.3"
source = "https://example.com/bridge-1.2.3.tar.gz"
checksum = "${checksum}"
vendored = "vendor/bridge"

[binding.generated]
"bindings/bridge.d.pengu" = "${checksum}"
`);
    expect(manifest.binding?.upstream).toBe("bridge");
    expect(manifest.binding?.version).toBe("1.2.3");
    expect(manifest.binding?.source).toBe("https://example.com/bridge-1.2.3.tar.gz");
    expect(manifest.binding?.checksum).toBe(checksum);
    expect(manifest.binding?.vendored).toBe("vendor/bridge");
    expect(manifest.binding?.generated).toHaveLength(1);
    expect(manifest.binding?.generated[0]?.path).toBe("bindings/bridge.d.pengu");
    expect(manifest.binding?.generated[0]?.checksum).toBe(checksum);
  });

  test("rechaza metadata de binding incompleta o en un paquete puro", () => {
    const checksum = "sha256:" + "b".repeat(64);
    const incomplete = `
[package]
name = "bridge"
version = "0.1.0"
type = "lib"
kind = "cpp"
entry = "src/lib.pengu"

[binding]
upstream = "bridge"
version = "1.2.3"
source = "https://example.com/bridge-1.2.3.tar.gz"
checksum = "${checksum}"
`;
    expect(messages(incomplete).join("\n")).toContain("generated");

    const pure = `
[package]
name = "bridge"
version = "0.1.0"
entry = "src/main.pengu"

[binding]
upstream = "bridge"
version = "1.2.3"
source = "https://example.com/bridge-1.2.3.tar.gz"
checksum = "${checksum}"

[binding.generated]
"bindings/bridge.d.pengu" = "${checksum}"
`;
    expect(messages(pure).join("\n")).toContain("no se admite");
    expect(codes(pure)).toContain(CODES.manifest_invalid);
  });

  test("rechaza rutas y checksums inválidos en [binding]", () => {
    const checksum = "sha256:" + "c".repeat(64);
    const base = (generated: string, vendored = "") => `
[package]
name = "bridge"
version = "0.1.0"
type = "lib"
kind = "cpp"
entry = "src/lib.pengu"

[binding]
upstream = "bridge"
version = "1.2.3"
source = "https://example.com/bridge-1.2.3.tar.gz"
checksum = "${checksum}"
${vendored === "" ? "" : `vendored = "${vendored}"`}

[binding.generated]
${generated}
`;
    expect(codes(base(`"bindings/bridge.txt" = "${checksum}"`))).toContain(CODES.manifest_invalid);
    expect(codes(base(`"../bridge.d.pengu" = "${checksum}"`))).toContain(CODES.manifest_invalid);
    expect(codes(base(`"bindings/bridge.d.pengu" = "sha256:no"`))).toContain(CODES.manifest_invalid);
    expect(codes(base(`"bindings/bridge.d.pengu" = "${checksum}"`, "../fuera"))).toContain(CODES.manifest_invalid);
  });

  test("acepta metadata multi-upstream con license y checksum por upstream", () => {
    const checksum = "sha256:" + "d".repeat(64);
    const manifest = ok(`
[package]
name = "tinta"
version = "0.2.0"
type = "lib"
kind = "cpp"
entry = "src/lib.pengu"

[binding]

[binding.upstreams.openssl]
upstream = "openssl"
version = "3.6.5"
source = "https://github.com/openssl/openssl/releases/tag/openssl-3.6.5"
checksum = "${checksum}"
license = "Apache-2.0"
vendored = "vendor/openssl"

[binding.upstreams.libuv]
upstream = "libuv"
version = "1.53.0"
source = "https://github.com/libuv/libuv/releases/tag/v1.53.0"
checksum = "${checksum}"
license = "MIT"

[binding.generated]
"bindings/tinta.d.pengu" = "${checksum}"
`);
    expect(manifest.binding?.upstream).toBe("");
    expect(manifest.binding?.checksum).toBe("");
    expect(manifest.binding?.upstreams).toHaveLength(2);
    const openssl = manifest.binding?.upstreams.find((item) => item.id === "openssl");
    expect(openssl?.upstream).toBe("openssl");
    expect(openssl?.version).toBe("3.6.5");
    expect(openssl?.license).toBe("Apache-2.0");
    expect(openssl?.vendored).toBe("vendor/openssl");
    const libuv = manifest.binding?.upstreams.find((item) => item.id === "libuv");
    expect(libuv?.license).toBe("MIT");
    expect(libuv?.vendored).toBe("");
    expect(manifest.binding?.generated[0]?.path).toBe("bindings/tinta.d.pengu");
  });

  test("rechaza mezclar [binding] simple con [binding.upstreams.*]", () => {
    const checksum = "sha256:" + "e".repeat(64);
    const text = `
[package]
name = "tinta"
version = "0.2.0"
type = "lib"
kind = "cpp"
entry = "src/lib.pengu"

[binding]
upstream = "openssl"
version = "3.6.5"
source = "https://example.com/openssl.tar.gz"
checksum = "${checksum}"

[binding.upstreams.libuv]
upstream = "libuv"
version = "1.53.0"
source = "https://example.com/libuv.tar.gz"
checksum = "${checksum}"
license = "MIT"

[binding.generated]
"bindings/tinta.d.pengu" = "${checksum}"
`;
    expect(codes(text)).toContain(CODES.manifest_invalid);
    expect(messages(text).join("\n")).toContain("no se pueden mezclar");
  });

  test("rechaza una licencia no permitida en un upstream", () => {
    const checksum = "sha256:" + "f".repeat(64);
    const text = `
[package]
name = "tinta"
version = "0.2.0"
type = "lib"
kind = "cpp"
entry = "src/lib.pengu"

[binding]

[binding.upstreams.zstd]
upstream = "zstandard"
version = "1.5.6"
source = "https://example.com/zstd.tar.gz"
checksum = "${checksum}"
license = "GPL-2.0"

[binding.generated]
"bindings/tinta.d.pengu" = "${checksum}"
`;
    expect(codes(text)).toContain(CODES.manifest_invalid);
    expect(messages(text).join("\n")).toContain("licencia no permitida");
  });

  test("rechaza checksum, id, upstream y campos vacíos en un upstream", () => {
    const checksum = "sha256:" + "1".repeat(64);
    const base = (id: string, upstream: string, checksum_value: string, extra = `license = "MIT"`) => `
[package]
name = "tinta"
version = "0.2.0"
type = "lib"
kind = "cpp"
entry = "src/lib.pengu"

[binding]

[binding.upstreams.${id}]
upstream = "${upstream}"
version = "1.53.0"
source = "https://example.com/libuv.tar.gz"
checksum = "${checksum_value}"
${extra}

[binding.generated]
"bindings/tinta.d.pengu" = "${checksum}"
`;
    expect(codes(base("libuv", "libuv", "sha256:no"))).toContain(CODES.manifest_invalid);
    expect(codes(base("libuv", "", checksum))).toContain(CODES.manifest_invalid);
    expect(codes(base('""', "libuv", checksum))).toContain(CODES.manifest_invalid);
    expect(codes(base("libuv", "libuv", checksum, ""))).toContain(CODES.manifest_invalid);
    expect(messages(base("libuv", "", checksum)).join("\n")).toContain("no puede estar vacío");
  });

  test("un id de upstream duplicado lo rechaza el parser TOML con E0309", () => {
    const checksum = "sha256:" + "2".repeat(64);
    const text = `
[package]
name = "tinta"
version = "0.2.0"
type = "lib"
kind = "cpp"
entry = "src/lib.pengu"

[binding]

[binding.upstreams.libuv]
upstream = "libuv"
version = "1.53.0"
source = "https://example.com/libuv.tar.gz"
checksum = "${checksum}"
license = "MIT"

[binding.upstreams.libuv]
upstream = "libuv"
version = "1.53.0"
source = "https://example.com/libuv.tar.gz"
checksum = "${checksum}"
license = "MIT"

[binding.generated]
"bindings/tinta.d.pengu" = "${checksum}"
`;
    expect(codes(text)).toContain(CODES.manifest_syntax);
    expect(messages(text).join("\n")).toContain("ya está definida");
  });
});

describe("arca", () => {
  test("sin [arca] no hay recursos embebidos", () => {
    expect(ok(MINIMAL).arca).toBeUndefined();
  });

  test("los valores por defecto son resources y sin exclusiones", () => {
    const manifest = ok(`${MINIMAL}\n[arca]\n`);
    expect(manifest.arca?.dir).toBe("resources");
    expect(manifest.arca?.exclude).toEqual([]);
    expect(manifest.arca?.compress).toBe("none");
  });

  test("acepta dir, exclude y compress", () => {
    const manifest = ok(`${MINIMAL}
[arca]
dir = "assets/ui"
exclude = ["**/*.psd", "**/.DS_Store"]
compress = "max"
`);
    expect(manifest.arca?.dir).toBe("assets/ui");
    expect(manifest.arca?.exclude).toEqual(["**/*.psd", "**/.DS_Store"]);
    expect(manifest.arca?.compress).toBe("max");
  });

  test("una clave desconocida se rechaza", () => {
    expect(codes(`${MINIMAL}\n[arca]\nembed = false\n`)).toContain(CODES.manifest_invalid);
  });

  test("compress solo admite none, auto o max", () => {
    const result = parse_manifest("pengu.toml", `${MINIMAL}\n[arca]\ncompress = "zip"\n`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.map((item) => item.code)).toContain(CODES.arca_invalid);
  });

  test("dir debe ser una ruta relativa segura", () => {
    for (const dir of ["../fuera", "/etc", "C:/assets", ".", "a//b"]) {
      const result = parse_manifest("pengu.toml", `${MINIMAL}\n[arca]\ndir = "${dir}"\n`);
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.diagnostics.map((item) => item.code)).toContain(CODES.arca_invalid);
    }
  });
});

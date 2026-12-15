// Fase G: `--lib`/`--staticlib` y `--cdylib` generan bibliotecas C++ sin main.

import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { compile_file } from "../../src/driver/compile.ts";

describe("bibliotecas C++", () => {
  test("--lib produce un archivo estático con module.o y sin main", () => {
    const dir = mkdtempSync(join(tmpdir(), "pengu_lib_"));
    const source = join(dir, "lib.pengu");
    writeFileSync(
      source,
      `realm demo

sumar = (a: int, b: int) -> int
  a + b
`,
    );
    const result = compile_file(source, { library: "static" });
    if (!result.ok || result.binary_path === undefined) {
      throw new Error(result.diagnostics.map((d) => `${d.code}: ${d.message}`).join("\n") + "\n" + result.output);
    }
    expect(result.binary_path.endsWith(".a")).toBe(true);
    const listing = spawnSync("ar", ["t", result.binary_path], { encoding: "utf8" });
    expect(listing.status).toBe(0);
    expect(listing.stdout).toContain("module.o");
    const symbols = spawnSync("nm", ["-C", result.binary_path], { encoding: "utf8" });
    expect(symbols.stdout).toContain("demo::sumar");
    expect(symbols.stdout).not.toMatch(/\bT main\b/);
  }, 60000);

  test("--cdylib produce una biblioteca compartida cargable", () => {
    const dir = mkdtempSync(join(tmpdir(), "pengu_cdylib_"));
    const source = join(dir, "lib.pengu");
    writeFileSync(
      source,
      `realm demo

multiplicar = (a: int, b: int) -> int
  a * b
`,
    );
    const result = compile_file(source, { library: "shared" });
    if (!result.ok || result.binary_path === undefined) {
      throw new Error(result.diagnostics.map((d) => `${d.code}: ${d.message}`).join("\n") + "\n" + result.output);
    }
    expect(existsSync(result.binary_path)).toBe(true);
    expect(result.binary_path.endsWith(".so")).toBe(true);
    const symbols = spawnSync("nm", ["-D", "-C", result.binary_path], { encoding: "utf8" });
    expect(symbols.status).toBe(0);
    expect(symbols.stdout).toContain("demo::multiplicar");
  }, 60000);

  test("la biblioteca estática expone cabecera y ABI C estable", () => {
    const dir = mkdtempSync(join(tmpdir(), "pengu_cabi_"));
    const source = join(dir, "lib.pengu");
    writeFileSync(source, `realm demo\n\nsumar = (a: int, b: int) -> int\n  a + b\n`);
    const result = compile_file(source, { library: "static" });
    if (!result.ok || result.binary_path === undefined || result.c_header_path === undefined) {
      throw new Error(result.diagnostics.map((d) => `${d.code}: ${d.message}`).join("\n") + "\n" + result.output);
    }
    expect(spawnSync("g++", ["--version"], { encoding: "utf8" }).status).toBe(0);
    const header = join(dir, "lib.h");
    writeFileSync(header, require("node:fs").readFileSync(result.c_header_path, "utf8"));
    const caller = join(dir, "caller.c");
    writeFileSync(caller, '#include "lib.h"\n#include <stdio.h>\nint main(void) { printf("%d\\n", pengu_sumar(2, 3)); return 0; }\n');
    const obj = join(dir, "caller.o");
    const build = spawnSync("cc", ["-c", "-I", dir, "-o", obj, caller], { encoding: "utf8" });
    expect(build.status).toBe(0);
    const exe = join(dir, "caller");
    const link = spawnSync("g++", ["-o", exe, obj, result.binary_path], { encoding: "utf8" });
    expect(link.status).toBe(0);
    const run = spawnSync(exe, [], { encoding: "utf8" });
    expect(run.status).toBe(0);
    expect(run.stdout.trim()).toBe("5");
  }, 60000);
});

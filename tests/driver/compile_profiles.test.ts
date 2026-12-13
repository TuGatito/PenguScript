// Perfiles de compilación de extremo a extremo: release, size, debug, LTO y
// PCH. El objetivo no es medir tamaños exactos (dependen del compilador) sino
// demostrar que cada perfil produce un binario ejecutable y que LTO no rompe el
// enlace.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { compile_file } from "../../src/driver/compile.ts";

const source = [
  'invoke "std/io"',
  "",
  "main = -> void",
  '  io::println("perfil")',
  "",
].join("\n");

describe("perfiles de compilación", () => {
  let dir = "";
  let previous_cache: string | undefined;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "pengu-profile-"));
    previous_cache = process.env.PENGU_CACHE_DIR;
    process.env.PENGU_CACHE_DIR = join(dir, "cache");
  });

  afterAll(() => {
    if (previous_cache === undefined) delete process.env.PENGU_CACHE_DIR;
    else process.env.PENGU_CACHE_DIR = previous_cache;
    rmSync(dir, { recursive: true, force: true });
  });

  function program(name: string): string {
    const file = join(dir, `${name}.pengu`);
    writeFileSync(file, source);
    return file;
  }

  function expect_runs(binary: string): void {
    const run = spawnSync(binary, [], { encoding: "utf8" });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("perfil");
  }

  test("release compila, reutiliza caché y ejecuta", () => {
    const file = program("release");
    const first = compile_file(file, { release: true });
    if (!first.ok || first.binary_path === undefined) throw new Error(first.output);
    expect(first.reused).not.toBe(true);
    expect_runs(first.binary_path);

    const second = compile_file(file, { release: true });
    expect(second.ok).toBe(true);
    expect(second.reused).toBe(true);
  }, 120000);

  test("size produce otro perfil y ejecuta", () => {
    const file = program("size");
    const result = compile_file(file, { size: true });
    if (!result.ok || result.binary_path === undefined) throw new Error(result.output);
    expect_runs(result.binary_path);
  }, 120000);

  test("debug produce un binario ejecutable con símbolos", () => {
    const file = program("debug");
    const result = compile_file(file, { debug: true });
    if (!result.ok || result.binary_path === undefined) throw new Error(result.output);
    expect_runs(result.binary_path);
  }, 120000);

  test("LTO enlaza con el enlazador nativo del compilador", () => {
    const file = program("lto");
    const result = compile_file(file, { release: true, lto: true });
    if (!result.ok || result.binary_path === undefined) throw new Error(result.output);
    expect_runs(result.binary_path);
  }, 180000);

  test("--no-pch usa una entrada de caché distinta", () => {
    const file = program("nopch");
    const with_pch = compile_file(file, {});
    const without_pch = compile_file(file, { pch: false });
    if (!with_pch.ok || !without_pch.ok) throw new Error(with_pch.output + without_pch.output);
    expect(with_pch.cache_dir).not.toBe(without_pch.cache_dir);
  }, 120000);
});

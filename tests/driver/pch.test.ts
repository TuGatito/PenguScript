// PCH del runtime: una compilación válida se reutiliza y un compilador roto
// devuelve un aviso en lugar de romper el build.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { prepare_pch } from "../../src/driver/pch.ts";
import { find_cxx } from "../../src/driver/toolchain.ts";

describe("PCH del runtime", () => {
  let dir = "";
  let previous_cache: string | undefined;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "pengu-pch-"));
    previous_cache = process.env.PENGU_CACHE_DIR;
    process.env.PENGU_CACHE_DIR = dir;
  });

  afterAll(() => {
    if (previous_cache === undefined) delete process.env.PENGU_CACHE_DIR;
    else process.env.PENGU_CACHE_DIR = previous_cache;
    rmSync(dir, { recursive: true, force: true });
  });

  test("un compilador roto produce un aviso, no un error fatal", () => {
    const result = prepare_pch({
      compiler: "/bin/false",
      shell: false,
      platform: "host",
      profile_args: ["-O1"],
      target_args: [],
      compiler_version: "gcc",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.warning).toContain("PCH");
  });

  test("la PCH se compila y se reutiliza", () => {
    const compiler = find_cxx();
    if (compiler === undefined) return;
    const version = spawnSync(compiler, ["--version"], { encoding: "utf8" }).stdout ?? "";
    const request = {
      compiler,
      shell: false,
      platform: "host" as const,
      profile_args: ["-O1", "-pipe", "-DPENGU_PCH_TEST=1"],
      target_args: [],
      compiler_version: version,
    };
    const first = prepare_pch(request);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(existsSync(first.header)).toBe(true);
    expect(first.args.length).toBeGreaterThan(0);

    const second = prepare_pch(request);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.header).toBe(first.header);
  }, 120000);

  test("Clang usa la PCH publicada sin rutas temporales", () => {
    const compiler = find_cxx("clang++");
    if (compiler === undefined) return;
    const version = spawnSync(compiler, ["--version"], { encoding: "utf8" }).stdout ?? "";
    const result = prepare_pch({
      compiler,
      shell: false,
      platform: "host",
      profile_args: ["-O1", "-pipe", "-DPENGU_PCH_CLANG=1"],
      target_args: [],
      compiler_version: version,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const binary = join(dir, "pch-clang-probe");
    const check = spawnSync(
      compiler,
      [
        ...result.args,
        "-std=c++20",
        "-O1",
        "-pipe",
        "-DPENGU_PCH_CLANG=1",
        "-x",
        "c++",
        "-",
        "-o",
        binary,
      ],
      { input: '#include "pengu_rt.hpp"\nint main() { return 0; }\n', encoding: "utf8" },
    );
    expect(check.status).toBe(0);
    if (check.status !== 0) throw new Error(check.stderr ?? "");
  }, 120000);
});

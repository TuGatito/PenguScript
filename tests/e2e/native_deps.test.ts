// F6 E2E: fuentes C, librería estática, compartida y entorno de ejecución.

import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { install_project } from "../../src/packages/install.ts";
import { compile_file } from "../../src/driver/compile.ts";
import { runtime_env } from "../../src/driver/native.ts";
import { find_cc } from "../../src/driver/toolchain.ts";
import { parse_args } from "../../src/cli/args.ts";
import { run_build } from "../../src/cli/build_command.ts";

const previous_cache = process.env.PENGU_CACHE_DIR;
afterAll(() => {
  if (previous_cache === undefined) delete process.env.PENGU_CACHE_DIR;
  else process.env.PENGU_CACHE_DIR = previous_cache;
});

function write(path: string, text: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}

function git(args: readonly string[], cwd: string): void {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
}

function cc(args: readonly string[], cwd: string): void {
  const compiler = find_cc();
  if (compiler === undefined) throw new Error("sin compilador de C");
  const result = spawnSync(compiler, args, { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
}

function setup(
  c_source = '#include "demo.h"\nint demo_triple(int value) { return 3 * value; }\n',
  app_source = 'invoke "std/io"\ninvoke "demo"\nmain = ->\n  io::println("#{demo::triple(2)} #{demo::estatica(3)} #{demo::compartida(3)}")\n',
): { file: string; runtime: string } {
  const base = mkdtempSync(join(tmpdir(), "pengu_native_e2e_"));
  const repo = join(base, "demo");
  mkdirSync(join(repo, "src", "native"), { recursive: true });
  mkdirSync(join(repo, "native", "include"), { recursive: true });
  mkdirSync(join(repo, "native", "src"), { recursive: true });
  write(
    join(repo, "native", "include", "demo.h"),
    "int demo_triple(int value);\nint demo_static(int value);\nint demo_shared(int value);\n",
  );
  write(
    join(repo, "native", "src", "demo.c"),
    c_source,
  );
  write(
    join(repo, "native", "src", "static.c"),
    '#include "demo.h"\nint demo_static(int value) { return value + 4; }\n',
  );
  write(
    join(repo, "native", "src", "shared.c"),
    '#include "demo.h"\nint demo_shared(int value) { return value + 5; }\n',
  );
  cc(["-c", "-fPIC", "-I", join(repo, "native", "include"), "-o", join(repo, "native", "static.o"), join(repo, "native", "src", "static.c")], repo);
  cc(["-c", "-fPIC", "-I", join(repo, "native", "include"), "-o", join(repo, "native", "shared.o"), join(repo, "native", "src", "shared.c")], repo);
  const ar = spawnSync("ar", ["rcs", join(repo, "native", "libdemo.a"), join(repo, "native", "static.o")], { cwd: repo, encoding: "utf8" });
  if (ar.status !== 0) throw new Error(ar.stderr);
  cc(["-shared", "-fPIC", "-o", join(repo, "native", "libdemo.so"), join(repo, "native", "shared.o")], repo);

  write(
    join(repo, "pengu.toml"),
    [
      "[package]",
      'name = "demo"',
      'version = "0.1.0"',
      'type = "lib"',
      'kind = "cpp"',
      'entry = "src/lib.pengu"',
      "",
      "[native]",
      'include_dirs = ["native/include"]',
      'lib_dirs = ["native"]',
      'static_libs = ["native/libdemo.a"]',
      'shared_libs = ["native/libdemo.so"]',
      'c_sources = ["native/src/demo.c"]',
      "",
    ].join("\n"),
  );
  write(
    join(repo, "src", "native", "demo.d.pengu"),
    'realm demo_native\n\nextern "C"\n  demo_triple = (value: int) -> int\n  demo_static = (value: int) -> int\n  demo_shared = (value: int) -> int\n',
  );
  write(
    join(repo, "src", "lib.pengu"),
    'realm demo\ninvoke "./native/demo.d"\n\ntriple = (value: int) -> int\n  unsafe\n    demo_native::demo_triple(value)\n\nestatica = (value: int) -> int\n  unsafe\n    demo_native::demo_static(value)\n\ncompartida = (value: int) -> int\n  unsafe\n    demo_native::demo_shared(value)\n',
  );
  git(["init", "-q"], repo);
  git(["add", "."], repo);
  git(["-c", "user.name=Pengu", "-c", "user.email=pengu@example.com", "commit", "-qm", "init"], repo);
  git(["tag", "v1.0.0"], repo);

  const root = join(base, "app");
  mkdirSync(join(root, "src"), { recursive: true });
  write(
    join(root, "pengu.toml"),
    '[package]\nname = "app"\nversion = "0.1.0"\ntype = "bin"\nkind = "pengu"\nentry = "src/main.pengu"\n\n[dependencies.demo]\ngit = "' +
      pathToFileURL(repo).href +
      '"\nref = "v1.0.0"\n',
  );
  write(
    join(root, "src", "main.pengu"),
    app_source,
  );
  process.env.PENGU_CACHE_DIR = join(base, "cache");
  const installed = install_project(root, { frozen: false, force: false, cache: join(base, "cache") });
  expect(installed.ok).toBe(true);
  return { file: join(root, "src", "main.pengu"), runtime: join(repo, "native") };
}

describe("dependencias nativas E2E", () => {
  test("compila c_sources, .a y .so y ejecuta", () => {
    if (find_cc() === undefined) return;
    const { file } = setup();
    const result = compile_file(file);
    if (!result.ok || result.binary_path === undefined) {
      throw new Error(result.diagnostics.map((item) => item.code + ": " + item.message).join("\n"));
    }
    expect(result.native_plan?.link_args.some((arg) => arg.startsWith("-Wl,-rpath,"))).toBe(true);
    const run = spawnSync(result.binary_path, [], {
      encoding: "utf8",
      env: result.native_plan === undefined ? process.env : runtime_env(result.native_plan, { ...process.env, LD_LIBRARY_PATH: "" }),
    });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("6 7 8");
  }, 60000);

  test("build avisa de las dinámicas que necesita el binario", () => {
    if (find_cc() === undefined) return;
    const { file } = setup();
    const result = run_build(parse_args(["build", file]));
    expect(result.exit_code).toBe(0);
    expect(result.output).toContain("dinámicas:");
    if (process.platform === "linux") {
      expect(result.output).toContain("dependencias:");
      expect(result.output).toContain("libdemo.so");
    }
  }, 60000);

  test("una fuente C inválida falla con E0810", () => {
    if (find_cc() === undefined) return;
    const { file } = setup('#include "demo.h"\nint demo_triple( { return 3; }\n');
    const result = compile_file(file);
    expect(result.ok).toBe(false);
    expect(result.diagnostics.map((item) => item.code)).toContain("E0810");
  }, 60000);

  test("un símbolo ausente falla con E0811", () => {
    if (find_cc() === undefined) return;
    const { file } = setup('#include "demo.h"\nint missing_symbol(void);\nint demo_triple(int value) { return missing_symbol() + value; }\n');
    const result = compile_file(file);
    expect(result.ok).toBe(false);
    expect(result.diagnostics.map((item) => item.code)).toContain("E0811");
  }, 60000);

  test("una ruta nativa inexistente falla con E0318", () => {
    if (find_cc() === undefined) return;
    const { file } = setup();
    const root = join(file, "..", "..");
    write(
      join(root, "pengu.toml"),
      '[package]\nname = "app"\nversion = "0.1.0"\ntype = "bin"\nkind = "cpp"\nentry = "src/main.pengu"\n\n[native]\ninclude_dirs = ["no-existe"]\n',
    );
    const result = compile_file(file);
    expect(result.ok).toBe(false);
    expect(result.diagnostics.map((item) => item.code)).toContain("E0318");
  }, 60000);
});

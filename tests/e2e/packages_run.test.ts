// F5 E2E: una app con dependencia local compila y ejecuta en ambos backends.

import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { run_check } from "../../src/cli/check_command.ts";
import { compile_file } from "../../src/driver/compile.ts";
import { install_project } from "../../src/packages/install.ts";

const previous_cache = process.env.PENGU_CACHE_DIR;
afterAll(() => {
  if (previous_cache === undefined) delete process.env.PENGU_CACHE_DIR;
  else process.env.PENGU_CACHE_DIR = previous_cache;
});

function git(args: readonly string[], cwd: string): void {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
}

function setup(): string {
  const base = mkdtempSync(join(tmpdir(), "pengu_pkg_run_"));
  const dep = join(base, "mi-lib");
  mkdirSync(join(dep, "src"), { recursive: true });
  writeFileSync(
    join(dep, "pengu.toml"),
    '[package]\nname = "mi-lib"\nversion = "0.1.0"\ntype = "lib"\nkind = "pengu"\nentry = "src/lib.pengu"\n',
  );
  writeFileSync(join(dep, "src", "lib.pengu"), "realm mi_lib\nsumar = (a: int, b: int) -> int\n  a + b\n");
  git(["init", "-q"], dep);
  git(["add", "."], dep);
  git(["-c", "user.name=Pengu", "-c", "user.email=pengu@example.com", "commit", "-qm", "init"], dep);
  git(["tag", "v1.0.0"], dep);

  const root = join(base, "app");
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(
    join(root, "pengu.toml"),
    '[package]\nname = "app"\nversion = "0.1.0"\ntype = "bin"\nkind = "pengu"\nentry = "src/main.pengu"\n\n[dependencies.mi-lib]\ngit = "' +
      pathToFileURL(dep).href +
      '"\nref = "v1.0.0"\n',
  );
  writeFileSync(
    join(root, "src", "main.pengu"),
    'invoke "std/io"\ninvoke "mi-lib"\nmain = ->\n  io::println("#{mi_lib::sumar(2, 3)}")\n',
  );
  const cache = join(base, "cache");
  process.env.PENGU_CACHE_DIR = cache;
  const installed = install_project(root, { frozen: false, force: false, cache });
  expect(installed.ok).toBe(true);
  return join(root, "src", "main.pengu");
}

describe("app con paquete E2E", () => {
  test("check acepta el paquete en cpp y js", () => {
    const file = setup();
    expect(run_check([file], { target: "cpp" }).exit_code).toBe(0);
    expect(run_check([file], { target: "js" }).exit_code).toBe(0);
  }, 60000);

  test("compila y ejecuta en cpp", () => {
    const file = setup();
    const result = compile_file(file, { target: "cpp" });
    if (!result.ok || result.binary_path === undefined) {
      throw new Error(result.diagnostics.map((item) => item.code + ": " + item.message).join("\n"));
    }
    const run = spawnSync(result.binary_path, [], { encoding: "utf8" });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("5");
  }, 60000);

  test("compila y ejecuta en js", () => {
    const file = setup();
    const result = compile_file(file, { target: "js" });
    if (!result.ok || result.js_entry_path === undefined) {
      throw new Error(result.diagnostics.map((item) => item.code + ": " + item.message).join("\n"));
    }
    const run = spawnSync(process.execPath, [result.js_entry_path], { encoding: "utf8" });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("5");
  }, 60000);
});

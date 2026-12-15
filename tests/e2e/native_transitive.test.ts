// F6 E2E: app → A → B; A aporta .a y B aporta c_sources.

import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { install_project } from "../../src/packages/install.ts";
import { compile_file } from "../../src/driver/compile.ts";
import { find_cc } from "../../src/driver/toolchain.ts";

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

function run_cc(args: readonly string[], cwd: string): void {
  const cc = find_cc();
  if (cc === undefined) throw new Error("sin compilador de C");
  const result = spawnSync(cc, args, { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
}

function commit(repo: string): void {
  git(["init", "-q"], repo);
  git(["add", "."], repo);
  git(["-c", "user.name=Pengu", "-c", "user.email=pengu@example.com", "commit", "-qm", "init"], repo);
  git(["tag", "v1.0.0"], repo);
}

describe("dependencias nativas transitivas", () => {
  test("el enlace incluye el .a de A y el objeto de B", () => {
    if (find_cc() === undefined) return;
    const base = mkdtempSync(join(tmpdir(), "pengu_native_transitive_"));

    const b = join(base, "b");
    write(join(b, "native", "b.c"), "int b_value(int value) { return value + 1; }\n");
    write(
      join(b, "pengu.toml"),
      '[package]\nname = "b"\nversion = "0.1.0"\ntype = "lib"\nkind = "cpp"\nentry = "src/lib.pengu"\n\n[native]\nc_sources = ["native/b.c"]\n',
    );
    write(join(b, "src", "lib.pengu"), "realm b\nvalor = (value: int) -> int\n  value + 1\n");
    commit(b);

    const a = join(base, "a");
    write(join(a, "native", "a.c"), "int b_value(int value);\nint a_value(int value) { return b_value(value) + 1; }\n");
    run_cc(["-c", "-fPIC", "-o", join(a, "native", "a.o"), join(a, "native", "a.c")], a);
    const ar = spawnSync("ar", ["rcs", join(a, "native", "liba.a"), join(a, "native", "a.o")], {
      cwd: a,
      encoding: "utf8",
    });
    if (ar.status !== 0) throw new Error(ar.stderr);
    write(
      join(a, "pengu.toml"),
      '[package]\nname = "a"\nversion = "0.1.0"\ntype = "lib"\nkind = "cpp"\nentry = "src/lib.pengu"\n\n[dependencies.b]\ngit = "' +
        pathToFileURL(b).href +
        '"\nref = "v1.0.0"\n\n[native]\nstatic_libs = ["native/liba.a"]\n',
    );
    write(join(a, "src", "native", "a.d.pengu"), 'realm a_native\n\nextern "C"\n  a_value = (value: int) -> int\n');
    write(
      join(a, "src", "lib.pengu"),
      'realm a\ninvoke "./native/a.d"\n\nvalor = (value: int) -> int\n  unsafe\n    a_native::a_value(value)\n',
    );
    commit(a);

    const app = join(base, "app");
    mkdirSync(join(app, "src"), { recursive: true });
    write(
      join(app, "pengu.toml"),
      '[package]\nname = "app"\nversion = "0.1.0"\ntype = "bin"\nkind = "pengu"\nentry = "src/main.pengu"\n\n[dependencies.a]\ngit = "' +
        pathToFileURL(a).href +
        '"\nref = "v1.0.0"\n',
    );
    write(
      join(app, "src", "main.pengu"),
      'invoke "std/io"\ninvoke "a"\nmain = ->\n  io::println("#{a::valor(1)}")\n',
    );
    process.env.PENGU_CACHE_DIR = join(base, "cache");
    const installed = install_project(app, { frozen: false, force: false, cache: join(base, "cache") });
    expect(installed.ok).toBe(true);

    const result = compile_file(join(app, "src", "main.pengu"));
    if (!result.ok || result.binary_path === undefined) {
      throw new Error(result.diagnostics.map((item) => item.code + ": " + item.message).join("\n"));
    }
    const run = spawnSync(result.binary_path, [], { encoding: "utf8" });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("3");
  }, 60000);
});

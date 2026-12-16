// F7: capas de un paquete y target; nunca se mezclan cpp y js.

import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { make_sink } from "../../src/diagnostics/sink.ts";
import { CODES } from "../../src/diagnostics/codes.ts";
import { analyze_graph } from "../../src/driver/analyze.ts";
import type { Target } from "../../src/driver/target.ts";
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

function write(path: string, text: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}

function repo(base: string, name: string, manifest: string, files: Readonly<Record<string, string>>): string {
  const root = join(base, name);
  write(join(root, "pengu.toml"), manifest);
  for (const [file, text] of Object.entries(files)) write(join(root, file), text);
  git(["init", "-q"], root);
  git(["add", "."], root);
  git(["-c", "user.name=Pengu", "-c", "user.email=pengu@example.com", "commit", "-qm", "init"], root);
  git(["tag", "v1.0.0"], root);
  return root;
}

function project(base: string, main: string): string {
  const root = join(base, "app");
  write(join(root, "src", "main.pengu"), main);
  write(
    join(root, "pengu.toml"),
    '[package]\nname = "app"\nversion = "0.1.0"\ntype = "bin"\nkind = "pengu"\nentry = "src/main.pengu"\n\n[dependencies.mi-lib]\ngit = "' +
      pathToFileURL(join(base, "mi-lib")).href +
      '"\nref = "v1.0.0"\n',
  );
  process.env.PENGU_CACHE_DIR = join(base, "cache");
  const installed = install_project(root, { frozen: false, force: false, cache: join(base, "cache") });
  expect(installed.ok).toBe(true);
  return root;
}

function run(root: string, target: Target): { codes: readonly string[]; files: readonly string[] } {
  const sink = make_sink({ max: 100 });
  const analysis = analyze_graph(join(root, "src", "main.pengu"), sink, { target });
  return {
    codes: sink.diagnostics.map((item) => item.code),
    files: analysis.graph.order.map((module) => module.file),
  };
}

const HYBRID = [
  "[package]",
  'name = "mi-lib"',
  'version = "0.1.0"',
  'type = "lib"',
  'kind = "hybrid"',
  'entry = "src/core.pengu"',
  "",
  "[targets.cpp]",
  'entry = "src/cpp.pengu"',
  "",
  "[targets.js]",
  'entry = "src/js.pengu"',
].join("\n");

function hybrid(base: string): string {
  return repo(base, "mi-lib", HYBRID, {
    "src/core.pengu": "realm mi_lib\nvalor = (x: int) -> int\n  x + 1\n",
    "src/cpp.pengu": "realm mi_lib_cpp\nvalor = (x: int) -> int\n  x + 2\n",
    "src/js.pengu": "realm mi_lib_js\nvalor = (x: int) -> int\n  x + 3\n",
  });
}

describe("capas por target", () => {
  test("el paquete sin capa resuelve al núcleo en cpp y js", () => {
    for (const target of ["cpp", "js"] as const) {
      const base = mkdtempSync(join(tmpdir(), "pengu_layers_"));
      hybrid(base);
      const root = project(base, 'invoke "mi-lib"\nmain = -> int\n  mi_lib::valor(1)\n');
      const result = run(root, target);
      expect(result.codes).not.toContain(CODES.package_layer);
      expect(result.files.some((file) => file.endsWith("/src/core.pengu"))).toBe(true);
      expect(result.files.some((file) => file.endsWith("/src/cpp.pengu"))).toBe(false);
      expect(result.files.some((file) => file.endsWith("/src/js.pengu"))).toBe(false);
    }
  });

  test("pkg/cpp solo compila con cpp y pkg/js solo con js", () => {
    const base = mkdtempSync(join(tmpdir(), "pengu_layers_"));
    hybrid(base);
    const cpp = project(base, 'invoke "mi-lib/cpp"\nmain = -> int\n  mi_lib_cpp::valor(1)\n');
    const cpp_result = run(cpp, "cpp");
    expect(cpp_result.codes).not.toContain(CODES.package_layer);
    expect(cpp_result.files.some((file) => file.endsWith("/src/cpp.pengu"))).toBe(true);

    write(join(cpp, "src", "main.pengu"), 'invoke "mi-lib/js"\nmain = -> int\n  mi_lib_js::valor(1)\n');
    const js_result = run(cpp, "js");
    expect(js_result.codes).not.toContain(CODES.package_layer);
    expect(js_result.files.some((file) => file.endsWith("/src/js.pengu"))).toBe(true);

    write(join(cpp, "src", "main.pengu"), 'invoke "mi-lib/cpp"\nmain = -> int\n  mi_lib_cpp::valor(1)\n');
    expect(run(cpp, "js").codes).toContain(CODES.package_layer);

    write(join(cpp, "src", "main.pengu"), 'invoke "mi-lib/js"\nmain = -> int\n  mi_lib_js::valor(1)\n');
    expect(run(cpp, "cpp").codes).toContain(CODES.package_layer);
  });

  test("un paquete cpp no se puede consumir desde js", () => {
    const base = mkdtempSync(join(tmpdir(), "pengu_layers_"));
    repo(base, "mi-lib", '[package]\nname = "mi-lib"\nversion = "0.1.0"\ntype = "lib"\nkind = "cpp"\nentry = "src/lib.pengu"\n', {
      "src/lib.pengu": "realm mi_lib\nvalor = (x: int) -> int\n  x\n",
    });
    const root = project(base, 'invoke "mi-lib"\nmain = -> int\n  mi_lib::valor(1)\n');
    expect(run(root, "js").codes).toContain(CODES.package_layer);
  });

  test("un paquete js no se puede consumir desde cpp", () => {
    const base = mkdtempSync(join(tmpdir(), "pengu_layers_"));
    repo(base, "mi-lib", '[package]\nname = "mi-lib"\nversion = "0.1.0"\ntype = "lib"\nkind = "js"\nentry = "src/lib.pengu"\n\n[targets.js]\nentry = "src/lib.pengu"\n', {
      "src/lib.pengu": "realm mi_lib\nvalor = (x: int) -> int\n  x\n",
    });
    const root = project(base, 'invoke "mi-lib"\nmain = -> int\n  mi_lib::valor(1)\n');
    expect(run(root, "cpp").codes).toContain(CODES.package_layer);
  });
});

describe("linkage en dependencias", () => {
  test("[native] linkage solo se admite en el proyecto raíz", () => {
    const base = mkdtempSync(join(tmpdir(), "pengu_layers_"));
    repo(
      base,
      "mi-lib",
      '[package]\nname = "mi-lib"\nversion = "0.1.0"\ntype = "lib"\nkind = "cpp"\nentry = "src/lib.pengu"\n\n[native]\nlinkage = "static-runtime"\n',
      { "src/lib.pengu": "realm mi_lib\nvalor = (x: int) -> int\n  x\n" },
    );
    const root = project(base, 'invoke "mi-lib"\nmain = -> int\n  mi_lib::valor(1)\n');
    expect(run(root, "cpp").codes).toContain(CODES.manifest_invalid);
  });
});

describe("arca en dependencias", () => {
  test("[arca] solo se admite en el proyecto raíz", () => {
    const base = mkdtempSync(join(tmpdir(), "pengu_layers_"));
    repo(
      base,
      "mi-lib",
      '[package]\nname = "mi-lib"\nversion = "0.1.0"\ntype = "lib"\nkind = "pengu"\nentry = "src/lib.pengu"\n\n[arca]\ndir = "resources"\n',
      {
        "src/lib.pengu": "realm mi_lib\nvalor = (x: int) -> int\n  x\n",
        "resources/logo.txt": "x",
      },
    );
    const root = project(base, 'invoke "mi-lib"\nmain = -> int\n  mi_lib::valor(1)\n');
    expect(run(root, "cpp").codes).toContain(CODES.arca_invalid);
  });
});

// F5: los paquetes instalados se resuelven como módulos normales.

import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { make_sink } from "../../src/diagnostics/sink.ts";
import { CODES } from "../../src/diagnostics/codes.ts";
import type { Diagnostic } from "../../src/diagnostics/diagnostic.ts";
import { analyze_graph } from "../../src/driver/analyze.ts";
import type { Target } from "../../src/driver/target.ts";
import { install_project } from "../../src/packages/install.ts";
import { checkout_path } from "../../src/packages/cache.ts";
import { parse_lock } from "../../src/packages/lock.ts";

const previous_cache = process.env.PENGU_CACHE_DIR;
afterAll(() => {
  if (previous_cache === undefined) delete process.env.PENGU_CACHE_DIR;
  else process.env.PENGU_CACHE_DIR = previous_cache;
});

function git(args: readonly string[], cwd: string): void {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
}

function repo(
  base: string,
  name: string,
  manifest: string,
  files: Readonly<Record<string, string>>,
  subpath = ".",
): string {
  const path = join(base, name);
  const package_root = subpath === "." ? path : join(path, subpath);
  mkdirSync(package_root, { recursive: true });
  writeFileSync(join(package_root, "pengu.toml"), manifest);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(join(package_root, file, ".."), { recursive: true });
    writeFileSync(join(package_root, file), text);
  }
  git(["init", "-q"], path);
  git(["add", "."], path);
  git(["-c", "user.name=Pengu", "-c", "user.email=pengu@example.com", "commit", "-qm", "init"], path);
  git(["tag", "v1.0.0"], path);
  return path;
}

function project(base: string, dependency: string | undefined, main: string, install = true, subpath?: string): string {
  const root = join(base, "app");
  mkdirSync(join(root, "src"), { recursive: true });
  const manifest = [
    "[package]",
    'name = "app"',
    'version = "0.1.0"',
    'type = "bin"',
    'kind = "pengu"',
    'entry = "src/main.pengu"',
    "",
    ...(dependency === undefined
      ? []
      : ["[dependencies.mi-lib]", 'git = "' + dependency + '"', 'ref = "v1.0.0"', ...(subpath === undefined ? [] : ['subpath = "' + subpath + '"'])]),
    "",
  ].join("\n");
  writeFileSync(join(root, "pengu.toml"), manifest);
  writeFileSync(join(root, "src", "main.pengu"), main);
  process.env.PENGU_CACHE_DIR = join(base, "cache");
  if (dependency !== undefined && install) {
    const installed = install_project(root, { frozen: false, force: false, cache: join(base, "cache") });
    expect(installed.ok).toBe(true);
  }
  return root;
}

function diagnostics(
  root: string,
  target: Target = "cpp",
): { codes: readonly string[]; graph: ReturnType<typeof analyze_graph>["graph"]; diagnostics: readonly Diagnostic[] } {
  const sink = make_sink({ max: 100 });
  const analysis = analyze_graph(join(root, "src", "main.pengu"), sink, { target });
  return {
    codes: sink.diagnostics.map((diagnostic) => diagnostic.code),
    graph: analysis.graph,
    diagnostics: sink.diagnostics,
  };
}

const LIB_MANIFEST = [
  "[package]",
  'name = "mi-lib"',
  'version = "0.1.0"',
  'type = "lib"',
  'kind = "pengu"',
  'entry = "src/lib.pengu"',
].join("\n");

describe("paquetes instalados en el loader", () => {
  test("invoke por alias usa el entry del paquete", () => {
    const base = mkdtempSync(join(tmpdir(), "pengu_pkg_"));
    const dep = repo(base, "mi-lib", LIB_MANIFEST, {
      "src/lib.pengu": "realm mi_lib\nsumar = (a: int, b: int) -> int\n  a + b\n",
    });
    const root = project(base, pathToFileURL(dep).href, 'invoke "mi-lib"\nmain = -> int\n  mi_lib::sumar(1, 2)\n');
    const result = diagnostics(root);
    expect(result.codes).not.toContain(CODES.module_not_found);
    expect(result.codes).not.toContain(CODES.unknown_identifier);
    expect(result.graph.order.some((module) => module.package?.name === "mi-lib")).toBe(true);
  });

  test("std/ no resuelve dependencias externas y sugiere el alias sin prefijo", () => {
    const base = mkdtempSync(join(tmpdir(), "pengu_pkg_"));
    const dep = repo(base, "mi-lib", LIB_MANIFEST, {
      "src/lib.pengu": "realm mi_lib\nsumar = (a: int, b: int) -> int\n  a + b\n",
    });
    const root = project(base, pathToFileURL(dep).href, 'invoke "std/mi-lib"\nmain = -> int\n  1\n');
    const result = diagnostics(root);
    expect(result.codes).toContain(CODES.module_not_found);
    const missing = result.diagnostics.find((item) => item.code === CODES.module_not_found);
    expect(missing?.notes?.join("\n")).toContain("usa «mi-lib»");
  });

  test("invoke con ruta interna llega al mismo paquete", () => {
    const base = mkdtempSync(join(tmpdir(), "pengu_pkg_"));
    const dep = repo(base, "mi-lib", LIB_MANIFEST, {
      "src/lib.pengu": "realm mi_lib\nsumar = (a: int, b: int) -> int\n  a + b\n",
    });
    const root = project(base, pathToFileURL(dep).href, 'invoke "mi-lib/src/lib"\nmain = -> int\n  mi_lib::sumar(1, 2)\n');
    const result = diagnostics(root);
    expect(result.codes).not.toContain(CODES.module_not_found);
    expect(result.graph.order.some((module) => module.package?.name === "mi-lib")).toBe(true);
  });

  test("hybrid permite elegir la capa cpp o js", () => {
    const base = mkdtempSync(join(tmpdir(), "pengu_pkg_"));
    const manifest = [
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
    const dep = repo(base, "mi-lib", manifest, {
      "src/core.pengu": "realm mi_lib\n",
      "src/cpp.pengu": "realm mi_lib_cpp\nsumar = (a: int, b: int) -> int\n  a + b\n",
      "src/js.pengu": "realm mi_lib_js\nsumar = (a: int, b: int) -> int\n  a + b\n",
    });
    const root_cpp = project(base, pathToFileURL(dep).href, 'invoke "mi-lib/cpp"\nmain = -> int\n  mi_lib_cpp::sumar(1, 2)\n');
    const cpp = diagnostics(root_cpp, "cpp");
    expect(cpp.codes).not.toContain(CODES.module_not_found);
    expect(cpp.graph.order.some((module) => module.package?.name === "mi-lib")).toBe(true);

    writeFileSync(join(root_cpp, "src", "main.pengu"), 'invoke "mi-lib/js"\nmain = -> int\n  mi_lib_js::sumar(1, 2)\n');
    const js = diagnostics(root_cpp, "js");
    expect(js.codes).not.toContain(CODES.module_not_found);
    expect(js.graph.order.some((module) => module.package?.name === "mi-lib")).toBe(true);
  });

  test("un paquete hybrid sin capa usa el núcleo portable", () => {
    const base = mkdtempSync(join(tmpdir(), "pengu_pkg_"));
    const manifest = [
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
    const dep = repo(base, "mi-lib", manifest, {
      "src/core.pengu": "realm mi_lib\nsumar = (a: int, b: int) -> int\n  a + b + 10\n",
      "src/cpp.pengu": "realm mi_lib_cpp\nsumar = (a: int, b: int) -> int\n  a + b + 20\n",
      "src/js.pengu": "realm mi_lib_js\nsumar = (a: int, b: int) -> int\n  a + b + 30\n",
    });
    const root = project(base, pathToFileURL(dep).href, 'invoke "mi-lib"\nmain = -> int\n  mi_lib::sumar(1, 2)\n');
    const result = diagnostics(root, "cpp");
    expect(result.codes).not.toContain(CODES.module_not_found);
    expect(result.codes).not.toContain(CODES.unknown_identifier);
    expect(result.graph.order.some((module) => module.file.endsWith("/src/core.pengu"))).toBe(true);
    expect(result.graph.order.some((module) => module.file.endsWith("/src/cpp.pengu"))).toBe(false);
  });

  test("un paquete con subpath se resuelve desde su raíz", () => {
    const base = mkdtempSync(join(tmpdir(), "pengu_pkg_"));
    const dep = repo(
      base,
      "mi-lib",
      LIB_MANIFEST,
      { "src/lib.pengu": "realm mi_lib\nsumar = (a: int, b: int) -> int\n  a + b\n" },
      "packages/core",
    );
    const root = project(
      base,
      pathToFileURL(dep).href,
      'invoke "mi-lib"\nmain = -> int\n  mi_lib::sumar(1, 2)\n',
      true,
      "packages/core",
    );
    const result = diagnostics(root);
    expect(result.codes).not.toContain(CODES.module_not_found);
    expect(result.graph.order.some((module) => module.file.endsWith("/packages/core/src/lib.pengu"))).toBe(true);
  });

  test("un lock con el checkout borrado es E0317 y pide instalar", () => {
    const base = mkdtempSync(join(tmpdir(), "pengu_pkg_"));
    const dep = repo(base, "mi-lib", LIB_MANIFEST, {
      "src/lib.pengu": "realm mi_lib\nsumar = (a: int, b: int) -> int\n  a + b\n",
    });
    const root = project(base, pathToFileURL(dep).href, 'invoke "mi-lib"\nmain = -> int\n  mi_lib::sumar(1, 2)\n');
    const cache = join(base, "cache");
    const lock = parse_lock(join(root, "pengu.lock"), readFileSync(join(root, "pengu.lock"), "utf8"));
    expect(lock.ok).toBe(true);
    if (lock.ok) {
      const pkg = [...lock.lock.packages.values()][0];
      expect(pkg).toBeDefined();
      const checkout = checkout_path(pkg!.commit, pkg!.subpath, cache);
      expect(existsSync(checkout)).toBe(true);
      rmSync(checkout, { recursive: true, force: true });
    }
    const result = diagnostics(root);
    expect(result.codes).toContain(CODES.package_not_installed);
    expect(result.graph.diagnostics.filter((item) => item.code === CODES.package_not_installed)).toHaveLength(1);
    expect(result.graph.diagnostics.some((item) => item.notes.some((note) => note.includes("pengu install")))).toBe(true);
  });

  test("un paquete declarado pero no instalado es E0317", () => {
    const base = mkdtempSync(join(tmpdir(), "pengu_pkg_"));
    const dep = join(base, "mi-lib");
    mkdirSync(dep, { recursive: true });
    const root = project(base, pathToFileURL(dep).href, 'invoke "mi-lib"\nmain = -> int\n  1\n', false);
    const result = diagnostics(root);
    expect(result.codes).toContain(CODES.package_not_installed);
  });

  test("std/ del proyecto gana a un alias de dependencia", () => {
    const base = mkdtempSync(join(tmpdir(), "pengu_pkg_"));
    const dep = repo(base, "mi-lib", LIB_MANIFEST, {
      "src/lib.pengu": "realm mi_lib\nvalor = 99\n",
    });
    const root = join(base, "app");
    mkdirSync(join(root, "src"), { recursive: true });
    mkdirSync(join(root, "std"), { recursive: true });
    writeFileSync(
      join(root, "pengu.toml"),
      '[package]\nname = "app"\nversion = "0.1.0"\ntype = "bin"\nkind = "pengu"\nentry = "src/main.pengu"\n\n[dependencies.std]\ngit = "' +
        pathToFileURL(dep).href +
        '"\nref = "v1.0.0"\n',
    );
    writeFileSync(join(root, "std", "custom.pengu"), "realm raiz\nvalor = 1\n");
    writeFileSync(join(root, "src", "main.pengu"), 'invoke "std/custom"\nmain = -> int\n  raiz::valor\n');
    process.env.PENGU_CACHE_DIR = join(base, "cache");
    const installed = install_project(root, { frozen: false, force: false, cache: join(base, "cache") });
    expect(installed.ok).toBe(true);
    const result = diagnostics(root);
    expect(result.codes).not.toContain(CODES.module_not_found);
    expect(result.graph.order.some((module) => module.file === join(root, "std", "custom.pengu"))).toBe(true);
  });

  test("un paquete cpp en target js es E0812", () => {
    const base = mkdtempSync(join(tmpdir(), "pengu_pkg_"));
    const cpp_manifest = [
      "[package]",
      'name = "mi-lib"',
      'version = "0.1.0"',
      'type = "lib"',
      'kind = "cpp"',
      'entry = "src/lib.pengu"',
    ].join("\n");
    const dep = repo(base, "mi-lib", cpp_manifest, {
      "src/lib.pengu": "realm mi_lib\nsumar = (a: int, b: int) -> int\n  a + b\n",
    });
    const root = project(base, pathToFileURL(dep).href, 'invoke "mi-lib"\nmain = -> int\n  mi_lib::sumar(1, 2)\n');
    const result = diagnostics(root, "js");
    expect(result.codes).toContain(CODES.package_layer);
  });
});

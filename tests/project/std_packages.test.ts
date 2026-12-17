// Paquetes del workspace en `std/<paquete>`: la stdlib real siempre gana. Las
// dependencias externas se importan por alias, sin `std/`.

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { load_layout, type PackageRecord, type ProjectLayout } from "../../src/project/layout.ts";
import { parse_manifest } from "../../src/project/manifest.ts";
import { resolve_module_spec } from "../../src/project/paths.ts";

function write(path: string, text: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}

function root_manifest(name = "app"): string {
  return [
    "[package]",
    `name = "${name}"`,
    'version = "0.1.0"',
    'type = "bin"',
    'kind = "pengu"',
    'entry = "src/main.pengu"',
    "",
  ].join("\n");
}

function lib_manifest(name: string, entry: string): string {
  return [
    "[package]",
    `name = "${name}"`,
    'version = "0.1.0"',
    'type = "lib"',
    'kind = "pengu"',
    `entry = "${entry}"`,
    "",
  ].join("\n");
}

function setup(files: Readonly<Record<string, string>>): { root: string; layout: ProjectLayout; entry: string } {
  const root = mkdtempSync(join(tmpdir(), "pengu_std_pkg_"));
  write(join(root, "pengu.toml"), root_manifest());
  write(join(root, "src", "main.pengu"), "realm app\n");
  for (const [file, text] of Object.entries(files)) write(join(root, file), text);
  const loaded = load_layout(join(root, "pengu.toml"), { require_installed: false });
  if (!loaded.ok) throw new Error(loaded.diagnostics.map((item) => item.message).join("\n"));
  return { root, layout: loaded.layout, entry: join(root, "src", "main.pengu") };
}

function resolve(layout: ProjectLayout, spec: string, owner: PackageRecord = layout.root) {
  return resolve_module_spec({
    from_file: join(owner.root, "src", "main.pengu"),
    spec,
    package: owner,
    layout,
    target: "cpp",
  });
}

describe("imports std/<paquete>", () => {
  test("resuelve un paquete local por el nombre del directorio", () => {
    const { root, layout } = setup({
      "packages/tools/pengu.toml": lib_manifest("tools", "src/tools.pengu"),
      "packages/tools/src/tools.pengu": "realm tools\nhola = -> int\n  1\n",
    });
    const result = resolve(layout, "std/tools");
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.file).toBe(join(root, "packages", "tools", "src", "tools.pengu"));
  });

  test("resuelve por el nombre del manifiesto aunque el directorio cambie", () => {
    const { root, layout } = setup({
      "packages/whatever/pengu.toml": lib_manifest("msgs", "src/msgs.pengu"),
      "packages/whatever/src/msgs.pengu": "realm msgs\nhola = -> int\n  1\n",
    });
    const result = resolve(layout, "std/msgs");
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.file).toBe(join(root, "packages", "whatever", "src", "msgs.pengu"));
  });

  test("acepta subrutas explícitas del paquete", () => {
    const { root, layout } = setup({
      "packages/tools/pengu.toml": lib_manifest("tools", "src/tools.pengu"),
      "packages/tools/src/tools.pengu": "realm tools\n",
      "packages/tools/src/extra.pengu": "realm tools_extra\n",
    });
    const result = resolve(layout, "std/tools/src/extra");
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.file).toBe(join(root, "packages", "tools", "src", "extra.pengu"));
  });

  test("la stdlib real gana a un paquete con el mismo nombre", () => {
    const { root, layout } = setup({
      "std/tools.pengu": "realm tools_std\n",
      "packages/tools/pengu.toml": lib_manifest("tools", "src/tools.pengu"),
      "packages/tools/src/tools.pengu": "realm tools_pkg\n",
    });
    const result = resolve(layout, "std/tools");
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.file).toBe(join(root, "std", "tools.pengu"));
  });

  test("un nombre duplicado falla con E0315 en vez de elegir uno al azar", () => {
    const { layout } = setup({
      "packages/one/pengu.toml": lib_manifest("dup", "src/a.pengu"),
      "packages/one/src/a.pengu": "realm a\n",
      "packages/two/pengu.toml": lib_manifest("dup", "src/b.pengu"),
      "packages/two/src/b.pengu": "realm b\n",
    });
    const result = resolve(layout, "std/dup");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.kind).toBe("package_manifest");
      if (result.failure.kind === "package_manifest") expect(result.failure.details.length).toBeGreaterThan(0);
    }
  });

  test("un manifiesto local inválido no se ignora", () => {
    const { layout } = setup({
      "packages/broken/pengu.toml": "[package]\nname = \"broken\"\nentry = \"src/broken.pengu\"\n",
    });
    const result = resolve(layout, "std/broken");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure.kind).toBe("package_manifest");
  });

  test("un alias instalado se importa sin std/ y std/ ya no busca dependencias externas", () => {
    const root = mkdtempSync(join(tmpdir(), "pengu_std_alias_"));
    write(join(root, "pengu.toml"), root_manifest());
    write(join(root, "src", "main.pengu"), "realm app\n");
    const dep_root = join(root, "dep");
    write(join(dep_root, "pengu.toml"), lib_manifest("mi-lib", "src/lib.pengu"));
    write(join(dep_root, "src", "lib.pengu"), "realm mi_lib\n");
    const parsed = parse_manifest(join(dep_root, "pengu.toml"), lib_manifest("mi-lib", "src/lib.pengu"));
    if (!parsed.ok) throw new Error(parsed.diagnostics.map((item) => item.message).join("\n"));
    const dep: PackageRecord = {
      id: "dep:mi-lib",
      name: "mi-lib",
      root: dep_root,
      manifest: parsed.manifest,
      requires: new Map(),
      dev: false,
      origin: "lock",
    };
    const loaded = load_layout(join(root, "pengu.toml"), { require_installed: false });
    if (!loaded.ok) throw new Error(loaded.diagnostics.map((item) => item.message).join("\n"));
    const owner: PackageRecord = { ...loaded.layout.root, requires: new Map([["aliased", dep]]) };
    const layout: ProjectLayout = {
      ...loaded.layout,
      root: owner,
      packages: [owner, dep],
    };
    const direct = resolve(layout, "aliased", owner);
    expect(direct.ok).toBe(true);
    if (direct.ok) expect(direct.file).toBe(join(dep_root, "src", "lib.pengu"));

    const prefixed_alias = resolve(layout, "std/aliased", owner);
    expect(prefixed_alias.ok).toBe(false);
    if (!prefixed_alias.ok) {
      expect(prefixed_alias.failure.kind).toBe("not_found");
      if (prefixed_alias.failure.kind === "not_found") {
        expect(prefixed_alias.failure.suggestion).toContain('usa «aliased»');
      }
    }
    const prefixed_name = resolve(layout, "std/mi-lib", owner);
    expect(prefixed_name.ok).toBe(false);
    if (!prefixed_name.ok) expect(prefixed_name.failure.kind).toBe("not_found");
  });

  test("las rutas relativas y los alias directos no cambian", () => {
    const { root, layout } = setup({
      "packages/tools/pengu.toml": lib_manifest("tools", "src/tools.pengu"),
      "packages/tools/src/tools.pengu": 'realm tools\ninvoke "./helper"\n',
      "packages/tools/src/helper.pengu": "realm helper\n",
    });
    const relative = resolve(layout, "./main");
    expect(relative.ok).toBe(true);
    if (relative.ok) expect(relative.file).toBe(join(root, "src", "main.pengu"));
  });
});

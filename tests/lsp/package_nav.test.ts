// F5 LSP: definición, completion y renombrado en paquetes instalados.

import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { build_project } from "../../src/lsp/project.ts";
import { completions_at } from "../../src/lsp/completion.ts";
import { definition_at, rename_at } from "../../src/lsp/navigation.ts";
import { document_links } from "../../src/lsp/links.ts";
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

function setup(): { root: string; entry: string; package_file: string } {
  const base = mkdtempSync(join(tmpdir(), "pengu_lsp_pkg_"));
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
    'invoke "mi-lib"\nmain = -> int\n  mi_lib::sumar(1, 2)\n\n-- completion\nvalor = mi_lib::\n',
  );
  process.env.PENGU_CACHE_DIR = join(base, "cache");
  const installed = install_project(root, { frozen: false, force: false, cache: join(base, "cache") });
  expect(installed.ok).toBe(true);
  const checkout = join(base, "cache", "checkouts");
  const package_file = join(dep, "src", "lib.pengu");
  void checkout;
  return { root, entry: join(root, "src", "main.pengu"), package_file };
}

describe("LSP con paquetes", () => {
  test("la definición apunta al archivo del checkout", () => {
    const { root, entry } = setup();
    const project = build_project(entry, undefined, { root });
    const main = project.files.get(entry);
    expect(main).toBeDefined();
    const index = main!.source.text.indexOf("mi_lib::sumar") + "mi_lib::".length;
    const location = definition_at(project, main!, index);
    expect(location).toBeDefined();
    expect(location!.uri).toContain("/checkouts/");
    expect(location!.uri.endsWith("/src/lib.pengu")).toBe(true);
  });

  test("completion ofrece los símbolos del paquete", () => {
    const { root, entry } = setup();
    const project = build_project(entry, undefined, { root });
    const main = project.files.get(entry)!;
    const offset = main.source.text.indexOf("mi_lib::", main.source.text.indexOf("-- completion")) + "mi_lib::".length;
    const labels = completions_at(project, main, offset).map((item) => item.label);
    expect(labels).toContain("sumar");
  });

  test("completion de invoke ofrece el alias externo sin std/", () => {
    const { root, entry } = setup();
    const project = build_project(entry, undefined, { root });
    const main = project.files.get(entry)!;
    const offset = main.source.text.indexOf('invoke "mi-lib"') + 'invoke "mi-l'.length;
    const items = completions_at(project, main, offset);
    const item = items.find((candidate) => candidate.label === "mi-lib");
    expect(item).toBeDefined();
    expect(item!.detail).toBe("dependencia instalada");
    expect(item!.textEdit?.new_text).toBe("mi-lib");
    expect(items.some((candidate) => candidate.label === "std/mi-lib")).toBe(false);
  });

  test("renombrar un símbolo del checkout se rechaza", () => {
    const { root, entry } = setup();
    const project = build_project(entry, undefined, { root });
    const package_file = [...project.files.keys()].find((file) => file.includes("/checkouts/") && file.endsWith("/src/lib.pengu"));
    expect(package_file).toBeDefined();
    const file = project.files.get(package_file!)!;
    const offset = file.source.text.indexOf("sumar") + 1;
    expect(rename_at(project, file, offset, "suma")).toBeUndefined();
  });

  test("documentLink apunta al checkout", () => {
    const { root, entry } = setup();
    const project = build_project(entry, undefined, { root });
    const main = project.files.get(entry)!;
    const links = document_links(project, main);
    expect(links.some((link) => link.target.includes("/checkouts/"))).toBe(true);
  });
});

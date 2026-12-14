// LSP: los paquetes locales se completan bajo `std/` y siguen siendo fuente
// editable, no un checkout de solo lectura.

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build_project } from "../../src/lsp/project.ts";
import { completions_at } from "../../src/lsp/completion.ts";
import { rename_at } from "../../src/lsp/navigation.ts";
import { document_links } from "../../src/lsp/links.ts";

function write(path: string, text: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}

function setup(): { root: string; entry: string; text: string } {
  const root = mkdtempSync(join(tmpdir(), "pengu_lsp_std_pkg_"));
  write(
    join(root, "pengu.toml"),
    [
      "[package]",
      'name = "app"',
      'version = "0.1.0"',
      'type = "bin"',
      'kind = "pengu"',
      'entry = "src/main.pengu"',
      "",
    ].join("\n"),
  );
  const text = 'invoke "std/msgs"\n\nmain = -> int\n  msgs::hola()\n';
  write(join(root, "src", "main.pengu"), text);
  write(
    join(root, "packages", "msgs", "pengu.toml"),
    [
      "[package]",
      'name = "msgs"',
      'version = "0.1.0"',
      'type = "lib"',
      'kind = "pengu"',
      'entry = "src/msgs.pengu"',
      "",
    ].join("\n"),
  );
  write(join(root, "packages", "msgs", "src", "msgs.pengu"), "realm msgs\nhola = -> int\n  1\n");
  return { root, entry: join(root, "src", "main.pengu"), text };
}

describe("LSP con paquetes locales bajo std/", () => {
  test("completion dentro de invoke ofrece std/<paquete> con textEdit", () => {
    const { root, entry, text } = setup();
    const project = build_project(entry, undefined, { root });
    const main = project.files.get(entry)!;
    const offset = text.indexOf("std/msgs") + "std/m".length;
    const items = completions_at(project, main, offset);
    const item = items.find((candidate) => candidate.label === "std/msgs");
    expect(item).toBeDefined();
    expect(item!.detail).toBe("paquete local");
    expect(item!.textEdit?.new_text).toBe("std/msgs");
    expect(item!.textEdit?.start).toBe(text.indexOf('"') + 1);
    expect(item!.textEdit?.end).toBe(offset);
    expect(items.some((candidate) => candidate.label.startsWith("packages/"))).toBe(false);
  });

  test("documentLink apunta al archivo local del paquete", () => {
    const { root, entry } = setup();
    const project = build_project(entry, undefined, { root });
    const main = project.files.get(entry)!;
    const links = document_links(project, main);
    expect(links.some((link) => link.target.endsWith("/packages/msgs/src/msgs.pengu"))).toBe(true);
  });

  test("renombrar un símbolo del paquete local está permitido", () => {
    const { root, entry } = setup();
    const project = build_project(entry, undefined, { root });
    const package_file = [...project.files.keys()].find((file) => file.endsWith("/packages/msgs/src/msgs.pengu"));
    expect(package_file).toBeDefined();
    const file = project.files.get(package_file!)!;
    const offset = file.source.text.indexOf("hola") + 1;
    expect(rename_at(project, file, offset, "saluda")).toBeDefined();
  });
});

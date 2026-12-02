// El checksum del árbol no depende de la ruta absoluta ni de archivos locales.

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tree_checksum } from "../../src/packages/checksum.ts";

function fixture(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), "pengu_checksum_"));
  for (const [relative, content] of Object.entries(files)) {
    const path = join(root, ...relative.split("/"));
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, content);
  }
  return root;
}

describe("checksum de árbol", () => {
  test("el mismo contenido en rutas distintas produce el mismo checksum", () => {
    const files = { "pengu.toml": "[package]\n", "src/lib.pengu": "realm demo\n" };
    expect(tree_checksum(fixture(files))).toBe(tree_checksum(fixture(files)));
  });

  test("excluye .git, node_modules, .pengu-cache y pengu.lock pero no el orden", () => {
    const base = fixture({ "pengu.toml": "[package]\n", "src/lib.pengu": "realm demo\n" });
    const noisy = fixture({ "pengu.toml": "[package]\n", "src/lib.pengu": "realm demo\n" });
    mkdirSync(join(noisy, ".git"), { recursive: true });
    writeFileSync(join(noisy, ".git", "HEAD"), "ref: refs/heads/main\n");
    mkdirSync(join(noisy, "node_modules", "x"), { recursive: true });
    writeFileSync(join(noisy, "node_modules", "x", "i.js"), "x\n");
    mkdirSync(join(noisy, ".pengu-cache"), { recursive: true });
    writeFileSync(join(noisy, ".pengu-cache", "x"), "x\n");
    writeFileSync(join(noisy, "pengu.lock"), "lock_version = 1\n");
    expect(tree_checksum(noisy)).toBe(tree_checksum(base));
  });

  test("un byte distinto cambia el checksum", () => {
    const left = fixture({ "a.pengu": "uno\n" });
    const right = fixture({ "a.pengu": "dos\n" });
    expect(tree_checksum(left)).not.toBe(tree_checksum(right));
  });
});

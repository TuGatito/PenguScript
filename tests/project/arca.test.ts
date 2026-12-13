// F12.A: el catálogo de Arca es determinista, no sigue symlinks y rechaza
// colisiones antes de que el compilador genere el binario.

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CODES } from "../../src/diagnostics/codes.ts";
import type { ArcaInfo } from "../../src/project/manifest.ts";
import { scan_arca } from "../../src/project/arca.ts";
import { make_source, span_from } from "../../src/util/span.ts";

function root(): string {
  return mkdtempSync(join(tmpdir(), "pengu_arca_"));
}

function info(dir = "resources", exclude: readonly string[] = []): ArcaInfo {
  const source = make_source("pengu.toml", `[arca]\ndir = "${dir}"\n`);
  return { dir, exclude, compress: "none", span: span_from(source, 0, source.text.length) };
}

function codes(result: ReturnType<typeof scan_arca>): readonly string[] {
  return result.ok ? [] : result.diagnostics.map((item) => item.code);
}

describe("catálogo de arca", () => {
  test("ordena por nombre lógico y calcula el digest", () => {
    const base = root();
    mkdirSync(join(base, "resources", "ui"), { recursive: true });
    mkdirSync(join(base, "resources", "data"), { recursive: true });
    writeFileSync(join(base, "resources", "z.txt"), "z");
    writeFileSync(join(base, "resources", "ui", "index.html"), "<h1>hola</h1>");
    writeFileSync(join(base, "resources", "data", "a.bin"), Buffer.from([0, 1, 2, 255]));
    writeFileSync(join(base, "resources", "empty.txt"), "");
    const result = scan_arca(base, info());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.catalog.entries.map((entry) => entry.name)).toEqual([
      "data/a.bin",
      "empty.txt",
      "ui/index.html",
      "z.txt",
    ]);
    expect(result.catalog.entries[0]?.size).toBe(4);
    expect(result.catalog.entries[0]?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(result.catalog.digest).toMatch(/^[0-9a-f]{64}$/);
  });

  test("el digest no depende del orden de creación", () => {
    const first = root();
    const second = root();
    for (const base of [first, second]) mkdirSync(join(base, "resources"));
    writeFileSync(join(first, "resources", "a"), "1");
    writeFileSync(join(first, "resources", "b"), "2");
    writeFileSync(join(second, "resources", "b"), "2");
    writeFileSync(join(second, "resources", "a"), "1");
    const one = scan_arca(first, info());
    const two = scan_arca(second, info());
    expect(one.ok && two.ok).toBe(true);
    if (!one.ok || !two.ok) return;
    expect(one.catalog.digest).toBe(two.catalog.digest);
  });

  test("excluye globs y poda directorios", () => {
    const base = root();
    mkdirSync(join(base, "resources", "cache"), { recursive: true });
    writeFileSync(join(base, "resources", "main.txt"), "ok");
    writeFileSync(join(base, "resources", "debug.tmp"), "no");
    writeFileSync(join(base, "resources", "cache", "x.log"), "no");
    const result = scan_arca(base, info("resources", ["*.tmp", "cache"]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.catalog.entries.map((entry) => entry.name)).toEqual(["main.txt"]);
  });

  test("rechaza symlinks", () => {
    const base = root();
    mkdirSync(join(base, "resources"), { recursive: true });
    writeFileSync(join(base, "real.txt"), "x");
    symlinkSync(join(base, "real.txt"), join(base, "resources", "link.txt"));
    expect(codes(scan_arca(base, info()))).toContain(CODES.arca_asset_invalid);
  });

  test("rechaza colisiones de mayúsculas", () => {
    const base = root();
    mkdirSync(join(base, "resources"), { recursive: true });
    writeFileSync(join(base, "resources", "Logo.png"), "a");
    writeFileSync(join(base, "resources", "logo.png"), "b");
    expect(codes(scan_arca(base, info()))).toContain(CODES.arca_asset_invalid);
  });

  test("rechaza nombres que colisionan tras NFC", () => {
    const base = root();
    mkdirSync(join(base, "resources"), { recursive: true });
    writeFileSync(join(base, "resources", "\u00e9.txt"), "a");
    writeFileSync(join(base, "resources", "e\u0301.txt"), "b");
    expect(codes(scan_arca(base, info()))).toContain(CODES.arca_asset_invalid);
  });

  test("rechaza un directorio fuera del proyecto", () => {
    const base = root();
    mkdirSync(join(base, "resources"), { recursive: true });
    expect(codes(scan_arca(base, info("../fuera")))).toContain(CODES.arca_invalid);
  });

  test("un catálogo vacío es válido", () => {
    const base = root();
    mkdirSync(join(base, "resources"), { recursive: true });
    const result = scan_arca(base, info());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.catalog.entries).toEqual([]);
    expect(result.catalog.digest).toMatch(/^[0-9a-f]{64}$/);
  });

  test("conserva NUL y binarios", () => {
    const base = root();
    mkdirSync(join(base, "resources"), { recursive: true });
    writeFileSync(join(base, "resources", "bin"), Buffer.from([0, 65, 0, 66]));
    const result = scan_arca(base, info());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.catalog.entries[0]?.size).toBe(4);
  });
});

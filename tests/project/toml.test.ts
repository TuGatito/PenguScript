// Parser TOML del proyecto: tablas, claves punteadas, strings, arrays y
// errores con span. Lo que no usa el manifiesto se rechaza a propósito.

import { describe, expect, test } from "bun:test";
import { CODES } from "../../src/diagnostics/codes.ts";
import type { TomlTable, TomlValue } from "../../src/project/toml.ts";
import { is_table, parse_toml } from "../../src/project/toml.ts";

function parse_ok(text: string): TomlTable {
  const result = parse_toml("pengu.toml", text);
  if (!result.ok) {
    throw new Error(result.diagnostics.map((item) => item.code + ": " + item.message).join("\n"));
  }
  return result.document.root;
}

function table(parent: TomlTable, key: string): TomlTable {
  const node = parent.entries.get(key);
  if (node === undefined || !is_table(node)) throw new Error("falta la tabla " + key);
  return node;
}

function string_value(parent: TomlTable, key: string): string {
  const node = parent.entries.get(key);
  if (node === undefined || is_table(node) || node.kind !== "string") throw new Error("falta el string " + key);
  return node.value;
}

function array_value(parent: TomlTable, key: string): readonly TomlValue[] {
  const node = parent.entries.get(key);
  if (node === undefined || is_table(node) || node.kind !== "array") throw new Error("falta el array " + key);
  return node.value;
}

describe("parser TOML", () => {
  test("asocia cada clave a su tabla actual", () => {
    const root = parse_ok("[a]\nx = 1\n[b]\ny = 2\n");
    expect(root.entries.has("x")).toBe(false);
    const a = table(root, "a");
    const x = a.entries.get("x");
    expect(x !== undefined && !is_table(x) && x.kind === "integer" ? x.value : undefined).toBe(1);
    const b = table(root, "b");
    const y = b.entries.get("y");
    expect(y !== undefined && !is_table(y) && y.kind === "integer" ? y.value : undefined).toBe(2);
  });

  test("acepta claves entrecomilladas y tablas punteadas", () => {
    const root = parse_ok('[dependencies."mi-lib"]\ngit = "github:usuario/mi-lib"\n');
    const dependencies = table(root, "dependencies");
    const dependency = table(dependencies, "mi-lib");
    expect(string_value(dependency, "git")).toBe("github:usuario/mi-lib");
  });

  test("expande claves punteadas dentro de la tabla actual", () => {
    const root = parse_ok("[package]\nmeta.autor = \"pengu\"\n");
    const pkg = table(root, "package");
    const meta = table(pkg, "meta");
    expect(string_value(meta, "autor")).toBe("pengu");
  });

  test("lee arrays multilínea con comentarios y coma final", () => {
    const root = parse_ok("[native]\ninclude_dirs = [\n  \"include\", # cabeceras\n  \"vendor/include\",\n]\n");
    const native = table(root, "native");
    const values = array_value(native, "include_dirs");
    expect(values.map((item) => (!is_table(item) && item.kind === "string" ? item.value : ""))).toEqual([
      "include",
      "vendor/include",
    ]);
  });

  test("interpreta escapes y strings literales", () => {
    const root = parse_ok('name = "l\\u00ednea\\n"\npath = \'C:\\\\temp\\\\demo\'\n');
    expect(string_value(root, "name")).toBe("línea\n");
    expect(string_value(root, "path")).toBe("C:\\\\temp\\\\demo");
  });

  test("acepta enteros, booleanos y negativos", () => {
    const root = parse_ok("a = 1_000\nb = -3\nc = true\nd = false\n");
    const read = (key: string): TomlValue => {
      const node = root.entries.get(key);
      if (node === undefined || is_table(node)) throw new Error("falta " + key);
      return node;
    };
    expect(read("a").kind === "integer" ? read("a").value : undefined).toBe(1000);
    expect(read("b").kind === "integer" ? read("b").value : undefined).toBe(-3);
    expect(read("c").kind === "boolean" ? read("c").value : undefined).toBe(true);
    expect(read("d").kind === "boolean" ? read("d").value : undefined).toBe(false);
  });

  test("reporta clave duplicada con E0309", () => {
    const result = parse_toml("pengu.toml", '[package]\nname = "a"\nname = "b"\n');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.map((item) => item.code)).toContain(CODES.manifest_syntax);
    expect(result.diagnostics[0]?.message).toContain("clave duplicada");
    expect(result.diagnostics[0]?.span.start.line).toBe(3);
  });

  test("reporta tabla duplicada", () => {
    const result = parse_toml("pengu.toml", "[package]\nname = \"a\"\n[package]\nversion = \"1.0.0\"\n");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.map((item) => item.message)).toContain("la tabla «package» ya está definida");
  });

  test("rechaza floats, tablas inline y arrays de tablas", () => {
    for (const text of ["x = 1.5\n", "x = { a = 1 }\n", "[[package]]\nname = \"a\"\n"]) {
      const result = parse_toml("pengu.toml", text);
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.diagnostics.map((item) => item.code)).toContain(CODES.manifest_syntax);
    }
  });

  test("rechaza cadenas sin cerrar y escapes inválidos", () => {
    for (const text of ['name = "sin cerrar\n', 'name = "a\\q"\n']) {
      const result = parse_toml("pengu.toml", text);
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.diagnostics.map((item) => item.code)).toContain(CODES.manifest_syntax);
    }
  });

  test("el span del error apunta a la línea correcta", () => {
    const result = parse_toml("pengu.toml", 'a = 1\nb = "ok"\nc = 2.5\n');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const diagnostic = result.diagnostics[0];
    expect(diagnostic?.span.start.line).toBe(3);
    expect(diagnostic?.span.start.column).toBeGreaterThan(0);
  });
});

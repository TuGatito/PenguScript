// Edición textual de dependencias: comentarios, reemplazo, borrado y refs.

import { describe, expect, test } from "bun:test";
import {
  remove_dependency,
  set_dependency_ref,
  upsert_dependency,
} from "../../src/project/toml_edit.ts";

const BASE = [
  "# cabecera",
  "[package]",
  'name = "app"',
  'version = "0.1.0"',
  "",
  "# dependencia existente",
  "[dependencies.alfa]",
  'git = "https://github.com/u/alfa"',
  'ref = "v1.0.0"',
  "",
  "# otra tabla",
  "[native]",
  'include_dirs = ["include"]',
  "",
].join("\n");

function text_of(result: ReturnType<typeof upsert_dependency>): string {
  if (!result.ok) throw new Error(result.diagnostics.map((item) => item.message).join("\n"));
  return result.text;
}

describe("toml_edit", () => {
  test("añade un bloque al final sin tocar comentarios ni orden", () => {
    const result = upsert_dependency("pengu.toml", BASE, "dependencies", "beta", {
      git: "https://github.com/u/beta",
      ref: "main",
    });
    const text = text_of(result);
    expect(text.startsWith("# cabecera")).toBe(true);
    expect(text).toContain("# dependencia existente");
    expect(text).toContain("[dependencies.beta]");
    expect(text.indexOf("[dependencies.alfa]")).toBeLessThan(text.indexOf("[dependencies.beta]"));
    expect(text).toContain('ref = "main"');
  });

  test("reemplaza el cuerpo de un bloque existente", () => {
    const result = upsert_dependency("pengu.toml", BASE, "dependencies", "alfa", {
      git: "https://github.com/u/alfa2",
      ref: "v2.0.0",
      subpath: "packages/core",
    });
    const text = text_of(result);
    expect(text).toContain("[dependencies.alfa]");
    expect(text).not.toContain('git = "https://github.com/u/alfa"');
    expect(text).toContain('git = "https://github.com/u/alfa2"');
    expect(text).toContain('ref = "v2.0.0"');
    expect(text).toContain('subpath = "packages/core"');
    expect(text).toContain("# otra tabla");
  });

  test("elimina solo el bloque pedido", () => {
    const result = remove_dependency("pengu.toml", BASE, "dependencies", "alfa");
    const text = text_of(result);
    expect(text).not.toContain("[dependencies.alfa]");
    expect(text).not.toContain("u/alfa");
    expect(text).toContain("[package]");
    expect(text).toContain("[native]");
    expect(text).toContain("# otra tabla");
  });

  test("cambia la ref y la añade si falta", () => {
    const changed = set_dependency_ref("pengu.toml", BASE, "dependencies", "alfa", "v3.0.0");
    const text = text_of(changed);
    expect(text).toContain('ref = "v3.0.0"');
    expect(text).not.toContain('ref = "v1.0.0"');
    expect(text).toContain("# cabecera");

    const without_ref = BASE.replace('ref = "v1.0.0"\n', "");
    const added = set_dependency_ref("pengu.toml", without_ref, "dependencies", "alfa", "dev");
    const added_text = text_of(added);
    expect(added_text).toContain('ref = "dev"');
  });

  test("escribe version y no duplica ref al añadir un rango", () => {
    const result = upsert_dependency("pengu.toml", BASE, "dependencies", "beta", {
      git: "https://github.com/u/beta",
      version: "^1.2.0",
    });
    const text = text_of(result);
    expect(text).toContain('version = "^1.2.0"');
    expect(text).not.toContain("[dependencies.beta]\nref =");
  });

  test("rechaza la tabla [dependencies] con forma no soportada", () => {
    const text = '[package]\nname = "app"\nversion = "0.1.0"\nentry = "src/main.pengu"\n\n[dependencies]\n';
    const result = upsert_dependency("pengu.toml", text, "dependencies", "alfa", { git: "https://x/y" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.diagnostics[0]?.code).toBe("E0310");
      expect(result.diagnostics[0]?.notes.join(" ")).toContain("[dependencies.<alias>]");
    }
  });

  test("entiende headers con clave entrecomillada", () => {
    const text = '[package]\nname = "app"\nversion = "0.1.0"\nentry = "src/main.pengu"\n\n[dependencies."mi-lib"]\ngit = "https://x/y"\n';
    const result = set_dependency_ref("pengu.toml", text, "dependencies", "mi-lib", "v2");
    expect(text_of(result)).toContain('ref = "v2"');
  });
});

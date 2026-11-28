// Plantillas: archivos esperados, manifiesto válido, new/init y negativas.

import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { parse_args } from "../../src/cli/args.ts";
import { run_init } from "../../src/cli/init_command.ts";
import { run_new } from "../../src/cli/new_command.ts";
import { parse_manifest } from "../../src/project/manifest.ts";
import { render_template } from "../../src/templates/registry.ts";
import { TEMPLATE_KINDS } from "../../src/templates/types.ts";

function temp(): string {
  return mkdtempSync(join(tmpdir(), "pengu_templates_"));
}

function manifest_of(target: string) {
  const file = join(target, "pengu.toml");
  const result = parse_manifest(file, readFileSync(file, "utf8"));
  if (!result.ok) {
    throw new Error(result.diagnostics.map((item) => item.code + ": " + item.message).join("\n"));
  }
  return result.manifest;
}

describe("plantillas", () => {
  for (const kind of TEMPLATE_KINDS) {
    test("init crea la plantilla " + kind, () => {
      const target = join(temp(), kind);
      const result = run_init(parse_args(["init", target, "--template", kind]));
      expect(result.exit_code).toBe(0);
      expect(result.output).toContain("Plantilla «" + kind + "»");

      const name = basename(target);
      const files = render_template(kind, {
        name,
        version: "0.1.0",
        realm: name.replace(/-/g, "_"),
      });
      for (const file of files) expect(existsSync(join(target, file.path))).toBe(true);
      const manifest = manifest_of(target);
      expect(manifest.package.name).toBe(name);
      expect(manifest.package.entry.length).toBeGreaterThan(0);
    });
  }

  test("init sin --template sigue creando bin", () => {
    const target = join(temp(), "demo");
    const result = run_init(parse_args(["init", target]));
    expect(result.exit_code).toBe(0);
    expect(manifest_of(target).package.kind).toBe("pengu");
    expect(existsSync(join(target, "src/main.pengu"))).toBe(true);
    expect(existsSync(join(target, ".gitignore"))).toBe(true);
  });

  test("new crea el directorio y usa su basename como nombre", () => {
    const target = join(temp(), "nuevo-proyecto");
    const result = run_new(parse_args(["new", target, "--template", "pengu-lib"]));
    expect(result.exit_code).toBe(0);
    const manifest = manifest_of(target);
    expect(manifest.package.name).toBe("nuevo-proyecto");
    expect(manifest.package.kind).toBe("pengu");
    expect(existsSync(join(target, "examples/demo.pengu"))).toBe(true);
  });

  test("new respeta --name", () => {
    const target = join(temp(), "carpeta");
    const result = run_new(parse_args(["new", target, "--template", "bin", "--name", "otro-nombre"]));
    expect(result.exit_code).toBe(0);
    expect(manifest_of(target).package.name).toBe("otro-nombre");
  });

  test("cada plantilla tiene rutas únicas", () => {
    for (const kind of TEMPLATE_KINDS) {
      const files = render_template(kind, { name: "demo", version: "0.1.0", realm: "demo" });
      expect(new Set(files.map((file) => file.path)).size).toBe(files.length);
      for (const file of files) expect(file.text.endsWith("\n")).toBe(true);
    }
  });

  test("una plantilla desconocida reporta E0316", () => {
    const target = join(temp(), "demo");
    const result = run_init(parse_args(["init", target, "--template", "wasm-lib"]));
    expect(result.exit_code).toBe(2);
    expect(result.output).toContain("E0316");
    expect(result.output).toContain("wasm-lib");
    expect(result.output).toContain("pengu-lib");
    expect(existsSync(join(target, "pengu.toml"))).toBe(false);
  });

  test("init no sobrescribe un pengu.toml existente", () => {
    const target = temp();
    writeFileSync(join(target, "pengu.toml"), "[package]\n");
    const result = run_init(parse_args(["init", target]));
    expect(result.exit_code).toBe(1);
    expect(result.output).toContain("ya existe");
  });

  test("init no sobrescribe ningún archivo de la plantilla", () => {
    const target = temp();
    writeFileSync(join(target, "README.md"), "mío\n");
    const result = run_init(parse_args(["init", target, "--name", "demo"]));
    expect(result.exit_code).toBe(1);
    expect(result.output).toContain("README.md");
    expect(existsSync(join(target, "pengu.toml"))).toBe(false);
  });

  test("new rechaza un directorio no vacío", () => {
    const target = temp();
    mkdirSync(join(target, "src"), { recursive: true });
    writeFileSync(join(target, "src", "algo.txt"), "x\n");
    const result = run_new(parse_args(["new", target, "--name", "demo"]));
    expect(result.exit_code).toBe(1);
    expect(result.output).toContain("no está vacío");
  });

  test("new rechaza un nombre de paquete inválido", () => {
    const target = join(temp(), "demo");
    const result = run_new(parse_args(["new", target, "--name", "Mi App"]));
    expect(result.exit_code).toBe(1);
    expect(result.output).toContain("nombre no válido");
  });

  test("new sin nombre explica el uso", () => {
    const result = run_new(parse_args(["new"]));
    expect(result.exit_code).toBe(2);
    expect(result.output).toContain("uso:");
  });
});

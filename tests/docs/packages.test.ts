// F8: la documentación de paquetes y plantillas no puede mentir.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { CODES } from "../../src/diagnostics/codes.ts";
import { parse_manifest } from "../../src/project/manifest.ts";
import { TEMPLATE_KINDS } from "../../src/templates/types.ts";
import { command_help, main_help } from "../../src/cli/help.ts";

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");

describe("docs/packages.md", () => {
  test("documenta comandos, flags y variables", () => {
    const text = read("../../docs/packages.md");
    for (const needle of [
      "pengu new",
      "pengu add",
      "pengu remove",
      "pengu update",
      "pengu publish",
      "pengu yank",
      "pengu install",
      "--registry",
      "--frozen",
      "--force",
      "--version",
      "PENGU_CACHE_DIR",
      "file://",
      "^1.2.0",
    ]) {
      expect(text).toContain(needle);
    }
  });

  test("todos los ejemplos TOML parsean con parse_manifest", () => {
    const text = read("../../docs/packages.md");
    const fence = String.fromCharCode(96).repeat(3);
    const blocks = text.split(fence + "toml").slice(1).map((part) => part.split(fence)[0] ?? "");
    expect(blocks.length).toBeGreaterThanOrEqual(4);
    for (const block of blocks) {
      const parsed = parse_manifest("pengu.toml", block);
      if (!parsed.ok) {
        throw new Error(parsed.diagnostics.map((item) => item.code + ": " + item.message).join("; "));
      }
    }
  });

  test("todos los códigos de paquetes están en docs/errors.md", () => {
    const text = read("../../docs/errors.md");
    for (const code of Object.values(CODES).filter((value) => /^E03(09|1[0-9]|2[0-6])$|^E08(1[0-2])$/.test(value))) {
      expect(text).toContain(code);
    }
  });
});

describe("README: guía CLI de pengu add", () => {
  test("documenta sintaxis, flags, ejemplos de bindings e instalación verificada", () => {
    const text = read("../../README.md");
    for (const needle of [
      "pengu add <spec>",
      "--version <range>",
      "--subpath <path>",
      "--dev",
      "--name <alias>",
      "TuGatito/raylib-penguscript --name raylib",
      "TuGatito/webui-penguscript --name webui",
      'invoke "std/raylib"',
      'invoke "std/webui"',
      "pengu install --frozen",
      "pengu audit",
    ]) {
      expect(text).toContain(needle);
    }
  });

  test("explica que add no ejecuta scripts ni aporta artefactos nativos", () => {
    const text = read("../../README.md");
    for (const needle of [
      "runs setup/build scripts",
      "native `.a`/`.so` artifacts",
      "changes its checksum",
      "E0318",
    ]) {
      expect(text).toContain(needle);
    }
  });
});

describe("docs/templates.md", () => {
  test("lista las cinco plantillas del registro", () => {
    const text = read("../../docs/templates.md");
    expect(TEMPLATE_KINDS).toHaveLength(5);
    for (const kind of TEMPLATE_KINDS) expect(text).toContain(kind);
  });

  test("la ayuda menciona plantillas, paquetes y --frozen", () => {
    const help = main_help();
    const new_help = command_help("new");
    const install_help = command_help("install");
    for (const needle of ["pengu new", "pengu add", "pengu install --frozen"]) expect(help).toContain(needle);
    for (const kind of TEMPLATE_KINDS) expect(new_help).toContain(kind);
    expect(install_help).toContain("--frozen");
    expect(command_help("add")).toContain("--version");
  });

  test("README y cheatsheet tienen el recorrido de inicio", () => {
    for (const path of ["../../README.md", "../../docs/cheatsheet.md"]) {
      const text = read(path);
      for (const needle of ["pengu new", "pengu add", "pengu install --frozen", "pengu run"]) {
        expect(text).toContain(needle);
      }
    }
  });
});

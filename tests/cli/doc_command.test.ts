// Fase 6: `pengu doc` genera una referencia Markdown determinista de la API
// pública de un proyecto. La fuente es el parser real; los comentarios por
// símbolo no existen, así que solo se usa el bloque inicial de cada archivo.

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse_args } from "../../src/cli/args.ts";
import { run_doc } from "../../src/cli/doc_command.ts";
import { COMMANDS, command_help, main_help } from "../../src/cli/help.ts";

const MANIFEST = `[package]
name = "demo-lib"
version = "1.2.3"
type = "lib"
kind = "pengu"
entry = "src/lib.pengu"
description = "Librería de ejemplo."
license = "MIT"
`;

const MODULE_A = `-- Módulo A.
--
-- Segunda línea.

realm alfa

const MAX: int = 10
define LIMITE = 100
static mut contador: int = 0

rune Punto
  x: double
  y: double
  constructor(x: double, y: double)
    @.x = x
    @.y = y

omen Color
  Red, Green, Blue

flags omen Permiso: uint8_t
  Leer, Escribir

echo Numero = int

seal UserId = int

enchanting Punto
  norma = -> double
    @.x * @.x + @.y * @.y

zeta = (x: int) -> int
  x

alfa = (x: int) -> int
  x
`;

const MODULE_B = `-- Módulo B.

realm beta

saluda = (nombre: string) -> string
  nombre
`;

function project(): string {
  return mkdtempSync(join(tmpdir(), "pengu_doc_cmd_"));
}

function write(root: string, path: string, text: string): void {
  const file = join(root, path);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, text);
}

function run(root: string, args: readonly string[] = []): { exit_code: number; output: string } {
  return run_doc(parse_args(["doc", ...args]), root);
}

function sample_project(): string {
  const root = project();
  write(root, "pengu.toml", MANIFEST);
  write(root, "src/b.pengu", MODULE_B);
  write(root, "src/a.pengu", MODULE_A);
  write(root, "src/vacio.pengu", "realm vacio\n");
  return root;
}

describe("pengu doc", () => {
  test("genera metadatos y símbolos públicos en orden estable", () => {
    const root = sample_project();
    try {
      const result = run(root);

      expect(result.exit_code).toBe(0);
      expect(result.output).toContain("# API de `demo-lib`");
      expect(result.output).toContain("Librería de ejemplo.");
      expect(result.output).toContain("- **Versión:** `1.2.3`");
      expect(result.output).toContain("- **Tipo:** `lib`");
      expect(result.output).toContain("- **Kind:** `pengu`");
      expect(result.output).toContain("- **Entrada:** `src/lib.pengu`");
      expect(result.output).toContain("- **Licencia:** `MIT`");

      expect(result.output).toContain("Módulo A. Segunda línea.");
      expect(result.output).toContain("Realm: `alfa`.");
      expect(result.output).toContain("- const MAX: int");
      expect(result.output).toContain("- define LIMITE");
      expect(result.output).toContain("- static mut contador: int");
      expect(result.output).toContain("- `rune Punto` — campos: `x: double`, `y: double`");
      expect(result.output).toContain("constructor `Punto(x: double, y: double)`");
      expect(result.output).toContain("- `omen Color` — Red; Green; Blue");
      expect(result.output).toContain("- `flags omen Permiso: uint8_t` — Leer; Escribir");
      expect(result.output).toContain("- `echo Numero = int`");
      expect(result.output).toContain("- `seal UserId = int`");
      expect(result.output).toContain("- `enchanting Punto` — `norma() -> double`");
      expect(result.output).toContain("- zeta(x: int) -> int");
      expect(result.output).toContain("- alfa(x: int) -> int");
      expect(result.output).toContain("## `src/vacio.pengu`");
      expect(result.output).toContain("Realm: `vacio`.");
      expect(result.output).toContain("Sin símbolos públicos.");

      const first = result.output.indexOf("## `src/a.pengu`");
      const second = result.output.indexOf("## `src/b.pengu`");
      expect(first).toBeGreaterThanOrEqual(0);
      expect(second).toBeGreaterThan(first);

      const zeta = result.output.indexOf("- zeta(x: int) -> int");
      const alfa = result.output.indexOf("- alfa(x: int) -> int");
      expect(alfa).toBeGreaterThan(zeta);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("la salida es determinista y no contiene rutas absolutas", () => {
    const root = sample_project();
    try {
      const first = run(root);
      const second = run(root);
      expect(first.output).toBe(second.output);
      expect(first.output).not.toContain(root);
      expect(first.output).not.toContain(tmpdir());
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("excluye pruebas y directorios ignorados", () => {
    const root = sample_project();
    try {
      write(root, "src/oculto.test.pengu", "solo_test = -> int\n  0\n");
      for (const ignored of [".git", ".pengu-cache", "node_modules", "dist"]) {
        write(root, join(ignored, "oculto.pengu"), "solo_ignorado = -> int\n  0\n");
      }

      const result = run(root);
      expect(result.exit_code).toBe(0);
      expect(result.output).not.toContain("oculto.test.pengu");
      expect(result.output).not.toContain("solo_test");
      expect(result.output).not.toContain("solo_ignorado");
      expect(result.output).not.toContain("oculto.pengu");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("sin fuentes es un error", () => {
    const root = project();
    try {
      const result = run(root);
      expect(result.exit_code).toBe(1);
      expect(result.output).toContain("no se encontraron archivos .pengu");
      expect(result.output).not.toContain(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("un directorio inexistente y un archivo son errores de uso", () => {
    const root = project();
    try {
      const missing = run(root, ["no-existe"]);
      expect(missing.exit_code).toBe(1);
      expect(missing.output).toContain("no existe el directorio");

      write(root, "uno.pengu", "x = -> int\n  1\n");
      const file = run(root, ["uno.pengu"]);
      expect(file.exit_code).toBe(1);
      expect(file.output).toContain("no es un directorio");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("un error de parseo se reporta con su archivo relativo", () => {
    const root = project();
    try {
      write(root, "roto.pengu", 'main = -> void\n  texto = "sin cerrar\n');
      const result = run(root);
      expect(result.exit_code).toBe(1);
      expect(result.output).toContain("roto.pengu:");
      expect(result.output).not.toContain(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("un manifiesto inválido se reporta", () => {
    const root = project();
    try {
      write(root, "pengu.toml", "[package]\nname = \"demo-lib\"\n");
      write(root, "src/lib.pengu", "x = -> int\n  1\n");
      const result = run(root);
      expect(result.exit_code).toBe(1);
      expect(result.output).toContain("E0310");
      expect(result.output).not.toContain(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("sin manifiesto genera una referencia sin metadatos", () => {
    const root = project();
    try {
      write(root, "uno.pengu", "-- Único módulo.\n\nx = -> int\n  1\n");
      const result = run(root);
      expect(result.exit_code).toBe(0);
      expect(result.output).toContain("# API del proyecto");
      expect(result.output).toContain("No se encontró `pengu.toml`");
      expect(result.output).toContain("## `uno.pengu`");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("--out no sobrescribe sin --force", () => {
    const root = sample_project();
    try {
      mkdirSync(join(root, "docs"), { recursive: true });
      const first = run(root, ["--out", "docs/API.md"]);
      expect(first.exit_code).toBe(0);
      expect(first.output).toContain("API escrita en «docs/API.md»");

      const out = join(root, "docs", "API.md");
      const generated = readFileSync(out, "utf8");
      expect(generated).toContain("# API de `demo-lib`");
      expect(generated).not.toContain(root);

      writeFileSync(out, "previo\n");
      const second = run(root, ["--out", "docs/API.md"]);
      expect(second.exit_code).toBe(1);
      expect(second.output).toContain("ya existe");
      expect(readFileSync(out, "utf8")).toBe("previo\n");

      const forced = run(root, ["--out", "docs/API.md", "--force"]);
      expect(forced.exit_code).toBe(0);
      expect(readFileSync(out, "utf8")).toBe(generated);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("--out sin ruta es un error de uso", () => {
    const root = sample_project();
    try {
      const result = run(root, ["--out"]);
      expect(result.exit_code).toBe(1);
      expect(result.output).toContain("`--out` necesita una ruta");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("--force sin --out es un error de uso", () => {
    const root = sample_project();
    try {
      const result = run(root, ["--force"]);
      expect(result.exit_code).toBe(1);
      expect(result.output).toContain("`--force` solo tiene sentido con `--out`");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("un archivo de salida inexistente en un directorio inexistente explica el fallo", () => {
    const root = sample_project();
    try {
      expect(existsSync(join(root, "docs"))).toBe(false);
      const result = run(root, ["--out", "docs/API.md"]);
      expect(result.exit_code).toBe(1);
      expect(result.output).toContain("no se pudo escribir");
      expect(result.output).not.toContain(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("la CLI despacha `pengu doc` y respeta el código de salida", () => {
    const root = sample_project();
    try {
      const result = spawnSync("bun", ["run", join(process.cwd(), "src/main.ts"), "doc"], {
        cwd: root,
        encoding: "utf8",
      });
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("# API de `demo-lib`");
      expect(result.stdout).not.toContain(root);
      expect(result.stderr).toBe("");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("ayuda de `pengu doc`", () => {
  test("el comando figura en la ayuda general y tiene ayuda propia", () => {
    expect(COMMANDS).toContain("doc");
    expect(main_help()).toContain("pengu doc");
    expect(command_help("doc")).toContain("--out <archivo>");
    expect(command_help("doc")).toContain("--force");
    expect(command_help("doc")).toContain("comentarios");
  });
});

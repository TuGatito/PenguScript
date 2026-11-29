// El AST de una cabecera que incluye cabeceras del sistema trae miles de
// declaraciones y macros ajenas. bindgen debe quedarse solo con lo que declara
// la cabecera enlazada, y aun así poder evaluar macros como UINT16_MAX.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { run_bindgen } from "../../src/cli/bindgen_command.ts";
import { parse_args } from "../../src/cli/args.ts";
import { find_clang } from "../../src/bindgen/clang_ast.ts";

const HEADER = [
  "#ifndef APP_H",
  "#define APP_H",
  "#include <stdint.h>",
  "#include <stdio.h>",
  "#include <pthread.h>",
  "",
  "#define TAMANO (UINT16_MAX)",
  "#define VERSION \"1.2\"",
  "",
  "typedef struct app_event {",
  "  size_t window;",
  "  char* elemento;",
  "} app_event;",
  "",
  "enum app_modo { MODO_A = 0, MODO_B = 1 };",
  "",
  "size_t app_nueva_ventana(void);",
  "void app_mostrar(size_t window, const char* contenido);",
  "int app_leer(app_event* e, size_t index);",
  "",
  "#endif",
  "",
].join("\n");

describe("bindgen con cabeceras del sistema", () => {
  test("solo emite las declaraciones y macros de la cabecera", () => {
    if (find_clang() === undefined) return;
    const dir = mkdtempSync(join(tmpdir(), "pengu-system-"));
    try {
      const header = join(dir, "app.h");
      writeFileSync(header, HEADER);
      const out = join(dir, "app.d.pengu");
      const result = run_bindgen(parse_args(["bindgen", header, "--out", out, "--realm", "app"]));
      expect(result.exit_code).toBe(0);

      const text = readFileSync(out, "utf8");
      // Declaraciones propias.
      expect(text).toContain("app_nueva_ventana = () -> size_t");
      expect(text).toContain("app_mostrar = (window: size_t, contenido: string) -> void");
      expect(text).toContain("app_leer = (e: raw<app_event>, index: size_t) -> int");
      expect(text).toContain("rune app_event");
      expect(text).toContain("omen app_modo");
      // Nada de libc ni de cabeceras incluidas.
      expect(text).not.toContain("printf");
      expect(text).not.toContain("isalnum");
      expect(text).not.toContain("pthread_");
      expect(text).not.toContain("__assert");
      // Macros: la propia se evalúa con la tabla del sistema, pero UINT16_MAX
      // no se emite (colisionaría con el preprocesador de C++).
      expect(text).toContain("define TAMANO: int = 65535");
      expect(text).toContain('define VERSION: string = "1.2"');
      expect(text).not.toContain("define UINT16_MAX");
      // Los typedefs del sistema no se traducen a echo.
      expect(text).not.toContain("echo size_t");
      expect(text).not.toContain("echo uint");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("una cabecera rota explica qué dijo clang", () => {
    if (find_clang() === undefined) return;
    const dir = mkdtempSync(join(tmpdir(), "pengu-error-"));
    try {
      const header = join(dir, "rota.h");
      writeFileSync(header, '#include "no_existe_en_esta_ruta.h"\nint f(void);\n');
      const result = run_bindgen(parse_args(["bindgen", header, "--realm", "rota"]));
      expect(result.exit_code).toBe(1);
      expect(result.output).toContain("pengu bindgen: clang falló al analizar");
      expect(result.output).toContain("no_existe_en_esta_ruta.h");
      expect(result.output).toContain("-I");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

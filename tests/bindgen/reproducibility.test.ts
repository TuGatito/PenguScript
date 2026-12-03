// F9: un `.d.pengu` es un artefacto comprometido. Bindgen debe ser
// reproducible byte a byte y `--check` debe detectar cualquier deriva sin
// reescribir el archivo.
//
// El fixture mezcla callback, buffer `char *`, unión, struct, bitfields,
// array y constantes: las categorías que el contrato de bindings promete.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run_bindgen } from "../../src/cli/bindgen_command.ts";
import { parse_args } from "../../src/cli/args.ts";
import { find_clang } from "../../src/bindgen/clang_ast.ts";
import { parse_text } from "../../src/frontend/parser.ts";

const header = join(import.meta.dir, "..", "fixtures", "native", "bridge.h");

function bindgen(out: string, check = false): ReturnType<typeof run_bindgen> {
  const args = ["bindgen", header, "--out", out, "--realm", "bridge"];
  if (check) args.push("--check");
  return run_bindgen(parse_args(args));
}

describe("reproducibilidad de bindgen", () => {
  test("dos ejecuciones producen el mismo archivo y el resultado parsea", () => {
    if (find_clang() === undefined) return;
    const dir = mkdtempSync(join(tmpdir(), "pengu-repro-"));
    try {
      const first = join(dir, "primero.d.pengu");
      const second = join(dir, "segundo.d.pengu");

      const first_run = bindgen(first);
      expect(first_run.exit_code).toBe(0);
      const second_run = bindgen(second);
      expect(second_run.exit_code).toBe(0);

      const original = readFileSync(first, "utf8");
      const repeated = readFileSync(second, "utf8");
      expect(repeated).toBe(original);

      // El fixture cubre las categorías del contrato, no solo funciones.
      for (const needle of [
        "callback BridgeCallback",
        "mut destino: ref<ffi::CString>",
        "bits 1 activo: uint32_t",
        "bits 3 nivel: uint32_t",
        "meld BridgeValue",
        "etiqueta: array<char, 8>",
        "define BRIDGE_VERSION: int = 3",
      ]) {
        expect(original).toContain(needle);
      }
      expect(parse_text(first, original).diagnostics).toEqual([]);

      const check = bindgen(first, true);
      expect(check.exit_code).toBe(0);
      expect(check.output).toContain("al día");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  test("--check detecta un archivo manipulado y no lo reescribe", () => {
    if (find_clang() === undefined) return;
    const dir = mkdtempSync(join(tmpdir(), "pengu-repro-"));
    try {
      const out = join(dir, "bridge.d.pengu");
      const generated = bindgen(out);
      expect(generated.exit_code).toBe(0);

      const original = readFileSync(out, "utf8");
      const tampered = original.replace(
        "bridge_medir = (texto: string) -> int",
        "bridge_medir = (texto: raw<char>) -> int",
      );
      // Si el fixture cambia y el reemplazo no encuentra la firma, el test
      // debe fallar aquí y no dar una falsa sensación de cobertura.
      expect(tampered).not.toBe(original);
      writeFileSync(out, tampered, "utf8");

      const check = bindgen(out, true);
      expect(check.exit_code).toBe(1);
      expect(check.output).toContain("desactualizado");
      expect(readFileSync(out, "utf8")).toBe(tampered);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

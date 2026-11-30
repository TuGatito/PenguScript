import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run_bindgen } from "../../src/cli/bindgen_command.ts";
import { parse_args } from "../../src/cli/args.ts";
import { parse_text } from "../../src/frontend/parser.ts";
import { find_clang } from "../../src/bindgen/clang_ast.ts";

const fixtures = new URL("../fixtures/native", import.meta.url).pathname;
const out = join(fixtures, "demo.d.pengu");

describe("bindgen", () => {
  test("genera enlaces a partir de una cabecera C", () => {
    if (find_clang() === undefined) return;
    const result = run_bindgen(parse_args(["bindgen", fixtures + "/demo.h", "--out", out, "--realm", "demo"]));
    expect(result.exit_code).toBe(0);
    const text = readFileSync(out, "utf8");
    expect(text).toContain("realm demo");
    expect(text).toContain("suma = (a: double, b: double) -> double");
    expect(text).toContain("contar = (texto: string) -> int");
    expect(text).toContain("maximo = (a: int, b: int) -> int");
    // G2: una keyword de PenguScript en un parámetro se sufija con `_`.
    expect(text).toContain("SetWindowState = (flags_: uint32_t) -> void");
    // G4: los enteros de C se mapean a tipos de ancho fijo (LP64).
    expect(text).toContain("suma_grande = (a: uint64_t, b: uint64_t) -> uint64_t");
    // Un retorno `const char*` se declara como `string`.
    expect(text).toContain("nombre_del_programa = () -> string");

    const parsed = parse_text(out, text);
    expect(parsed.diagnostics).toEqual([]);
    rmSync(out);
  });

  test("los -I llegan a clang y no se comen el archivo de salida", () => {
    // -I sirve para que la cabecera compile; las declaraciones de las
    // cabeceras incluidas no se re-emiten (para reutilizarlas se usa --base).
    if (find_clang() === undefined) return;
    const includes = join(fixtures, "includes");
    const target = join(fixtures, "usa_include.d.pengu");
    const args = parse_args([
      "bindgen",
      join(fixtures, "usa_include.h"),
      "-I",
      includes,
      "--out",
      target,
      "--realm",
      "incluye",
    ]);
    expect(args.include_dirs).toEqual([includes]);
    expect(args.positionals).toEqual([join(fixtures, "usa_include.h")]);

    const result = run_bindgen(args);
    expect(result.exit_code).toBe(0);
    const text = readFileSync(target, "utf8");
    expect(text).toContain("usa_base = () -> int");
    // base.h vino por #include: es otro módulo y no se copia aquí.
    expect(text).not.toContain("base_valor");
    rmSync(target);
  });

  test("--include pre-incluye cabeceras y --base cualifica sus alias", () => {
    if (find_clang() === undefined) return;
    const dir = mkdtempSync(join(tmpdir(), "pengu-preinclude-"));
    try {
      const base = join(fixtures, "preinclude/base.h");
      const usa = join(fixtures, "preinclude/usa_preinclude.h");
      const base_out = join(dir, "base.d.pengu");
      const out = join(dir, "usa.d.pengu");

      const base_run = run_bindgen(parse_args(["bindgen", base, "--realm", "base", "--out", base_out]));
      expect(base_run.exit_code).toBe(0);

      // Sin -include, clang no conoce Camera y la cabecera falla; el flag se
      // pasa a clang tal cual, como rcamera.h/raygui.h esperan raylib.h.
      const args = parse_args([
        "bindgen",
        usa,
        "--include",
        base,
        "--base",
        base,
        "--base-realm",
        "base",
        "--base-module",
        "./base.d",
        "--realm",
        "consumer",
        "--out",
        out,
      ]);
      expect(args.preincludes).toEqual([base]);
      const result = run_bindgen(args);
      expect(result.exit_code).toBe(0);
      const text = readFileSync(out, "utf8");
      expect(text).toContain("camera_identity = () -> base::Camera3D");
      // El alias Camera → Camera3D se resuelve contra el tipo de la base.
      expect(text).toContain("camera_x = (camera: base::Camera3D) -> float");
      expect(text).not.toContain("base::Camera)");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

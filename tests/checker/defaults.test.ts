// Valores por defecto: orden, inferencia, restricciones y posición.

import { describe, expect, test } from "bun:test";
import { parse_text } from "../../src/frontend/parser.ts";
import { check_program } from "../../src/semantic/checker.ts";
import { make_sink } from "../../src/diagnostics/sink.ts";
import type { ModuleInfo } from "../../src/semantic/module_info.ts";
import type { PenguType } from "../../src/semantic/types.ts";

interface Checked {
  readonly codes: readonly string[];
  readonly messages: readonly string[];
  readonly module: ModuleInfo;
}

function check(text: string): Checked {
  const parsed = parse_text("defaults.pengu", text);
  const sink = make_sink({ max: 100 });
  for (const diagnostic of parsed.diagnostics) sink.add(diagnostic);
  const module = check_program("defaults.pengu", parsed.program, sink);
  return {
    codes: sink.diagnostics.map((item) => item.code),
    messages: sink.diagnostics.map((item) => item.message),
    module,
  };
}

function param_types(module: ModuleInfo, name: string): readonly PenguType[] {
  const info = module.functions.get(name);
  if (info === undefined) throw new Error(`no existe la función «${name}»`);
  return info.params.map((param) => param.type);
}

describe("valores por defecto", () => {
  test("infiere el tipo de un parámetro sin anotación desde su default", () => {
    const result = check(`sum = (x: int = 100, y = x + 1000) -> int\n  x + y\n`);
    expect(result.codes).toEqual([]);
    expect(param_types(result.module, "sum")).toEqual([
      { kind: "primitive", name: "int" },
      { kind: "primitive", name: "int" },
    ]);
  });

  test("infiere el tipo de un default literal", () => {
    const result = check(`saluda = (nombre = "mundo") -> string\n  nombre\n`);
    expect(result.codes).toEqual([]);
    expect(param_types(result.module, "saluda")).toEqual([
      { kind: "primitive", name: "string" },
    ]);
  });

  test("rechaza un parámetro obligatorio después de uno con default", () => {
    const result = check(`f = (x: int = 1, y: int) -> int\n  x + y\n`);
    expect(result.codes).toContain("E0208");
    expect(result.messages.join("\n")).toContain("debe tener valor por defecto");
  });

  test("acepta un variádico final después de un default", () => {
    const result = check(`f = (x: int = 1, ...resto: int) -> size_t\n  #resto\n`);
    expect(result.codes).toEqual([]);
  });

  test("rechaza un default ambiguo sin anotación", () => {
    const result = check(`f = (x = []) -> int\n  1\n`);
    expect(result.codes).toContain("E0508");
    expect(result.messages.join("\n")).toContain("no se puede inferir");
  });

  test("acepta un default de tipo opcional", () => {
    const result = check(`f = (x: int? = none) -> int\n  1\n`);
    expect(result.codes).toEqual([]);
  });

  test("rechaza defaults en un callback C", () => {
    const result = check(`callback Cb = (x: int = 1) -> void\n`);
    expect(result.codes).toContain("E0208");
  });

  test("un constructor con defaults exige solo los argumentos obligatorios", () => {
    const result = check(`
rune Caja
  valor: int
  doble: int
  constructor(valor: int = 10, doble = valor * 2)
    @valor = valor
    @doble = doble

main = ->
  const c = Caja()
`);
    expect(result.codes).toEqual([]);
  });
});

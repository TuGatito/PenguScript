// `defer`: gramática, restricciones de control y uso de valores movidos.

import { describe, expect, test } from "bun:test";
import { parse_text } from "../../src/frontend/parser.ts";
import { check_program } from "../../src/semantic/checker.ts";
import { make_sink } from "../../src/diagnostics/sink.ts";

interface Checked {
  readonly codes: readonly string[];
  readonly messages: readonly string[];
}

function check(text: string): Checked {
  const parsed = parse_text("defer.pengu", text);
  const sink = make_sink({ max: 100 });
  for (const diagnostic of parsed.diagnostics) sink.add(diagnostic);
  check_program("defer.pengu", parsed.program, sink);
  return {
    codes: sink.diagnostics.map((item) => item.code),
    messages: sink.diagnostics.map((item) => item.message),
  };
}

describe("defer", () => {
  test("acepta una acción en línea y un bloque indentado", () => {
    const result = check(`
main = ->
  mut x = 0
  defer x + 1
  defer
    x += 2
    x += 3
  x
`);
    expect(result.codes).toEqual([]);
  });

  test("rechaza return dentro de un defer", () => {
    const result = check(`
f = -> int
  defer
    return 1
  0
`);
    expect(result.codes).toContain("E0209");
    expect(result.messages.join("\n")).toContain("return");
  });

  test("rechaza un defer anidado", () => {
    const result = check(`
main = ->
  defer
    defer 1
  0
`);
    expect(result.codes).toContain("E0209");
    expect(result.messages.join("\n")).toContain("anidar");
  });

  test("rechaza break y continue que salen del defer", () => {
    const result = check(`
main = ->
  for i in 1..3
    defer
      break
    defer
      continue
  0
`);
    expect(result.codes.filter((code) => code === "E0209").length).toBe(2);
  });

  test("permite break dentro de un bucle declarado en el propio defer", () => {
    const result = check(`
main = ->
  defer
    for i in 1..3
      if i == 2
        break
  0
`);
    expect(result.codes).toEqual([]);
  });

  test("rechaza mover un valor externo dentro del defer", () => {
    const result = check(`
rune Caja
  valor: int
consumir = (c: unique<Caja>) -> int
  c.valor
main = ->
  const c = unique<Caja>(7)
  defer
    consumir(c)
  0
`);
    expect(result.codes).toContain("E0209");
    expect(result.messages.join("\n")).toContain("no puede mover");
  });

  test("E0601 si se mueve una variable que usa un defer activo", () => {
    const moved = check(`
rune Caja
  valor: int
consumir = (c: unique<Caja>) -> int
  c.valor
main = ->
  const c = unique<Caja>(7)
  defer
    c.valor
  consumir(c)
  0
`);
    expect(moved.codes).toContain("E0601");
    expect(moved.messages.join("\n")).toContain("defer");
  });
});

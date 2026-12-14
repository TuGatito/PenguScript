// Comparaciones encadenadas: tipos, cortocircuito y precedencia.

import { describe, expect, test } from "bun:test";
import { parse_text } from "../../src/frontend/parser.ts";
import { check_program } from "../../src/semantic/checker.ts";
import { make_sink } from "../../src/diagnostics/sink.ts";

function check(text: string): { codes: readonly string[]; messages: readonly string[] } {
  const parsed = parse_text("cadena.pengu", text);
  const sink = make_sink({ max: 100 });
  for (const diagnostic of parsed.diagnostics) sink.add(diagnostic);
  check_program("cadena.pengu", parsed.program, sink);
  return {
    codes: sink.diagnostics.map((item) => item.code),
    messages: sink.diagnostics.map((item) => item.message),
  };
}

describe("comparaciones encadenadas", () => {
  test("acepta cadenas de dos y tres operadores", () => {
    const result = check(`main = ->
  a = 1 < 2 < 3
  b = 3 > 2 >= 2
  a and b
`);
    expect(result.codes).toEqual([]);
  });

  test("acepta cadenas con aritmética en los extremos", () => {
    const result = check(`main = ->
  x = 1
  0 <= x + 1 < 10
`);
    expect(result.codes).toEqual([]);
  });

  test("rechaza un par de tipos no comparables", () => {
    const result = check(`main = ->
  1 < "dos" < 3
`);
    expect(result.codes).toContain("E0501");
    expect(result.messages.join("\n")).toContain("no compara");
  });

  test("`a < b == true` no se encadena", () => {
    const result = check(`main = ->
  1 < 2 == true
`);
    expect(result.codes).toEqual([]);
  });

  test("los paréntesis permiten comparar el booleano resultante", () => {
    const result = check(`main = ->
  (1 < 2) == true
`);
    expect(result.codes).toEqual([]);
  });
});

// `?`: propagación de Result y opcionales, con diagnósticos claros.

import { describe, expect, test } from "bun:test";
import { parse_text } from "../../src/frontend/parser.ts";
import { check_program } from "../../src/semantic/checker.ts";
import { make_sink } from "../../src/diagnostics/sink.ts";

function check(text: string): { codes: string[]; messages: string[] } {
  const parsed = parse_text("try.pengu", text);
  const sink = make_sink({ max: 100 });
  for (const diagnostic of parsed.diagnostics) sink.add(diagnostic);
  check_program("try.pengu", parsed.program, sink);
  return {
    codes: sink.diagnostics.map((item) => item.code),
    messages: sink.diagnostics.map((item) => item.message),
  };
}

const RESULT = `
rune Result<T, E>
  dato: T?
  fallo: E?
  constructor(dato: T?, fallo: E?)
    @dato = dato
    @fallo = fallo
ok = <T, E>(valor: T) -> Result<T, E>
  mut r: Result<T, E> = Result<T, E>(valor, none)
  r
`;

describe("propagación con ?", () => {
  test("acepta Result en una función que devuelve Result", () => {
    const result = check(`${RESULT}
f = -> Result<int, string>
  const v = g()?
  ok<int, string>(v)
g = -> Result<int, string>
  ok<int, string>(1)
`);
    expect(result.codes).toEqual([]);
  });

  test("acepta opcionales en una función que devuelve opcional", () => {
    const result = check(`
f = -> int?
  const v = g()?
  v + 1
g = -> int?
  none
`);
    expect(result.codes).toEqual([]);
  });

  test("rechaza ? sobre un tipo que no es Result ni opcional", () => {
    const result = check(`
f = -> int
  1?
`);
    expect(result.codes).toContain("E0520");
  });

  test("rechaza propagar Result en una función que no devuelve Result", () => {
    const result = check(`${RESULT}
f = -> int
  const v = g()?
  v
g = -> Result<int, string>
  ok<int, string>(1)
`);
    expect(result.codes).toContain("E0520");
  });

  test("rechaza un Result con tipo de error distinto", () => {
    const result = check(`${RESULT}
f = -> Result<int, int>
  const v = g()?
  ok<int, int>(v)
g = -> Result<int, string>
  ok<int, string>(1)
`);
    expect(result.codes).toContain("E0501");
  });

  test("rechaza ? dentro de un defer", () => {
    const result = check(`${RESULT}
f = -> Result<int, string>
  defer
    const v = g()?
  ok<int, string>(1)
g = -> Result<int, string>
  ok<int, string>(1)
`);
    expect(result.codes).toContain("E0209");
  });
});

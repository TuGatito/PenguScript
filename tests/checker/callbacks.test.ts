// Un `callback` es un puntero a función C: solo los valores sin captura
// (símbolos de nivel superior) pueden cruzar esa frontera.

import { describe, expect, test } from "bun:test";
import { parse_text } from "../../src/frontend/parser.ts";
import { check_program } from "../../src/semantic/checker.ts";
import { make_sink } from "../../src/diagnostics/sink.ts";

function check(text: string): readonly string[] {
  const parsed = parse_text("test.pengu", text);
  const sink = make_sink({ max: 100 });
  for (const diagnostic of parsed.diagnostics) sink.add(diagnostic);
  check_program("test.pengu", parsed.program, sink);
  return sink.diagnostics.map((item) => item.code);
}

const EXTERN = [
  "callback Fn = (x: int) -> int",
  "",
  'extern "C"',
  "  aplicar = (cb: Fn, x: int) -> int",
  "",
].join("\n");

describe("callbacks", () => {
  test("una función de nivel superior encaja en un callback", () => {
    const codes = check([
      EXTERN,
      "doble = (x: int) -> int",
      "  x * 2",
      "",
      "main = -> void",
      "  unsafe",
      "    aplicar(doble, 3)",
    ].join("\n"));
    expect(codes).toEqual([]);
  });

  test("también en inicializaciones y con firmas string", () => {
    const codes = check([
      "callback Length = (texto: string) -> size_t",
      "",
      'extern "C"',
      "  medir = (cb: Length, texto: string) -> size_t",
      "",
      "longitud = (texto: string) -> size_t",
      "  #texto",
      "",
      "main = -> void",
      "  cb: Length = longitud",
      "  unsafe",
      '    medir(cb, "pengu")',
    ].join("\n"));
    expect(codes).toEqual([]);
  });

  test("un valor local no cruza aunque su firma coincida", () => {
    const codes = check([
      EXTERN,
      "main = -> void",
      "  doble = (x: int) -> int",
      "    x * 2",
      "  unsafe",
      "    aplicar(doble, 3)",
    ].join("\n"));
    expect(codes).toContain("E0501");
  });

  test("un literal sin capturas cruza", () => {
    const codes = check([
      EXTERN,
      "main = -> void",
      "  unsafe",
      "    aplicar((x: int) -> int",
      "      x + 1",
      "    , 3)",
    ].join("\n"));
    expect(codes).toEqual([]);
  });

  test("un literal que captura se rechaza con E0519", () => {
    const codes = check([
      EXTERN,
      "main = -> void",
      "  base = 10",
      "  unsafe",
      "    aplicar((x: int) -> int",
      "      x + base",
      "    , 3)",
    ].join("\n"));
    expect(codes).toContain("E0519");
  });

  test("una firma distinta no cruza", () => {
    const codes = check([
      EXTERN,
      "doble = (x: int, y: int) -> int",
      "  x + y",
      "",
      "main = -> void",
      "  unsafe",
      "    aplicar(doble, 3)",
    ].join("\n"));
    expect(codes).toContain("E0501");
  });
});

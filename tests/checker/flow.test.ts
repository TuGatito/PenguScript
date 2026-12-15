// Fase 2: los movimientos siguen el flujo de control, no el orden textual.
// Una rama que retorna no contamina el camino que continúa y reasignar un
// `unique<T>` lo deja utilizable de nuevo.

import { describe, expect, test } from "bun:test";
import { parse_text } from "../../src/frontend/parser.ts";
import { check_program } from "../../src/semantic/checker.ts";
import { make_sink } from "../../src/diagnostics/sink.ts";

function codes(text: string): readonly string[] {
  const parsed = parse_text("flow.pengu", text);
  const sink = make_sink({ max: 100 });
  for (const diagnostic of parsed.diagnostics) sink.add(diagnostic);
  check_program("flow.pengu", parsed.program, sink);
  return sink.diagnostics.map((item) => item.code);
}

function expect_ok(text: string): void {
  expect(codes(text)).toEqual([]);
}

function expect_code(text: string, code: string): void {
  expect(codes(text)).toContain(code);
}

const PREFIX = `rune Caja
  valor: int

consumir = (c: unique<Caja>) -> int
  c.valor
`;

describe("flujo de movimientos", () => {
  test("mover en ambas ramas de un if deja el valor movido al unir", () => {
    expect_code(
      `${PREFIX}
probar = (cond: bool) -> int
  const caja = unique<Caja>(1)
  if cond
    consumir(caja)
  else
    consumir(caja)
  consumir(caja)
  0
`,
      "E0601",
    );
  });

  test("mover en una sola rama cuenta como movido al continuar", () => {
    expect_code(
      `${PREFIX}
probar = (cond: bool) -> int
  const caja = unique<Caja>(1)
  if cond
    consumir(caja)
  consumir(caja)
  0
`,
      "E0601",
    );
  });

  test("una rama que retorna no contamina el camino que sigue", () => {
    expect_ok(
      `${PREFIX}
probar = (cond: bool) -> int
  const caja = unique<Caja>(1)
  if cond
    consumir(caja)
    return 1
  consumir(caja)
  0
`,
    );
  });

  test("mover el mismo valor en ramas excluyentes no es un falso E0601", () => {
    expect_ok(
      `${PREFIX}
probar = (cond: bool) -> int
  const caja = unique<Caja>(1)
  if cond
    consumir(caja)
  else
    consumir(caja)
  0
`,
    );
  });

  test("reasignar un unique lo vuelve a inicializar", () => {
    expect_ok(
      `${PREFIX}
main = ->
  mut caja = unique<Caja>(1)
  consumir(caja)
  caja = unique<Caja>(2)
  consumir(caja)
`,
    );
  });

  test("un movimiento dentro de un bucle puede haberse ejecutado al salir", () => {
    expect_code(
      `${PREFIX}
probar = (cond: bool) -> int
  const caja = unique<Caja>(1)
  while cond
    consumir(caja)
    break
  consumir(caja)
  0
`,
      "E0601",
    );
  });
});

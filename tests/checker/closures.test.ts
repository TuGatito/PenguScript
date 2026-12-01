// Fase 2: las closures capturan por copia. Pueden escapar, pero no pueden
// quedarse con referencias, `@`, valores move-only ni mutar el original.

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

describe("captura de closures", () => {
  test("capturar un local por copia y devolver la closure es seguro", () => {
    expect(
      check(
        `make = -> function<() -> int>
  x = 41
  () -> int
    x + 1
`,
      ),
    ).toEqual([]);
  });

  test("una lambda anidada captura en cada nivel que la rodea", () => {
    expect(
      check(
        `main = ->
  x = 7
  outer = () -> function<() -> int>
    () -> int
      x
  outer()
`,
      ),
    ).toEqual([]);
  });

  test("una variable local de la lambda no se captura", () => {
    expect(
      check(
        `main = ->
  outer = () -> int
    x = 5
    inner = () -> int
      x
    inner()
  outer()
`,
      ),
    ).toEqual([]);
  });

  test("dos campos del mismo rune copiable no se confunden con un ciclo", () => {
    expect(
      check(
        `rune Punto
  x: int
  y: int

rune Par
  a: Punto
  b: Punto

main = ->
  p = Punto(1, 2)
  par = Par(p, p)
  f = () -> Par
    par
  f()
`,
      ),
    ).toEqual([]);
  });

  test("capturar una referencia es E0607", () => {
    expect(
      check(
        `main = ->
  mut x = 1
  r = ref(x)
  f = () -> int
    r
  f()
`,
      ),
    ).toContain("E0607");
  });

  test("capturar «@» es E0607", () => {
    expect(
      check(
        `rune S
  x: int
  constructor(x: int)

enchanting S
  make = -> function<() -> int>
    () -> int
      @x

main = ->
  s = S(3)
  s.make()
`,
      ),
    ).toContain("E0607");
  });

  test("capturar un omen con payload move-only es E0607", () => {
    expect(
      check(
        `omen Valor
  Caja(unique<int>)

main = ->
  v = Caja(unique<int>(1))
  f = () -> Valor
    v
  f()
`,
      ),
    ).toContain("E0607");
  });

  test("capturar un unique es E0607", () => {
    expect(
      check(
        `rune Caja
  x: int

main = ->
  caja = unique<Caja>(1)
  f = () -> unique<Caja>
    caja
  f()
`,
      ),
    ).toContain("E0607");
  });

  test("mutar un contenedor capturado por método es E0608", () => {
    expect(
      check(
        `main = ->
  mut xs = [1, 2]
  f = () -> void
    xs.push(3)
  f()
`,
      ),
    ).toContain("E0608");
  });

  test("pasar una captura como argumento mut es E0608", () => {
    expect(
      check(
        `sumar = (mut x: int) -> void
  x += 1

main = ->
  mut x = 0
  f = () -> void
    sumar(mut x)
  f()
`,
      ),
    ).toContain("E0608");
  });

  test("iterar con mut sobre una captura es E0608", () => {
    expect(
      check(
        `main = ->
  mut xs = [1, 2]
  f = () -> void
    for mut x in xs
      x = x
  f()
`,
      ),
    ).toContain("E0608");
  });

  test("tomar una referencia a una captura es E0608", () => {
    expect(
      check(
        `main = ->
  x = 5
  f = () -> ref<int>
    ref(x)
  f()
`,
      ),
    ).toContain("E0608");
  });

  test("capturar un atomic no copiable es E0607", () => {
    expect(
      check(
        `f = (a: atomic<int>) -> function<() -> int>
  () -> int
    a.load()
`,
      ),
    ).toContain("E0607");
  });

  test("capturar una rune con destructor es E0607", () => {
    expect(
      check(
        `rune Recurso
  id: int
  destructor
    pass

main = ->
  recurso = Recurso(1)
  f = () -> Recurso
    recurso
  f()
`,
      ),
    ).toContain("E0607");
  });

  test("un campo unique heredado también impide capturar la rune", () => {
    expect(
      check(
        `rune Base
  recurso: unique<int>

rune Hija heir Base
  id: int

main = ->
  hija = Hija(unique<int>(1), 2)
  f = () -> Hija
    hija
  f()
`,
      ),
    ).toContain("E0607");
  });

  test("mutar una variable capturada es E0608", () => {
    expect(
      check(
        `main = ->
  mut total = 0
  f = () -> void
    total = 1
  f()
`,
      ),
    ).toContain("E0608");
  });

  test("mutar una variable local de la lambda sigue permitido", () => {
    expect(
      check(
        `main = ->
  f = () -> int
    mut x = 1
    x = 2
    x
  f()
`,
      ),
    ).toEqual([]);
  });
});

// Fase A: los diagnósticos de seguridad E0601–E0609 tienen código, mensaje y
// disparador estables. Si una regla cambia de código o de texto sin actualizar
// el contrato, este test falla antes de que la promesa quede ambigua.

import { describe, expect, test } from "bun:test";
import { parse_text } from "../../src/frontend/parser.ts";
import { check_program } from "../../src/semantic/checker.ts";
import { make_sink } from "../../src/diagnostics/sink.ts";

interface DiagnosticShape {
  readonly code: string;
  readonly message: string;
}

function diagnostics(text: string): readonly DiagnosticShape[] {
  const parsed = parse_text("golden.pengu", text);
  const sink = make_sink({ max: 100 });
  for (const diagnostic of parsed.diagnostics) sink.add(diagnostic);
  check_program("golden.pengu", parsed.program, sink);
  return sink.diagnostics.map((item) => ({ code: item.code, message: item.message }));
}

const CASES: readonly { readonly name: string; readonly code: string; readonly message: string; readonly source: string }[] = [
  {
    name: "E0601 uso después de mover",
    code: "E0601",
    message: "«caja» se usó después de moverse",
    source: `rune Caja
  valor: int
consumir = (c: unique<Caja>) -> int
  c.valor
main = ->
  caja = unique<Caja>(1)
  consumir(caja)
  consumir(caja)
`,
  },
  {
    name: "E0602 mutación con préstamo activo",
    code: "E0602",
    message: "no se puede modificar «x» mientras existe un préstamo activo",
    source: `main = ->
  mut x = 1
  r = ref(x)
  x = 2
`,
  },
  {
    name: "E0603 conversión estrecha sin unsafe",
    code: "E0603",
    message: "la conversión de «double» a «int» requiere «unsafe»",
    source: `main = ->
  n = 3.5 as int
`,
  },
  {
    name: "E0604 mutación estructural durante for",
    code: "E0604",
    message: "no se puede modificar «xs» mientras se recorre con «for»",
    source: `main = ->
  mut xs = [1, 2, 3]
  for x in xs
    xs.push(4)
`,
  },
  {
    name: "E0605 devolver ref de un local",
    code: "E0605",
    message: "la referencia devuelta puede apuntar a «x», que no sobrevive al retorno",
    source: `f = -> ref<int>
  x = 5
  ref(x)
`,
  },
  {
    name: "E0606 préstamo que cruza await",
    code: "E0606",
    message: "«texto» sigue prestado cuando la tarea se suspende",
    source: `async esperar = () -> void
  pass

async leer = (texto: ref<string>) -> string
  r = ref(texto)
  await esperar()
  *r
`,
  },
  {
    name: "E0607 capturar una referencia",
    code: "E0607",
    message: "no se puede capturar «r» por valor: es una referencia",
    source: `main = ->
  mut x = 1
  r = ref(x)
  f = () -> int
    r
  f()
`,
  },
  {
    name: "E0608 mutar una captura por copia",
    code: "E0608",
    message: "no se puede modificar «x» desde una closure: se captura por copia",
    source: `main = ->
  mut x = 1
  f = () -> int
    x = 2
    0
  f()
`,
  },
  {
    name: "E0609 captura no Send",
    code: "E0609",
    message: "la captura «xs» no es segura para un hilo",
    source: `run = (xs: shared<vector<int>>) -> void
  mut t = thread(() -> int
    xs[0]
  )
  t.join()
`,
  },
];

describe("diagnósticos dorados de seguridad", () => {
  for (const item of CASES) {
    test(`${item.name} conserva código y mensaje`, () => {
      const found = diagnostics(item.source);
      expect(found).toContainEqual({ code: item.code, message: item.message });
    });
  }

  test("E0604 no se confunde con E0602", () => {
    const codes = diagnostics(CASES.find((item) => item.code === "E0604")?.source ?? "").map(
      (item) => item.code,
    );
    expect(codes).toContain("E0604");
    expect(codes.filter((code) => code === "E0602")).toEqual([]);
  });

  test("todos los códigos E060x del catálogo tienen un caso dorado", () => {
    const codes = CASES.map((item) => item.code).sort();
    expect(codes).toEqual([
      "E0601",
      "E0602",
      "E0603",
      "E0604",
      "E0605",
      "E0606",
      "E0607",
      "E0608",
      "E0609",
    ]);
  });
});

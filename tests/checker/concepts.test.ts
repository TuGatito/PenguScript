// Conceptos definidos por usuario (`glyph`) e implementaciones (`inscribe`).

import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse_text } from "../../src/frontend/parser.ts";
import { check_program } from "../../src/semantic/checker.ts";
import { make_sink } from "../../src/diagnostics/sink.ts";
import type { Diagnostic } from "../../src/diagnostics/diagnostic.ts";
import { analyze_graph } from "../../src/driver/analyze.ts";

function check(text: string): { codes: string[]; messages: string[]; diagnostics: readonly Diagnostic[] } {
  const parsed = parse_text("conceptos.pengu", text);
  const sink = make_sink({ max: 100 });
  for (const diagnostic of parsed.diagnostics) sink.add(diagnostic);
  check_program("conceptos.pengu", parsed.program, sink);
  return {
    codes: sink.diagnostics.map((item) => item.code),
    messages: sink.diagnostics.map((item) => item.message),
    diagnostics: sink.diagnostics,
  };
}

function analyze_project(files: Readonly<Record<string, string>>): readonly Diagnostic[] {
  const dir = mkdtempSync(join(tmpdir(), "pengu_concept_"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  const sink = make_sink({ max: 100 });
  analyze_graph(join(dir, "main.pengu"), sink);
  return sink.diagnostics;
}

const BASE = `
glyph Mostrable<T>
  mostrar = -> string

rune Punto
  x: int
  y: int

inscribe Mostrable for Punto
  mostrar = -> string
    "(#{@.x}, #{@.y})"

presentar = <T needs Mostrable>(x: T) -> string
  x.mostrar()
`;

describe("conceptos definidos por usuario", () => {
  test("un inscribe válido permite llamar al requisito desde un genérico", () => {
    expect(check(`${BASE}
main = ->
  p = Punto(1, 2)
  presentar(p)
`).codes).toEqual([]);
  });

  test("el parser conserva el concepto, sus requisitos y el inscribe", () => {
    const parsed = parse_text("conceptos.pengu", BASE);
    expect(parsed.diagnostics).toEqual([]);
    const glyph = parsed.program.decls.find((decl) => decl.kind === "concept_decl");
    expect(glyph?.kind === "concept_decl" && glyph.sigil).toBe("T");
    expect(glyph?.kind === "concept_decl" && glyph.requirements[0]?.name).toBe("mostrar");
    const inscribe = parsed.program.decls.find((decl) => decl.kind === "impl_decl");
    expect(inscribe?.kind === "impl_decl" && inscribe.glyph).toBe("Mostrable");
    expect(inscribe?.kind === "impl_decl" && inscribe.target).toBe("Punto");
  });

  test("instanciar sin inscribe da E0513 con una nota accionable", () => {
    const result = check(`
glyph Mostrable<T>
  mostrar = -> string

rune SinImpl
  valor: int

presentar = <T needs Mostrable>(x: T) -> string
  x.mostrar()

main = ->
  presentar(SinImpl(1))
`);
    expect(result.codes).toContain("E0513");
    expect(result.messages.join("\n")).toContain("Mostrable");
    expect(result.diagnostics[0]?.notes?.join("\n") ?? "").toContain("inscribe Mostrable for SinImpl");
  });

  test("un inscribe sin un requisito da E0521", () => {
    const result = check(`
glyph Mostrable<T>
  mostrar = -> string
  etiqueta = -> string

rune Punto
  x: int

inscribe Mostrable for Punto
  mostrar = -> string
    "punto"
`);
    expect(result.codes).toContain("E0521");
    expect(result.messages.join("\n")).toContain("etiqueta");
  });

  test("un método del inscribe con firma distinta da E0521", () => {
    const result = check(`
glyph Mostrable<T>
  mostrar = -> string

rune Punto
  x: int

inscribe Mostrable for Punto
  mostrar = (extra: int) -> string
    "punto"
`);
    expect(result.codes).toContain("E0521");
    expect(result.messages.join("\n")).toContain("no coincide");
  });

  test("un método extra en el inscribe da E0521", () => {
    const result = check(`
glyph Mostrable<T>
  mostrar = -> string

rune Punto
  x: int

inscribe Mostrable for Punto
  mostrar = -> string
    "punto"

  sobra = -> int
    1
`);
    expect(result.codes).toContain("E0521");
    expect(result.messages.join("\n")).toContain("no forma parte");
  });

  test("needs con un concepto inexistente da E0521", () => {
    const result = check(`
f = <T needs Inexistente>(x: T) -> T
  x

main = ->
  f(1)
`);
    expect(result.codes).toContain("E0521");
    expect(result.messages.join("\n")).toContain("Inexistente");
  });

  test("un concepto compuesto exige las capacidades de needs", () => {
    const source = `
glyph Mostrable<T>
  mostrar = -> string

glyph Ficha<T> needs Mostrable
  etiqueta = -> string

rune Punto
  x: int

inscribe Mostrable for Punto
  mostrar = -> string
    "punto"

inscribe Ficha for Punto
  etiqueta = -> string
    "ficha"

resumen = <T needs Ficha>(x: T) -> string
  x.etiqueta()

main = ->
  resumen(Punto(1))
`;
    expect(check(source).codes).toEqual([]);
  });

  test("un concepto compuesto sin la capacidad previa da E0513", () => {
    const result = check(`
glyph Mostrable<T>
  mostrar = -> string

glyph Ficha<T> needs Mostrable
  etiqueta = -> string

rune Punto
  x: int

inscribe Ficha for Punto
  etiqueta = -> string
    "ficha"
`);
    expect(result.codes).toContain("E0513");
  });

  test("los requisitos mut se rechazan en esta versión", () => {
    const result = check(`
glyph Editable<T>
  mut cambiar = (x: int) -> void
`);
    expect(result.codes).toContain("E0208");
    expect(result.messages.join("\n")).toContain("mut");
  });

  test("inscribe sobre algo que no es un rune da E0521", () => {
    const result = check(`
glyph Mostrable<T>
  mostrar = -> string

seal Id = int

inscribe Mostrable for Id
  mostrar = -> string
    "id"
`);
    expect(result.codes).toContain("E0521");
  });

  test("un concepto importado se puede implementar y usar en otro realm", () => {
    const diagnostics = analyze_project({
      "contrato.pengu": `realm contrato
glyph Mostrable<T>
  mostrar = -> string
`,
      "modelo.pengu": `realm modelo
invoke "./contrato" as contrato

rune Punto
  x: int

inscribe contrato::Mostrable for Punto
  mostrar = -> string
    "punto"

presentar = <T needs contrato::Mostrable>(x: T) -> string
  x.mostrar()
`,
      "main.pengu": `realm app
invoke "./contrato" as contrato
invoke "./modelo" as modelo
main = ->
  modelo::presentar(modelo::Punto(1))
`,
    });
    expect(diagnostics.map((item) => item.code)).toEqual([]);
  });
});

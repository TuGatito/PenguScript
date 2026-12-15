// Conceptos definidos por usuario (`concept`) e implementaciones (`impl`).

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
concept Mostrable<T>
  mostrar = -> string

rune Punto
  x: int
  y: int

impl Mostrable for Punto
  mostrar = -> string
    "(#{@.x}, #{@.y})"

presentar = <T needs Mostrable>(x: T) -> string
  x.mostrar()
`;

describe("conceptos definidos por usuario", () => {
  test("un impl válido permite llamar al requisito desde un genérico", () => {
    expect(check(`${BASE}
main = ->
  p = Punto(1, 2)
  presentar(p)
`).codes).toEqual([]);
  });

  test("el parser conserva el concepto, sus requisitos y el impl", () => {
    const parsed = parse_text("conceptos.pengu", BASE);
    expect(parsed.diagnostics).toEqual([]);
    const concept = parsed.program.decls.find((decl) => decl.kind === "concept_decl");
    expect(concept?.kind === "concept_decl" && concept.sigil).toBe("T");
    expect(concept?.kind === "concept_decl" && concept.requirements[0]?.name).toBe("mostrar");
    const impl = parsed.program.decls.find((decl) => decl.kind === "impl_decl");
    expect(impl?.kind === "impl_decl" && impl.concept).toBe("Mostrable");
    expect(impl?.kind === "impl_decl" && impl.target).toBe("Punto");
  });

  test("instanciar sin impl da E0513 con una nota accionable", () => {
    const result = check(`
concept Mostrable<T>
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
    expect(result.diagnostics[0]?.notes?.join("\n") ?? "").toContain("impl Mostrable for SinImpl");
  });

  test("un impl sin un requisito da E0521", () => {
    const result = check(`
concept Mostrable<T>
  mostrar = -> string
  etiqueta = -> string

rune Punto
  x: int

impl Mostrable for Punto
  mostrar = -> string
    "punto"
`);
    expect(result.codes).toContain("E0521");
    expect(result.messages.join("\n")).toContain("etiqueta");
  });

  test("un método del impl con firma distinta da E0521", () => {
    const result = check(`
concept Mostrable<T>
  mostrar = -> string

rune Punto
  x: int

impl Mostrable for Punto
  mostrar = (extra: int) -> string
    "punto"
`);
    expect(result.codes).toContain("E0521");
    expect(result.messages.join("\n")).toContain("no coincide");
  });

  test("un método extra en el impl da E0521", () => {
    const result = check(`
concept Mostrable<T>
  mostrar = -> string

rune Punto
  x: int

impl Mostrable for Punto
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
concept Mostrable<T>
  mostrar = -> string

concept Ficha<T> needs Mostrable
  etiqueta = -> string

rune Punto
  x: int

impl Mostrable for Punto
  mostrar = -> string
    "punto"

impl Ficha for Punto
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
concept Mostrable<T>
  mostrar = -> string

concept Ficha<T> needs Mostrable
  etiqueta = -> string

rune Punto
  x: int

impl Ficha for Punto
  etiqueta = -> string
    "ficha"
`);
    expect(result.codes).toContain("E0513");
  });

  test("los requisitos mut se rechazan en esta versión", () => {
    const result = check(`
concept Editable<T>
  mut cambiar = (x: int) -> void
`);
    expect(result.codes).toContain("E0208");
    expect(result.messages.join("\n")).toContain("mut");
  });

  test("impl sobre algo que no es un rune da E0521", () => {
    const result = check(`
concept Mostrable<T>
  mostrar = -> string

seal Id = int

impl Mostrable for Id
  mostrar = -> string
    "id"
`);
    expect(result.codes).toContain("E0521");
  });

  test("un concepto importado se puede implementar y usar en otro realm", () => {
    const diagnostics = analyze_project({
      "contrato.pengu": `realm contrato
concept Mostrable<T>
  mostrar = -> string
`,
      "modelo.pengu": `realm modelo
invoke "./contrato" as contrato

rune Punto
  x: int

impl contrato::Mostrable for Punto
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

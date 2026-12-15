// Protocolo de iteración personalizada: `iter()` + `next() -> T?`.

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
  const parsed = parse_text("iteradores.pengu", text);
  const sink = make_sink({ max: 100 });
  for (const diagnostic of parsed.diagnostics) sink.add(diagnostic);
  check_program("iteradores.pengu", parsed.program, sink);
  return {
    codes: sink.diagnostics.map((item) => item.code),
    messages: sink.diagnostics.map((item) => item.message),
    diagnostics: sink.diagnostics,
  };
}

function analyze_project(files: Readonly<Record<string, string>>): readonly Diagnostic[] {
  const dir = mkdtempSync(join(tmpdir(), "pengu_iter_"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  const sink = make_sink({ max: 100 });
  analyze_graph(join(dir, "main.pengu"), sink);
  return sink.diagnostics;
}

const BASE = `
rune Rango
  fin: int

rune Cursor
  actual: int
  fin: int

enchanting Rango
  iter = -> Cursor
    Cursor(0, @.fin)

enchanting Cursor
  mut next = -> int?
    if @.actual >= @.fin
      none
    else
      @.actual += 1
      @.actual
`;

describe("iterable personalizado", () => {
  test("acepta un rune con iter() y un cursor con next() -> T?", () => {
    const result = check(`${BASE}
main = ->
  for n in Rango(3)
    n + 1
  const xs = [n * 2 for n in Rango(3)]
`);
    expect(result.codes).toEqual([]);
  });

  test("un tipo sin iter da E0522 con notas", () => {
    const result = check(`
rune Caja
  valor: int

main = ->
  for x in Caja(1)
    x
`);
    expect(result.codes).toContain("E0522");
    expect(result.messages.join("\n")).toContain("no tiene el método «iter»");
    expect(result.diagnostics[0]?.notes?.join("\n") ?? "").toContain("next = -> T?");
  });

  test("un iter que devuelve un no-rune da E0522", () => {
    const result = check(`
rune Rango
  fin: int

enchanting Rango
  iter = -> int
    0

main = ->
  for x in Rango(1)
    x
`);
    expect(result.codes).toContain("E0522");
    expect(result.messages.join("\n")).toContain("debe devolver un rune iterador");
  });

  test("un cursor sin next da E0522", () => {
    const result = check(`
rune Rango
  fin: int

rune Cursor
  actual: int

enchanting Rango
  iter = -> Cursor
    Cursor(0)

main = ->
  for x in Rango(1)
    x
`);
    expect(result.codes).toContain("E0522");
    expect(result.messages.join("\n")).toContain("no tiene el método «next»");
  });

  test("next debe devolver un opcional", () => {
    const result = check(`
rune Rango
  fin: int

rune Cursor
  actual: int

enchanting Rango
  iter = -> Cursor
    Cursor(0)

enchanting Cursor
  next = -> int
    0

main = ->
  for x in Rango(1)
    x
`);
    expect(result.codes).toContain("E0522");
    expect(result.messages.join("\n")).toContain("debe devolver un opcional");
  });

  test("iter no puede ser mut", () => {
    const result = check(`
rune Rango
  fin: int

rune Cursor
  actual: int

enchanting Rango
  mut iter = -> Cursor
    Cursor(0)

enchanting Cursor
  next = -> int?
    none

main = ->
  for x in Rango(1)
    x
`);
    expect(result.codes).toContain("E0522");
    expect(result.messages.join("\n")).toContain("no puede ser «mut»");
  });

  test("un iterable personalizado no admite dos variables", () => {
    const result = check(`${BASE}
main = ->
  for i, n in Rango(3)
    n
`);
    expect(result.codes).toContain("E0522");
    expect(result.messages.join("\n")).toContain("una sola variable");
  });

  test("una comprensión personalizada también rechaza dos variables", () => {
    const result = check(`${BASE}
main = ->
  const xs = [n for i, n in Rango(3)]
`);
    expect(result.codes).toContain("E0522");
  });

  test("iter y next privados no se exponen a otro realm", () => {
    const diagnostics = analyze_project({
      "rango.pengu": `realm rango
rune Rango
  fin: int
rune Cursor
  actual: int
enchanting Rango
  private iter = -> Cursor
    Cursor(0)
enchanting Cursor
  private next = -> int?
    none
`,
      "main.pengu": `realm app
invoke "./rango" as rango
main = ->
  for x in rango::Rango(1)
    x
`,
    });
    expect(diagnostics.map((item) => item.code)).toContain("E0405");
  });
});

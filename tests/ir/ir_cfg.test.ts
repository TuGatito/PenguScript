// Fase B: IR tipada con CFG, dominadores, inicialización/movimientos y drops
// explícitos. Los tests verifican el núcleo de análisis antes de que el
// codegen consuma la IR.

import { describe, expect, test } from "bun:test";
import { parse_text } from "../../src/frontend/parser.ts";
import { check_program } from "../../src/semantic/checker.ts";
import { make_sink } from "../../src/diagnostics/sink.ts";
import { lower_program, analyze_function, analyze_module, dominates, prepare_module } from "../../src/ir/index.ts";
import type { IrBasicBlock, IrFunction, IrVar } from "../../src/ir/index.ts";
import type { ExprNode } from "../../src/frontend/ast.ts";
import type { PenguType } from "../../src/semantic/types.ts";

function lower(text: string): readonly IrFunction[] {
  const parsed = parse_text("ir.pengu", text);
  const sink = make_sink({ max: 100 });
  for (const diagnostic of parsed.diagnostics) sink.add(diagnostic);
  const types = new Map<ExprNode, PenguType>();
  check_program("ir.pengu", parsed.program, sink, { types });
  return lower_program(parsed.program, { types }).functions;
}

function only(text: string, name: string): IrFunction {
  const fn = lower(text).find((item) => item.name === name);
  if (fn === undefined) throw new Error(`no se encontró ${name}`);
  return fn;
}

function block(fn: IrFunction, label: string): IrBasicBlock {
  const found = fn.blocks.find((item) => item.label === label);
  if (found === undefined) throw new Error(`no existe el bloque ${label}`);
  return found;
}

function var_named(fn: IrFunction, name: string): IrVar {
  const found = fn.vars.find((item) => item.name === name);
  if (found === undefined) throw new Error(`no existe la variable ${name}`);
  return found;
}

describe("IR y CFG", () => {
  test("if/else genera ramas, unión alcanzable y dominadores del entry", () => {
    const fn = only(
      `probar = (cond: bool) -> int
  if cond
    1
  else
    2
  0
`,
      "probar",
    );
    const labels = fn.blocks.map((item) => item.label);
    expect(labels).toContain("if_then");
    expect(labels).toContain("if_else");
    expect(labels).toContain("if_join");
    const analysis = analyze_function(fn);
    const join = block(fn, "if_join");
    expect(analysis.reachable.has(join.id)).toBe(true);
    expect(dominates(analysis, fn.entry, join.id)).toBe(true);
    expect(block(fn, "if_then").terminator.kind).toBe("jump");
  });

  test("while genera cabecera, cuerpo y salida con aristas de vuelta", () => {
    const fn = only(
      `bucle = (cond: bool) -> int
  while cond
    pass
  0
`,
      "bucle",
    );
    const header = block(fn, "while_header");
    const body = block(fn, "while_body");
    const exit = block(fn, "while_exit");
    expect(header.terminator.kind).toBe("branch");
    expect(body.terminator.kind).toBe("jump");
    const analysis = analyze_function(fn);
    expect(analysis.predecessors.get(header.id)).toContain(body.id);
    expect(analysis.reachable.has(exit.id)).toBe(true);
  });

  test("detecta un unique movido en una rama y usado al unir", () => {
    const fn = only(
      `rune Caja
  valor: int
consumir = (c: unique<Caja>) -> int
  c.valor
probar = (cond: bool) -> int
  const caja = unique<Caja>(1)
  if cond
    consumir(caja)
  consumir(caja)
  0
`,
      "probar",
    );
    const analysis = analyze_function(fn);
    const messages = analysis.diagnostics.map((item) => item.message);
    expect(messages.some((message) => message.includes("«caja»") && message.includes("después de moverse"))).toBe(true);
  });

  test("una rama que retorna no contamina el camino vivo", () => {
    const fn = only(
      `rune Caja
  valor: int
consumir = (c: unique<Caja>) -> int
  c.valor
probar = (cond: bool) -> int
  const caja = unique<Caja>(1)
  if cond
    consumir(caja)
    return 1
  consumir(caja)
  0
`,
      "probar",
    );
    const analysis = analyze_function(fn);
    expect(analysis.diagnostics).toEqual([]);
  });

  test("drop exacto en orden inverso al salir de un bloque", () => {
    const fn = only(
      `rune Caja
  valor: int
f = -> int
  a = unique<Caja>(1)
  b = unique<Caja>(2)
  a.valor + b.valor
`,
      "f",
    );
    const a = var_named(fn, "a");
    const b = var_named(fn, "b");
    const analysis = analyze_function(fn);
    const executed = analysis.drops.filter((item) => item.executed).map((item) => item.var);
    expect(executed.indexOf(b.id)).toBeLessThan(executed.indexOf(a.id));
    expect(executed.filter((id) => id === a.id).length).toBe(1);
    expect(executed.filter((id) => id === b.id).length).toBe(1);
  });

  test("un valor movido no ejecuta su drop al salir", () => {
    const fn = only(
      `rune Caja
  valor: int
consumir = (c: unique<Caja>) -> int
  c.valor
f = -> int
  caja = unique<Caja>(1)
  consumir(caja)
  0
`,
      "f",
    );
    const caja = var_named(fn, "caja");
    const analysis = analyze_function(fn);
    expect(analysis.diagnostics).toEqual([]);
    const events = analysis.drops.filter((item) => item.var === caja.id);
    expect(events.length).toBeGreaterThan(0);
    expect(events.every((item) => !item.executed)).toBe(true);
  });

  test("análisis sintético detecta uso no inicializado y doble drop", () => {
    const span = { file: "ir.pengu", start: { line: 1, column: 1, offset: 0 }, end: { line: 1, column: 1, offset: 0 } };
    const type = { kind: "primitive", name: "int" } as const;
    const variable: IrVar = { id: 0, name: "x", type, mutable: true, span };
    const fn: IrFunction = {
      name: "f",
      params: [],
      result: type,
      vars: [variable],
      entry: 0,
      span,
      blocks: [
        {
          id: 0,
          label: "entry",
          span,
          instructions: [
            { kind: "effect", description: "use", uses: [variable], span },
            { kind: "declare", var: variable, uses: [], span },
            { kind: "drop", var: variable, span },
            { kind: "drop", var: variable, span },
          ],
          terminator: { kind: "return", uses: [], span },
        },
      ],
    };
    const analysis = analyze_function(fn);
    const codes = analysis.diagnostics.map((item) => item.code);
    expect(codes).toContain("E0610");
    expect(codes).toContain("E0611");
  });
});

describe("resúmenes interprocedurales y diagnósticos IR", () => {
  test("propaga el consumo de parámetros a través de llamadas", () => {
    const parsed = parse_text(
      "ir.pengu",
      `rune Caja
  valor: int
consumir = (c: unique<Caja>) -> int
  c.valor
reutilizar = (c: unique<Caja>) -> int
  consumir(c)
  c.valor
`,
    );
    const types = new Map<ExprNode, PenguType>();
    const sink = make_sink({ max: 100 });
    check_program("ir.pengu", parsed.program, sink, { types });
    const module = lower_program(parsed.program, { types });
    const analysis = analyze_module(module);
    expect(analysis.summaries.get("reutilizar")?.consumes).toEqual([0]);
    const messages = analysis.diagnostics.map((item) => item.message);
    expect(messages.some((message) => message.includes("«c»") && message.includes("después de moverse"))).toBe(true);
  });

  test("los resúmenes insertan moves en el llamador y son idempotentes", () => {
    const parsed = parse_text(
      "ir.pengu",
      `rune Caja
  valor: int
consumir = (c: unique<Caja>) -> int
  c.valor
probar = -> int
  caja = unique<Caja>(1)
  consumir(caja)
  0
`,
    );
    const types = new Map<ExprNode, PenguType>();
    const sink = make_sink({ max: 100 });
    check_program("ir.pengu", parsed.program, sink, { types, ir_diagnostics: false });
    const module = lower_program(parsed.program, { types });
    const probar = module.functions.find((fn) => fn.name === "probar");
    expect(probar).toBeDefined();
    const moves = probar!.blocks.flatMap((item) => item.instructions).filter((item) => item.kind === "move");
    expect(moves.length).toBe(1);
    const again = prepare_module(module);
    expect(again.module).toBe(module);
    const againMoves = again.module.functions
      .find((fn) => fn.name === "probar")!
      .blocks.flatMap((item) => item.instructions)
      .filter((item) => item.kind === "move");
    expect(againMoves.length).toBe(1);
  });

  test("check_program expone la IR y traduce E0610/E0611 al sink", () => {
    const parsed = parse_text(
      "ir.pengu",
      `rune Caja
  valor: int
consumir = (c: unique<Caja>) -> int
  c.valor
probar = (cond: bool) -> int
  const caja = unique<Caja>(1)
  if cond
    consumir(caja)
  consumir(caja)
  0
`,
    );
    const types = new Map<ExprNode, PenguType>();
    const sink = make_sink({ max: 100 });
    let seen = false;
    check_program("ir.pengu", parsed.program, sink, {
      types,
      ir: () => {
        seen = true;
      },
    });
    expect(seen).toBe(true);
    expect(sink.diagnostics.some((item) => item.code === "E0601")).toBe(true);
    expect(sink.diagnostics.some((item) => item.code === "E0611")).toBe(false);
  });
});

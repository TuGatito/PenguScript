// Fase 1: IR semántica versionada, validador estructural, verificador único,
// resúmenes por ID/SCC e intérprete de referencia.

import { describe, expect, test } from "bun:test";
import { parse_text } from "../../src/frontend/parser.ts";
import { check_program } from "../../src/semantic/checker.ts";
import { make_sink } from "../../src/diagnostics/sink.ts";
import { build_typed_unit } from "../../src/semantic/typed_unit.ts";
import { analyze_module, lower_program } from "../../src/ir/index.ts";
import {
  InterpreterError,
  IrInternalError,
  SEMANTIC_IR_FORMAT,
  SEMANTIC_IR_VERSION,
  assert_valid_semantic_ir,
  is_verified_module,
  lower_semantic_unit,
  parse_semantic_ir,
  run_verified,
  serialize_semantic_ir,
  validate_semantic_ir,
  verify_module,
} from "../../src/ir/semantic/index.ts";
import type {
  Rvalue,
  SemanticFunction,
  SemanticIrModule,
  VerifiedModule,
} from "../../src/ir/semantic/index.ts";
import type { Span } from "../../src/util/span.ts";
import type { PenguType } from "../../src/semantic/types.ts";
import type { ExprNode } from "../../src/frontend/ast.ts";

function parse_and_check(text: string, options: { readonly ir_diagnostics?: boolean } = {}): {
  readonly types: Map<ExprNode, PenguType>;
  readonly sink: ReturnType<typeof make_sink>;
} {
  const parsed = parse_text("semantic.pengu", text);
  const sink = make_sink({ max: 200 });
  for (const diagnostic of parsed.diagnostics) sink.add(diagnostic);
  const types = new Map<ExprNode, PenguType>();
  check_program("semantic.pengu", parsed.program, sink, { types, ...options });
  return { types, sink };
}

function lower_source(text: string): { readonly verified: VerifiedModule; readonly sink: ReturnType<typeof make_sink> } {
  const parsed = parse_text("semantic.pengu", text);
  const sink = make_sink({ max: 200 });
  for (const diagnostic of parsed.diagnostics) sink.add(diagnostic);
  const types = new Map<ExprNode, PenguType>();
  const module = check_program("semantic.pengu", parsed.program, sink, { types });
  const unit = build_typed_unit("semantic.pengu", parsed.program, module, types);
  const ir = lower_semantic_unit(unit);
  return { verified: verify_module(ir), sink };
}

function function_named(module: SemanticIrModule, name: string): SemanticFunction {
  const found = module.functions.find((fn) => fn.name === name);
  if (found === undefined) throw new Error(`no existe ${name}`);
  return found;
}

const span: Span = {
  file: "synthetic.pengu",
  start: { line: 1, column: 1, offset: 0 },
  end: { line: 1, column: 1, offset: 0 },
};
const int_type: PenguType = { kind: "primitive", name: "int" };

function synthetic_function(instructions: SemanticFunction["blocks"][number]["instructions"], place_count = 1): SemanticIrModule {
  const locals = Array.from({ length: place_count }, (_, index) => ({
    id: index,
    name: `x${index}`,
    type: int_type,
    mutable: true,
    kind: "local" as const,
    span,
  }));
  const places = locals.map((local) => ({
    id: local.id,
    root: local.id,
    projections: [],
    type: int_type,
    span,
  }));
  const symbols = [{ id: "synthetic.pengu#function:f", name: "f", kind: "function" as const, span }];
  const fn: SemanticFunction = {
    id: "synthetic.pengu#function:f",
    symbol: "synthetic.pengu#function:f",
    name: "f",
    params: [],
    result: int_type,
    locals,
    places,
    blocks: [
      {
        id: 0,
        label: "entry",
        span,
        instructions,
        terminator: { kind: "return", value: null, span },
      },
    ],
    entry: 0,
    span,
    is_unsafe: false,
    is_async: false,
    type_complete: true,
    boundaries: [],
  };
  return { format: SEMANTIC_IR_FORMAT, version: SEMANTIC_IR_VERSION, file: "synthetic.pengu", symbols, functions: [fn] };
}

function literal_init(place: number, value: number): SemanticFunction["blocks"][number]["instructions"][number] {
  const rvalue: Rvalue = { kind: "literal", value, type: int_type };
  return {
    kind: "init",
    place,
    rvalue,
    span,
    safety: "checked",
    boundaries: [],
  };
}

describe("IR semántica: esquema y validación estructural", () => {
  test("serializa y reconstruye sin pérdida con formato y versión fijos", () => {
    const { verified } = lower_source(
      `suma = (a: int, b: int) -> int
  a + b
`,
    );
    const text = serialize_semantic_ir(verified.module);
    const restored = parse_semantic_ir(text);
    expect(restored.format).toBe(SEMANTIC_IR_FORMAT);
    expect(restored.version).toBe(SEMANTIC_IR_VERSION);
    expect(restored).toEqual(verified.module);
    expect(validate_semantic_ir(restored)).toEqual([]);
  });

  test("rechaza una versión de esquema desconocida", () => {
    const { verified } = lower_source(
      `f = -> int
  1
`,
    );
    const data = JSON.parse(serialize_semantic_ir(verified.module)) as Record<string, unknown>;
    data.version = SEMANTIC_IR_VERSION + 1;
    expect(() => parse_semantic_ir(JSON.stringify(data))).toThrow(IrInternalError);
  });

  test("el validador detecta referencias a lugares inexistentes y lo reporta como error interno", () => {
    const module = synthetic_function([
      {
        kind: "use",
        place: 999,
        mode: "read",
        span,
        safety: "checked",
        boundaries: [],
      },
    ]);
    const issues = validate_semantic_ir(module);
    expect(issues.some((issue) => issue.path.includes("place") && issue.message.includes("lugar inexistente"))).toBe(true);
    let caught: unknown;
    try {
      verify_module(module);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(IrInternalError);
    const internal = caught as IrInternalError;
    expect(internal.issues.length).toBeGreaterThan(0);
    expect(internal.ir_json).toContain(SEMANTIC_IR_FORMAT);
  });

  test("prohíbe UNKNOWN en funciones tipadas y lo permite solo marcadas como incompletas", () => {
    const parsed = parse_text(
      "semantic.pengu",
      `f = -> int
  desconocida
`,
    );
    const sink = make_sink({ max: 100 });
    const types = new Map<ExprNode, PenguType>();
    const module = check_program("semantic.pengu", parsed.program, sink, { types });
    const unit = build_typed_unit("semantic.pengu", parsed.program, module, types);
    const ir = lower_semantic_unit(unit);
    const fn = function_named(ir, "f");
    expect(fn.type_complete).toBe(false);
    expect(validate_semantic_ir(ir)).toEqual([]);
    expect(() => assert_valid_semantic_ir(ir, { strict: true })).toThrow(IrInternalError);
    expect(() => verify_module(ir, { strict_types: true })).toThrow(IrInternalError);
  });

  test("rechaza IDs duplicados en bloques y variables", () => {
    const module = synthetic_function([literal_init(0, 1)]);
    const duplicated: SemanticIrModule = {
      ...module,
      functions: module.functions.map((fn) => ({
        ...fn,
        locals: [...fn.locals, ...fn.locals],
      })),
    };
    const issues = validate_semantic_ir(duplicated);
    expect(issues.some((issue) => issue.message.includes("variable local duplicada"))).toBe(true);
  });
});

describe("verificador único de seguridad", () => {
  test("detecta uso tras movimiento a través de ramas y no duplica diagnósticos", () => {
    const text = `rune Caja
  valor: int
consumir = (c: unique<Caja>) -> int
  c.valor
probar = (cond: bool) -> int
  const caja = unique<Caja>(1)
  if cond
    consumir(caja)
  consumir(caja)
  0
`;
    const { verified, sink } = lower_source(text);
    expect(verified.diagnostics.map((item) => item.code)).toContain("E0610");
    expect(sink.diagnostics.map((item) => item.code)).toContain("E0610");
    expect(sink.diagnostics.map((item) => item.code)).toContain("E0601");
    const safety = sink.diagnostics.filter((item) => item.code === "E0610");
    const keys = new Set(safety.map((item) => `${item.code}:${item.span.start.offset}:${item.message}`));
    expect(keys.size).toBe(safety.length);
    const noted = safety.find((item) => item.message.includes("se usa después de moverse"));
    expect(noted?.notes.join(" ")).toContain("verificador único de seguridad de la IR");
  });

  test("ir_diagnostics: false desactiva los diagnósticos de la IR sin desactivar el callback verificado", () => {
    const parsed = parse_text(
      "semantic.pengu",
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
    const sink = make_sink({ max: 100 });
    const types = new Map<ExprNode, PenguType>();
    let seen: VerifiedModule | undefined;
    check_program("semantic.pengu", parsed.program, sink, {
      types,
      ir_diagnostics: false,
      semantic_ir: (module) => {
        seen = module;
      },
    });
    expect(sink.diagnostics.some((item) => item.code === "E0610")).toBe(false);
    expect(seen).toBeDefined();
    expect(seen?.diagnostics.some((item) => item.code === "E0610")).toBe(true);
  });

  test("detecta uso no inicializado y doble drop en IR sintética", () => {
    const module = synthetic_function([
      {
        kind: "use",
        place: 0,
        mode: "read",
        span,
        safety: "checked",
        boundaries: [],
      },
      {
        kind: "drop",
        place: 0,
        span,
        safety: "checked",
        boundaries: [],
      },
    ]);
    const verified = verify_module(module);
    const codes = verified.diagnostics.map((item) => item.code);
    expect(codes).toContain("E0610");
    expect(codes).toContain("E0611");

    const double_drop = synthetic_function([
      { kind: "storage_live", locals: [0], span, safety: "checked", boundaries: [] },
      literal_init(0, 1),
      { kind: "drop", place: 0, span, safety: "checked", boundaries: [] },
      { kind: "drop", place: 0, span, safety: "checked", boundaries: [] },
    ]);
    const second = verify_module(double_drop);
    expect(second.diagnostics.some((item) => item.code === "E0611" && item.message.includes("dos veces"))).toBe(true);
  });

  test("calcula el plan de drops en orden inverso al salir del ámbito", () => {
    const { verified } = lower_source(
      `rune Caja
  valor: int
f = -> int
  a = unique<Caja>(1)
  b = unique<Caja>(2)
  a.valor + b.valor
`,
    );
    const fn = function_named(verified.module, "f");
    const plans = verified.drop_plans.get(fn.id) ?? [];
    const names_by_place = new Map<number, string>();
    for (const place of fn.places) {
      const local = fn.locals.find((item) => item.id === place.root);
      if (local !== undefined) names_by_place.set(place.id, local.name);
    }
    const named_plans = plans
      .map((entry) => entry.places.map((place) => names_by_place.get(place) ?? "").filter((name) => name === "a" || name === "b"))
      .filter((names) => names.length >= 2);
    expect(named_plans.length).toBeGreaterThan(0);
    const order = named_plans[0] ?? [];
    expect(order.indexOf("b")).toBeLessThan(order.indexOf("a"));
  });

  test("no elimina diagnósticos por coincidencia de span con el checker", () => {
    // Antes se deduplicaba por offset si el checker ya había emitido cualquier
    // E06*. El verificador es autoridad de E0610/E0611 y su diagnóstico debe
    // llegar al sink junto al E0601 transitorio del checker.
    const { sink } = parse_and_check(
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
    const codes = new Set(sink.diagnostics.map((item) => item.code));
    expect(codes.has("E0601")).toBe(true);
    expect(codes.has("E0610")).toBe(true);
  });
});

describe("resúmenes interprocedurales por ID y SCC", () => {
  test("propaga consumo por FunctionId y calcula SCC de recursión", () => {
    const { verified } = lower_source(
      `rune Caja
  valor: int
consumir = (c: unique<Caja>) -> int
  c.valor
reutilizar = (c: unique<Caja>) -> int
  consumir(c)
  c.valor
fact = (n: int) -> int
  if n <= 1
    1
  else
    n * fact(n - 1)
`,
    );
    const consumir = function_named(verified.module, "consumir");
    const reutilizar = function_named(verified.module, "reutilizar");
    const fact = function_named(verified.module, "fact");
    for (const fn of [consumir, reutilizar, fact]) {
      expect(verified.contracts.contracts.has(fn.id)).toBe(true);
      expect(verified.contracts.contracts.has(fn.name)).toBe(false);
    }
    expect(verified.contracts.contracts.get(reutilizar.id)?.consumes).toEqual([0]);
    expect(verified.contracts.sccs.some((component) => component.includes(fact.id))).toBe(true);
    expect(verified.contracts.sccs.some((component) => component.includes(reutilizar.id))).toBe(true);
  });
});

describe("intérprete de referencia", () => {
  test("ejecuta aritmética, condicionales, llamadas y recursión", () => {
    const { verified } = lower_source(
      `suma = (a: int, b: int) -> int
  const x = a + b
  x
doble = (x: int) -> int
  x * 2
abs = (x: int) -> int
  if x > 0
    x
  else
    -x
fact = (n: int) -> int
  if n <= 1
    1
  else
    n * fact(n - 1)
main = -> int
  doble(suma(-3, 8)) + abs(-4) + fact(5)
`,
    );
    expect(verified.diagnostics).toEqual([]);
    expect(run_verified(verified, "suma", [2, 3]).value).toBe(5);
    expect(run_verified(verified, "abs", [-4]).value).toBe(4);
    expect(run_verified(verified, "fact", [5]).value).toBe(120);
    expect(run_verified(verified, "main").value).toBe(134);
  });

  test("registra la traza de drops de la IR verificada", () => {
    const { verified } = lower_source(
      `f = -> int
  a = 1
  b = 2
  a + b
`,
    );
    expect(verified.diagnostics).toEqual([]);
    const result = run_verified(verified, "f");
    expect(result.value).toBe(3);
    expect(result.drops.length).toBeGreaterThan(0);
    expect(result.steps).toBeGreaterThan(0);
  });

  test("falla de forma cerrada ante un objeto que no es VerifiedModule", () => {
    const { verified } = lower_source(
      `f = -> int
  1
`,
    );
    const forged = { module: verified.module, diagnostics: [], drops: [], drop_plans: new Map(), contracts: verified.contracts, type_complete: true };
    expect(() => run_verified(forged as unknown as VerifiedModule, "f")).toThrow(InterpreterError);
    expect(is_verified_module(verified)).toBe(true);
    expect(is_verified_module(forged)).toBe(false);
  });

  test("falla de forma cerrada en unsafe, await, funciones no verificadas y efectos opacos", () => {
    const unsafe_program = lower_source(
      `unsafe fabricar = -> int
  1
`,
    ).verified;
    expect(() => run_verified(unsafe_program, "fabricar")).toThrow(InterpreterError);

    const async_program = lower_source(
      `async doble = (n: int) -> int
  n * 2
async main = -> int
  await doble(21)
`,
    ).verified;
    expect(() => run_verified(async_program, "main")).toThrow(InterpreterError);

    const untyped_program = lower_source(
      `f = -> int
  desconocida
`,
    ).verified;
    expect(() => run_verified(untyped_program, "f")).toThrow(InterpreterError);

    const opaque_program = lower_source(
      `f = -> vector<int>
  [x for x in [1, 2]]
`,
    ).verified;
    if (function_named(opaque_program.module, "f").type_complete) {
      expect(() => run_verified(opaque_program, "f")).toThrow(InterpreterError);
    }
  });

  test("respeta el límite de pasos", () => {
    const { verified } = lower_source(
      `bucle = -> int
  i = 0
  while i < 100
    i += 1
  i
`,
    );
    let caught: unknown;
    try {
      run_verified(verified, "bucle", [], { max_steps: 20 });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(InterpreterError);
    expect((caught as InterpreterError).kind).toBe("step_limit");
  });
});

describe("diferencial de aceptación y rechazo frente a la IR legacy", () => {
  test("la aceptación/rechazo de E0610/E0611 coincide en un corpus representativo", () => {
    const programs = [
      `f = -> int
  1
`,
      `rune Caja
  valor: int
f = -> int
  const caja = unique<Caja>(1)
  caja.valor
`,
      `rune Caja
  valor: int
consumir = (c: unique<Caja>) -> int
  c.valor
f = (cond: bool) -> int
  const caja = unique<Caja>(1)
  if cond
    consumir(caja)
  consumir(caja)
  0
`,
      `rune Caja
  valor: int
consumir = (c: unique<Caja>) -> int
  c.valor
f = (cond: bool) -> int
  const caja = unique<Caja>(1)
  if cond
    consumir(caja)
    return 1
  consumir(caja)
  0
`,
      `f = (x: int) -> int
  const y = x + 1
  y * 2
`,
    ];
    for (const text of programs) {
      const parsed = parse_text("semantic.pengu", text);
      const base_sink = make_sink({ max: 200 });
      const base_types = new Map<ExprNode, PenguType>();
      check_program("semantic.pengu", parsed.program, base_sink, { types: base_types, ir_diagnostics: false });
      const legacy = analyze_module(lower_program(parsed.program, { types: base_types }));
      const legacy_codes = new Set(legacy.diagnostics.map((item) => item.code));
      const new_sink = make_sink({ max: 200 });
      const new_types = new Map<ExprNode, PenguType>();
      check_program("semantic.pengu", parsed.program, new_sink, { types: new_types });
      const new_codes = new Set(
        new_sink.diagnostics.filter((item) => item.code === "E0610" || item.code === "E0611").map((item) => item.code),
      );
      expect([...new_codes].sort()).toEqual([...legacy_codes].sort());
    }
  });
});

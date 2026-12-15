// Descriptores de campos: `descriptor<Rune>` (P6).

import { describe, expect, test } from "bun:test";
import { parse_text } from "../../src/frontend/parser.ts";
import { check_program } from "../../src/semantic/checker.ts";
import { make_sink } from "../../src/diagnostics/sink.ts";
import type { ModuleInfo } from "../../src/semantic/module_info.ts";
import type { ExprNode } from "../../src/frontend/ast_expr.ts";
import type { PenguType } from "../../src/semantic/types.ts";

function check(text: string): { codes: string[]; messages: string[]; module: ModuleInfo } {
  const parsed = parse_text("descriptor.pengu", text);
  const sink = make_sink({ max: 100 });
  for (const diagnostic of parsed.diagnostics) sink.add(diagnostic);
  const module = check_program("descriptor.pengu", parsed.program, sink);
  return {
    codes: sink.diagnostics.map((item) => item.code),
    messages: sink.diagnostics.map((item) => item.message),
    module,
  };
}

const USER = `
rune Usuario
  id: int
  nombre: string
  activo: bool
`;

function descriptor_node(module: ModuleInfo): Extract<ExprNode, { kind: "descriptor" }> | undefined {
  const found: ExprNode[] = [];
  const walk = (value: unknown): void => {
    if (value === null || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) walk(item);
      return;
    }
    const record = value as Record<string, unknown>;
    if (record.kind === "descriptor") found.push(record as unknown as ExprNode);
    for (const [key, item] of Object.entries(record)) {
      if (key === "span" || key === "kind") continue;
      walk(item);
    }
  };
  walk(module.descriptor_info.keys());
  return found[0] as Extract<ExprNode, { kind: "descriptor" }> | undefined;
}

describe("descriptor<Rune>", () => {
  test("el parser acepta descriptor<Tipo> y exige un argumento", () => {
    const parsed = parse_text("d.pengu", `f = -> descriptor<Usuario>\n`);
    expect(parsed.diagnostics).toEqual([]);
    const empty = parse_text("d.pengu", `f = -> descriptor<>\n`);
    expect(empty.diagnostics.map((item) => item.code)).toContain("E0504");
  });

  test("resuelve todos los campos en orden y con su tipo", () => {
    const result = check(`${USER}
main = ->
  a, b, c = descriptor<Usuario>
`);
    expect(result.codes).toEqual([]);
    const infos = [...result.module.descriptor_info.values()];
    expect(infos.length).toBe(1);
    expect(infos[0]?.fields.map((field) => field.name)).toEqual(["id", "nombre", "activo"]);
    expect(infos[0]?.fields.map((field) => field.type.kind === "primitive" ? field.type.name : field.type.kind))
      .toEqual(["int", "string", "bool"]);
  });

  test("el tipo del descriptor es un tuple de FieldDescriptor<Rune, V>", () => {
    const result = check(`${USER}
obtener_id = (campo: FieldDescriptor<Usuario, int>, u: Usuario) -> int
  campo.get(u)

main = ->
  id_campo, nombre_campo, activo_campo = descriptor<Usuario>
  mut u = Usuario(1, "Ada", true)
  id_campo.set(mut u, 2)
  obtener_id(id_campo, u)
`);
    expect(result.codes).toEqual([]);
  });

  test("set exige un argumento declarado mut", () => {
    const result = check(`${USER}
main = ->
  id_campo, nombre_campo, activo_campo = descriptor<Usuario>
  mut u = Usuario(1, "Ada", true)
  id_campo.set(u, 2)
`);
    expect(result.codes).toContain("E0406");
    expect(result.messages.join("\n")).toContain("escribe «mut» en el argumento");
  });

  test("inferir mal el tipo del campo da E0501", () => {
    const result = check(`${USER}
main = ->
  id_campo, nombre_campo, activo_campo = descriptor<Usuario>
  mal: FieldDescriptor<Usuario, string> = id_campo
`);
    expect(result.codes).toContain("E0501");
  });

  test("rechaza descriptor de algo que no es un rune", () => {
    const result = check(`main = ->\n  x = descriptor<int>\n`);
    expect(result.codes).toContain("E0523");
  });

  test("rechaza descriptor de un rune desconocido", () => {
    const result = check(`main = ->\n  x = descriptor<NoExiste>\n`);
    expect(result.codes).toContain("E0523");
  });

  test("sustituye los sigilos en un rune genérico", () => {
    const result = check(`
rune Caja<T>
  valor: T
  etiqueta: string = ""

main = ->
  valor_campo, etiqueta_campo = descriptor<Caja<int>>
  mut caja = Caja<int>(7)
  valor_campo.set(mut caja, 9)
  const s: string = etiqueta_campo.get(caja)
`);
    expect(result.codes).toEqual([]);
    const infos = [...result.module.descriptor_info.values()];
    const valor = infos[0]?.fields.find((field) => field.name === "valor");
    expect(valor?.type).toEqual({ kind: "primitive", name: "int" });
  });

  test("rechaza un rune genérico sin argumentos de tipo", () => {
    const result = check(`
rune Caja<T>
  valor: T
main = ->
  x = descriptor<Caja>
`);
    expect(result.codes).toContain("E0504");
  });

  test("incluye campos heredados del rune padre", () => {
    const result = check(`
rune Base
  id: int
rune Hijo heir Base
  nombre: string
main = ->
  a, b = descriptor<Hijo>
`);
    expect(result.codes).toEqual([]);
    const infos = [...result.module.descriptor_info.values()];
    expect(infos[0]?.fields.map((field) => field.name)).toEqual(["id", "nombre"]);
  });
});

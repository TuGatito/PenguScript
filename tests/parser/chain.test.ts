// Encadenamiento de métodos en varias líneas.

import { describe, expect, test } from "bun:test";
import { parse_text } from "../../src/frontend/parser.ts";
import type { Program } from "../../src/frontend/ast.ts";
import type { FunctionDecl } from "../../src/frontend/ast_decl.ts";

function parse_ok(code: string): Program {
  const result = parse_text("test.pengu", code);
  if (result.diagnostics.length > 0) {
    const messages = result.diagnostics.map((d) => `${d.code}: ${d.message}`).join("\n");
    throw new Error(`diagnósticos inesperados:\n${messages}`);
  }
  return result.program;
}

function first_function(program: Program): FunctionDecl {
  const decl = program.decls.find((item) => item.kind === "function_decl");
  if (decl?.kind !== "function_decl") throw new Error("se esperaba una function_decl");
  return decl;
}

const BOX = `rune Box
  value: int

enchanting Box
  add = (n: int) -> Box
    Box(@value + n)
  get = -> int
    @value
`;

describe("encadenamiento multilínea", () => {
  test("asignación con varias líneas y sentencia siguiente", () => {
    const program = parse_ok(`${BOX}
main = ->
  b = Box(1)
  r = b
    .add(2)
    .add(3)
    .get()
  r + 1
`);
    const fn = first_function(program);
    expect(fn.body.statements).toHaveLength(3);
    const assign = fn.body.statements[1];
    if (assign?.kind !== "assign" || assign.value.kind !== "call") throw new Error("se esperaba una llamada");
    expect(assign.value.callee.kind).toBe("member");
    if (assign.value.callee.kind !== "member") throw new Error("se esperaba un miembro");
    expect(assign.value.callee.name).toBe("get");
    expect(fn.body.statements[2]?.kind).toBe("expr_stmt");
  });

  test("return con cadena multilínea", () => {
    const program = parse_ok(`${BOX}
f = -> int
  b = Box(1)
  return b
    .add(2)
    .get()
`);
    const fn = first_function(program);
    const ret = fn.body.statements[1];
    if (ret?.kind !== "return" || ret.value?.kind !== "call") throw new Error("se esperaba un return de llamada");
    expect(ret.value.callee.kind).toBe("member");
  });

  test("cadena dentro de un if y dedent correcto", () => {
    const program = parse_ok(`${BOX}
main = ->
  b = Box(1)
  if true
    r = b
      .add(2)
      .get()
    r
  b.get()
`);
    const fn = first_function(program);
    expect(fn.body.statements).toHaveLength(3);
    expect(fn.body.statements[2]?.kind).toBe("expr_stmt");
  });

  test("una línea sin punto es un error de sintaxis", () => {
    const result = parse_text(
      "test.pengu",
      `${BOX}
main = ->
  b = Box(1)
  r = b
    .add(2)
    add(3)
`,
    );
    expect(result.diagnostics.some((d) => d.code === "E0203")).toBe(true);
  });

  test("no se mezclan puntos y pipe en la misma cadena", () => {
    const result = parse_text(
      "test.pengu",
      `${BOX}
main = ->
  b = Box(1)
  r = b
    .add(2)
    pipe add(3)
`,
    );
    expect(result.diagnostics.length).toBeGreaterThan(0);
  });
});

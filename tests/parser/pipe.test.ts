// Pipes de funciones: el sujeto entra como primer argumento.

import { describe, expect, test } from "bun:test";
import { parse_text } from "../../src/frontend/parser.ts";
import type { Program } from "../../src/frontend/ast.ts";
import type { FunctionDecl } from "../../src/frontend/ast_decl.ts";
import type { CallNode, ExprNode } from "../../src/frontend/ast_expr.ts";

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

function last_expr(program: Program): ExprNode {
  const fn = first_function(program);
  const statement = fn.body.statements[fn.body.statements.length - 1];
  if (statement?.kind !== "expr_stmt") throw new Error("se esperaba una expresión final");
  return statement.expr;
}

function as_call(node: ExprNode): CallNode {
  if (node.kind !== "call") throw new Error(`se esperaba call, llegó ${node.kind}`);
  return node;
}

describe("pipes", () => {
  test("una línea convierte el sujeto en el primer argumento", () => {
    const call = as_call(last_expr(parse_ok(`main = ->
  x
    pipe f(1, 2)
`)));
    expect(call.callee.kind).toBe("ident");
    expect(call.args).toHaveLength(3);
    expect(call.args[0]?.expr.kind).toBe("ident");
    expect(call.args[1]?.expr.kind).toBe("int_lit");
    expect(call.args[2]?.expr.kind).toBe("int_lit");
  });

  test("varias líneas anidan de izquierda a derecha", () => {
    const call = as_call(last_expr(parse_ok(`main = ->
  1
    pipe double()
    pipe add(3)
`)));
    expect(call.callee.kind).toBe("ident");
    if (call.callee.kind !== "ident") throw new Error("callee");
    expect(call.callee.name).toBe("add");
    expect(call.args).toHaveLength(2);
    const inner = as_call(call.args[0]!.expr);
    expect(inner.callee.kind).toBe("ident");
    if (inner.callee.kind !== "ident") throw new Error("inner callee");
    expect(inner.callee.name).toBe("double");
    expect(inner.args[0]?.expr.kind).toBe("int_lit");
  });

  test("acepta funciones de realm", () => {
    const call = as_call(last_expr(parse_ok(`main = ->
  "{\\"a\\":1}"
    pipe json::parse()
`)));
    expect(call.callee.kind).toBe("path");
    expect(call.args).toHaveLength(1);
  });

  test("se puede usar en return y deja seguir la sentencia", () => {
    const program = parse_ok(`main = ->
  return 1
    pipe double()
  2
`);
    const fn = first_function(program);
    expect(fn.body.statements).toHaveLength(2);
    expect(fn.body.statements[0]?.kind).toBe("return");
  });

  test("rechaza métodos dentro de un pipe", () => {
    const result = parse_text("test.pengu", `main = ->
  x
    pipe obj.method()
`);
    expect(result.diagnostics.some((d) => d.code === "E0203")).toBe(true);
  });

  test("rechaza mezclar puntos y pipes", () => {
    const result = parse_text("test.pengu", `main = ->
  x
    .foo()
    pipe bar()
`);
    expect(result.diagnostics.some((d) => d.code === "E0203")).toBe(true);
  });

  test("una llamada normal a una función llamada pipe no se confunde", () => {
    const program = parse_ok(`main = ->
  pipe()
`);
    const fn = first_function(program);
    expect(fn.body.statements[0]?.kind).toBe("expr_stmt");
  });
});

describe("precedencia de pipes", () => {
  test("el pipe abarca la expresión unaria completa", () => {
    const call = as_call(last_expr(parse_ok(`main = ->
  -12.5
    pipe math::abs()
`)));
    expect(call.args).toHaveLength(1);
    expect(call.args[0]?.expr.kind).toBe("unary");
  });

  test("el pipe abarca una suma binaria", () => {
    const call = as_call(last_expr(parse_ok(`main = ->
  1 + 2
    pipe double()
`)));
    expect(call.args[0]?.expr.kind).toBe("binary");
  });
});

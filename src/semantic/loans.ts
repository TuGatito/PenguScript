// Préstamos persistentes asociados a una variable de tipo referencia.
//
// Crear una referencia temporal (`multa(mut ref(buffer))`) solo exige
// comprobar conflictos mientras dura la expresión. El préstamo se vuelve
// persistente cuando la referencia se liga a una variable, y entonces vive
// hasta que se cierra el ámbito que la contiene.

import type { ExprNode } from "../frontend/ast.ts";
import type { CheckContext } from "./checker_context.ts";
import { add_borrow } from "./checker_context.ts";
import type { PenguType } from "./types.ts";
import { contains_ref } from "./types.ts";

const GUARD_TYPES = new Set(["MutexGuard", "RwLockReadGuard", "RwLockWriteGuard"]);

/** Tipos cuyo valor ligado mantiene vivos préstamos persistentes. */
export function binds_borrow(type: PenguType): boolean {
  return contains_ref(type) || (type.kind === "named" && GUARD_TYPES.has(type.name));
}

function guard_root(expr: ExprNode): string | undefined {
  if (expr.kind === "call" && expr.callee.kind === "member") {
    if (expr.callee.name === "lock" || expr.callee.name === "read" || expr.callee.name === "write") {
      return root_name(expr.callee.object);
    }
    if (expr.callee.name === "get") return guard_root(expr.callee.object);
  }
  return root_name(expr);
}

function guard_source(expr: ExprNode): BorrowSource | undefined {
  if (expr.kind !== "call" || expr.callee.kind !== "member") return undefined;
  const op = expr.callee.name;
  if (op !== "lock" && op !== "read" && op !== "write") return undefined;
  const name = guard_root(expr.callee.object);
  if (name === undefined) return undefined;
  return { name, mutable: op !== "read" };
}

interface BorrowSource {
  readonly name: string;
  readonly mutable: boolean;
}

function root_name(expr: ExprNode): string | undefined {
  if (expr.kind === "ident") return expr.name;
  if (expr.kind === "member" || expr.kind === "index") return root_name(expr.object);
  return undefined;
}

function borrowed_operand(expr: ExprNode): ExprNode {
  if (expr.kind === "call" && expr.callee.kind === "ident" && expr.callee.name === "ref") {
    const first = expr.args[0];
    if (first !== undefined) return first.expr;
  }
  return expr;
}

function collect_sources(expr: ExprNode, sources: BorrowSource[], mutable_hint = false): void {
  switch (expr.kind) {
    case "ident":
      sources.push({ name: expr.name, mutable: mutable_hint });
      return;
    case "member":
    case "index": {
      const root = root_name(expr);
      if (root !== undefined) sources.push({ name: root, mutable: mutable_hint });
      return;
    }
    case "call": {
      if (expr.callee.kind === "ident" && expr.callee.name === "ref") {
        const first = expr.args[0];
        if (first === undefined) return;
        const mutable = first.mutable || mutable_hint;
        collect_sources(borrowed_operand(first.expr), sources, mutable);
        return;
      }
      if (expr.callee.kind === "member") {
        const root = root_name(expr.callee.object);
        if (root !== undefined) sources.push({ name: root, mutable: false });
      }
      for (const arg of expr.args) {
        if (arg.mutable) {
          const root = root_name(borrowed_operand(arg.expr));
          if (root !== undefined) sources.push({ name: root, mutable: true });
          else collect_sources(arg.expr, sources, true);
        } else {
          collect_sources(arg.expr, sources, mutable_hint);
        }
      }
      return;
    }
    case "unary":
      if (expr.op === "&") {
        const root = root_name(expr.operand);
        if (root !== undefined) sources.push({ name: root, mutable: mutable_hint });
      } else if (expr.op === "*") {
        return;
      }
      return;
    case "cast":
      collect_sources(expr.value, sources, mutable_hint);
      return;
    case "await":
      collect_sources(expr.value, sources, mutable_hint);
      return;
    case "unsafe":
    case "do": {
      const last = expr.block.statements[expr.block.statements.length - 1];
      if (last !== undefined && last.kind === "expr_stmt") collect_sources(last.expr, sources, mutable_hint);
      return;
    }
    case "if": {
      const thenLast = expr.then_block.statements[expr.then_block.statements.length - 1];
      if (thenLast !== undefined && thenLast.kind === "expr_stmt") collect_sources(thenLast.expr, sources, mutable_hint);
      if (expr.else_block !== undefined) {
        const elseLast = expr.else_block.statements[expr.else_block.statements.length - 1];
        if (elseLast !== undefined && elseLast.kind === "expr_stmt") collect_sources(elseLast.expr, sources, mutable_hint);
      }
      return;
    }
    default:
      return;
  }
}

// Liga los préstamos de una expresión que acaba de guardarse en una variable.
export function bind_reference_borrows(ctx: CheckContext, expr: ExprNode): void {
  const sources: BorrowSource[] = [];
  const type = ctx.types?.get(expr);
  if (type?.kind === "named" && GUARD_TYPES.has(type.name)) {
    const source = guard_source(expr);
    if (source !== undefined) sources.push(source);
  } else {
    collect_sources(expr, sources);
  }
  if (sources.length === 0) return;
  const seen = new Set<string>();
  for (const source of sources) {
    const key = `${source.mutable ? "m" : "s"}:${source.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const variable = lookup_variable(ctx, source.name);
    if (variable === undefined) continue;
    add_borrow(ctx, source.name, expr.span, source.mutable);
  }
}

function lookup_variable(ctx: CheckContext, name: string) {
  let scope: CheckContext["scope"] | undefined = ctx.scope;
  while (scope !== undefined) {
    const found = scope.vars.get(name);
    if (found !== undefined) return found;
    scope = scope.parent;
  }
  return undefined;
}

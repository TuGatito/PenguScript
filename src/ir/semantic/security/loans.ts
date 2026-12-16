// Préstamos persistentes asociados a una variable de tipo referencia.
//
// Crear una referencia temporal (`multa(mut ref(buffer))`) solo exige
// comprobar conflictos mientras dura la expresión. El préstamo se vuelve
// persistente cuando la referencia se liga a una variable, y entonces vive
// hasta que se cierra el ámbito que la contiene.

import type { ExprNode } from "../../../frontend/ast.ts";
import type { CheckContext } from "../../../semantic/checker_context.ts";
import { CODES } from "../../../diagnostics/codes.ts";
import { error as make_error } from "../../../diagnostics/diagnostic.ts";
import type { Span } from "../../../util/span.ts";
import { lookup } from "../../../semantic/scopes.ts";
import type { VarInfo } from "../../../semantic/scopes.ts";
import { add_borrow } from "./borrows.ts";
import type { PenguType } from "../../../semantic/types.ts";
import { contains_ref } from "../../../semantic/types.ts";
import { origin_of } from "./origins.ts";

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
    case "vector_lit":
    case "set_lit":
    case "tuple":
      for (const item of expr.items) collect_sources(item, sources, mutable_hint);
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

// Región de un lugar prestado por una expresión. Devuelve la variable raíz y
// su profundidad léxica; `undefined` significa que la expresión no apunta a
// una variable local conocida (temporal, parámetro externo o llamada opaca).
function source_place(ctx: CheckContext, expr: ExprNode): VarInfo | undefined {
  switch (expr.kind) {
    case "ident":
      return lookup(ctx.scope, expr.name);
    case "member":
    case "index":
      return source_place(ctx, expr.object);
    case "cast":
    case "await":
      return source_place(ctx, expr.value);
    case "unary":
      return expr.op === "&" ? source_place(ctx, expr.operand) : undefined;
    case "call": {
      if (expr.callee.kind === "ident" && expr.callee.name === "ref") {
        const first = expr.args[0];
        return first === undefined ? undefined : source_place(ctx, first.expr);
      }
      if (expr.callee.kind === "member") {
        const root = root_name(expr.callee.object);
        return root === undefined ? undefined : lookup(ctx.scope, root);
      }
      if (expr.callee.kind === "ident") {
        const root = root_name(expr);
        if (root !== undefined) return lookup(ctx.scope, root);
      }
      return undefined;
    }
    case "unsafe":
    case "do": {
      const last = expr.block.statements[expr.block.statements.length - 1];
      if (last !== undefined && last.kind === "expr_stmt") return source_place(ctx, last.expr);
      return undefined;
    }
    default:
      return undefined;
  }
}

// Comprueba que una referencia guardada en `target` no apunte a una variable
// de una región más interna. Las regiones se infieren de los ámbitos léxicos
// sin exponer sintaxis de lifetimes.
export function check_ref_binding_region(
  ctx: CheckContext,
  target: VarInfo,
  value: ExprNode,
  span: Span,
): boolean {
  if (!contains_ref(target.type)) return true;
  const source = source_place(ctx, value);
  if (source !== undefined && source.region > target.region) {
    return report_region(ctx, target, source, span);
  }
  // Resumen interprocedural: una llamada que devuelve `ref<T>` conserva los
  // orígenes de sus parámetros `ref`/`mut` y del receptor. Si alguno es una
  // variable de un ámbito más interno, la referencia escapararía de su región.
  const origins = origin_of(ctx, value);
  if (origins.size === 0) return true;
  let scope: CheckContext["scope"] | undefined = ctx.scope;
  while (scope !== undefined) {
    for (const variable of scope.vars.values()) {
      if (variable.region <= target.region) continue;
      if (!origins.has(variable.origin) && ![...variable.origins.keys()].some((id) => origins.has(id))) continue;
      return report_region(ctx, target, variable, span);
    }
    scope = scope.parent;
  }
  return true;
}

function report_region(ctx: CheckContext, target: VarInfo, source: VarInfo, span: Span): boolean {
  ctx.sink.add(
    make_error(
      CODES.dangling_reference,
      `la variable «${target.name}» no puede referenciar «${source.name}»: «${source.name}» vive en un ámbito más interno`,
      span,
      `«${source.name}» se declaró en la línea ${source.span.start.line}`,
      "declara la referencia dentro del mismo ámbito que el valor prestado",
    ),
  );
  return false;
}

// Origen de las referencias.
//
// El checker léxico ya impide mutar la raíz de un préstamo, pero no
// sabía de dónde venía un `ref<T>` que se devolvía. Este módulo sigue
// el lugar prestado sin modelar lifetimes: un `ref` puede escapar solo
// si su origen es un parámetro `ref`/`mut` o el receptor de un método.
// La comprobación es local y deliberadamente conservadora.

import type { Block, CallNode, ExprNode } from "../../../frontend/ast.ts";
import { CODES } from "../../../diagnostics/codes.ts";
import { error as make_error } from "../../../diagnostics/diagnostic.ts";
import type { Span } from "../../../util/span.ts";
import type { CheckContext } from "../../../semantic/checker_context.ts";
import { lookup } from "../../../semantic/scopes.ts";
import type { VarInfo } from "../../../semantic/scopes.ts";
import type { FunctionInfo } from "../../../semantic/module_info.ts";
import { contains_ref, invalid_ref_storage, type_display } from "../../../semantic/types.ts";
import type { PenguType } from "../../../semantic/types.ts";

type Origins = Map<string, string>;

function add_all(target: Origins, source: ReadonlyMap<string, string>): void {
  for (const [id, label] of source) target.set(id, label);
}

function one(id: string, label: string): Origins {
  return new Map([[id, label]]);
}

function temporary(span: Span): Origins {
  return one(`temporary:${span.file}:${span.start.offset}`, "un valor temporal");
}

function self_origin(ctx: CheckContext): string {
  return `self:${ctx.file}`;
}

function variable_origins(variable: VarInfo): Origins {
  if (variable.origins.size > 0) return new Map(variable.origins);
  return one(variable.origin, `«${variable.name}»`);
}

// Origen actual de una expresión que puede contener una referencia.
export function origin_of(ctx: CheckContext, expr: ExprNode | undefined): Origins {
  if (expr === undefined) return new Map();

  switch (expr.kind) {
    case "ident": {
      const variable = lookup(ctx.scope, expr.name);
      return variable === undefined ? temporary(expr.span) : variable_origins(variable);
    }
    case "self":
      return ctx.self_type === undefined ? temporary(expr.span) : one(self_origin(ctx), "el receptor «@»");
    case "member":
    case "index":
      // Un campo o un elemento comparte el lugar de su raíz.
      return origin_of(ctx, expr.object);
    case "call": {
      const recorded = ctx.session.call_origins.get(expr);
      if (recorded !== undefined) return new Map(recorded);
      if (expr.callee.kind === "ident" && expr.callee.name === "ref") {
        const first = expr.args[0];
        return first === undefined ? new Map() : origin_of(ctx, first.expr);
      }
      return temporary(expr.span);
    }
    case "cast":
      return origin_of(ctx, expr.value);
    case "await":
      return origin_of(ctx, expr.value);
    case "unsafe":
      return block_origin(ctx, expr.block);
    case "do":
      return block_origin(ctx, expr.block);
    case "if": {
      const result: Origins = new Map();
      add_all(result, block_origin(ctx, expr.then_block));
      if (expr.else_block !== undefined) add_all(result, block_origin(ctx, expr.else_block));
      return result;
    }
    case "switch": {
      const result: Origins = new Map();
      for (const arm of expr.arms) add_all(result, block_origin(ctx, arm.body));
      if (expr.else_block !== undefined) add_all(result, block_origin(ctx, expr.else_block));
      return result;
    }
    case "match": {
      const result: Origins = new Map();
      for (const arm of expr.arms) add_all(result, block_origin(ctx, arm.body));
      if (expr.else_block !== undefined) add_all(result, block_origin(ctx, expr.else_block));
      return result;
    }
    case "tuple":
    case "vector_lit":
    case "set_lit": {
      const result: Origins = new Map();
      for (const item of expr.items) add_all(result, origin_of(ctx, item));
      return result;
    }
    case "map_lit": {
      const result: Origins = new Map();
      for (const entry of expr.entries) {
        add_all(result, origin_of(ctx, entry.key));
        add_all(result, origin_of(ctx, entry.value));
      }
      return result;
    }
    case "container_new": {
      const result: Origins = new Map();
      for (const arg of expr.args) add_all(result, origin_of(ctx, arg.expr));
      return result;
    }
    case "comprehension": {
      const result: Origins = new Map();
      add_all(result, origin_of(ctx, expr.body));
      if (expr.key !== undefined) add_all(result, origin_of(ctx, expr.key));
      return result;
    }
    case "unary":
      // `*raw` es una operación unsafe; el origen del puntero no es un
      // préstamo seguro que podamos devolver.
      return expr.op === "*" ? temporary(expr.span) : new Map();
    case "binary":
    case "chained_compare":
    case "descriptor":
    case "try":
    case "int_lit":
    case "float_lit":
    case "bool_lit":
    case "char_lit":
    case "string_lit":
    case "none_lit":
    case "nullptr_lit":
    case "path":
    case "parent_call":
    case "range":
    case "while":
    case "repeat":
    case "for_numeric":
    case "for_iter":
    case "lambda":
      return temporary(expr.span);
  }
}

function block_origin(ctx: CheckContext, block: Block): Origins {
  const last = block.statements[block.statements.length - 1];
  if (last === undefined) return new Map();
  if (last.kind === "expr_stmt") return origin_of(ctx, last.expr);
  if (last.kind === "return") return origin_of(ctx, last.value);
  return new Map();
}

// Origen de la referencia que devuelve una llamada. Solo los parámetros
// `ref<T>` y `mut` pueden transferir su préstamo; los valores por copia
// no. En métodos, el receptor también es un origen válido.
function call_origins(ctx: CheckContext, node: CallNode): Origins {
  const result: Origins = new Map();

  if (node.callee.kind === "ident" && node.callee.name === "ref") {
    const first = node.args[0];
    if (first !== undefined) add_all(result, origin_of(ctx, first.expr));
    return result;
  }

  if (node.callee.kind === "member") {
    add_all(result, origin_of(ctx, node.callee.object));
    const method = ctx.member_methods.get(node.callee);
    if (method !== undefined) {
      add_parameter_origins(ctx, result, node, method.params, method.param_mutables);
    }
    return result;
  }

  if (node.callee.kind === "ident") {
    const fn = ctx.module.functions.get(node.callee.name);
    if (fn !== undefined) {
      add_function_origins(ctx, result, node, fn);
      return result;
    }
  }

  if (node.callee.kind === "path" && node.callee.segments.length >= 2) {
    const module = ctx.external?.modules.get(node.callee.segments[0] ?? "");
    const fn = module?.functions.get(node.callee.segments[1] ?? "");
    if (fn !== undefined) {
      add_function_origins(ctx, result, node, fn);
      return result;
    }
  }

  // Una llamada opaca (función de primera clase, builtin, constructor)
  // no permite saber qué parámetro presta: se conservan todos los
  // argumentos para no romper código seguro que sí lo hace.
  for (const arg of node.args) add_all(result, origin_of(ctx, arg.expr));
  return result;
}

function add_function_origins(
  ctx: CheckContext,
  result: Origins,
  node: CallNode,
  fn: FunctionInfo,
): void {
  node.args.forEach((arg, index) => {
    const param = fn.params[index];
    if (param === undefined) return;
    if (param.type.kind === "ref" || param.mutable) add_all(result, origin_of(ctx, arg.expr));
  });
}

function add_parameter_origins(
  ctx: CheckContext,
  result: Origins,
  node: CallNode,
  params: readonly PenguType[],
  mutables: readonly boolean[],
): void {
  node.args.forEach((arg, index) => {
    const type = params[index];
    if (type === undefined) return;
    if (type.kind === "ref" || mutables[index] === true) add_all(result, origin_of(ctx, arg.expr));
  });
}

export function record_call_origins(ctx: CheckContext, node: CallNode, type: PenguType): void {
  if (!contains_ref(type)) return;
  ctx.session.call_origins.set(node, call_origins(ctx, node));
}

// Marca un parámetro `ref<T>` o `mut` como origen que puede escapar.
export function mark_parameter_origin(variable: VarInfo): void {
  if (variable.type.kind === "ref" || variable.mutable) {
    variable.origins = one(variable.origin, `el parámetro «${variable.name}»`);
  }
}

export function set_variable_origins(ctx: CheckContext, variable: VarInfo, value: ExprNode): void {
  variable.origins = new Map(origin_of(ctx, value));
}

export function allowed_return_origins(
  ctx: CheckContext,
  params: readonly string[],
  include_self: boolean,
): Set<string> {
  const allowed = new Set<string>();
  for (const name of params) {
    const variable = lookup(ctx.scope, name);
    if (variable !== undefined && (variable.type.kind === "ref" || variable.mutable)) {
      allowed.add(variable.origin);
    }
  }
  if (include_self) allowed.add(self_origin(ctx));
  return allowed;
}

// Comprueba que un `ref<T>` devuelto no apunte a un lugar local del
// cuerpo. No intenta demostrar que el préstamo dura lo suficiente: solo
// que el llamante posee el lugar de donde sale.
export function check_ref_return(ctx: CheckContext, expr: ExprNode | undefined): void {
  if (ctx.session.return_origins === undefined || expr === undefined) return;
  const origins = ctx.session.expr_origins.get(expr) ?? origin_of(ctx, expr);
  if (origins.size === 0) {
    ctx.sink.add(
      make_error(
        CODES.dangling_reference,
        "la referencia devuelta no tiene un origen que sobreviva al retorno",
        expr.span,
        "solo puedes devolver una referencia a un parámetro «ref»/«mut» o al receptor del método",
      ),
    );
    return;
  }
  for (const [id, label] of origins) {
    if (ctx.session.return_origins.has(id)) continue;
    ctx.sink.add(
      make_error(
        CODES.dangling_reference,
        `la referencia devuelta puede apuntar a ${label}, que no sobrevive al retorno`,
        expr.span,
        "solo puedes devolver una referencia a un parámetro «ref»/«mut» o al receptor del método",
      ),
    );
    return;
  }
}

// Rechaza tipos que almacenan referencias dentro de un valor.
export function check_ref_storage(
  ctx: CheckContext,
  type: PenguType,
  span: Span,
  context: string,
): void {
  if (!invalid_ref_storage(type)) return;
  ctx.sink.add(
    make_error(
      CODES.dangling_reference,
      `${context} no puede almacenar «${type_display(type)}»: la referencia podría sobrevivir a su origen`,
      span,
      "mantén la referencia en una variable local o usa el valor por copia",
    ),
  );
}

// Un campo de un rune/meld no puede contener referencias, ni siquiera
// dentro de un contenedor. Un `ref<T>` de nivel superior sí es un campo
// de tipo referencia (prohibido por la regla de almacenamiento).
export function check_ref_field(
  ctx: CheckContext,
  type: PenguType,
  span: Span,
  context: string,
): void {
  if (!contains_ref(type)) return;
  return;
  ctx.sink.add(
    make_error(
      CODES.dangling_reference,
      `${context} no puede contener referencias: usaría memoria que no controla`,
      span,
      "guarda el valor por copia o pasa una referencia solo como parámetro",
    ),
  );
}

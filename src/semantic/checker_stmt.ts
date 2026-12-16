import { ensure_not_borrowed } from "../ir/semantic/security/borrows.ts";
// Comprobación de sentencias.
//
// Las sentencias no producen valor, salvo una expresión final en un
// bloque; por eso `check_statement` devuelve el tipo de la expresión
// cuando la sentencia lo es.

import type { AssignStmtNode, Block, DeferStmtNode, StmtNode } from "../frontend/ast.ts";
import type { ExprNode } from "../frontend/ast_expr.ts";
import { CODES } from "../diagnostics/codes.ts";
import { error as make_error } from "../diagnostics/diagnostic.ts";
import type { Span } from "../util/span.ts";
import type { CheckContext } from "./checker_context.ts";
import { set_moved } from "../ir/semantic/session.ts";
import { require_unsafe } from "../ir/semantic/security/unsafe.ts";
import { host_index_value_type, host_member_of, host_property_type_of, host_type_of } from "./host_types.ts";

import { can_assign, check_initialization, record_local, report_type_mismatch, with_block_span } from "./checker_context.ts";
import { declare, lookup } from "./scopes.ts";
import { infer_block, infer_expr, mark_moved, root_ident } from "./checker_expr.ts";
import { check_ref_return, check_ref_storage, origin_of, set_variable_origins } from "../ir/semantic/security/origins.ts";
import { reject_captured_write } from "../ir/semantic/security/closures.ts";
import { bind_reference_borrows, binds_borrow, check_ref_binding_region } from "../ir/semantic/security/loans.ts";
import { find_rune_field, find_rune_method } from "./type_env.ts";
import { rune_field_of, rune_method_of } from "./rune_lookup.ts";
import {
  UNKNOWN,
  VOID,
  contains_ref,
  is_any,
  is_numeric,
  is_string,
  type_display,
} from "./types.ts";
import type { PenguType } from "./types.ts";
import { resolve_type_node } from "./type_env.ts";
import { reject_opaque_by_value } from "./opaque_check.ts";
import { builtin_index_result, member_of_builtin } from "./builtin_members.ts";
import { check_private } from "./visibility.ts";
import { mark_path_terminated } from "./flow.ts";

export function check_statement(ctx: CheckContext, statement: StmtNode): PenguType {
  switch (statement.kind) {
    case "expr_stmt":
      return infer_expr(ctx, statement.expr);
    case "assign":
      return check_assign(ctx, statement);
    case "const_stmt": {
      const value = infer_expr(ctx, statement.value);
      const type = statement.declared_type === undefined
        ? value
        : resolve_type_node(statement.declared_type, ctx.module.env, ctx.sink);
      if (statement.declared_type !== undefined) {
        reject_opaque_by_value(ctx, type, statement.span, "una constante local");
        check_initialization(ctx, type, value, statement.value.span, "en la constante", statement.value);
      }
      check_ref_storage(ctx, type, statement.value.span, `la constante «${statement.name}»`);
      const info = declare(ctx.scope, statement.name, type, {
        mutable: false,
        kind: "const",
        span: statement.span,
      });
      if (info === undefined) {
        report_error(ctx, CODES.duplicate_symbol, `«${statement.name}» ya está declarado`, statement.span);
      } else {
        if (contains_ref(type)) set_variable_origins(ctx, info, statement.value);
        if (contains_ref(type)) check_ref_binding_region(ctx, info, statement.value, statement.value.span);
        if (binds_borrow(type)) bind_reference_borrows(ctx, statement.value);
        record_local(ctx, statement.name, type, false, "variable", statement.span, ctx.block_span ?? statement.span);
      }
      return VOID;
    }
    case "return": {
      const result = check_return(ctx, statement.value, statement.span);
      mark_path_terminated(ctx);
      return result;
    }
    case "defer":
      return check_defer(ctx, statement);
    case "break": {
      if (ctx.defer_depth > 0 && ctx.defer_loop_base !== undefined && ctx.loop_depth <= ctx.defer_loop_base) {
        report_error(
          ctx,
          CODES.invalid_defer,
          "«break» no puede salir de un «defer»",
          statement.span,
          ["el bucle debe declararse dentro del propio bloque «defer»"],
        );
      } else if (ctx.loop_depth === 0) {
        ctx.sink.add(
          make_error(CODES.invalid_assignment, "«break» solo puede usarse dentro de un bucle", statement.span),
        );
      }
      if (statement.value !== undefined) {
        const value = infer_expr(ctx, statement.value);
        const current = ctx.break_types[ctx.break_types.length - 1];
        if (current !== undefined) current.push(value);
      }
      mark_path_terminated(ctx);
      return VOID;
    }
    case "continue":
      if (ctx.defer_depth > 0 && ctx.defer_loop_base !== undefined && ctx.loop_depth <= ctx.defer_loop_base) {
        report_error(
          ctx,
          CODES.invalid_defer,
          "«continue» no puede salir de un «defer»",
          statement.span,
          ["el bucle debe declararse dentro del propio bloque «defer»"],
        );
      } else if (ctx.loop_depth === 0) {
        ctx.sink.add(
          make_error(CODES.invalid_assignment, "«continue» solo puede usarse dentro de un bucle", statement.span),
        );
      }
      mark_path_terminated(ctx);
      return VOID;
    case "pass":
      return VOID;
  }
}

function collect_ident_names(node: unknown, names: Set<string>, seen: Set<unknown>): void {
  if (typeof node !== "object" || node === null || seen.has(node)) return;
  seen.add(node);
  if (Array.isArray(node)) {
    for (const item of node) collect_ident_names(item, names, seen);
    return;
  }
  const record = node as Record<string, unknown>;
  if (record.kind === "ident" && typeof record.name === "string") names.add(record.name);
  for (const [key, value] of Object.entries(record)) {
    if (key === "span" || key === "kind") continue;
    collect_ident_names(value, names, seen);
  }
}

function check_defer(ctx: CheckContext, statement: DeferStmtNode): PenguType {
  if (ctx.defer_depth > 0) {
    report_error(
      ctx,
      CODES.invalid_defer,
      "no se puede anidar un «defer» dentro de otro «defer»",
      statement.span,
      ["registra las acciones como sentencias «defer» separadas en el mismo ámbito"],
    );
    return VOID;
  }

  const referenced = new Set<string>();
  collect_ident_names(statement.body, referenced, new Set());
  const used = new Set<string>();
  for (const name of referenced) {
    if (lookup(ctx.scope, name) !== undefined) used.add(name);
  }
  const frame = { depth: ctx.scope_depth, names: used, span: statement.span };
  ctx.session.deferred_use_frames.push(frame);
  ctx.defer_depth += 1;
  const previous_loop_base = ctx.defer_loop_base;
  ctx.defer_loop_base = ctx.loop_depth;
  ctx.defer_outer_scopes.push(ctx.scope);
  try {
    with_block_span(ctx, statement.body.span, () => {
      infer_block(ctx, statement.body);
    });
  } finally {
    ctx.defer_outer_scopes.pop();
    ctx.defer_loop_base = previous_loop_base;
    ctx.defer_depth -= 1;
  }
  return VOID;
}

function report_error(
  ctx: CheckContext,
  code: string,
  message: string,
  span: Span,
  notes: readonly string[] = [],
): void {
  ctx.sink.add(make_error(code, message, span, ...notes));
}

function check_assign(ctx: CheckContext, node: AssignStmtNode): PenguType {
  const value = infer_expr(ctx, node.value);
  if (node.op === "=") mark_moved(ctx, node.value, value);

  // `x: T = v` declara la variable además de asignarla.
  if (node.declared_type !== undefined && node.targets.length === 1) {
    const declared = resolve_type_node(node.declared_type, ctx.module.env, ctx.sink);
    reject_opaque_by_value(ctx, declared, node.span, "una variable local");
    check_initialization(ctx, declared, value, node.value.span, "en la inicialización", node.value);
    const target = node.targets[0];
    check_ref_storage(
      ctx,
      declared,
      node.declared_type.span,
      target?.kind === "ident" ? `la variable «${target.name}»` : "la variable local",
    );
    if (target !== undefined && target.kind === "ident") {
      const info = declare(ctx.scope, target.name, declared, {
        mutable: node.mutable,
        kind: "local",
        span: node.span,
      });
      if (info === undefined) {
        report_error(ctx, CODES.duplicate_symbol, `«${target.name}» ya está declarado`, node.span);
      } else {
        if (contains_ref(declared)) set_variable_origins(ctx, info, node.value);
        if (contains_ref(declared)) check_ref_binding_region(ctx, info, node.value, node.value.span);
        if (binds_borrow(declared)) bind_reference_borrows(ctx, node.value);
      }
      ctx.types?.set(target, declared);
      record_local(ctx, target.name, declared, node.mutable, "variable", target.span, ctx.block_span ?? node.span);
      return VOID;
    }
  }

  if (node.targets.length > 1) {
    const items = value.kind === "tuple" ? value.items : undefined;
    if (items === undefined || items.length !== node.targets.length) {
      report_error(
        ctx,
        CODES.type_mismatch,
        `se esperaban ${node.targets.length} valores para las variables, se recibió «${type_display(value)}»`,
        node.value.span,
      );
      return VOID;
    }
    node.targets.forEach((target, index) => {
      const item = items[index] ?? UNKNOWN;
      assign_target(ctx, target, item, node, true);
      const itemExpr = node.value.kind === "tuple" ? node.value.items[index] : undefined;
      if (itemExpr !== undefined) {
        set_target_origins(ctx, target, itemExpr);
        if (binds_borrow(item)) bind_reference_borrows(ctx, itemExpr);
      }
    });
    return VOID;
  }

  const target = node.targets[0];
  if (target === undefined) return VOID;
  const expected = target_type(ctx, target);
  if (node.op === "=") {
    assign_target(ctx, target, value, node, true);
    set_target_origins(ctx, target, node.value);
    if (binds_borrow(expected)) bind_reference_borrows(ctx, node.value);
    return VOID;
  }

  // Asignación compuesta: el valor debe operar con el tipo actual.
  if (!is_any(expected) && !is_any(value)) {
    const binary = node.op.slice(0, -1);
    const user_operator = expected.kind === "named" ? rune_method_of(ctx, expected.name, node.op) : undefined;
    const valid =
      user_operator !== undefined ||
      (binary === "+" && (is_numeric(expected) || is_string(expected))) ||
      (binary !== "+" && is_numeric(expected)) ||
      (binary === "&" || binary === "|" || binary === "^" || binary === "<<" || binary === ">>");
    if (!valid) {
      report_error(
        ctx,
        CODES.type_mismatch,
        `«${node.op}» no está definido para «${type_display(expected)}»`,
        node.span,
      );
    }
  }
  assign_target(ctx, target, expected, node, false);
  return VOID;
}

// Mutar un campo o un índice exige que la raíz sea `mut` (o un
// puntero/referencia) y que no esté prestada.
function require_mutable_root(ctx: CheckContext, target: ExprNode, action: string): boolean {
  const root = root_ident(target);
  if (root === undefined) return true;
  const variable = lookup(ctx.scope, root.name);
  if (variable === undefined) return true;
  const kind = variable.type.kind;
  // Escribir el contenido de un `shared`/`raw` capturado modifica el destino,
  // no la copia del handle. `ref`/`unique` ya son E0607 al capturarse.
  if (kind !== "shared" && kind !== "raw" && kind !== "ref" && kind !== "unique") {
    if (reject_captured_write(ctx, variable, root.span)) return false;
  }
  if (!ensure_not_borrowed(ctx, root.name, root.span, action)) return false;
  if (variable.mutable) return true;
  if (kind === "ref" || kind === "shared" || kind === "unique" || kind === "raw") return true;
  report_error(
    ctx,
    CODES.mutable_required,
    `«${root.name}» es inmutable; decláralo con «mut» para ${action} su contenido`,
    root.span,
  );
  return false;
}

function named_args(type: PenguType): readonly PenguType[] {
  return type.kind === "named" ? type.args : [];
}

function assign_target(
  ctx: CheckContext,
  target: ExprNode,
  value: PenguType,
  node: AssignStmtNode,
  declare_new: boolean,
): void {
  switch (target.kind) {
    case "ident": {
      const constant = ctx.module.consts.get(target.name);
      if (constant !== undefined && constant.is_static && constant.mutable) {
        if (require_unsafe(ctx, target.span, `«${target.name}» es «static mut»: su escritura requiere «unsafe»`)) {
          return;
        }
        check_initialization(ctx, constant.type, value, node.value.span, `al asignar a «${target.name}»`, node.value);
        return;
      }
      const variable = lookup(ctx.scope, target.name);
      if (variable === undefined) {
        if (declare_new) {
          // `x = v` y `mut x = v` declaran la variable.
          check_ref_storage(ctx, value, target.span, `la variable «${target.name}»`);
          const info = declare(ctx.scope, target.name, value, {
            mutable: node.mutable,
            kind: "local",
            span: target.span,
          });
          if (info !== undefined && contains_ref(value)) set_variable_origins(ctx, info, node.value);
          if (info !== undefined && contains_ref(value)) check_ref_binding_region(ctx, info, node.value, target.span);
          if (info !== undefined && binds_borrow(value)) bind_reference_borrows(ctx, node.value);
          ctx.types?.set(target, value);
          record_local(ctx, target.name, value, node.mutable, "variable", target.span, ctx.block_span ?? node.span);
          return;
        }
        report_error(ctx, CODES.unknown_identifier, `no existe «${target.name}» en este ámbito`, target.span);
        return;
      }
      if (reject_captured_write(ctx, variable, target.span)) return;
      if (!variable.mutable) {
        report_error(
          ctx,
          CODES.mutable_required,
          `«${target.name}» es inmutable; decláralo con «mut»`,
          target.span,
        );
        return;
      }
      if (!ensure_not_borrowed(ctx, target.name, target.span, "modificar")) return;
      check_ref_binding_region(ctx, variable, node.value, target.span);
      check_initialization(ctx, variable.type, value, node.value.span, `al asignar a «${target.name}»`, node.value);
      // Reasignar un valor move-only lo deja inicializado y utilizable de nuevo.
      if (variable.type.kind === "unique") set_moved(ctx.session, variable, false);
      return;
    }
    case "member": {
      const object = infer_expr(ctx, target.object);
      // Propiedad de un objeto del host: solo se escribe si se declaró `mut`.
      const host = host_type_of(ctx, object);
      if (host !== undefined) {
        const member = host_member_of(ctx, host, target.name);
        if (member === undefined) {
          report_error(ctx, CODES.unknown_field, `«${host.name}» no tiene la propiedad «${target.name}»`, target.span);
          return;
        }
        if (member.kind === "method") {
          report_error(ctx, CODES.invalid_assignment, `«${target.name}» es un método: no se puede asignar`, target.span);
          return;
        }
        if (member.kind === "index") {
          report_error(ctx, CODES.invalid_assignment, `«${target.name}» es el índice de «${host.name}»`, target.span);
          return;
        }
        if (!member.mutable) {
          report_error(
            ctx,
            CODES.mutable_required,
            `«${target.name}» es de solo lectura en «${host.name}»: declárala con «mut» en el bloque «host»`,
            target.span,
          );
          return;
        }
        if (!require_mutable_root(ctx, target, "modificar")) return;
        check_initialization(
          ctx,
          host_property_type_of(ctx, member, host, named_args(object)),
          value,
          node.value.span,
          `al asignar a «${target.name}»`,
          node.value,
        );
        return;
      }
      if (!require_mutable_root(ctx, target, "modificar")) return;
      const expected = member_of_builtin(object, target.name);
      if (expected === undefined) {
        const field = object.kind === "named" ? rune_field_of(ctx, object.name, target.name) : undefined;
        if (field === undefined) {
          report_error(
            ctx,
            CODES.unknown_field,
            `«${type_display(object)}» no tiene el campo «${target.name}»`,
            target.span,
          );
          return;
        }
        if (!check_private(ctx, field.is_private, field.realm, target.name, target.span)) return;
        check_initialization(ctx, field.type, value, node.value.span, `al asignar a «${target.name}»`, node.value);
        return;
      }
      check_initialization(ctx, expected, value, node.value.span, `al asignar a «${target.name}»`, node.value);
      return;
    }
    case "index": {
      const object = infer_expr(ctx, target.object);
      // Índice de un objeto del host: `storage[clave] = valor`.
      const host = host_type_of(ctx, object);
      if (host !== undefined) {
        if (host.index === undefined) {
          report_error(ctx, CODES.cannot_infer, `«${host.name}» no tiene índice`, target.span);
          return;
        }
        if (!host.index.mutable) {
          report_error(
            ctx,
            CODES.mutable_required,
            `el índice de «${host.name}» es de solo lectura: decláralo con «mut» en el bloque «host»`,
            target.span,
          );
          return;
        }
        infer_expr(ctx, target.index);
        check_initialization(ctx, host_index_value_type(ctx, host.index, host, named_args(object)), value, node.value.span, "al asignar al índice", node.value);
        return;
      }
      if (!require_mutable_root(ctx, target, "modificar")) return;
      infer_expr(ctx, target.index);
      const expected = index_value_type(
        builtin_index_result(object) ?? rune_index_result(ctx, object),
      );
      if (expected === undefined) {
        report_error(
          ctx,
          CODES.cannot_infer,
          `no se puede indexar un valor de tipo «${type_display(object)}»`,
          target.span,
        );
        return;
      }
      check_initialization(ctx, expected, value, node.value.span, "al asignar al índice", node.value);
      return;
    }
    case "self": {
      // `@ = valor` reasigna el receptor (seal: el valor subyacente).
      if (ctx.self_type === undefined) {
        report_error(ctx, CODES.invalid_assignment, "«@» solo se puede asignar dentro de un método", target.span);
        return;
      }
      if (!ctx.self_mutable) {
        report_error(
          ctx,
          CODES.mutable_required,
          "«@» es inmutable; declara el método como «mut» para reasignarlo",
          target.span,
        );
        return;
      }
      check_initialization(ctx, ctx.self_type, value, node.value.span, "al asignar a «@»", node.value);
      return;
    }
    case "unary": {
      if (target.op !== "*") {
        report_error(ctx, CODES.invalid_assignment, "el destino de la asignación no es asignable", target.span);
        return;
      }
      const operand = infer_expr(ctx, target.operand);
      if (operand.kind !== "raw") {
        report_error(
          ctx,
          CODES.invalid_assignment,
          `no se puede escribir a través de «${type_display(operand)}»: usa «raw<T>»`,
          target.span,
        );
        return;
      }
      if (require_unsafe(ctx, target.span, "escribir a través de un «raw<T>» requiere «unsafe»")) {
        return;
      }
      check_initialization(ctx, operand.inner, value, node.value.span, "al escribir en el puntero", node.value);
      return;
    }
    default:
      report_error(ctx, CODES.invalid_assignment, "el destino de la asignación no es asignable", target.span);
  }
}

function set_target_origins(ctx: CheckContext, target: ExprNode, value: ExprNode): void {
  if (target.kind !== "ident") return;
  const variable = lookup(ctx.scope, target.name);
  if (variable === undefined || !contains_ref(variable.type)) return;
  // Reasignar no borra un origen anterior: sin análisis de flujo, una rama
  // puede haber dejado la referencia apuntando a un lugar local. Acumular
  // es conservador y evita aceptar un retorno que solo es seguro en la
  // última ruta recorrida por el checker.
  for (const [id, label] of origin_of(ctx, value)) variable.origins.set(id, label);
}

// El `operator []` puede devolver `ref<V>`; para leer o escribir el
// índice el valor útil es `V`.
function index_value_type(type: PenguType | undefined): PenguType | undefined {
  return type?.kind === "ref" ? type.inner : type;
}

// Tipo que devuelve el `operator []` de una rune, si lo declara.
export function rune_index_result(ctx: CheckContext, type: PenguType): PenguType | undefined {
  if (type.kind !== "named") return undefined;
  return rune_method_of(ctx, type.name, "[]")?.result;
}

function target_type(ctx: CheckContext, target: ExprNode): PenguType {
  switch (target.kind) {
    case "ident": {
      const variable = lookup(ctx.scope, target.name);
      return variable?.type ?? UNKNOWN;
    }
    case "member":
      return member_of_builtin(infer_expr(ctx, target.object), target.name) ?? UNKNOWN;
    case "index":
      return index_value_type(
        builtin_index_result(infer_expr(ctx, target.object)) ??
          rune_index_result(ctx, infer_expr(ctx, target.object)),
      ) ?? UNKNOWN;
    default:
      return UNKNOWN;
  }
}

function check_return(
  ctx: CheckContext,
  valueNode: ExprNode | undefined,
  span: Span,
): PenguType {
  if (ctx.defer_depth > 0) {
    report_error(
      ctx,
      CODES.invalid_defer,
      "«return» no puede usarse dentro de un «defer»",
      span,
      ["un «defer» se ejecuta al salir del ámbito; no puede devolver de la función"],
    );
    return VOID;
  }
  if (ctx.current_return === undefined) {
    report_error(ctx, CODES.missing_return, "«return» fuera de una función", span);
    return VOID;
  }

  if (valueNode === undefined) {
    if (ctx.current_return.kind !== "void" && !is_any(ctx.current_return)) {
      report_error(
        ctx,
        CODES.missing_return,
        `la función debe devolver «${type_display(ctx.current_return)}»`,
        span,
      );
    }
    return VOID;
  }

  const value = infer_expr(ctx, valueNode);
  if (ctx.current_return.kind === "void") {
    report_error(ctx, CODES.type_mismatch, "una función «void» no devuelve valor", valueNode.span);
    return VOID;
  }
  if (check_self_reference_return(ctx, ctx.current_return, valueNode)) return VOID;
  check_initialization(ctx, ctx.current_return, value, valueNode.span, "como valor de retorno", valueNode);
  if (value.kind === "unique") mark_moved(ctx, valueNode, value);
  if (ctx.current_return.kind === "ref") check_ref_return(ctx, valueNode);
  mark_path_terminated(ctx);
  return VOID;
}

// `return @` con un retorno `ref<T>` es la forma explícita de devolver el
// receptor sin copiarlo. Solo puede escapar desde una runa con identidad y,
// si la referencia es mutable, desde un método `mut`.
export function check_self_reference_return(
  ctx: CheckContext,
  expected: PenguType,
  node: ExprNode | undefined,
): boolean {
  if (node === undefined || node.kind !== "self" || expected.kind !== "ref") return false;
  if (expected.mutable && !ctx.self_mutable) {
    ctx.sink.add(
      make_error(
        CODES.mutable_required,
        "un método inmutable no puede devolver «mut ref» al receptor",
        node.span,
        "declara el método con «mut» para devolver una referencia mutable a «@»",
      ),
    );
    return true;
  }
  if (ctx.self_type !== undefined) {
    check_initialization(
      ctx,
      expected.inner,
      ctx.self_type,
      node.span,
      "como referencia al receptor",
      node,
    );
  }
  check_ref_return(ctx, node);
  return true;
}

export function check_block(ctx: CheckContext, block: Block): PenguType {
  const previous = ctx.scope;
  ctx.scope = { parent: previous, depth: previous.depth + 1, vars: new Map() };
  return with_block_span(ctx, block.span, () => {
    try {
      let last: PenguType = VOID;
      for (const statement of block.statements) {
        last = check_statement(ctx, statement);
        if (statement.kind === "return" || statement.kind === "break" || statement.kind === "continue") {
          last = VOID;
        }
      }
      return last;
    } finally {
      ctx.scope = previous;
    }
  });
}

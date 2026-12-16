import {
  add_borrow,
  ensure_not_iterating,
  ensure_not_borrowed,
} from "../ir/semantic/security/borrows.ts";
// Inferencia de tipos para expresiones.
//
// Cada función devuelve el tipo de la expresión y emite diagnósticos
// cuando algo no encaja. Los errores devuelven `any` para no generar
// cascadas de errores secundarios.

import type {
  ArgNode,
  Block,
  CallNode,
  ExprNode,
  ForClauseNode,
  LambdaNode,
  MatchArm,
  PatternNode,
  SwitchArm,
} from "../frontend/ast.ts";
import { CODES } from "../diagnostics/codes.ts";
import { error as make_error, warning as make_warning } from "../diagnostics/diagnostic.ts";
import { merge_spans } from "../util/span.ts";
import type { Span } from "../util/span.ts";
import type { ParamNode } from "../frontend/ast_param.ts";
import { suggest_name } from "../util/suggest.ts";
import { declare, lookup } from "./scopes.ts";
import type { CheckContext } from "./checker_context.ts";
import { is_moved } from "../ir/semantic/session.ts";
import { with_scope } from "./checker_context.ts";
import { symbol_type_of } from "./external.ts";
import { record_lambda_read, record_lambda_self, is_copyable } from "../ir/semantic/security/closures.ts";
import { check_moved_use, mark_thread_capture_moved } from "../ir/semantic/security/moves.ts";
import { require_unsafe } from "../ir/semantic/security/unsafe.ts";
import { report_thread_unsafe } from "../ir/semantic/security/threads.ts";
import { send_reason } from "../ir/semantic/security/threads.ts";
import { needs_include_capability } from "./checker_generics.ts";
import {
  can_assign,
  check_initialization,
  expect_bool,
  is_generic_type,
  report_type_mismatch,
  with_block_span,
} from "./checker_context.ts";
import {
  BOOL,
  CHAR,
  FLOAT,
  INT,
  NONE,
  NULLPTR,
  SIZE_T,
  STRING,
  UNKNOWN,
  VOID,
  any_type,
  float_rank,
  function_type,
  integer_shape,
  is_any,
  is_float,
  is_integer,
  is_name,
  is_numeric,
  is_string,
  join_types,
  contains_ref,
  named,
  numeric_join,
  primitive,
  optional,
  ref_to,
  tuple_type,
  type_display,
  type_equals,
  types_equal,
} from "./types.ts";
import type { PenguType } from "./types.ts";
import { STRING_TYPES, is_primitive_type } from "../frontend/ast_type.ts";
import type { TypeNode } from "../frontend/ast_type.ts";
import type { OmenVariantInfo } from "./type_env.ts";
import { function_type_of, omen_methods_of } from "./module_info.ts";
import { find_free_operator } from "./operators.ts";
import { substitute_generics } from "./types.ts";
import type { FunctionInfo } from "./module_info.ts";
import { builtin_function, is_builtin_module } from "./builtin_modules.ts";
import { shared_type, unique_type, weak_type } from "./types.ts";
import { find_echo_method, find_rune_field, find_rune_method, is_heir_of, resolve_type_node } from "./type_env.ts";
import { rune_lookup } from "./rune_lookup.ts";
import { descriptor_tuple_type, resolve_descriptor } from "./descriptor.ts";
import { check_module_symbol_private, check_private, check_rune_private } from "./visibility.ts";
import type { TypeEnv } from "./type_env.ts";
import type { OmenInfo } from "./type_env.ts";
import {
  builtin_index_result,
  is_map_type,
  is_sequence_container,
  is_set_type,
  is_string_type,
  map_key_value,
  member_of_builtin,
  sequence_element,
} from "./builtin_members.ts";
import {
  host_global_of,
  host_global_type_of,
  host_index_of,
  host_index_value_type,
  host_type_of,
} from "./host_types.ts";
import { check_statement } from "./checker_stmt.ts";
import { origin_of } from "../ir/semantic/security/origins.ts";
import { infer_call, infer_construction, infer_declared, literal_element, mark_moved } from "./checker_call.ts";
import {
  block_terminated,
  capture_moves,
  join_branches,
  pop_flow_frame,
  push_flow_frame,
  record_block_termination,
  restore_moves,
} from "./flow.ts";
import { infer_member, infer_path, rune_operator_method } from "./checker_member.ts";
import { infer_binary, infer_cast, infer_unary, is_display, validate_ordering_pair } from "./checker_ops.ts";
import {
  infer_await,
  infer_comprehension,
  infer_for_iter,
  infer_for_numeric,
  infer_if,
  infer_lambda,
  infer_match,
  infer_switch,
} from "./checker_control.ts";

export function infer_block(ctx: CheckContext, block: Block): PenguType {
  return with_block_span(ctx, block.span, () => with_new_scope(ctx, () => {
    const frame = push_flow_frame(ctx);
    try {
      let last: PenguType = VOID;
      for (const statement of block.statements) {
        last = check_statement(ctx, statement);
      }
      record_block_termination(ctx, block, frame.terminated);
      return last;
    } finally {
      pop_flow_frame(ctx, frame);
    }
  }));
}

export function with_new_scope<T>(ctx: CheckContext, fn: () => T): T {
  // `with_scope` lleva la profundidad y libera los préstamos del ámbito.
  return with_scope(ctx, () => fn());
}

export function infer_expr(ctx: CheckContext, node: ExprNode): PenguType {
  const type = infer_expr_impl(ctx, node);
  ctx.types?.set(node, type);
  if (contains_ref(type)) ctx.session.expr_origins.set(node, origin_of(ctx, node));
  return type;
}

function thread_capture_reason(ctx: CheckContext, type: PenguType): string | undefined {
  if (type.kind === "named" && type.generic === true) {
    return needs_include_capability(ctx, "Send")
      ? undefined
      : "el parámetro genérico no declara «needs Send»";
  }
  return send_reason(ctx.module.env, type);
}

function check_thread_new(
  ctx: CheckContext,
  node: Extract<ExprNode, { kind: "container_new" }>,
): PenguType {
  const result = named("thread");
  if (node.type_args.length > 0) {
    report_error(
      ctx,
      CODES.wrong_arity,
      "«thread» no acepta argumentos de tipo",
      node.span,
    );
    return result;
  }
  const argument = node.args[0];
  if (node.args.length !== 1 || argument === undefined || argument.spread === true) {
    report_error(
      ctx,
      CODES.wrong_arity,
      "«thread» necesita exactamente una función sin argumentos",
      node.span,
      ["escribe «thread(() -> void ...)»"],
    );
    return result;
  }
  const direct_lambda = argument.expr.kind === "lambda" ? argument.expr : undefined;
  const previous_thread_lambda = ctx.session.thread_lambda;
  if (direct_lambda !== undefined) ctx.session.thread_lambda = direct_lambda;
  let value: PenguType;
  try {
    value = infer_expr(ctx, argument.expr);
  } finally {
    ctx.session.thread_lambda = previous_thread_lambda;
  }
  if (value.kind !== "function" || value.variadic || value.params.length > 0) {
    report_thread_unsafe(ctx, "el argumento de «thread» no es una función de cero parámetros",
      argument.expr.span,
      ["«thread» ejecuta la función sin argumentos; usa una lambda «() -> void»"],
    );
    return result;
  }
  if (argument.mutable) {
    report_thread_unsafe(ctx, "el argumento de «thread» no puede ser «mut»",
      argument.span,
    );
    return result;
  }

  if (argument.expr.kind === "lambda") {
    for (const capture of argument.expr.capture_list ?? []) {
      const variable = lookup(ctx.scope, capture.name);
      if (variable === undefined) {
        report_thread_unsafe(ctx, `no se pudo verificar la captura «${capture.name}» del hilo`,
          argument.expr.span,
        );
        continue;
      }
      if (capture.moved === true) {
        const reason = thread_capture_reason(ctx, variable.type);
        if (reason !== undefined) {
          report_thread_unsafe(ctx, `no se puede mover «${capture.name}» a un hilo: no es Send`,
            capture.span ?? argument.expr.span,
            [reason],
          );
        } else if (!is_moved(ctx.session, variable)) {
          mark_moved(
            ctx,
            { kind: "ident", name: capture.name, span: capture.span ?? argument.expr.span },
            variable.type,
          );
          mark_thread_capture_moved(ctx, variable);
        }
        continue;
      }
      // Si no es copiable, la captura ya emitió E0607. Aquí solo se
      // comprueba que la copia es Send.
      if (!is_copyable(ctx.module.env, variable.type)) continue;
      const reason = thread_capture_reason(ctx, variable.type);
      if (reason !== undefined) {
        report_thread_unsafe(ctx, `la captura «${capture.name}» no es segura para un hilo`,
          argument.expr.span,
          [reason],
        );
      }
    }
    return result;
  }

  if (argument.expr.kind === "ident") {
    if (!ctx.module.functions.has(argument.expr.name)) {
      report_thread_unsafe(ctx, "«thread» solo acepta una lambda directa o una función de nivel superior",
        argument.expr.span,
        ["una variable local con tipo función puede tener capturas no verificables"],
      );
    }
    return result;
  }

  if (argument.expr.kind === "path") {
    const first = argument.expr.segments[0];
    const second = argument.expr.segments[1];
    const imported = first === undefined ? undefined : ctx.external?.modules.get(first);
    if (argument.expr.segments.length !== 2 || imported?.functions.get(second ?? "") === undefined) {
      report_thread_unsafe(ctx, "«thread» solo acepta una lambda directa o una función de nivel superior",
        argument.expr.span,
      );
    }
    return result;
  }

  report_thread_unsafe(ctx, "«thread» solo acepta una lambda directa o una función de nivel superior",
    argument.expr.span,
    ["así el compilador puede verificar todas las capturas"],
  );
  return result;
}

function infer_expr_impl(ctx: CheckContext, node: ExprNode): PenguType {
  switch (node.kind) {
    case "container_new": {
      if (node.name === "thread") return check_thread_new(ctx, node);
      const args = node.type_args.map((arg) => resolve_type_node(arg, ctx.module.env, ctx.sink));
      for (const arg of node.args) infer_expr(ctx, arg.expr);
      if (STRING_TYPES.has(node.name) && node.type_args.length === 0) return primitive(node.name);
      if (node.name === "bitset") {
        if (node.size !== undefined) {
          const size = infer_expr(ctx, node.size);
          check_initialization(ctx, INT, size, node.size.span, "en el tamaño del bitset", node.size);
        }
        return named("bitset", [INT]);
      }
      return named(node.name, args);
    }
    case "int_lit":
      return INT;
    case "float_lit":
      return FLOAT;
    case "bool_lit":
      return BOOL;
    case "char_lit":
      return CHAR;
    case "string_lit":
      // Las interpolaciones `#{...}` también deben analizarse y su
      // valor tiene que implementar `Display`.
      for (const part of node.parts) {
        if (part.kind !== "expr_part") continue;
        const part_type = infer_expr(ctx, part.expr);
        if (!is_display(ctx, part_type)) {
          report_error(
            ctx,
            CODES.not_display,
            `«${type_display(part_type)}» no se puede interpolar: no implementa «Display»`,
            part.expr.span,
            rune_lookup(ctx, type_display(part_type)) !== undefined
              ? [`añade «enchanting ${type_display(part_type)}» con «to_string = -> string»`]
              : [],
          );
        }
      }
      return STRING;
    case "none_lit":
      return NONE;
    case "nullptr_lit":
      return NULLPTR;
    case "ident":
      return infer_ident(ctx, node.name, node.span);
    case "self":
      if (ctx.self_type === undefined) {
        report_error(ctx, CODES.unknown_identifier, "«@» solo puede usarse dentro de un rune", node.span);
        return UNKNOWN;
      }
      record_lambda_self(ctx, node.span);
      return ctx.self_type;
    case "parent_call":
      return any_type("llamada a parent");
    case "descriptor": {
      const type_node = node.type_args[0];
      if (type_node === undefined) return UNKNOWN;
      const target = resolve_type_node(type_node, ctx.module.env, ctx.sink);
      const envs = [ctx.module.env, ...[...(ctx.external?.modules.values() ?? [])].map((module) => module.env)];
      const resolution = resolve_descriptor(target, envs, ctx.module.realm);
      if (resolution.error !== undefined) {
        report_error(ctx, resolution.error.code, resolution.error.message, node.span, [...resolution.error.notes]);
        return UNKNOWN;
      }
      const info = resolution.info!;
      ctx.module.descriptor_info.set(node, info);
      return descriptor_tuple_type(info.target, info.fields);
    }
    case "path":
      return infer_path(ctx, node.segments, node.span, node.type_args);
    case "member":
      return infer_member(ctx, infer_expr(ctx, node.object), node.name, node.span, node);
    case "index": {
      const object = infer_expr(ctx, node.object);
      infer_expr(ctx, node.index);
      const host = host_type_of(ctx, object);
      if (host !== undefined) {
        const index = host_index_of(ctx, host);
        if (index !== undefined) return host_index_value_type(ctx, index);
      }
      const result = builtin_index_result(object);
      if (result !== undefined) return result;
      const user_index = rune_operator_method(ctx, object, "[]");
      if (user_index !== undefined) return user_index;
      if (node.object.kind === "member" && node.object.name === "map") return any_type("elemento");
      if (is_any(object)) return object;
      report_error(
        ctx,
        CODES.cannot_infer,
        `no se puede indexar un valor de tipo «${type_display(object)}»`,
        node.span,
      );
      return UNKNOWN;
    }
    case "call":
      return infer_call(ctx, node);
    case "try": {
      if (ctx.defer_depth > 0) {
        report_error(
          ctx,
          CODES.invalid_defer,
          "«?» no puede usarse dentro de un «defer»",
          node.span,
          ["el defer se ejecuta al salir del ámbito; no puede propagar un retorno anticipado"],
        );
      }
      const operand = infer_expr(ctx, node.value);
      return infer_try(ctx, operand, node.span);
    }
    case "unary":
      return infer_unary(ctx, node.op, node.operand, node.span);
    case "binary":
      return infer_binary(ctx, node.op, node.left, node.right, node.span);
    case "chained_compare": {
      const types = node.operands.map((operand) => infer_expr(ctx, operand));
      for (let index = 0; index < node.operators.length; index += 1) {
        const left = types[index];
        const right = types[index + 1];
        const left_node = node.operands[index];
        const right_node = node.operands[index + 1];
        if (left === undefined || right === undefined || left_node === undefined || right_node === undefined) continue;
        if (is_any(left) || is_any(right)) continue;
        if (is_generic_type(ctx, left) || is_generic_type(ctx, right)) continue;
        validate_ordering_pair(
          ctx,
          node.operators[index]!,
          left,
          right,
          merge_spans(left_node.span, right_node.span),
        );
      }
      return BOOL;
    }
    case "cast":
      return infer_cast(ctx, node);
    case "range": {
      const start = infer_expr(ctx, node.start);
      const end = infer_expr(ctx, node.end);
      if (is_float(start) || is_float(end)) return { kind: "range", element: FLOAT };
      return { kind: "range", element: INT };
    }
    case "tuple":
      return tuple_type(node.items.map((item) => infer_expr(ctx, item)));
    case "vector_lit": {
      const declared = infer_declared(ctx, node.declared_type);
      const element = literal_element(declared);
      if (declared !== undefined && declared.kind === "array" && node.items.length !== declared.size) {
        report_error(
          ctx,
          CODES.type_mismatch,
          `el literal tiene ${node.items.length} elemento(s) y «${type_display(declared)}» espera ${declared.size}`,
          node.span,
        );
      }
      const first_type = element ?? (node.items.length > 0 ? infer_expr(ctx, node.items[0] as ExprNode) : UNKNOWN);
      for (const item of node.items) {
        check_initialization(ctx, first_type, infer_expr(ctx, item), item.span, "en el vector", item);
      }
      return declared ?? named("vector", [first_type]);
    }
    case "set_lit": {
      const declared = infer_declared(ctx, node.declared_type);
      const element = literal_element(declared);
      const first_type = element ?? (node.items.length > 0 ? infer_expr(ctx, node.items[0] as ExprNode) : UNKNOWN);
      for (const item of node.items) {
        check_initialization(ctx, first_type, infer_expr(ctx, item), item.span, "en el conjunto", item);
      }
      return declared ?? named("set", [first_type]);
    }
    case "map_lit": {
      const declared = infer_declared(ctx, node.declared_type);
      const declared_key = declared?.kind === "named" ? declared.args[0] : undefined;
      const declared_value = declared?.kind === "named" ? declared.args[1] : undefined;
      if (node.entries.length === 0) {
        return declared ?? named("map", [declared_key ?? UNKNOWN, declared_value ?? UNKNOWN]);
      }
      const first = node.entries[0]!;
      const key = declared_key ?? infer_expr(ctx, first.key);
      const value = declared_value ?? infer_expr(ctx, first.value);
      for (const entry of node.entries) {
        check_initialization(ctx, key, infer_expr(ctx, entry.key), entry.key.span, "en la clave del mapa", entry.key);
        check_initialization(ctx, value, infer_expr(ctx, entry.value), entry.value.span, "en el valor del mapa", entry.value);
      }
      return declared ?? named("map", [key, value]);
    }
    case "comprehension":
      return infer_comprehension(ctx, node.container, node.body, node.key, node.clauses);
    case "if":
      return infer_if(ctx, node);
    case "switch":
      return infer_switch(ctx, node);
    case "match":
      return infer_match(ctx, node);
    case "do":
      return infer_block(ctx, node.block);
    case "while":
    case "repeat": {
      const condition = node.kind === "while" ? node.condition : node.condition;
      const before = capture_moves(ctx);
      expect_bool(ctx, infer_expr(ctx, condition), condition.span, "la condición del bucle");
      const break_types: PenguType[] = [];
      restore_moves(ctx, before);
      with_loop(ctx, () => infer_block(ctx, node.body), break_types);
      join_branches(ctx, before, [{
        state: capture_moves(ctx),
        terminated: false,
      }], true);
      return loop_result_type(break_types);
    }
    case "for_numeric":
      return infer_for_numeric(ctx, node);
    case "for_iter":
      return infer_for_iter(ctx, node);
    case "lambda":
      return infer_lambda(ctx, node);
    case "await":
      return infer_await(ctx, node);
    case "unsafe":
      ctx.unsafe_depth += 1;
      try {
        return infer_block(ctx, node.block);
      } finally {
        ctx.unsafe_depth -= 1;
      }
  }
}

export function with_loop<T>(ctx: CheckContext, fn: () => T, break_types?: PenguType[]): T {
  ctx.loop_depth += 1;
  if (break_types !== undefined) ctx.break_types.push(break_types);
  try {
    return fn();
  } finally {
    if (break_types !== undefined) ctx.break_types.pop();
    ctx.loop_depth -= 1;
  }
}

// Une los tipos de todos los `break value` de un bucle en un `T?`.
export function loop_result_type(break_types: readonly PenguType[]): PenguType {
  if (break_types.length === 0) return VOID;
  let joined: PenguType = break_types[0] ?? UNKNOWN;
  for (const type of break_types) joined = join_types(joined, type) ?? joined;
  return optional(joined);
}

export function report_error(
  ctx: CheckContext,
  code: string,
  message: string,
  span: Span,
  notes: readonly string[] = [],
): void {
  ctx.sink.add(make_error(code, message, span, ...notes));
}


function infer_try(ctx: CheckContext, operand: PenguType, span: Span): PenguType {
  if (is_any(operand)) return UNKNOWN;
  const expected = ctx.current_return;
  if (operand.kind === "optional") {
    if (expected === undefined || expected.kind !== "optional") {
      report_error(
        ctx,
        CODES.invalid_try,
        "«?» sobre un opcional solo puede usarse en una función que devuelva un opcional",
        span,
        ["anota el retorno como «T?» o usa «match»/«or_else»"],
      );
      return operand.inner;
    }
    if (!is_any(operand.inner) && !is_any(expected.inner) && !is_generic_type(ctx, operand.inner) && !is_generic_type(ctx, expected.inner) && !type_equals(operand.inner, expected.inner)) {
      report_error(
        ctx,
        CODES.type_mismatch,
        `«?» produce «${type_display(operand.inner)}» pero la función devuelve «${type_display(expected)}»`,
        span,
      );
    }
    return operand.inner;
  }
  if (operand.kind === "named" && operand.name === "Result" && operand.args.length === 2) {
    const value = operand.args[0] ?? UNKNOWN;
    const error = operand.args[1] ?? UNKNOWN;
    if (expected === undefined || expected.kind !== "named" || expected.name !== "Result" || expected.args.length !== 2) {
      report_error(
        ctx,
        CODES.invalid_try,
        "«?» sobre un «Result» solo puede usarse en una función que devuelva un «Result»",
        span,
        ["anota el retorno como «Result<T, E>» o trata el resultado con «match»"],
      );
      return value;
    }
    const expected_error = expected.args[1] ?? UNKNOWN;
    if (!is_any(error) && !is_any(expected_error) && !is_generic_type(ctx, error) && !is_generic_type(ctx, expected_error) && !type_equals(error, expected_error)) {
      report_error(
        ctx,
        CODES.type_mismatch,
        `«?» propaga un error «${type_display(error)}» pero la función devuelve errores «${type_display(expected_error)}»`,
        span,
        ["convierte el error antes con «?» o usa «match»"],
      );
    }
    return value;
  }
  report_error(
    ctx,
    CODES.invalid_try,
    `«?» necesita un «Result<T, E>» o un opcional y recibió «${type_display(operand)}»`,
    span,
    ["usa «?» solo sobre valores que representan éxito o fallo"],
  );
  return UNKNOWN;
}

function infer_ident(ctx: CheckContext, name: string, span: Span): PenguType {
  const variable = lookup(ctx.scope, name);
  if (variable !== undefined) {
    // Un literal que lee una variable exterior la captura por copia: no
    // puede cruzar como callback C y no puede quedarse con una referencia.
    record_lambda_read(ctx, name, variable, span);
    check_moved_use(ctx, name, variable, span);
    return variable.type;
  }

  const constant = ctx.module.consts.get(name);
  if (constant !== undefined) {
    // `static mut` solo se toca desde `unsafe`.
    if (constant.is_static && constant.mutable) {
      require_unsafe(ctx, span, `«${name}» es «static mut»: su acceso requiere «unsafe»`);
    }
    return constant.type;
  }

  const fn = ctx.module.functions.get(name);
  if (fn !== undefined) return function_type_of(fn);

  const visible_rune = rune_lookup(ctx, name);
  if (visible_rune !== undefined) {
    if (!check_rune_private(ctx, visible_rune.rune, name, span)) return UNKNOWN;
    return named(name);
  }
  if (ctx.module.env.omens.has(name)) {
    const omen = ctx.module.env.omens.get(name);
    if (omen !== undefined && !check_private(ctx, omen.is_private, omen.realm, name, span)) return UNKNOWN;
    return named(name);
  }

  // `invoke {a, b} from "mod"` importa los símbolos por su nombre.
  const selective = ctx.external?.selective.get(name);
  if (selective !== undefined) {
    if (!check_module_symbol_private(ctx, selective.module, selective.name, span)) return UNKNOWN;
    const type = symbol_type_of(selective.module, selective.name);
    if (type !== undefined) return type;
  }

  // `document`, `window`, `performance`… los declara `host global`.
  const host = host_global_of(ctx, name);
  if (host !== undefined) return host_global_type_of(ctx, host);

  const suggestion = suggest_name(name, known_names(ctx));
  const hint = suggestion === undefined ? "" : `; ¿quisiste decir «${suggestion}»?`;
  report_error(ctx, CODES.unknown_identifier, `no existe «${name}» en este ámbito${hint}`, span);
  return UNKNOWN;
}

// Nombres visibles en el ámbito: se usan para sugerir alternativas.
export function known_names(ctx: CheckContext): string[] {
  const names: string[] = [];
  let scope: typeof ctx.scope | undefined = ctx.scope;
  while (scope !== undefined) {
    names.push(...scope.vars.keys());
    scope = scope.parent;
  }
  names.push(...ctx.module.functions.keys());
  names.push(...ctx.module.consts.keys());
  names.push(...ctx.module.env.runes.keys());
  for (const module of ctx.external?.modules.values() ?? []) names.push(...module.env.runes.keys());
  names.push(...ctx.module.env.omens.keys());
  names.push(...ctx.module.env.aliases.keys());
  return names;
}


// Las piezas viven en módulos aparte; se reexportan para que el resto
// del checker siga importando desde aquí.
export { check_arguments, infer_construction, param_binding_type, root_ident, mark_moved } from "./checker_call.ts";
export { infer_member, infer_path, rune_operator_method } from "./checker_member.ts";
export { infer_unary, infer_binary, infer_cast, is_safe_cast, is_display, is_conversion_target } from "./checker_ops.ts";
export { infer_if, infer_switch, infer_match, infer_comprehension, infer_for_numeric, infer_for_iter, infer_lambda } from "./checker_control.ts";
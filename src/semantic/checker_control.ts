// Inferencia de las expresiones de control: `if`, `unless`, `switch`,
// `match`, `do`, bucles, comprensiones y funciones literales.

// cascadas de errores secundarios.

import type {
  ArgNode,
  AwaitNode,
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
import type { Span } from "../util/span.ts";
import type { ParamNode } from "../frontend/ast_param.ts";
import { suggest_name } from "../util/suggest.ts";
import { declare, lookup } from "./scopes.ts";
import type { CheckContext } from "./checker_context.ts";
import { record_local, with_scope, with_concept_needs } from "./checker_context.ts";
import { reject_captured_write } from "./closure_captures.ts";
import {
  allowed_return_origins,
  check_ref_return,
  check_ref_storage,
  mark_parameter_origin,
} from "./ref_origins.ts";
import { symbol_type_of } from "./external.ts";
import {
  add_borrow,
  ensure_not_iterating,
  can_assign,
  check_initialization,
  ensure_not_borrowed,
  expect_bool,
  is_generic_type,
  report_type_mismatch,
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
  is_ambiguous_type,
  is_any,
  is_float,
  is_integer,
  is_name,
  is_numeric,
  is_string,
  join_types,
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
import { future_inner, future_type, substitute_generics } from "./types.ts";
import type { FunctionInfo } from "./module_info.ts";
import { builtin_function, is_builtin_module } from "./builtin_modules.ts";
import { shared_type, unique_type, weak_type } from "./types.ts";
import { find_echo_method, find_rune_field, find_rune_method, is_heir_of, resolve_type_node } from "./type_env.ts";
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
import { check_statement } from "./checker_stmt.ts";
import { infer_block, infer_expr, report_error, known_names, with_new_scope, with_loop, loop_result_type } from "./checker_expr.ts";
import { param_binding_type, root_ident } from "./checker_call.ts";
import { is_display } from "./checker_ops.ts";
import { check_private } from "./visibility.ts";
import { resolve_iterator_protocol } from "./iterator_protocol.ts";
import {
  block_terminated,
  capture_moves,
  join_branches,
  restore_moves,
  type BranchOutcome,
} from "./flow.ts";

export function infer_if(ctx: CheckContext, node: Extract<ExprNode, { kind: "if" }>): PenguType {
  const condition = infer_expr(ctx, node.condition);
  expect_bool(ctx, condition, node.condition.span, "la condición del «if»");
  const before = capture_moves(ctx);
  restore_moves(ctx, before);
  const then_type = infer_block(ctx, node.then_block);
  const outcomes: BranchOutcome[] = [{
    state: capture_moves(ctx),
    terminated: block_terminated(ctx, node.then_block),
  }];

  if (node.else_block === undefined) {
    join_branches(ctx, before, outcomes, true);
    if (then_type.kind === "void" || is_any(then_type)) return VOID;
    return optional(then_type);
  }

  restore_moves(ctx, before);
  const else_type = infer_block(ctx, node.else_block);
  outcomes.push({
    state: capture_moves(ctx),
    terminated: block_terminated(ctx, node.else_block),
  });
  join_branches(ctx, before, outcomes, false);
  const joined = join_types(then_type, else_type);
  if (joined === undefined) {
    report_error(
      ctx,
      CODES.type_mismatch,
      `las ramas del «if» tienen tipos distintos: «${type_display(then_type)}» y «${type_display(else_type)}»`,
      node.span,
    );
    return UNKNOWN;
  }
  return joined;
}

export function infer_switch(ctx: CheckContext, node: Extract<ExprNode, { kind: "switch" }>): PenguType {
  const subject = infer_expr(ctx, node.subject);
  let result: PenguType | undefined;
  const arms = node.arms as readonly SwitchArm[];
  const omen = subject.kind === "named" ? ctx.module.env.omens.get(subject.name) : undefined;
  const covered = new Set<string>();
  const before = capture_moves(ctx);
  const outcomes: BranchOutcome[] = [];

  for (const arm of arms) {
    for (const pattern of arm.patterns) {
      // `when Rojo` nombra una variante directamente, sin `Color::`.
      const bare_variant =
        pattern.kind === "ident" && omen?.variants.has(pattern.name) ? pattern.name : undefined;
      const type = bare_variant !== undefined ? subject : infer_expr(ctx, pattern);
      if (pattern.kind === "path") {
        covered.add(pattern.segments[pattern.segments.length - 1] ?? "");
      } else if (bare_variant !== undefined) {
        covered.add(bare_variant);
      }
      if (!can_assign(subject, type, ctx.module.env) && !type_equals(subject, type)) {
        check_initialization(ctx, subject, type, pattern.span, "en un «when» del switch", pattern);
      }
    }
    restore_moves(ctx, before);
    const body = infer_block(ctx, arm.body);
    outcomes.push({
      state: capture_moves(ctx),
      terminated: block_terminated(ctx, arm.body),
    });
    result = result === undefined ? body : join_types(result, body) ?? any_type("ramas");
  }

  if (node.else_block !== undefined) {
    restore_moves(ctx, before);
    const else_type = infer_block(ctx, node.else_block);
    outcomes.push({
      state: capture_moves(ctx),
      terminated: block_terminated(ctx, node.else_block),
    });
    join_branches(ctx, before, outcomes, false);
    result = result === undefined ? else_type : join_types(result, else_type) ?? any_type("ramas");
    return result;
  }
  join_branches(ctx, before, outcomes, true);

  // Un `switch` sin `else` sobre un omen de variantes unitarias avisa
  // si deja variantes sin cubrir (un `match` sería más seguro).
  if (omen !== undefined && !omen.is_flags) {
    const unit_like = [...omen.variants.values()].every((variant) => variant.payload.length === 0);
    const missing = [...omen.variants.keys()].filter((name) => !covered.has(name));
    if (unit_like && missing.length > 0) {
      ctx.sink.add(
        make_warning(
          CODES.omen_not_exhaustive,
          `el «switch» no cubre ${missing.map((name) => `«${name}»`).join(", ")}; añade esas variantes o un «else»`,
          node.span,
        ),
      );
    }
  }

  if (result === undefined) return VOID;
  if (result.kind === "void" || is_any(result)) return VOID;
  return optional(result);
}

export function infer_match(ctx: CheckContext, node: Extract<ExprNode, { kind: "match" }>): PenguType {
  const subject = infer_expr(ctx, node.subject);
  const omen = subject.kind === "named" ? ctx.module.env.omens.get(subject.name) : undefined;
  if (subject.kind === "named" && omen === undefined) {
    report_error(ctx, CODES.type_mismatch, `«match» solo admite omens, se recibió «${type_display(subject)}»`, node.span);
    return UNKNOWN;
  }

  let result: PenguType | undefined;
  const covered = new Set<string>();
  let catch_all = false;
  const before = capture_moves(ctx);
  const outcomes: BranchOutcome[] = [];

  for (const arm of node.arms as readonly MatchArm[]) {
    if (arm.guard === undefined) {
      if (arm.pattern.kind === "wildcard_pattern" || arm.pattern.kind === "binding_pattern") {
        catch_all = true;
      }
      if (arm.pattern.kind === "variant_pattern") covered.add(arm.pattern.path[arm.pattern.path.length - 1] ?? "");
    }
    restore_moves(ctx, before);
    const body = with_pattern_scope(ctx, () => {
      bind_pattern(ctx, arm.pattern, subject, omen, match_mapping(subject, omen), arm.body.span);
      return infer_block(ctx, arm.body);
    });
    outcomes.push({
      state: capture_moves(ctx),
      terminated: block_terminated(ctx, arm.body),
    });
    result = result === undefined ? body : join_types(result, body) ?? any_type("ramas");
  }

  if (node.else_block !== undefined) {
    catch_all = true;
    restore_moves(ctx, before);
    const body = infer_block(ctx, node.else_block);
    outcomes.push({
      state: capture_moves(ctx),
      terminated: block_terminated(ctx, node.else_block),
    });
    result = result === undefined ? body : join_types(result, body) ?? any_type("ramas");
  }

  let missing: string[] = [];
  if (omen !== undefined && !catch_all) {
    missing = [...omen.variants.keys()].filter((name) => !covered.has(name));
    if (missing.length > 0) {
      ctx.sink.add(
        make_error(
          CODES.omen_not_exhaustive,
          `faltan variantes en el «match»: ${missing.join(", ")}`,
          node.span,
        ),
      );
    }
  }
  const exhaustive = node.else_block !== undefined || catch_all || (omen !== undefined && missing.length === 0);
  join_branches(ctx, before, outcomes, !exhaustive);

  return result ?? VOID;
}

export function with_pattern_scope<T>(ctx: CheckContext, fn: () => T): T {
  const previous = ctx.scope;
  ctx.scope = { parent: previous, depth: previous.depth + 1, vars: new Map() };
  try {
    return fn();
  } finally {
    ctx.scope = previous;
  }
}

// Los datos de una variante pueden ser genéricos: se sustituyen por
// los argumentos reales del sujeto (`Resultado<int>` → `T` = int).
export function match_mapping(subject: PenguType, omen: OmenInfo | undefined): ReadonlyMap<string, PenguType> {
  if (omen === undefined || subject.kind !== "named" || subject.args.length === 0) return new Map();
  const mapping = new Map<string, PenguType>();
  omen.sigils.forEach((sigil, index) => mapping.set(sigil, subject.args[index] ?? UNKNOWN));
  return mapping;
}

export function bind_pattern(
  ctx: CheckContext,
  pattern: PatternNode,
  subject: PenguType,
  omen: OmenInfo | undefined,
  mapping: ReadonlyMap<string, PenguType> = new Map(),
  scope?: Span,
): void {
  switch (pattern.kind) {
    case "wildcard_pattern":
      return;
    case "literal_pattern":
      return;
    case "binding_pattern":
      declare(ctx.scope, pattern.name, subject, {
        mutable: pattern.mutable,
        kind: "local",
        span: pattern.span,
      });
      record_local(ctx, pattern.name, subject, pattern.mutable, "variable", pattern.span, scope ?? ctx.block_span ?? pattern.span);
      return;
    case "tuple_pattern": {
      const items = subject.kind === "tuple" ? subject.items : [];
      pattern.items.forEach((item, index) => {
        bind_pattern(ctx, item, items[index] ?? UNKNOWN, omen, mapping, scope);
      });
      return;
    }
    case "variant_pattern": {
      const variant = omen?.variants.get(pattern.path[pattern.path.length - 1] ?? "");
      if (variant === undefined) {
        if (omen !== undefined) {
          report_error(
            ctx,
            CODES.unknown_identifier,
            `variante desconocida en el «match»: ${pattern.path.join("::")}`,
            pattern.span,
          );
        }
        return;
      }
      pattern.args.forEach((arg, index) => {
        bind_pattern(ctx, arg, substitute_generics(variant.payload[index] ?? UNKNOWN, mapping), omen, mapping, scope);
      });
      if (pattern.args.length !== variant.payload.length) {
        report_error(
          ctx,
          CODES.wrong_arity,
          `la variante espera ${variant.payload.length} dato(s), recibió ${pattern.args.length}`,
          pattern.span,
        );
      }
      return;
    }
  }
}

export function infer_comprehension(
  ctx: CheckContext,
  container: "vector" | "map" | "set",
  body: ExprNode,
  key: ExprNode | undefined,
  clauses: readonly ForClauseNode[],
): PenguType {
  return with_new_scope(ctx, () => {
    for (const clause of clauses) {
      const iterable = infer_expr(ctx, clause.iterable);
      const [first, second] = clause.variables;
      if (first === undefined) continue;
      let element = element_of_iterable(iterable);
      let custom = false;
      if (!is_native_iterable(iterable) && !is_generic_type(ctx, iterable)) {
        const resolution = resolve_iterator_protocol(iterable, iterator_envs(ctx));
        if (resolution.protocol !== undefined) {
          const protocol = resolution.protocol;
          check_private(ctx, protocol.iterMethod.is_private, protocol.iterMethod.realm, "iter", clause.iterable.span);
          check_private(ctx, protocol.nextMethod.is_private, protocol.nextMethod.realm, "next", clause.iterable.span);
          custom = true;
          element = protocol.element;
        } else if (resolution.error !== undefined) {
          report_error(ctx, CODES.invalid_iterable, resolution.error.message, clause.iterable.span, resolution.error.notes);
        }
      }
      if (custom && second !== undefined) {
        report_error(
          ctx,
          CODES.invalid_iterable,
          "un iterable personalizado se recorre con una sola variable",
          clause.span,
          ["usa «for x in valor»; el índice es responsabilidad del iterador"],
        );
      }
      if (second !== undefined) {
        const index = INT;
        declare(ctx.scope, first, index, { mutable: clause.mutable, kind: "local", span: clause.span });
        declare(ctx.scope, second, element, { mutable: clause.mutable, kind: "local", span: clause.span });
        record_local(ctx, first, index, clause.mutable, "variable", clause.span, body.span);
        record_local(ctx, second, element, clause.mutable, "variable", clause.span, body.span);
      } else {
        declare(ctx.scope, first, element, { mutable: clause.mutable, kind: "local", span: clause.span });
        record_local(ctx, first, element, clause.mutable, "variable", clause.span, body.span);
      }
      if (clause.condition !== undefined) {
        expect_bool(ctx, infer_expr(ctx, clause.condition), clause.condition.span, "el filtro de la comprensión");
      }
    }

    const value = infer_expr(ctx, body);
    if (container === "map") {
      const key_type = key === undefined ? UNKNOWN : infer_expr(ctx, key);
      return named("map", [key_type, value]);
    }
    return named(container, [value]);
  });
}

function is_native_iterable(type: PenguType): boolean {
  const inner = type.kind === "ref" ? type.inner : type;
  if (is_any(inner)) return true;
  if (inner.kind === "range") return true;
  if (is_string_type(inner)) return true;
  if (is_map_type(inner)) return true;
  if (sequence_element(inner) !== undefined) return true;
  if (is_set_type(inner) && inner.kind === "named") return true;
  return false;
}

export function element_of_iterable(type: PenguType): PenguType {
  if (is_any(type)) return type;
  if (type.kind === "range") return type.element;
  if (is_string_type(type)) return CHAR;
  if (is_map_type(type)) {
    const pair = map_key_value(type);
    if (pair !== undefined) return tuple_type([pair.key, pair.value]);
    return UNKNOWN;
  }
  const element = sequence_element(type);
  if (element !== undefined) return element;
  if (is_set_type(type) && type.kind === "named") return type.args[0] ?? UNKNOWN;
  return UNKNOWN;
}

function iterator_envs(ctx: CheckContext) {
  const envs = [ctx.module.env];
  for (const module of ctx.external?.modules.values() ?? []) envs.push(module.env);
  for (const symbol of ctx.external?.selective.values() ?? []) {
    if (!envs.includes(symbol.module.env)) envs.push(symbol.module.env);
  }
  return envs;
}

export function infer_for_numeric(
  ctx: CheckContext,
  node: Extract<ExprNode, { kind: "for_numeric" }>,
): PenguType {
  const start = infer_expr(ctx, node.start);
  const end = infer_expr(ctx, node.end);
  if (node.step !== undefined) {
    infer_expr(ctx, node.step);
  }
  if (!is_any(start) && !is_numeric(start)) {
    report_error(ctx, CODES.type_mismatch, "el inicio del «for» debe ser numérico", node.start.span);
  }
  if (!is_any(end) && !is_numeric(end)) {
    report_error(ctx, CODES.type_mismatch, "el fin del «for» debe ser numérico", node.end.span);
  }
  const variable_type = node.variable_type === undefined
    ? INT
    : resolve_type_node(node.variable_type, ctx.module.env, ctx.sink);

  return with_new_scope(ctx, () => {
    const before = capture_moves(ctx);
    declare(ctx.scope, node.variable, variable_type, {
      mutable: node.mutable,
      kind: "local",
      span: node.span,
    });
    record_local(ctx, node.variable, variable_type, node.mutable, "variable", node.span, node.body.span);
    const break_types: PenguType[] = [];
    restore_moves(ctx, before);
    with_loop(ctx, () => infer_block(ctx, node.body), break_types);
    join_branches(ctx, before, [{
      state: capture_moves(ctx),
      // Un `break` sale del bucle y un `continue` puede volver a entrar:
      // el estado del cuerpo siempre puede alcanzar el punto de unión.
      terminated: false,
    }], true);
    if (node.else_block !== undefined) infer_block(ctx, node.else_block);
    return VOID;
  });
}

export function infer_for_iter(
  ctx: CheckContext,
  node: Extract<ExprNode, { kind: "for_iter" }>,
): PenguType {
  const iterable = infer_expr(ctx, node.iterable);
  let element = element_of_iterable(iterable);
  let custom = false;
  if (!is_native_iterable(iterable) && !is_generic_type(ctx, iterable)) {
    const resolution = resolve_iterator_protocol(iterable, iterator_envs(ctx));
    if (resolution.protocol !== undefined) {
      const protocol = resolution.protocol;
      check_private(ctx, protocol.iterMethod.is_private, protocol.iterMethod.realm, "iter", node.iterable.span);
      check_private(ctx, protocol.nextMethod.is_private, protocol.nextMethod.realm, "next", node.iterable.span);
      custom = true;
      element = protocol.element;
    } else if (resolution.error !== undefined) {
      report_error(ctx, CODES.invalid_iterable, resolution.error.message, node.iterable.span, resolution.error.notes);
    }
  }
  if (custom && node.variables.length > 1) {
    report_error(
      ctx,
      CODES.invalid_iterable,
      "un iterable personalizado se recorre con una sola variable",
      node.span,
      ["usa «for x in valor»; el índice es responsabilidad del iterador"],
    );
  }

  return with_new_scope(ctx, () => {
    const before = capture_moves(ctx);
    const [first, second] = node.variables;
    if (first === undefined) return VOID;
    // Mientras dure el bucle no se puede mutar el contenedor.
    const root = root_ident(node.iterable);
    if (node.mutable && root !== undefined) {
      const variable = lookup(ctx.scope, root.name);
      if (variable !== undefined) {
        const kind = variable.type.kind;
        if (kind !== "shared" && kind !== "raw" && kind !== "ref" && kind !== "unique") {
          reject_captured_write(ctx, variable, root.span);
        }
      }
    }
    if (root !== undefined) ctx.iterating.push({ name: root.name, span: node.span });
    if (second !== undefined) {
      // `for i, x in seq` recorre índices; `for k, v in m` recorre pares.
      const pair = is_map_type(iterable) ? map_key_value(iterable) : undefined;
      const first_type = pair === undefined ? INT : pair.key;
      const second_type = pair === undefined ? element : pair.value;
      declare(ctx.scope, first, first_type, { mutable: false, kind: "local", span: node.span });
      declare(ctx.scope, second, second_type, { mutable: node.mutable, kind: "local", span: node.span });
      record_local(ctx, first, first_type, false, "variable", node.span, node.body.span);
      record_local(ctx, second, second_type, node.mutable, "variable", node.span, node.body.span);
    } else {
      declare(ctx.scope, first, element, { mutable: node.mutable, kind: "local", span: node.span });
      record_local(ctx, first, element, node.mutable, "variable", node.span, node.body.span);
    }
    const break_types: PenguType[] = [];
    try {
      restore_moves(ctx, before);
      with_loop(ctx, () => infer_block(ctx, node.body), break_types);
      join_branches(ctx, before, [{
        state: capture_moves(ctx),
        terminated: false,
      }], true);
      if (node.else_block !== undefined) infer_block(ctx, node.else_block);
    } finally {
      if (root !== undefined) {
        const index = ctx.iterating.findIndex((item) => item.name === root.name && item.span === node.span);
        if (index >= 0) ctx.iterating.splice(index, 1);
      }
    }
    return loop_result_type(break_types);
  });
}

// `await` solo existe dentro de una función `async` y desenvuelve `future<T>`.
// Un `ref<T>` local que cruce el punto de suspensión dejaría de ser exclusivo
// (el llamante podría mutarlo mientras la tarea espera), así que se rechaza
// con E0606.
export function infer_await(ctx: CheckContext, node: AwaitNode): PenguType {
  const operand = infer_expr(ctx, node.value);

  if (ctx.async_depth === 0) {
    ctx.sink.add(
      make_error(
        CODES.await_outside_async,
        "«await» solo se puede usar dentro de una función «async»",
        node.span,
        "marca la función como «async» o quita el «await»",
      ),
    );
    return UNKNOWN;
  }

  const borrow = ctx.borrows[ctx.borrows.length - 1];
  if (borrow !== undefined) {
    ctx.sink.add(
      make_error(
        CODES.borrow_across_await,
        `«${borrow.name}» sigue prestado cuando la tarea se suspende`,
        node.span,
        "suelta el préstamo antes del «await»: una referencia no puede cruzar un punto de suspensión",
      ),
    );
    return UNKNOWN;
  }

  const task_inner = operand.kind === "named" && operand.name === "Task" ? operand.args[0] : undefined;
  const inner = future_inner(operand) ?? task_inner ?? host_promise_inner(operand);
  if (inner !== undefined) return inner;
  if (is_any(operand)) return UNKNOWN;

  ctx.sink.add(
    make_error(
      CODES.type_mismatch,
      `«await» necesita un «future<T>», «Task<T>» o un «js::Promise<T>» y recibió «${type_display(operand)}»`,
      node.span,
      "usa «await» solo con llamadas a funciones «async»",
    ),
  );
  return UNKNOWN;
}

// `js::Promise<T>` del catálogo del navegador es la promesa del host: se puede
// esperar con `await` igual que un `future<T>`.
function host_promise_inner(type: PenguType): PenguType | undefined {
  if (type.kind !== "named") return undefined;
  const base = type.name.startsWith("js::") ? type.name.slice(4) : type.name;
  if (base !== "Promise") return undefined;
  return type.args[0];
}

export function infer_lambda(ctx: CheckContext, node: LambdaNode): PenguType {
  const declared_result = node.result === undefined
    ? undefined
    : resolve_type_node(node.result, ctx.module.env, ctx.sink);
  if (declared_result !== undefined) {
    check_ref_storage(ctx, declared_result, node.result?.span ?? node.span, "el retorno de la lambda");
  }

  const previous_return = ctx.current_return;
  const previous_origins = ctx.return_origins;
  const previous_async = ctx.async_depth;
  const previous_lambda = ctx.current_lambda;
  const frame = { node, base_scope: ctx.scope };
  ctx.current_return = declared_result;
  ctx.current_lambda = frame;
  ctx.lambda_stack.push(frame);
  // Una lambda no `async` dentro de una `async` no hereda el permiso de
  // `await`: el contexto se reinicia.
  ctx.async_depth = node.is_async ? previous_async + 1 : 0;
  try {
    return with_concept_needs(ctx, node.needs, () => {
    const params: PenguType[] = [];
    const body = with_new_scope(ctx, () => {
      let seen_default = false;
      for (const param of node.params) {
        const has_default = param.default_value !== undefined;
        if (has_default) {
          seen_default = true;
          if (param.variadic) {
            report_error(ctx, CODES.invalid_declaration, `el parámetro variádico «${param.name}» no admite valor por defecto`, param.default_value!.span);
          }
          if (param.mutable) {
            report_error(ctx, CODES.invalid_declaration, `el parámetro «mut ${param.name}» no admite valor por defecto`, param.default_value!.span, [
              "un parámetro mutable debe recibir siempre un argumento del llamante",
            ]);
          }
        } else if (seen_default && !param.variadic) {
          report_error(ctx, CODES.invalid_declaration, `el parámetro «${param.name}» debe tener valor por defecto`, param.span, [
            "los parámetros con valor por defecto deben ir al final de la firma",
          ]);
        }

        const explicit = param.type === undefined
          ? undefined
          : resolve_type_node(param.type, ctx.module.env, ctx.sink);
        if (has_default && explicit !== undefined) {
          if (explicit.kind === "ref") {
            report_error(ctx, CODES.invalid_declaration, `el parámetro «${param.name}» de tipo referencia no admite valor por defecto`, param.default_value!.span);
          }
        }

        let type: PenguType;
        if (explicit !== undefined) {
          type = explicit;
        } else if (!has_default) {
          type = UNKNOWN;
        } else {
          type = UNKNOWN;
        }

        if (has_default) {
          const value = infer_block(ctx, {
            kind: "block",
            statements: [{ kind: "expr_stmt", expr: param.default_value!, span: param.default_value!.span }],
            span: param.span,
          });
          if (explicit === undefined) {
            if (is_ambiguous_type(value)) {
              report_error(ctx, CODES.cannot_infer, `no se puede inferir el tipo del parámetro «${param.name}» a partir de su valor por defecto`, param.default_value!.span, [
                "anota el tipo del parámetro, por ejemplo «nombre: int = ...»",
              ]);
              type = any_type(`parámetro ${param.name}`);
            } else {
              type = value;
            }
          } else {
            check_initialization(ctx, type, value, param.default_value!.span, `en el valor por defecto de «${param.name}»`, param.default_value);
          }
        }

        check_ref_storage(ctx, type, param.span, `el parámetro «${param.name}» de la lambda`);
        const binding = param_binding_type(param, type);
        if (param.variadic) {
          check_ref_storage(ctx, binding, param.span, `el parámetro variádico «${param.name}» de la lambda`);
        }
        const info = declare(ctx.scope, param.name, binding, {
          mutable: param.mutable,
          kind: "param",
          span: param.span,
        });
        if (info !== undefined) mark_parameter_origin(info);
        record_local(ctx, param.name, binding, param.mutable, "parameter", param.span, node.body.span);
        params.push(type);
      }
      ctx.return_origins = node.is_unsafe
        ? undefined
        : allowed_return_origins(ctx, node.params.map((param) => param.name), false);
      const inferred = infer_block(ctx, node.body);
      if ((declared_result ?? inferred).kind === "ref") {
        const last = node.body.statements[node.body.statements.length - 1];
        check_ref_return(ctx, last?.kind === "expr_stmt" ? last.expr : undefined);
      }
      return inferred;
    });

    const variadic = node.params.some((param) => param.variadic);
    const required = node.params.filter(
      (param) => param.default_value === undefined && !param.variadic,
    ).length;
    const result = declared_result ?? body;
    if (declared_result !== undefined) {
      check_initialization(ctx, declared_result, body, node.span, "como valor de retorno de la lambda");
    }
    return function_type(params, node.is_async ? future_type(result) : result, variadic, required);
    });
  } finally {
    ctx.current_return = previous_return;
    ctx.return_origins = previous_origins;
    ctx.async_depth = previous_async;
    ctx.current_lambda = previous_lambda;
    ctx.lambda_stack.pop();
  }
}

// Reexportado para que el checker de declaraciones use el mismo
// criterio al comprobar cuerpos.
export { is_any, types_equal };

// ¿El tipo puede aparecer dentro de una interpolación `"#{...}"`?
// Los tipos nativos y los contenedores de tipos Display lo son; un
// `rune` necesita declarar `to_string` en un bloque `enchanting`.

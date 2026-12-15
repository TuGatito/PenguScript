// Llamadas: resolución del destino, argumentos, contrato `mut` y
// comprobaciones de `unsafe`.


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
import { check_first_class_value } from "./checker_first_class.ts";
import { is_captured_from_lambda, reject_captured_write } from "./closure_captures.ts";
import { callback_accepts, callback_info, captures_state } from "./callbacks.ts";
import { error as make_error, warning as make_warning } from "../diagnostics/diagnostic.ts";
import type { Span } from "../util/span.ts";
import type { ParamNode } from "../frontend/ast_param.ts";
import { suggest_name } from "../util/suggest.ts";
import { declare, lookup } from "./scopes.ts";
import type { CheckContext } from "./checker_context.ts";
import { with_scope } from "./checker_context.ts";
import { symbol_type_of } from "./external.ts";
import { literal_fits_type } from "./literal_fit.ts";
import { has_enchanted_method, resolve_enchanted_call } from "./checker_enchants.ts";
import { is_host_name } from "./host_types.ts";
import {
  ensure_can_borrow,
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
import { substitute_generics } from "./types.ts";
import type { FunctionInfo } from "./module_info.ts";
import { builtin_function, is_builtin_module } from "./builtin_modules.ts";
import { shared_type, unique_type, weak_type } from "./types.ts";
import { find_echo_method, find_rune_field, find_rune_method, is_heir_of, resolve_type_node } from "./type_env.ts";
import { rune_lookup, rune_method_of } from "./rune_lookup.ts";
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
import { infer_member } from "./checker_member.ts";
import { check_capabilities, check_generic_instantiation, unify_sigils } from "./checker_generics.ts";
import { record_call_origins } from "./ref_origins.ts";
import { infer_block, infer_expr, report_error, known_names, with_new_scope, with_loop, loop_result_type } from "./checker_expr.ts";
import {
  infer_primitive_conversion,
  infer_wrapping,
  is_conversion_target,
  is_display,
  is_wrapping_target,
  WRAPPING_OPS,
  ORDERING_VARIANTS,
} from "./checker_ops.ts";
import { check_private, check_rune_private } from "./visibility.ts";


export function infer_call(ctx: CheckContext, node: CallNode): PenguType {
  const type = infer_call_impl(ctx, node);
  record_call_origins(ctx, node, type);
  return type;
}

function infer_call_impl(ctx: CheckContext, node: CallNode): PenguType {
  // Métodos declarados con `enchanting` sobre tipos incorporados: el
  // receptor no lleva realm, así que la sobrecarga se elige aquí.
  if (node.callee.kind === "member" && has_enchanted_method(ctx, node.callee.name)) {
    const object = infer_expr(ctx, node.callee.object);
    const enchanted = resolve_enchanted_call(ctx, node, object, node.callee.name);
    if (enchanted !== undefined) return enchanted;
  }

  // `ref(x)` es una construcción del lenguaje, no una función.
  // `ref<T>(x)` es el upcast explícito: solo se permite hacia un
  // ancestro de la rune de `x`.
  if (node.callee.kind === "ident" && node.callee.name === "ref") {
    const first = node.args[0];
    if (first === undefined) return UNKNOWN;
    const inner = infer_expr(ctx, first.expr);
    // `ref(@campo)` dentro de un método `mut` produce un préstamo
    // mutable: el receptor lo permite.
    const self_field = first.expr.kind === "member" && first.expr.object.kind === "self";
    const mutable = first.mutable || (self_field && ctx.self_mutable);
    const root = root_ident(first.expr);
    if (root !== undefined) {
      const variable = lookup(ctx.scope, root.name);
      if (variable !== undefined && is_captured_from_lambda(ctx, variable)) {
        report_error(
          ctx,
          CODES.captured_mutation,
          `no se puede tomar una referencia a «${root.name}» desde una closure: se captura por copia`,
          root.span,
          [
            "la referencia apuntaría a una copia local de la closure",
            "pasa el dato como parámetro o comparte el estado con «shared»",
          ],
        );
      } else {
        // El préstamo se vuelve persistente solo si la referencia se liga a
        // una variable; como argumento temporal solo comprobamos conflictos.
        ensure_can_borrow(ctx, root.name, node.span, mutable);
      }
    }
    const target = node.type_args[0];
    if (target === undefined) return ref_to(inner, mutable);
    const resolved = resolve_type_node(target, ctx.module.env, ctx.sink);
    const base = inner.kind === "ref" ? inner.inner : inner;
    if (resolved.kind === "named" && base.kind === "named" && !is_heir_of(ctx.module.env, base.name, resolved.name)) {
      report_error(
        ctx,
        CODES.type_mismatch,
        `«${type_display(base)}» no desciende de «${type_display(resolved)}»`,
        node.span,
      );
    }
    return ref_to(resolved, mutable);
  }

  // `raw<T>(ref(x))` crea un puntero crudo (solo dentro de `unsafe`).
  if (node.callee.kind === "ident" && node.callee.name === "raw" && node.type_args.length === 1) {
    const inner = infer_expr(ctx, node.args[0]?.expr ?? node.callee);
    const target = resolve_type_node(node.type_args[0] as TypeNode, ctx.module.env, ctx.sink);
    if (ctx.unsafe_depth === 0) {
      report_error(ctx, CODES.unsafe_required, "crear un «raw<T>» requiere «unsafe»", node.span);
    }
    const payload = inner.kind === "ref" ? inner.inner : inner;
    if (inner.kind !== "ref" && inner.kind !== "nullptr") {
      report_error(
        ctx,
        CODES.type_mismatch,
        `«raw<T>» espera un «ref<T>» o «nullptr», recibió «${type_display(inner)}»`,
        node.span,
      );
    }
    // `raw<void>` es un puntero sin tipo: el parámetro de tipo es `void`, no
    // el tipo del referente. Sin este caso se generaba `raw<T>` con el tipo
    // apuntado (por ejemplo `raw<double>`), que no encaja con las firmas C.
    if (target.kind === "void") return { kind: "raw", inner: VOID };
    return target.kind === "raw" ? target : { kind: "raw", inner: payload };
  }

  // Construcción de un rune, `seal` o `echo` por nombre.
  if (node.callee.kind === "ident") {
    const name = node.callee.name;
    const variant = find_omen_variant(ctx, name);
    if (variant !== undefined) {
      check_arguments(ctx, variant.variant.payload, node.args, node.span, name);
      return named(variant.omen);
    }
    const generic_fn = ctx.module.functions.get(name);
    if (generic_fn !== undefined && generic_fn.sigils.length > 0) {
      check_generic_instantiation(ctx, generic_fn, node, name);
    }
    if (ctx.module.env.runes.has(name) || ctx.module.env.aliases.has(name)) {
      return infer_construction(ctx, name, node.args, node.span, node.type_args);
    }
  }

  if (node.callee.kind === "ident" && node.type_args.length === 1) {
    const pointer = node.callee.name;
    if (pointer === "unique" || pointer === "shared") {
      const inner_node = node.type_args[0];
      if (inner_node !== undefined) {
        const inner = resolve_type_node(inner_node, ctx.module.env, ctx.sink);
        if (inner.kind === "named" && ctx.module.env.runes.has(inner.name)) {
          infer_construction(ctx, inner.name, node.args, node.span);
        } else {
          check_arguments(ctx, [inner], node.args, node.span, pointer);
        }
        return pointer === "unique" ? unique_type(inner) : shared_type(inner);
      }
    }
  }

  if (node.callee.kind === "ident" && node.callee.name === "weak" && node.args.length === 1) {
    const first = node.args[0];
    if (first !== undefined) {
      const actual = infer_expr(ctx, first.expr);
      const inner = actual.kind === "shared" ? actual.inner : actual;
      return weak_type(inner);
    }
  }

  if (node.callee.kind === "path") {
    const segments = node.callee.segments;
    const first = segments[0];
    const second = segments[1];
    const third = segments[2];
    if (first !== undefined && second !== undefined && third !== undefined) {
      const imported = ctx.external?.modules.get(first);
      const rune = imported?.env.runes.get(second);
      const method = rune?.methods.get(third);
      if (method !== undefined && method.associated) {
        if (rune !== undefined && !check_rune_private(ctx, rune, second, node.span)) return UNKNOWN;
        if (!check_private(ctx, method.is_private, method.realm, `${second}::${third}`, node.span)) return UNKNOWN;
        check_arguments(ctx, method.params, node.args, node.span, `${second}::${third}`);
        return method.result;
      }
    }
    if (first !== undefined && second !== undefined) {
      const omen = ctx.module.env.omens.get(first);
      const instance = node.callee.type_args !== undefined && node.callee.type_args.length > 0
        ? named(first, node.callee.type_args.map((arg) => resolve_type_node(arg, ctx.module.env, ctx.sink)))
        : named(first);
      if (omen !== undefined) {
        if (second === "try_from" || second === "from") {
          check_arguments(ctx, [INT], node.args, node.span, `${first}::${second}`);
          return second === "try_from" ? optional(instance) : instance;
        }
        const variant = omen.variants.get(second);
        if (variant !== undefined) {
          check_arguments(ctx, variant.payload, node.args, node.span, `${first}::${second}`);
          return instance;
        }
      }
    }
  }

  // Conversión explícita de un primitivo: `int::try_from(x)` y operaciones
  // de wrap explícitas: `uint32::wrapping_add(a, b)`.
  if (node.callee.kind === "path" && node.callee.segments.length === 2) {
    const target_name = node.callee.segments[0];
    const operation = node.callee.segments[1];
    if (
      target_name !== undefined &&
      operation !== undefined &&
      is_wrapping_target(target_name) &&
      WRAPPING_OPS.has(operation)
    ) {
      return infer_wrapping(ctx, target_name, operation, node.args, node.span);
    }
    if (
      target_name !== undefined &&
      (operation === "try_from" || operation === "from") &&
      is_conversion_target(target_name)
    ) {
      return infer_primitive_conversion(ctx, target_name, operation, node.args, node.span);
    }
  }

  if (node.callee.kind === "member" && node.callee.name === "submit") {
    const receiver = infer_expr(ctx, node.callee.object);
    const base_receiver = receiver.kind === "ref" ? receiver.inner : receiver;
    if (base_receiver.kind === "named" && base_receiver.name === "ThreadPool") {
      const arg = node.args[0];
      if (arg === undefined || node.args.length !== 1) {
        report_error(ctx, CODES.wrong_arity, "«ThreadPool.submit» espera exactamente una tarea sin parámetros", node.span);
        return UNKNOWN;
      }
      const task_type = infer_expr(ctx, arg.expr);
      if (task_type.kind !== "function" || task_type.params.length !== 0) {
        report_error(
          ctx,
          CODES.type_mismatch,
          `«ThreadPool.submit» espera una función sin parámetros y recibió «${type_display(task_type)}»`,
          arg.expr.span,
        );
        return UNKNOWN;
      }
      return named("Task", [task_type.result]);
    }
  }

  const callee_type = infer_expr(ctx, node.callee);
  if (node.callee.kind === "member") {
    check_mut_receiver(ctx, node.callee);
    if (node.callee.name === "get_unchecked" && ctx.unsafe_depth === 0) {
      report_error(
        ctx,
        CODES.unsafe_required,
        "«get_unchecked» no comprueba límites: úsalo dentro de «unsafe»",
        node.span,
      );
    }
  }
  check_unsafe_call(ctx, node);

  if (callee_type.kind === "function") {
    let params = callee_type.params;
    let result = callee_type.result;
    const fn = generic_function_of(ctx, node.callee);
    if (fn !== undefined) {
      const mapping = new Map<string, PenguType>();
      fn.sigils.forEach((sigil, index) => {
        const explicit = node.type_args[index];
        if (explicit !== undefined) {
          mapping.set(sigil, resolve_type_node(explicit, ctx.module.env, ctx.sink));
        }
      });
      fn.params.forEach((param, index) => {
        const arg = node.args[index];
        if (arg === undefined) return;
        unify_sigils(param.type, infer_expr(ctx, arg.expr), mapping);
      });
      params = params.map((param) => substitute_generics(param, mapping));
      result = substitute_generics(result, mapping);
    }
    const direct = direct_function_of(ctx, node.callee);
    const direct_required = direct !== undefined
      ? direct.params.filter((param) => !param.has_default && !param.variadic).length
      : undefined;
    // Una llamada directa a una función declarada puede omitir los valores
    // por defecto finales. Como valor (`f = fn; f()`), la función exige
    // todos los parámetros fijos; un método llamado como `obj.m()` sí es
    // directo y respeta sus defaults.
    const is_direct_named = node.callee.kind === "member" || node.callee.kind === "path";
    const required = direct_required !== undefined
      ? direct_required
      : is_direct_named
        ? callee_type.required
        : callee_type.variadic
          ? Math.max(params.length - 1, 0)
          : params.length;
    check_arguments(
      ctx,
      params,
      node.args,
      node.span,
      describe_callee(node.callee),
      callee_type.variadic,
      required,
      param_mutables_of(ctx, node.callee),
    );
    return result;
  }

  if (callee_type.kind === "named") {
    return infer_construction(ctx, callee_type.name, node.args, node.span, node.type_args);
  }

  if (is_any(callee_type)) {
    // Una función de la stdlib es opaca, pero sus argumentos también
    // deben analizarse (por ejemplo interpolaciones).
    for (const arg of node.args) infer_expr(ctx, arg.expr);
    return callee_type;
  }

  report_error(
    ctx,
    CODES.not_callable,
    `«${describe_callee(node.callee)}» no es invocable`,
    node.span,
  );
  return UNKNOWN;
}

// Una función `unsafe` solo se puede llamar desde `unsafe`.
export function check_unsafe_call(ctx: CheckContext, node: CallNode): void {
  if (ctx.unsafe_depth > 0) return;
  let unsafe_function = false;
  let callee_name = "?";
  if (node.callee.kind === "ident") {
    const fn = ctx.module.functions.get(node.callee.name);
    unsafe_function = fn?.is_unsafe === true || fn?.is_extern === true;
    callee_name = node.callee.name;
  } else if (node.callee.kind === "path" && node.callee.segments.length >= 2) {
    const imported = ctx.external?.modules.get(node.callee.segments[0] ?? "");
    const fn = imported?.functions.get(node.callee.segments[1] ?? "");
    unsafe_function = fn?.is_unsafe === true || fn?.is_extern === true;
    callee_name = node.callee.segments.join("::");
  }
  if (!unsafe_function) return;
  const callee = node.callee;
  const name = callee.kind === "ident" ? callee.name : callee.kind === "path" ? callee.segments.join("::") : callee_name;
  const is_extern_call =
    (callee.kind === "ident" && ctx.module.functions.get(callee.name)?.is_extern === true) ||
    (callee.kind === "path" &&
      ctx.external?.modules.get(callee.segments[0] ?? "")?.functions.get(callee.segments[1] ?? "")?.is_extern === true);
  report_error(
    ctx,
    CODES.unsafe_required,
    is_extern_call
      ? `«${name}» es «extern»: llámala dentro de un bloque «unsafe»`
      : `«${name}» es «unsafe»: llámala dentro de un bloque «unsafe»`,
    node.span,
  );
}

// Llamar a un método `mut` (o a un método de contenedor que muta) exige
// que el receptor sea mutable y no esté prestado.
export const INTERIOR_MUTABLE = new Set([
  "atomic",
  "Channel",
  "ThreadPool",
  "mutex",
  "shared_mutex",
  "condition_variable",
  "Mutex",
  "RwLock",
]);

export const MUTATING_MEMBERS = new Set([
  "push",
  "push_back",
  "pop",
  "pop_back",
  "pop_opt",
  "insert",
  "insert_or_assign",
  "remove",
  "remove_at",
  "clear",
  "extract",
  "store",
  "fetch_add",
  "set",
  "get_mut",
  "reset",
  "flip",
  "shuffle",
  "join",
  "detach",
]);

export function check_mut_receiver(
  ctx: CheckContext,
  callee: Extract<ExprNode, { kind: "member" }>,
): void {
  const receiver = infer_expr(ctx, callee.object);
  // `FieldDescriptor.set(mut modelo, valor)`: el descriptor es inmutable; la
  // mutación recae en el argumento `mut`, no en el receptor.
  if (receiver.kind === "named" && receiver.name === "FieldDescriptor") return;
  // `atomic` y los mutex tienen mutabilidad interior: no exigen `mut`, aunque
  // se accedan a través de una referencia devuelta por `shared<T>.get()`.
  const interior =
    receiver.kind === "named"
      ? receiver
      : receiver.kind === "ref" && receiver.inner.kind === "named"
        ? receiver.inner
        : undefined;
  if (interior !== undefined && INTERIOR_MUTABLE.has(interior.name)) {
    if (
      (interior.name === "Mutex" || interior.name === "RwLock") &&
      (callee.name === "lock" || callee.name === "read" || callee.name === "write")
    ) {
      const root = root_ident(callee.object);
      if (root !== undefined) {
        ensure_can_borrow(ctx, root.name, callee.span, callee.name !== "read");
      }
    }
    return;
  }
  // Un objeto del host es una referencia del navegador: modificar sus campos
  // (`url.search_params.set(...)`) no depende de que la variable sea `mut`.
  if (receiver.kind === "named" && is_host_name(receiver.name)) return;
  const mutating =
    (receiver.kind === "named" ||
      receiver.kind === "ref" ||
      receiver.kind === "unique" ||
      receiver.kind === "shared") &&
    (is_mutating_method(ctx, receiver, callee.name) || MUTATING_MEMBERS.has(callee.name));
  if (receiver.kind === "ref" && mutating && !receiver.mutable) {
    ctx.sink.add(
      make_error(
        CODES.invalid_mut_receiver,
        `«${callee.name}» modifica el receptor, pero «${type_display(receiver)}» es inmutable`,
        callee.span,
        "usa «mut ref<T>» o una variable «mut» para llamar a métodos mutables",
      ),
    );
    return;
  }
  if (!mutating) return;
  const root = root_ident(callee.object);
  if (root === undefined) return;
  const variable = lookup(ctx.scope, root.name);
  if (variable === undefined) return;
  // Una copia capturada por valor no puede mutarse: C++ la trata como
  // `const` dentro de la lambda. `shared`/`raw` sí pueden modificar su
  // destino porque la copia es un handle; `ref`/`unique` ya son E0607 al
  // capturarse.
  const kind = variable.type.kind;
  if (kind !== "shared" && kind !== "raw" && kind !== "ref" && kind !== "unique") {
    if (reject_captured_write(ctx, variable, root.span)) return;
  }
  ensure_not_borrowed(ctx, root.name, callee.span, "modificar");
  ensure_not_iterating(ctx, root.name, callee.span, "modificar");
  if (variable.mutable) return;
  if (variable.type.kind === "ref") {
    if (variable.type.mutable) return;
    ctx.sink.add(
      make_error(
        CODES.invalid_mut_receiver,
        `«${root.name}» es una referencia inmutable; «${callee.name}» requiere un receptor mutable`,
        callee.span,
        "usa «mut ref<T>» o una variable «mut» para llamar a métodos mutables",
      ),
    );
    return;
  }
  if (
    variable.type.kind === "shared" ||
    variable.type.kind === "unique" ||
    variable.type.kind === "raw"
  ) {
    return;
  }
  report_error(
    ctx,
    CODES.mutable_required,
    `«${root.name}» es inmutable; decláralo con «mut» para llamar a «${callee.name}»`,
    root.span,
  );
}

export function is_mutating_method(ctx: CheckContext, receiver: PenguType, name: string): boolean {
  if (receiver.kind === "ref" || receiver.kind === "unique" || receiver.kind === "shared") {
    return is_mutating_method(ctx, receiver.inner, name);
  }
  if (receiver.kind !== "named") return false;
  return rune_method_of(ctx, receiver.name, name)?.mutable === true;
}

// `mut` declarado por el destino de la llamada, en orden. Lista vacía si
// el destino es opaco (stdlib, `extern` sin firma, etc.).
export function param_mutables_of(ctx: CheckContext, callee: ExprNode): readonly boolean[] {
  if (callee.kind === "ident") {
    const fn = ctx.module.functions.get(callee.name);
    return fn === undefined ? [] : fn.params.map((param) => param.mutable);
  }
  if (callee.kind === "path") {
    const first = callee.segments[0];
    if (callee.segments.length >= 2 && first !== undefined) {
      const imported = ctx.external?.modules.get(first);
      const fn = imported?.functions.get(callee.segments[1] ?? "");
      if (fn !== undefined) return fn.params.map((param) => param.mutable);
    }
    return [];
  }
  if (callee.kind === "member") {
    const receiver = type_of_member_object(ctx, callee.object);
    if (receiver !== undefined) {
      const base = receiver.kind === "ref" ? receiver.inner : receiver;
      if (base.kind === "named" && base.name === "FieldDescriptor") {
        return callee.name === "set" ? [true, false] : [false, false];
      }
    }
    if (receiver !== undefined && receiver.kind === "named") {
      const method = rune_method_of(ctx, receiver.name, callee.name);
      if (method !== undefined) return method.param_mutables;
      const alias = ctx.module.env.aliases.get(receiver.name);
      const alias_method = alias?.methods.get(callee.name);
      if (alias_method !== undefined) return alias_method.param_mutables;
    }
    return [];
  }
  if (callee.kind === "lambda") {
    return callee.params.map((param) => param.mutable);
  }
  return [];
}

export function type_of_member_object(ctx: CheckContext, object: ExprNode): PenguType | undefined {
  return infer_expr(ctx, object);
}

export function describe_callee(callee: ExprNode): string {
  switch (callee.kind) {
    case "ident":
      return callee.name;
    case "member":
      return callee.name;
    case "path":
      return callee.segments.join("::");
    default:
      return "la expresión";
  }
}

// Busca `Circle(1.0)` sin `Omen::`: el nombre de la variante basta.

// Tipo declarado de un literal con prefijo (`vector<int>[...]`).
export function infer_declared(ctx: CheckContext, node: TypeNode | undefined): PenguType | undefined {
  if (node === undefined) return undefined;
  return resolve_type_node(node, ctx.module.env, ctx.sink);
}

export function literal_element(type: PenguType | undefined): PenguType | undefined {
  if (type === undefined) return undefined;
  if (type.kind === "array") return type.element;
  if (type.kind === "named") return type.args[0];
  return undefined;
}

export function find_omen_variant(
  ctx: CheckContext,
  name: string,
): { omen: string; variant: OmenVariantInfo } | undefined {
  for (const [omen_name, omen] of ctx.module.env.omens) {
    const variant = omen.variants.get(name);
    if (variant !== undefined) return { omen: omen_name, variant };
  }
  return undefined;
}

function direct_function_of(
  ctx: CheckContext,
  callee: CallNode["callee"],
): FunctionInfo | undefined {
  if (callee.kind === "ident") {
    if (lookup(ctx.scope, callee.name) !== undefined) return undefined;
    if (ctx.module.consts.has(callee.name)) return undefined;
    return ctx.module.functions.get(callee.name);
  }
  if (callee.kind === "path" && callee.segments.length === 2) {
    const alias = callee.segments[0];
    const name = callee.segments[1];
    if (alias === undefined || name === undefined) return undefined;
    const selective = ctx.external?.selective.get(alias);
    const module = selective !== undefined ? selective.module : ctx.external?.modules.get(alias);
    return module?.functions.get(name);
  }
  return undefined;
}

// Función genérica que hay detrás de una llamada: local o importada.
// Sirve para sustituir los sigilos con los argumentos de tipo explícitos
// (`iter::map<int, string>(...)`) y con los argumentos reales.
function generic_function_of(
  ctx: CheckContext,
  callee: CallNode["callee"],
): FunctionInfo | undefined {
  if (callee.kind === "ident") {
    const fn = ctx.module.functions.get(callee.name);
    return fn !== undefined && fn.sigils.length > 0 ? fn : undefined;
  }
  if (callee.kind === "path" && callee.segments.length === 2) {
    const alias = callee.segments[0];
    const name = callee.segments[1];
    if (alias === undefined || name === undefined) return undefined;
    const selective = ctx.external?.selective.get(alias);
    const module = selective !== undefined ? selective.module : ctx.external?.modules.get(alias);
    const fn = module?.functions.get(name);
    return fn !== undefined && fn.sigils.length > 0 ? fn : undefined;
  }
  return undefined;
}

export function infer_construction(
  ctx: CheckContext,
  name: string,
  args: readonly ArgNode[],
  span: Span,
  type_args: readonly TypeNode[] = [],
): PenguType {
  const alias = ctx.module.env.aliases.get(name);
  if (alias !== undefined) {
    if (!check_private(ctx, alias.is_private, alias.realm, name, span)) return UNKNOWN;
    check_arguments(ctx, [alias.target], args, span, name);
    return alias.seal ? named(name) : alias.target;
  }

  const rune = rune_lookup(ctx, name)?.rune;
  if (rune === undefined) return any_type(name);
  if (!check_rune_private(ctx, rune, name, span)) return UNKNOWN;
  if (rune.constructor !== undefined && !check_private(ctx, rune.constructor.is_private, rune.constructor.realm, name, span)) {
    return UNKNOWN;
  }

  // Una unión se crea vacía y se escribe campo a campo.
  if (rune.meld === true) {
    if (args.length > 0) {
      report_error(
        ctx,
        CODES.wrong_arity,
        `«${name}» es una unión: se construye vacía con «${name}()» y se asigna su campo`,
        span,
      );
    }
    return named(name);
  }

  // Un rune genérico instanciado en la construcción: `Caja<int>(5)`.
  if (type_args.length > 0) {
    if (type_args.length !== rune.sigils.length) {
      report_error(
        ctx,
        CODES.wrong_arity,
        `«${name}» espera ${rune.sigils.length} argumento(s) de tipo, recibió ${type_args.length}`,
        span,
      );
      return named(name);
    }
    const resolved = type_args.map((arg) => resolve_type_node(arg, ctx.module.env, ctx.sink));
    const instantiated = named(name, resolved);
    if (rune.constructor !== undefined) {
      check_arguments(ctx, rune.constructor.params, args, span, name, false, rune.constructor.required);
    } else {
      const fields = [...rune.fields.values()];
      const hidden = fields.find((field) => field.is_private && field.realm !== ctx.module.realm);
      if (hidden !== undefined) {
        check_private(ctx, true, hidden.realm, hidden.name, span);
        return instantiated;
      }
      check_arguments(
        ctx,
        fields.map((field) => field.type),
        args,
        span,
        name,
        false,
        fields.filter((field) => !field.has_default).length,
      );
    }
    return instantiated;
  }

  if (rune.constructor !== undefined) {
    check_arguments(
      ctx,
      rune.constructor.params,
      args,
      span,
      name,
      false,
      rune.constructor.required,
    );
    return named(name);
  }

  const fields = [...rune.fields.values()];
  const hidden = fields.find((field) => field.is_private && field.realm !== ctx.module.realm);
  if (hidden !== undefined) {
    check_private(ctx, true, hidden.realm, hidden.name, span);
    return named(name);
  }
  check_arguments(
    ctx,
    fields.map((field) => field.type),
    args,
    span,
    name,
    false,
    fields.filter((field) => !field.has_default).length,
  );
  return named(name);
}

export function check_arguments(
  ctx: CheckContext,
  params: readonly PenguType[],
  args: readonly ArgNode[],
  span: Span,
  name: string,
  variadic = false,
  required = params.length,
  param_mutables: readonly boolean[] = [],
): void {
  const fixed_count = variadic ? Math.max(params.length - 1, 0) : params.length;
  const element = variadic ? params[params.length - 1] : undefined;
  const spread_count = args.filter((arg) => arg.spread).length;
  const plain_count = args.length - spread_count;

  if (plain_count < required || (spread_count === 0 && !variadic && plain_count > params.length)) {
    const expected = variadic
      ? `al menos ${required}`
      : required === params.length
        ? `${params.length}`
        : `entre ${required} y ${params.length}`;
    report_error(
      ctx,
      CODES.wrong_arity,
      `«${name}» espera ${expected} argumento(s), recibió ${plain_count}`,
      span,
    );
  }

  let position = 0;
  for (const arg of args) {
    const inferred = infer_expr(ctx, arg.expr);
    // `mut ref(x)`: el `mut` pertenece al argumento, no al `ref(...)`
    // interno. La mutabilidad del préstamo se refleja en el tipo que ve el
    // contrato de la llamada.
    const actual = arg.mutable && inferred.kind === "ref"
      ? ref_to(inferred.inner, true)
      : inferred;
    if (actual !== inferred) ctx.types?.set(arg.expr, actual);
    check_mut_argument(ctx, param_mutables, position, arg, name);
    const expected = position < fixed_count ? params[position] : element;
    if (!arg.spread && expected !== undefined && expected.kind === "function") {
      check_first_class_value(ctx, arg.expr);
    }

    if (arg.spread) {
      if (!variadic || element === undefined) {
        report_error(
          ctx,
          CODES.type_mismatch,
          `no se puede expandir «...» en «${name}»: no es una función variádica`,
          arg.expr.span,
        );
        continue;
      }
      const spread_element = arg.expr.kind === "ident" ? actual : actual;
      const inner = sequence_element_of(spread_element);
      if (inner === undefined) {
        report_error(
          ctx,
          CODES.type_mismatch,
          `«${name}» solo puede expandir un vector, recibió «${type_display(actual)}»`,
          arg.expr.span,
        );
        continue;
      }
      check_argument_value(ctx, element, inner, position, name, arg.expr.span, arg.expr);
      continue;
    }

    if (position < fixed_count) {
      const param = params[position];
      position += 1;
      if (param === undefined) continue;
      if (!arg.mutable) mark_moved(ctx, arg.expr, param);
      check_argument_value(ctx, param, actual, position - 1, name, arg.expr.span, arg.expr);
      continue;
    }

    if (variadic && element !== undefined) {
      check_argument_value(ctx, element, actual, position, name, arg.expr.span, arg.expr);
      position += 1;
      if (!arg.mutable) mark_moved(ctx, arg.expr, element);
    }
  }
}

// Contrato `mut`: el parámetro debe declararse `mut` y el argumento
// debe ser un lugar mutable (`mut x`), no una expresión temporal.
export function check_mut_argument(
  ctx: CheckContext,
  param_mutables: readonly boolean[],
  position: number,
  arg: ArgNode,
  name: string,
): void {
  if (param_mutables.length === 0) return;
  const expects = param_mutables[position] === true;
  if (arg.mutable && !expects) {
    report_error(
      ctx,
      CODES.mutable_required,
      `«${name}» no declara «mut» en el parámetro ${position + 1}`,
      arg.expr.span,
    );
    return;
  }
  if (expects && !arg.mutable) {
    report_error(
      ctx,
      CODES.mutable_required,
      `el parámetro ${position + 1} de «${name}» es «mut»: escribe «mut» en el argumento`,
      arg.expr.span,
    );
    return;
  }
  if (!arg.mutable) return;
  // `mut ref(x)`: el préstamo mutable del lugar `x`. El `ref(...)` es
  // explícito cuando el parámetro es `ref<T>`, así que hay que mirar
  // dentro para encontrar la variable y comprobar que sea `mut`.
  const place = borrowed_place(arg.expr);
  const root = root_ident(place);
  // `mut ref(@campo)` dentro de un método `mut`: el receptor ya presta el
  // campo como mutable; no hay una variable local que deba declararse `mut`.
  if (root === undefined && ctx.self_mutable && is_self_place(place)) return;
  const variable = root === undefined ? undefined : lookup(ctx.scope, root.name);
  if (variable === undefined || !variable.mutable) {
    report_error(
      ctx,
      CODES.mutable_required,
      `«mut» requiere una variable declarada con «mut»`,
      arg.expr.span,
    );
    return;
  }
  reject_captured_write(ctx, variable, arg.expr.span);
  // Un argumento `mut` necesita acceso exclusivo al lugar prestado.
  if (root !== undefined) ensure_can_borrow(ctx, root.name, arg.expr.span, true);
}

// Un enumerador de un omen unitario (los enums de C) encaja donde se
// espera un entero, como en C. El codegen inserta el `static_cast`.
function enum_value_fits(ctx: CheckContext, expected: PenguType, actual: PenguType): boolean {
  if (actual.kind !== "named" || integer_shape(expected) === undefined) return false;
  const unit_only = (omen: OmenInfo | undefined): boolean =>
    omen !== undefined && [...omen.variants.values()].every((variant) => variant.payload.length === 0);
  if (unit_only(ctx.module.env.omens.get(actual.name))) return true;
  for (const module of ctx.external?.modules.values() ?? []) {
    if (unit_only(module.env.omens.get(actual.name))) return true;
  }
  return false;
}

export function check_argument_value(
  ctx: CheckContext,
  expected: PenguType,
  actual: PenguType,
  index: number,
  name: string,
  span: Span,
  value?: ExprNode,
): void {
  if (is_generic_type(ctx, expected) || is_generic_type(ctx, actual)) return;
  if (callback_accepts(ctx, expected, actual, value)) return;
  if (callback_info(ctx, expected) !== undefined && actual.kind === "nullptr") return;
  if (callback_info(ctx, expected) !== undefined && actual.kind === "function" && captures_state(value)) {
    report_error(
      ctx,
      CODES.invalid_callback,
      "un callback C no puede capturar variables del ámbito: usa una función de nivel superior",
      span,
    );
    return;
  }
  if (!can_assign(expected, actual, ctx.module.env)) {
    if (literal_fits_type(ctx, expected, value)) return;
    if (enum_value_fits(ctx, expected, actual)) return;
    report_error(
      ctx,
      CODES.type_mismatch,
      `el argumento ${index + 1} de «${name}» espera «${type_display(expected)}», recibió «${type_display(actual)}»`,
      span,
    );
    return;
  }
  // Una variádica `any` exige que cada argumento sea Display.
  if (is_any(expected) && !is_display(ctx, actual)) {
    report_error(
      ctx,
      CODES.not_display,
      `«${type_display(actual)}» no implementa «Display» y no puede pasar a una variádica «any»`,
      span,
    );
  }
}

// Elemento de un valor expandible con `...` (solo vectores).
export function sequence_element_of(type: PenguType): PenguType | undefined {
  if (type.kind === "named" && type.name === "vector" && type.args.length === 1) {
    return type.args[0];
  }
  return undefined;
}

// Tipo con el que se declara un parámetro dentro del cuerpo: un
// variádico vale `vector<T>`.
export function param_binding_type(param: ParamNode, declared: PenguType): PenguType {
  return param.variadic ? named("vector", [declared]) : declared;
}

// Marca el origen de un valor move-only como movido (`use after move`).
export function mark_moved(ctx: CheckContext, expr: ExprNode, target: PenguType): void {
  if (target.kind !== "unique") return;
  const root = root_ident(expr);
  if (root === undefined) return;
  const variable = lookup(ctx.scope, root.name);
  if (variable === undefined) return;

  // Un `defer` no puede consumir valores declarados fuera de él.
  for (let index = ctx.defer_outer_scopes.length - 1; index >= 0; index -= 1) {
    const outer = ctx.defer_outer_scopes[index];
    if (outer !== undefined && lookup(outer, root.name) === variable) {
      ctx.sink.add(
        make_error(
          CODES.invalid_defer,
          `un «defer» no puede mover «${root.name}», declarado fuera de él`,
          root.span,
          "lee el valor o usa un método que tome un préstamo; los valores externos siguen viviendo hasta que el defer termina",
        ),
      );
      return;
    }
  }

  // Si un defer activo usa la variable, moverla antes del cierre deja el
  // defer con un valor movido.
  for (let index = ctx.deferred_use_frames.length - 1; index >= 0; index -= 1) {
    const frame = ctx.deferred_use_frames[index];
    if (frame !== undefined && frame.names.has(root.name)) {
      ctx.sink.add(
        make_error(
          CODES.use_after_move,
          `«${root.name}» se mueve antes de que se ejecute el «defer» que la usa`,
          root.span,
          `el «defer» se registró en la línea ${frame.span.start.line}`,
          "mueve el valor después del bloque o quita el defer",
        ),
      );
      break;
    }
  }
  variable.moved = true;
}

// Identificador raíz de una expresión de acceso (`p.x`, `xs[0]`, `p`).
// Expresión que hay detrás de un `ref(x)` explícito: el lugar que se
// presta. Cualquier otra expresión se devuelve tal cual.
export function borrowed_place(expr: ExprNode): ExprNode {
  if (expr.kind === "call" && expr.callee.kind === "ident" && expr.callee.name === "ref") {
    const first = expr.args[0];
    if (first !== undefined) return first.expr;
  }
  return expr;
}

export function root_ident(expr: ExprNode): Extract<ExprNode, { kind: "ident" }> | undefined {
  if (expr.kind === "ident") return expr;
  if (expr.kind === "member") return root_ident(expr.object);
  if (expr.kind === "index") return root_ident(expr.object);
  return undefined;
}

// ¿La expresión es un campo o índice del receptor `@`? El receptor desnudo no
// cuenta: prestarlo entero como `mut` abriría un alias sobre el propio `self`.
function is_self_place(expr: ExprNode): boolean {
  if (expr.kind === "member" || expr.kind === "index") return is_self_root(expr.object);
  return false;
}

function is_self_root(expr: ExprNode): boolean {
  if (expr.kind === "self") return true;
  if (expr.kind === "member" || expr.kind === "index") return is_self_root(expr.object);
  return false;
}



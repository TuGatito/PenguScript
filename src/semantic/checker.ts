// Punto de entrada del checker.
//
// Recoge el módulo y comprueba cada declaración: constantes,
// funciones, runes, omens y bloques `enchanting`.

import type { Block, ExprNode, Program } from "../frontend/ast.ts";
import type {
  CallbackDecl,
  ConstDecl,
  DeclNode,
  EnchantingDecl,
  ConceptDecl,
  ImplDecl,
  FunctionDecl,
  MeldDecl,
  MethodDecl,
  OmenDecl,
  RuneDecl,
} from "../frontend/ast_decl.ts";
import type { ParamNode } from "../frontend/ast_param.ts";
import type { DiagnosticSink } from "../diagnostics/sink.ts";
import { make_sink } from "../diagnostics/sink.ts";
import { error as make_error } from "../diagnostics/diagnostic.ts";
import type { CheckContext } from "./checker_context.ts";
import { require_unsafe } from "../ir/semantic/security/unsafe.ts";
import { annotate_literal, check_initialization, make_context, record_local, report_type_mismatch, with_concept_needs } from "./checker_context.ts";
import { collect_module, omen_methods_of } from "./module_info.ts";
import { eval_const, make_const_scope } from "./const_eval.ts";
import type { ModuleInfo } from "./module_info.ts";
import { declare, make_scope } from "./scopes.ts";
import { infer_block, param_binding_type } from "./checker_expr.ts";
import { check_self_reference_return } from "./checker_stmt.ts";
import type { ConceptInfo, MethodInfo, MethodTarget, RuneInfo } from "./type_env.ts";
import { concept_target_key } from "./type_env.ts";
import { check_needs_for_type, find_concept } from "./checker_generics.ts";
import {
  find_rune_field,
  find_rune_method,
  register_qualified_types,
  report_pending_types,
  resolve_type_node,
} from "./type_env.ts";
import {
  UNKNOWN,
  VOID,
  any_type,
  contains_ref,
  generic_type,
  is_any,
  named,
  primitive,
  shared_type,
  type_display,
  type_equals,
  is_ambiguous_type,
  unique_type,
  weak_type,
  substitute_generics,
} from "./types.ts";
import { STRING_TYPES, is_primitive_type } from "../frontend/ast_type.ts";
import { enchant_target_of, type_pattern_type } from "./enchant_targets.ts";
import { check_bitfield, check_meld } from "./meld_check.ts";
import { reject_opaque_by_value } from "./opaque_check.ts";
import {
  allowed_return_origins,
  check_ref_field,
  check_ref_return,
  check_ref_storage,
  mark_parameter_origin,
} from "../ir/semantic/security/origins.ts";
import type { PenguType } from "./types.ts";
import { future_inner } from "./types.ts";
import type { ExternalImports } from "./external.ts";
import type { LocalSymbol } from "./symbols.ts";
import type { Span } from "../util/span.ts";
import { lower_program } from "../ir/index.ts";
import type { IrModule } from "../ir/index.ts";
import { CODES } from "../diagnostics/codes.ts";
import { build_typed_unit } from "./typed_unit.ts";
import {
  collect_security_diagnostics,
  publish_verified_diagnostics,
} from "../ir/semantic/security/diagnostics.ts";
import { lower_semantic_unit, verify_module } from "../ir/semantic/index.ts";
import type { VerifiedModule } from "../ir/semantic/index.ts";
import { IrInternalError } from "../ir/semantic/index.ts";

export interface CheckOptions {
  // Si se pasa, el checker anota el tipo de cada expresión. Lo usa el
  // generador de C++ para deducir tipos de lambdas y literales.
  readonly types?: Map<ExprNode, PenguType>;
  readonly member_targets?: Map<ExprNode, MethodTarget>;
  readonly external?: ExternalImports;
  // Si se pasa, el checker acumula las declaraciones locales aquí.
  readonly locals?: LocalSymbol[];
  // Recibe la IR ya preparada con resúmenes interprocedurales. El codegen
  // puede consumirla sin volver a bajar el AST.
  readonly ir?: (module: IrModule) => void;
  // Permite desactivar los diagnósticos de la IR (E0610/E0611) cuando el
  // llamador solo quiere los diagnósticos del checker.
  readonly ir_diagnostics?: boolean;
  // Recibe la IR semántica ya verificada (Fase 1).
  readonly semantic_ir?: (module: VerifiedModule) => void;
}

export function check_program(
  file: string,
  program: Program,
  sink: DiagnosticSink,
  options: CheckOptions = {},
): ModuleInfo {
  const module = collect_module(file, program, sink);
  prepare_defaults_fixpoint(module, program, options);
  check_loaded_module(module, program, sink, options);
  return module;
}

// Comprueba un módulo ya recogido (con su realm ya fusionado).
export function check_loaded_module(
  module: ModuleInfo,
  program: Program,
  sink: DiagnosticSink,
  options: CheckOptions = {},
): void {
  if (!module.defaults_prepared) {
    prepare_defaults_fixpoint(module, program, options);
  }
  const ctx = make_context(module.file, module, sink);
  const types = options.types ?? new Map<ExprNode, PenguType>();
  ctx.types = types;
  ctx.member_targets = options.member_targets;
  ctx.external = options.external;
  if (options.locals !== undefined) ctx.locals = options.locals;
  if (options.external !== undefined) {
    register_qualified_types(module.env, options.external.modules);
  }

  for (const decl of program.decls) {
    if (decl.kind === "impl_decl") register_impl_concept(ctx, decl);
  }

  for (const decl of program.decls) {
    check_decl(ctx, decl);
  }

  report_pending_types(module.env, sink);
  // El verificador es autoridad siempre, aunque el llamante no haya pedido
  // conservar la vista de tipos para codegen/LSP. En ese caso el mapa es
  // local y no cambia la API observable.
  try {
    const unit = build_typed_unit(module.file, program, module, types);
    const semantic = lower_semantic_unit(unit);
    const verified = verify_module(semantic, {
      additional_diagnostics: collect_security_diagnostics(sink, module.file),
    });
    if (options.ir_diagnostics !== false) {
      publish_verified_diagnostics(sink, verified);
    }
    options.semantic_ir?.(verified);
  } catch (error) {
    // Un programa que ya tiene errores de tipos/sintaxis puede producir una IR
    // estructuralmente ambigua (por ejemplo, dos funciones con el mismo ID).
    // El usuario ya recibe diagnósticos; no se convierte en un fallo interno.
    // En código sin errores previos, cualquier fallo del verificador se
    // propaga con el volcado de IR.
    if (!(error instanceof IrInternalError) || sink.diagnostics.length === 0) throw error;
  }
  // La IR legacy sigue alimentando el callback del codegen/LSP durante la
  // transición; no decide diagnósticos de seguridad.
  const ir = lower_program(program, { types });
  options.ir?.(ir);
}

function check_decl(ctx: CheckContext, decl: DeclNode): void {
  switch (decl.kind) {
    case "const_decl":
      check_const(ctx, decl);
      break;
    case "function_decl":
      check_free_operator_given(ctx, decl);
      check_function(ctx, decl);
      break;
    case "rune_decl":
      check_rune(ctx, decl);
      break;
    case "meld_decl":
      check_meld(ctx, decl);
      break;
    case "callback_decl":
      check_callback(ctx, decl);
      break;
    case "enchanting_decl":
      check_enchanting(ctx, decl);
      break;
    case "concept_decl":
      check_concept(ctx, decl);
      break;
    case "impl_decl":
      check_impl(ctx, decl);
      break;
    case "omen_decl":
      check_omen(ctx, decl);
      break;
    case "seal_decl": {
      const alias = ctx.module.env.aliases.get(decl.name);
      if (alias !== undefined && alias.seal) {
        check_ref_field(ctx, alias.target, decl.span, `el sello «${decl.name}»`);
      }
      break;
    }
    case "realm_decl":
    case "invoke_decl":
    case "echo_decl":
    case "link_decl":
    case "opaque_decl":
      break;
    case "extern_decl":
      check_extern(ctx, decl);
      break;
  }
}

function check_callback(ctx: CheckContext, decl: CallbackDecl): void {
  for (const param of decl.params) {
    reject_param_default(ctx, param, `el parámetro «${param.name}» del callback`);
    const type = param.type === undefined
      ? any_type(`parámetro ${param.name}`)
      : resolve_type_node(param.type, ctx.module.env, ctx.sink);
    reject_opaque_by_value(ctx, type, param.span, `el parámetro «${param.name}» del callback`);
    check_ref_storage(ctx, type, param.type?.span ?? param.span, `el parámetro «${param.name}» del callback`);
  }
  if (decl.result !== undefined) {
    const result = resolve_type_node(decl.result, ctx.module.env, ctx.sink);
    reject_opaque_by_value(ctx, result, decl.result.span, "el retorno del callback");
    check_ref_storage(ctx, result, decl.result.span, "el retorno del callback");
  }
}

function check_extern(ctx: CheckContext, decl: Extract<DeclNode, { kind: "extern_decl" }>): void {
  for (const declared of decl.declares) {
    for (const param of declared.params) {
      reject_param_default(ctx, param, `el parámetro «${param.name}» de «${declared.name}»`);
      if (param.type === undefined) continue;
      const type = resolve_type_node(param.type, ctx.module.env, ctx.sink);
      reject_opaque_by_value(ctx, type, param.span, `el parámetro «${param.name}» de «${declared.name}»`);
      check_ref_storage(ctx, type, param.type.span, `el parámetro «${param.name}» de «${declared.name}»`);
    }
    if (declared.result !== undefined) {
      const result = resolve_type_node(declared.result, ctx.module.env, ctx.sink);
      reject_opaque_by_value(ctx, result, declared.result.span, `el retorno de «${declared.name}»`);
      check_ref_storage(ctx, result, declared.result.span, `el retorno de «${declared.name}»`);
    }
  }
}

function check_const(ctx: CheckContext, decl: ConstDecl): void {
  const info = ctx.module.consts.get(decl.name);
  if (info === undefined) return;
  if (decl.mutable && !decl.is_static && ctx.unsafe_depth === 0) {
    // La mutabilidad global solo tiene sentido en `static mut`; el
    // parser ya lo restringe, aquí no hace falta nada más.
  }

  const value = infer_block(ctx, {
    kind: "block",
    statements: [{ kind: "expr_stmt", expr: decl.value, span: decl.value.span }],
    span: decl.span,
  });

  if (info.declared_type !== undefined) {
    check_initialization(ctx, info.declared_type, value, decl.value.span, "en la constante", decl.value);
  } else {
    info.type = value;
  }
  if (contains_ref(info.type)) {
    check_ref_field(ctx, info.type, decl.span, `la constante «${decl.name}»`);
  }

  info.evaluable = eval_const(make_const_scope(ctx.module), decl.value) !== undefined;
  if (decl.is_define && !info.evaluable) {
    ctx.sink.add(
      make_error(
        CODES.not_const_evaluable,
        `«${decl.name}» es «define» y necesita un valor evaluable en compilación`,
        decl.value.span,
        "usa literales, «const» u operaciones puras",
      ),
    );
  }
  // `static mut` admite inicialización en tiempo de ejecución (por ejemplo
  // un `map` o un `vector`): en C++ es un global con inicializador dinámico.
  // `define` y `const` siguen exigiendo un valor evaluable en compilación.
}

// Los sigilos de la declaración vuelven a estar activos mientras se
// comprueba su cuerpo: dentro, `T` es un tipo opaco que el codegen
// traduce a un parámetro de plantilla de C++.
function with_sigils(ctx: CheckContext, sigils: readonly string[], body: () => void): void {
  const previous = new Map(ctx.module.env.sigils);
  for (const sigil of sigils) ctx.module.env.sigils.set(sigil, generic_type(sigil));
  try {
    body();
  } finally {
    ctx.module.env.sigils.clear();
    for (const [key, value] of previous) ctx.module.env.sigils.set(key, value);
  }
}

function check_function(ctx: CheckContext, decl: FunctionDecl): void {
  const info = ctx.module.functions.get(decl.name);
  if (info === undefined) return;

  reject_opaque_by_value(ctx, info.result, decl.span, "el retorno de la función");
  check_ref_storage(ctx, info.result, decl.result?.span ?? decl.span, "el retorno de la función");
  const previous_return = ctx.current_return;
  const previous_origins = ctx.session.return_origins;
  const previous_unsafe = ctx.unsafe_depth;
  const previous_async = ctx.async_depth;
  // El cuerpo de una función `async` vale `T` (no `future<T>`), que es lo que
  // el módulo ya guardó desenvuelto; resolver el `TypeNode` otra vez aquí
  // rompería los sigilos genéricos, que solo existen dentro de `with_sigils`.
  ctx.current_return = decl.is_async
    ? future_inner(info.result) ?? UNKNOWN
    : is_any(info.result) ? undefined : info.result;
  if (decl.is_unsafe) ctx.unsafe_depth += 1;
  if (decl.is_async) ctx.async_depth += 1;

  with_sigils(ctx, decl.sigils, () => {
  with_concept_needs(ctx, decl.needs, () => {
  try {
    const body = with_fresh_scope(ctx, () => {
      check_params(ctx, decl.params, decl.body.span);
      ctx.session.return_origins = ctx.current_return?.kind === "ref" && !decl.is_unsafe
        ? allowed_return_origins(ctx, decl.params.map((param) => param.name), false)
        : undefined;
      const inferred = infer_block(ctx, decl.body);
      if (ctx.current_return?.kind === "ref") {
        check_ref_return(ctx, last_expression(decl.body));
      }
      return inferred;
    });
    if (ctx.current_return !== undefined) {
      annotate_literal(ctx, ctx.current_return, last_expression(decl.body));
      if (ctx.current_return.kind === "void") {
        // Un cuerpo void puede terminar en cualquier expresión sin valor.
      } else if (!type_equals(body, ctx.current_return) && !is_any(body)) {
        check_initialization(ctx, ctx.current_return, body, decl.body.span, "en el retorno de la función", last_expression(decl.body));
      }
    } else if (!is_any(info.result) && !type_equals(body, info.result)) {
      annotate_literal(ctx, info.result, last_expression(decl.body));
      check_initialization(ctx, info.result, body, decl.body.span, "en el retorno de la función", last_expression(decl.body));
    }
  } finally {
    ctx.current_return = previous_return;
    ctx.session.return_origins = previous_origins;
    ctx.unsafe_depth = previous_unsafe;
    ctx.async_depth = previous_async;
  }
  });
  });
}

function report_param_default(ctx: CheckContext, span: Span, message: string, notes: readonly string[] = []): void {
  ctx.sink.add(make_error(CODES.invalid_declaration, message, span, ...notes));
}

function reject_param_default(ctx: CheckContext, param: ParamNode, what: string): void {
  if (param.default_value === undefined) return;
  report_param_default(
    ctx,
    param.default_value.span,
    `${what} no admite valor por defecto`,
    ["los callbacks y las firmas «extern \"C\"» no pueden tener valores por defecto"],
  );
}


function check_params(ctx: CheckContext, params: readonly ParamNode[], scope: Span): void {
  let seen_default = false;
  for (const param of params) {
    const has_default = param.default_value !== undefined;
    if (has_default) {
      seen_default = true;
      if (param.variadic) {
        report_param_default(ctx, param.default_value.span, `el parámetro variádico «${param.name}» no admite valor por defecto`);
      }
      if (param.mutable) {
        report_param_default(ctx, param.default_value.span, `el parámetro «mut ${param.name}» no admite valor por defecto`, [
          "un parámetro mutable debe recibir siempre un argumento del llamante",
        ]);
      }
    } else if (seen_default && !param.variadic) {
      report_param_default(ctx, param.span, `el parámetro «${param.name}» debe tener valor por defecto`, [
        "los parámetros con valor por defecto deben ir al final de la firma",
      ]);
    }

    const explicit = param.type === undefined
      ? undefined
      : resolve_type_node(param.type, ctx.module.env, ctx.sink);
    if (has_default && explicit !== undefined) {
      if (explicit.kind === "ref") {
        report_param_default(ctx, param.default_value!.span, `el parámetro «${param.name}» de tipo referencia no admite valor por defecto`);
      }
    }

    let type: PenguType;
    if (explicit !== undefined) {
      type = explicit;
    } else if (!has_default) {
      type = any_type(`parámetro ${param.name}`);
    } else {
      type = ctx.module.param_types.get(param) ?? any_type(`parámetro ${param.name}`);
    }

    if (has_default) {
      const value = infer_block(ctx, {
        kind: "block",
        statements: [{ kind: "expr_stmt", expr: param.default_value!, span: param.default_value!.span }],
        span: param.span,
      });
      if (explicit === undefined) {
        if (is_ambiguous_type(value)) {
          ctx.sink.add(make_error(
            CODES.cannot_infer,
            `no se puede inferir el tipo del parámetro «${param.name}» a partir de su valor por defecto`,
            param.default_value!.span,
            "anota el tipo del parámetro, por ejemplo «nombre: int = ...»",
          ));
          type = any_type(`parámetro ${param.name}`);
        } else {
          const previous = ctx.module.param_types.get(param);
          if (previous === undefined || type_display(previous) !== type_display(value)) {
            ctx.module.param_types.set(param, value);
          }
          type = value;
        }
      } else {
        check_initialization(ctx, type, value, param.default_value!.span, `en el valor por defecto de «${param.name}»`, param.default_value);
      }
    }

    reject_opaque_by_value(ctx, type, param.span, `el parámetro «${param.name}»`);
    check_ref_storage(ctx, type, param.type?.span ?? param.span, `el parámetro «${param.name}»`);
    const binding = param_binding_type(param, type);
    if (param.variadic) {
      check_ref_storage(ctx, binding, param.type?.span ?? param.span, `el parámetro variádico «${param.name}»`);
    }
    const info = declare(ctx.scope, param.name, binding, {
      mutable: param.mutable,
      kind: "param",
      span: param.span,
    });
    if (info !== undefined) mark_parameter_origin(info);
    record_local(ctx, param.name, binding, param.mutable, "parameter", param.span, scope);
  }
}

// Un operador libre y un método `enchanting` con el mismo símbolo y el
// mismo primer tipo serían dos definiciones de la misma operación.
function check_free_operator_given(ctx: CheckContext, decl: FunctionDecl): void {
  if (decl.operator === undefined) return;
  const first = decl.params[0];
  if (first === undefined || first.type === undefined) return;
  const type = resolve_type_node(first.type, ctx.module.env, ctx.sink);
  if (type.kind !== "named") return;
  const rune = ctx.module.env.runes.get(type.name);
  if (rune === undefined) return;
  if (find_rune_method(ctx.module.env, rune, decl.operator) === undefined) return;
  ctx.sink.add(make_error(
    CODES.invalid_operator,
    `el operador libre «${decl.operator}» duplica el de «${type.name}»`,
    decl.name_span,
  ));
}

function check_rune(ctx: CheckContext, decl: RuneDecl): void {
  const rune = ctx.module.env.runes.get(decl.name);
  if (rune === undefined) return;
  const self_type = named(decl.name);

  with_sigils(ctx, decl.sigils, () => {
  const previous_self = ctx.self_type;
  const previous_mutable = ctx.self_mutable;
  const previous_assign = ctx.self_assign;
  const previous_return = ctx.current_return;

  try {
    ctx.self_type = self_type;
    ctx.self_mutable = false;
    ctx.self_assign = false;

    check_field_shadowing(ctx, decl, rune);

    for (const field of decl.fields) {
      const info = rune.fields.get(field.name);
      const type = info?.type;
      if (type === undefined) continue;
      if (field.bits !== undefined) check_bitfield(ctx, type, field.bits, field.span);
      reject_opaque_by_value(ctx, type, field.span, "un campo");
      check_ref_field(ctx, type, field.span, `el campo «${field.name}»`);
    }

    for (const field of decl.fields) {
      if (field.default_value === undefined) continue;
      const type = resolve_type_node(field.type, ctx.module.env, ctx.sink);
      const value = infer_block(ctx, {
        kind: "block",
        statements: [{ kind: "expr_stmt", expr: field.default_value, span: field.default_value.span }],
        span: field.span,
      });
      // El valor por defecto toma el tipo declarado del campo (si no,
      // un `[]` vacío se inferiría como `vector<any>`).
      ctx.types?.set(field.default_value, type);
      check_initialization(ctx, type, value, field.default_value.span, `en el campo «${field.name}»`, field.default_value);
    }

    const constructor = decl.constructor;
    if (constructor !== undefined) {
      ctx.self_assign = true;
      ctx.current_return = undefined;
      with_fresh_scope(ctx, () => {
        check_params(ctx, constructor.params, constructor.body.span);
        infer_block(ctx, constructor.body);
      });
      ctx.self_assign = false;
    }

    const destructor = decl.destructor;
    if (destructor !== undefined) {
      ctx.current_return = undefined;
      with_fresh_scope(ctx, () => infer_block(ctx, destructor));
    }
  } finally {
    ctx.self_type = previous_self;
    ctx.self_mutable = previous_mutable;
    ctx.self_assign = previous_assign;
    ctx.current_return = previous_return;
  }
  });
}

function check_enchanting(ctx: CheckContext, decl: EnchantingDecl): void {
  const target = decl.target;
  // En sellos y echoes `@` es el valor subyacente; solo una rune
  // tiene un `self` con identidad propia.
  const alias = ctx.module.env.aliases.get(target);
  const builtin_self = enchant_self_type(ctx, decl);
  const self_type = alias !== undefined ? alias.target : builtin_self ?? named(target);

  // Un `echo` es un alias transparente: sus operadores son los del
  // tipo subyacente y no se pueden sobrecargar.
  if (alias !== undefined && !alias.seal) {
    for (const method of decl.methods) {
      if (method.operator === undefined) continue;
      ctx.sink.add(make_error(
        CODES.invalid_operator,
        `«${target}» es un «echo» transparente: no admite operadores; usa «seal»`,
        method.name_span,
      ));
    }
  }

  // Los tipos incorporados no admiten operadores: `=` y compañía ya
  // tienen significado en C++ y sobrecargarlos cambiaría el de todo el
  // programa.
  if (builtin_self !== undefined) {
    for (const method of decl.methods) {
      if (method.operator === undefined) continue;
      ctx.sink.add(make_error(
        CODES.invalid_operator,
        `«${target}» es un tipo incorporado: no admite el operador «${method.operator}»`,
        method.name_span,
      ));
    }
  }

  const target_sigils = ctx.module.env.runes.get(target)?.sigils ?? decl.sigils;
  const allow_self_escape =
    target === "unique" ||
    target === "shared" ||
    ctx.module.env.runes.has(target) ||
    (alias !== undefined &&
      !alias.seal &&
      alias.target.kind === "named" &&
      ctx.module.env.runes.has(alias.target.name));
  with_sigils(ctx, target_sigils, () => {
    for (const method of decl.methods) {
      with_sigils(ctx, method.sigils, () => check_method(ctx, method, self_type, allow_self_escape));
    }
  });
}

// Los campos no se pueden sombrear: una hija que repite un campo del
// padre tendría dos copias y accesos ambiguos en C++.
function check_field_shadowing(ctx: CheckContext, decl: RuneDecl, rune: RuneInfo): void {
  const parent = rune.parent === undefined ? undefined : ctx.module.env.runes.get(rune.parent);
  if (parent === undefined) return;
  for (const field of decl.fields) {
    const inherited = find_rune_field(ctx.module.env, parent, field.name);
    if (inherited === undefined) continue;
    ctx.sink.add(make_error(
      CODES.field_shadow,
      `«${decl.name}.${field.name}» sombrea el campo heredado de «${parent.name}»`,
      field.span,
    ));
  }
}

// Tipo del receptor cuando el `enchanting` apunta a un tipo incorporado.
function enchant_self_type(ctx: CheckContext, decl: EnchantingDecl): PenguType | undefined {
  if (enchant_target_of(decl.target) === undefined) return undefined;
  // En `enchanting unique<T>`, `@` es el valor apuntado, no el puntero.
  if (decl.target === "unique" || decl.target === "shared" || decl.target === "weak") {
    const pattern = type_pattern_type(decl.target_type);
    if (pattern.kind === "named" && pattern.args.length === 1) {
      const inner = substitute_sigils(pattern.args[0] ?? pattern, new Set(decl.sigils));
      if (decl.target === "weak") return weak_type(inner);
      // En uniques y shared el método trabaja sobre el valor apuntado.
      return inner;
    }
  }
  // Los sigilos del patrón (`vector<T>`) llegan como tipos con nombre; el
  // cuerpo del método debe verlos como sigilos genéricos.
  return substitute_sigils(type_pattern_type(decl.target_type), new Set(decl.sigils));
}

function substitute_sigils(type: PenguType, sigils: ReadonlySet<string>): PenguType {
  switch (type.kind) {
    case "named":
      if (sigils.has(type.name) && type.args.length === 0) return generic_type(type.name);
      return { ...type, args: type.args.map((arg) => substitute_sigils(arg, sigils)) };
    case "optional":
      return { ...type, inner: substitute_sigils(type.inner, sigils) };
    case "ref":
      return { ...type, inner: substitute_sigils(type.inner, sigils) };
    case "raw":
    case "unique":
    case "shared":
    case "weak":
      return { ...type, inner: substitute_sigils(type.inner, sigils) };
    case "array":
      return { ...type, element: substitute_sigils(type.element, sigils) };
    case "tuple":
      return { ...type, items: type.items.map((item) => substitute_sigils(item, sigils)) };
    case "function":
      return {
        ...type,
        params: type.params.map((param) => substitute_sigils(param, sigils)),
        result: substitute_sigils(type.result, sigils),
      };
    case "range":
      return { ...type, element: substitute_sigils(type.element, sigils) };
    case "primitive":
    case "void":
    case "any":
    case "none":
    case "nullptr":
      return type;
  }
}

// La expresión final del cuerpo, para que el checker pueda anotar su tipo
// (por ejemplo, un literal de tupla que debe emitirse como `std::pair`).
function last_expression(body: Block): ExprNode | undefined {
  const last = body.statements[body.statements.length - 1];
  return last !== undefined && last.kind === "expr_stmt" ? last.expr : undefined;
}

function check_method(
  ctx: CheckContext,
  method: MethodDecl,
  self_type: PenguType,
  allow_self_escape: boolean,
): void {
  const previous_self = ctx.self_type;
  const previous_mutable = ctx.self_mutable;
  const previous_return = ctx.current_return;
  const previous_unsafe = ctx.unsafe_depth;
  const previous_async = ctx.async_depth;

  ctx.self_type = self_type;
  ctx.self_mutable = method.mutable;
  ctx.current_return = method.result === undefined
    ? undefined
    : resolve_type_node(method.result, ctx.module.env, ctx.sink);
  if (ctx.current_return !== undefined) {
    check_ref_storage(ctx, ctx.current_return, method.result?.span ?? method.span, `el retorno de «${method.name}»`);
  }
  const previous_origins = ctx.session.return_origins;
  if (method.is_unsafe) ctx.unsafe_depth += 1;
  if (method.is_async) ctx.async_depth += 1;

  try {
    return with_concept_needs(ctx, method.needs, () => {
    let self_ref = false;
    const body = with_fresh_scope(ctx, () => {
      check_params(ctx, method.params, method.body.span);
      ctx.session.return_origins = ctx.current_return?.kind === "ref" && !method.is_unsafe
        ? allowed_return_origins(
          ctx,
          method.params.map((param) => param.name),
          allow_self_escape,
        )
        : undefined;
      const inferred = infer_block(ctx, method.body);
      const last = last_expression(method.body);
      self_ref = check_self_reference_return(ctx, ctx.current_return ?? UNKNOWN, last);
      if (ctx.current_return?.kind === "ref" && !self_ref) {
        check_ref_return(ctx, last);
      }
      return inferred;
    });
    if (ctx.current_return !== undefined) {
      annotate_literal(ctx, ctx.current_return, last_expression(method.body));
    }
    if (
      !self_ref &&
      !method.body.statements.some((statement) => statement.kind === "return") &&
      ctx.current_return !== undefined &&
      ctx.current_return.kind !== "void" &&
      !is_any(body) &&
      !type_equals(body, ctx.current_return)
    ) {
      check_initialization(ctx, ctx.current_return, body, method.body.span, `en el retorno de «${method.name}»`, last_expression(method.body));
    }
    });
  } finally {
    ctx.self_type = previous_self;
    ctx.self_mutable = previous_mutable;
    ctx.current_return = previous_return;
    ctx.session.return_origins = previous_origins;
    ctx.unsafe_depth = previous_unsafe;
    ctx.async_depth = previous_async;
  }
}

function register_impl_concept(ctx: CheckContext, decl: ImplDecl): void {
  if (decl.concept === "Send" || decl.concept === "Sync") return;
  const concept = find_concept(ctx, decl.concept);
  if (concept === undefined) return;
  const rune = ctx.module.env.runes.get(decl.target);
  if (rune === undefined) return;
  const target = named(decl.target, rune.sigils.map((sigil) => generic_type(sigil)));
  const key = concept_target_key(target);
  concept.implementations.set(key, { targetKey: key, realm: ctx.module.realm, span: decl.span });
}

function check_concept(ctx: CheckContext, decl: ConceptDecl): void {
  for (const need of decl.needs) {
    if (find_concept(ctx, need) === undefined && !isBuiltinCapabilityName(need)) {
      ctx.sink.add(make_error(
        CODES.concept_mismatch,
        `el concepto «${decl.name}» necesita «${need}», que no es una capacidad incorporada ni un concepto declarado`,
        decl.span,
        "declara el concepto antes de usarlo en «needs»",
      ));
    }
  }
  const seen = new Set<string>();
  for (const requirement of decl.requirements) {
    if (seen.has(requirement.name)) {
      ctx.sink.add(make_error(
        CODES.duplicate_symbol,
        `el requisito «${requirement.name}» está repetido en el concepto «${decl.name}»`,
        requirement.name_span,
      ));
    }
    seen.add(requirement.name);
    if (requirement.mutable) {
      ctx.sink.add(make_error(
        CODES.invalid_declaration,
        `el requisito «${requirement.name}» no puede ser «mut» en esta versión`,
        requirement.name_span,
        "los conceptos de 0.1.0 exigen métodos sin mutación del receptor; devuelve el valor actualizado",
      ));
    }
    for (const param of requirement.params) {
      if (param.default_value !== undefined) {
        ctx.sink.add(make_error(
          CODES.invalid_declaration,
          `el requisito «${requirement.name}» no admite valores por defecto`,
          param.default_value.span,
        ));
      }
      if (param.type === undefined) {
        ctx.sink.add(make_error(
          CODES.invalid_declaration,
          `el parámetro «${param.name}» del requisito «${requirement.name}» necesita un tipo`,
          param.span,
          "los requisitos de un concepto son firmas: escribe el tipo de cada parámetro",
        ));
      }
    }
  }
}

function isBuiltinCapabilityName(name: string): boolean {
  return new Set([
    "Numeric", "Floating", "Eq", "Ord", "Hash", "Copy", "Move", "Default", "Display",
  ]).has(name);
}

function check_impl(ctx: CheckContext, decl: ImplDecl): void {
  if (decl.concept === "Send" || decl.concept === "Sync") {
    if (!decl.unsafe) {
      require_unsafe(
        ctx,
        decl.span,
        `«impl ${decl.concept}» requiere «unsafe» y un invariante documentado`,
        [`escribe «unsafe impl ${decl.concept} for ${decl.target}» solo si garantizas la propiedad`],
      );
    } else if (decl.methods.length > 0) {
      ctx.sink.add(make_error(
        CODES.invalid_declaration,
        `«unsafe impl ${decl.concept}» no admite métodos`,
        decl.span,
      ));
    }
    return;
  }
  const rune = ctx.module.env.runes.get(decl.target);
  if (rune === undefined) {
    ctx.sink.add(make_error(
      CODES.concept_mismatch,
      `«${decl.target}» no es un rune declarado en este módulo: «impl» solo admite runes en esta versión`,
      decl.span,
      "declara el rune en el mismo realm o implementa el concepto sobre un rune",
    ));
    return;
  }
  const concept = find_concept(ctx, decl.concept);
  if (concept === undefined) {
    ctx.sink.add(make_error(
      CODES.concept_mismatch,
      `no existe el concepto «${decl.concept}»`,
      decl.span,
      "declara el concepto con «concept Nombre<T>» o importa el módulo que lo declara",
    ));
  } else {
    const target_type = named(decl.target, rune.sigils.map((sigil) => generic_type(sigil)));
    check_needs_for_type(ctx, concept.needs, target_type, concept.name, decl.span);
    const method_names = new Set<string>();
    for (const requirement of concept.requirements) {
      const method = decl.methods.find((candidate) => candidate.name === requirement.name);
      if (method === undefined) {
        ctx.sink.add(make_error(
          CODES.concept_mismatch,
          `«impl ${decl.concept} for ${decl.target}» no implementa el requisito «${requirement.name}»`,
          decl.span,
          `añade «${requirement.name} = (...) -> ...» al bloque impl`,
        ));
        continue;
      }
      method_names.add(requirement.name);
      const info = rune.methods.get(method.name);
      if (info === undefined) continue;
      const mapping = new Map<string, PenguType>([[concept.sigil, target_type]]);
      const expected_params = requirement.params.map((param) => substituteConceptType(param, mapping));
      const expected_result = substituteConceptType(requirement.result, mapping);
      const same_params = expected_params.length === info.params.length &&
        expected_params.every((type, index) => typeDisplayEqual(type, info.params[index]!));
      const same_result = typeDisplayEqual(expected_result, info.result);
      if (info.mutable !== requirement.mutable || !same_params || !same_result) {
        ctx.sink.add(make_error(
          CODES.concept_mismatch,
          `el método «${decl.target}.${method.name}» no coincide con el requisito «${decl.concept}.${requirement.name}»`,
          method.name_span,
          `el concepto exige (${requirement.params.map((param) => type_display(substituteConceptType(param, mapping))).join(", ")}) -> ${type_display(expected_result)}`,
          `el impl declara (${info.params.map((param) => type_display(param)).join(", ")}) -> ${type_display(info.result)}`,
        ));
      }
    }
    for (const method of decl.methods) {
      if (method_names.has(method.name) || concept.requirements.some((req) => req.name === method.name)) continue;
      ctx.sink.add(make_error(
        CODES.concept_mismatch,
        `«${decl.target}.${method.name}» no forma parte del concepto «${decl.concept}»`,
        method.name_span,
        "un bloque impl solo puede declarar los métodos que exige el concepto",
      ));
    }
  }
  const target_sigils = rune.sigils;
  const self_type = named(decl.target);
  with_sigils(ctx, target_sigils, () => {
    for (const method of decl.methods) {
      with_concept_needs(ctx, method.needs, () => check_method(ctx, method, self_type, true));
    }
  });
}

function substituteConceptType(type: PenguType, mapping: ReadonlyMap<string, PenguType>): PenguType {
  return substitute_generics(type, mapping);
}

function typeDisplayEqual(left: PenguType, right: PenguType): boolean {
  return type_display(left) === type_display(right) || type_equals(left, right);
}

function check_omen(ctx: CheckContext, decl: OmenDecl): void {
  const omen = ctx.module.env.omens.get(decl.name);
  if (omen === undefined) return;
  if (decl.is_flags && decl.variants.length > 64) {
    ctx.sink.add(
      make_error(
        CODES.invalid_omen_variant,
        `un omen de banderas no puede tener más de 64 variantes (${decl.variants.length})`,
        decl.span,
      ),
    );
  }
  for (const variant of omen.variants.values()) {
    for (const payload of variant.payload) {
      check_ref_field(ctx, payload, variant.span, `el variante «${variant.name}»`);
    }
  }
}


// Prepass de valores por defecto: infiere el tipo de los parámetros sin
// anotación antes de comprobar los cuerpos, para que las llamadas de otros
// módulos (y del mismo realm) vean la firma resuelta.
export function prepare_module_defaults(
  module: ModuleInfo,
  program: Program,
  options: CheckOptions = {},
): boolean {
  const before = new Map(module.param_types);
  const scratch = make_sink({ max: 1 });
  const ctx = make_context(module.file, module, scratch);
  ctx.types = new Map();
  ctx.member_targets = new Map();
  ctx.external = options.external;
  ctx.locals = [];
  if (options.external !== undefined) {
    register_qualified_types(module.env, options.external.modules);
  }

  // Los tipos de constantes inferidas se necesitan para resolver defaults
  // que las referencian.
  for (const decl of program.decls) {
    if (decl.kind !== "const_decl") continue;
    const info = module.consts.get(decl.name);
    if (info === undefined || info.declared_type !== undefined) continue;
    info.type = infer_block(ctx, {
      kind: "block",
      statements: [{ kind: "expr_stmt", expr: decl.value, span: decl.value.span }],
      span: decl.span,
    });
  }

  for (const decl of program.decls) {
    switch (decl.kind) {
      case "function_decl":
        with_sigils(ctx, decl.sigils, () => {
          with_fresh_scope(ctx, () => check_params(ctx, decl.params, decl.body.span));
        });
        break;
      case "rune_decl": {
        const constructor = decl.constructor;
        if (constructor === undefined) break;
        const previous_self = ctx.self_type;
        const previous_assign = ctx.self_assign;
        ctx.self_type = named(decl.name);
        ctx.self_assign = true;
        with_sigils(ctx, decl.sigils, () => {
          with_fresh_scope(ctx, () => check_params(ctx, constructor.params, constructor.body.span));
        });
        ctx.self_type = previous_self;
        ctx.self_assign = previous_assign;
        break;
      }
      case "enchanting_decl": {
        const target = decl.target;
        const alias = module.env.aliases.get(target);
        const self_type = alias !== undefined ? alias.target : named(target);
        const target_sigils = module.env.runes.get(target)?.sigils ?? decl.sigils;
        const previous_self = ctx.self_type;
        const previous_return = ctx.current_return;
        const previous_assign = ctx.self_assign;
        ctx.self_type = self_type;
        ctx.self_assign = false;
        with_sigils(ctx, target_sigils, () => {
          for (const method of decl.methods) {
            with_sigils(ctx, method.sigils, () => {
              ctx.self_mutable = method.mutable;
              ctx.current_return = undefined;
              with_fresh_scope(ctx, () => check_params(ctx, method.params, method.body.span));
            });
          }
        });
        ctx.self_type = previous_self;
        ctx.current_return = previous_return;
        ctx.self_assign = previous_assign;
        break;
      }
      default:
        break;
    }
  }

  sync_defaults_metadata(module, program);

  if (module.param_types.size !== before.size) return true;
  for (const [param, type] of module.param_types) {
    const old = before.get(param);
    if (old === undefined || type_display(old) !== type_display(type)) return true;
  }
  return false;
}

function prepare_defaults_fixpoint(
  module: ModuleInfo,
  program: Program,
  options: CheckOptions = {},
): void {
  if (module.defaults_prepared) return;
  for (let pass = 0; pass < 8; pass += 1) {
    if (!prepare_module_defaults(module, program, options)) break;
  }
  module.defaults_prepared = true;
}

function find_method_by_decl(module: ModuleInfo, method: MethodDecl): MethodInfo | undefined {
  const env = module.env;
  for (const rune of env.runes.values()) {
    for (const info of rune.methods.values()) {
      if (info.decl === method) return info;
    }
  }
  for (const alias of env.aliases.values()) {
    for (const info of alias.methods.values()) {
      if (info.decl === method) return info;
    }
  }
  for (const omen of env.omens.values()) {
    const methods = omen_methods_of(omen);
    if (methods === undefined) continue;
    for (const info of methods.values()) {
      if (info.decl === method) return info;
    }
  }
  for (const entry of env.enchants.values()) {
    for (const list of entry.methods.values()) {
      for (const item of list) {
        if (item.info.decl === method) return item.info;
      }
    }
  }
  return undefined;
}

function sync_defaults_metadata(module: ModuleInfo, program: Program): void {
  for (const decl of program.decls) {
    if (decl.kind === "function_decl") {
      const info = module.functions.get(decl.name);
      if (info === undefined) continue;
      decl.params.forEach((param, index) => {
        const inferred = module.param_types.get(param);
        const slot = info.params[index];
        if (inferred !== undefined && slot !== undefined) slot.type = inferred;
      });
    } else if (decl.kind === "rune_decl") {
      const constructor = decl.constructor;
      if (constructor === undefined) continue;
      const rune = module.env.runes.get(decl.name);
      const info = rune?.constructor;
      if (info === undefined) continue;
      constructor.params.forEach((param, index) => {
        const inferred = module.param_types.get(param);
        if (inferred !== undefined && index < info.params.length) info.params[index] = inferred;
      });
      info.required = constructor.params.filter((param) => param.default_value === undefined && !param.variadic).length;
    } else if (decl.kind === "enchanting_decl") {
      for (const method of decl.methods) {
        const info = find_method_by_decl(module, method);
        if (info === undefined) continue;
        method.params.forEach((param, index) => {
          const inferred = module.param_types.get(param);
          if (inferred !== undefined && index < info.params.length) info.params[index] = inferred;
        });
        info.required = method.params.filter((param) => param.default_value === undefined && !param.variadic).length;
      }
    }
  }
}

export function with_fresh_scope<T>(ctx: CheckContext, fn: () => T): T {
  const previous = ctx.scope;
  ctx.scope = { parent: previous, depth: previous.depth + 1, vars: new Map() };
  try {
    return fn();
  } finally {
    ctx.scope = previous;
  }
}

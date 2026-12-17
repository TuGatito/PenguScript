// Emisión de llamadas, índices, miembros y literales de contenedor.

import { BUILTIN_CONSTANTS, BUILTIN_FUNCTIONS } from "./builtins_emit.ts";
import type {
  BinaryNode,
  CallNode,
  CastNode,
  ComprehensionNode,
  ExprNode,
  ForClauseNode,
  MatchNode,
  SwitchNode,
} from "../ir/semantic/hir.ts";
import type { PatternNode } from "../ir/semantic/hir.ts";
import type { GenContext } from "./cpp_context.ts";
import {
  declare_local,
  fresh_name,
  is_local_declared,
  gc_error,
  line,
  pop_scope,
  push_scope,
  type_of,
} from "./cpp_context.ts";
import { cpp_identifier, cpp_type, cpp_type_node, cpp_value_type, sanitize_namespace } from "./cpp_types.ts";
import {
  is_adapter_type,
  is_map_type,
  is_sequence_container,
  is_set_type,
  is_string_type,
} from "../semantic/builtin_members.ts";
import { omen_methods_of } from "../semantic/module_info.ts";
import type { FunctionInfo } from "../semantic/module_info.ts";
import { find_echo_method } from "../semantic/type_env.ts";
import type { CallbackInfo } from "../semantic/type_env.ts";
import type { PenguType } from "../semantic/types.ts";
import { UNKNOWN, integer_shape, is_float, is_integer, is_numeric, is_string, named, primitive, type_equals } from "../semantic/types.ts";
import { is_conversion_target } from "../semantic/checker_expr.ts";
import { is_wrapping_target, WRAPPING_OPS } from "../semantic/checker_ops.ts";
import { resolve_type_node } from "../semantic/type_env.ts";
import { STRING_TYPES } from "../ir/semantic/hir.ts";
import type { TypeNode } from "../ir/semantic/hir.ts";
import { emit_block, emit_value_block } from "./cpp_stmt.ts";


import { cpp_string, emit_expr } from "./cpp_expr.ts";

export function emit_index(g: GenContext, object: ExprNode, index: ExprNode): string {
  const object_type = type_of(g, object);
  if (has_user_index(g, object_type)) {
    return `${emit_expr(g, object)}[${emit_expr(g, index)}]`;
  }
  const object_raw = emit_expr(g, object);
  const object_code = type_of(g, object).kind === "ref" ? `${object_raw}.get()` : object_raw;
  const rendered = `${object_code}, ${emit_expr(g, index)}`;
  return is_map_type(object_type)
    ? `::pengu::map_at(${rendered})`
    : `::pengu::vec_at(${rendered})`;
}

// ¿La rune declara su propio `operator []`?
export function has_user_index(g: GenContext, type: PenguType): boolean {
  if (type.kind !== "named") return false;
  const rune = g.module.env.runes.get(type.name);
  return rune !== undefined && rune.methods.has("[]");
}

// Argumentos de una llamada variádica: se empaquetan en un vector.
// Con `...` el vector se concatena en tiempo de ejecución.
export function emit_variadic_args(
  g: GenContext,
  node: CallNode,
  element: PenguType | undefined,
  fixed_count = 0,
): string {
  const vector = `std::vector<${element === undefined ? "::pengu::Value" : cpp_type(element, g.type_realms)}>`;
  const boxed = element === undefined || element.kind === "any";
  // Los parámetros fijos van delante del paquete: `f(a, ...resto)`.
  const fixed = node.args.slice(0, fixed_count).map((arg) => emit_expr(g, arg.expr));
  const pieces = node.args.slice(fixed_count).map((arg) => {
    const rendered = emit_expr(g, arg.expr);
    if (arg.spread) return { rendered, spread: true };
    return { rendered: boxed ? `::pengu::value(${rendered})` : rendered, spread: false };
  });
  const packed = pieces.every((piece) => !piece.spread)
    ? `${vector}{${pieces.map((piece) => piece.rendered).join(", ")}}`
    : (() => {
        const builder = fresh_name(g, "varargs");
        const parts = pieces.map((piece) =>
          piece.spread
            ? `::pengu::append(${builder}, ${piece.rendered});`
            : `${builder}.push_back(${piece.rendered});`,
        );
        return `([&]() { ${vector} ${builder}; ${parts.join(" ")} return ${builder}; })()`;
      })();
  return [...fixed, packed].join(", ");
}

// Callback signature for a named type, looking in this module and in every
// imported module (callback types arrive as bare names).
function callback_of(g: GenContext, type: PenguType): CallbackInfo | undefined {
  if (type.kind !== "named" || type.args.length > 0) return undefined;
  const own = g.module.env.callbacks.get(type.name);
  if (own !== undefined) return own;
  for (const module of g.external_modules.values()) {
    const found = module.env.callbacks.get(type.name);
    if (found !== undefined) return found;
  }
  return undefined;
}

// C++ type used by the C side of a callback parameter.
function callback_param_cpp(type: PenguType, g: GenContext): string {
  return is_string(type) ? "const char*" : cpp_type(type, g.type_realms);
}

// Convert a C argument to the PenguScript type of the target function.
function callback_arg_to_pengu(type: PenguType, text: string): string {
  return is_string(type) ? `::pengu::from_c_string(${text})` : text;
}

// `ref<ffi::CString>` se pasa como el puntero al buffer interno.
function is_cstring_buffer(type: PenguType, g: GenContext): boolean {
  return (
    type.kind === "ref" &&
    type.inner.kind === "named" &&
    type.inner.name === "CString" &&
    g.type_realms.get("CString") === "ffi"
  );
}

// Wrap a module-level function in a captureless adapter that matches the C
// callback signature. This also converts `string` parameters at the boundary.
export function emit_callback_adapter(
  g: GenContext,
  expr: ExprNode,
  expected: PenguType,
): string | undefined {
  const info = callback_of(g, expected);
  if (info === undefined) return undefined;
  const target = emit_expr(g, expr);
  const params = info.params.map((param, index) => `${callback_param_cpp(param, g)} a${index}`);
  const args = info.params.map((param, index) => callback_arg_to_pengu(param, `a${index}`));
  const call = `${target}(${args.join(", ")})`;
  const guard = `try { ${info.result.kind === "void" ? `${call};` : `return ${is_string(info.result) ? `::pengu::c_str(${call})` : call};`} } catch (const std::exception& _pengu_error) { ::pengu::abort_callback_panic(_pengu_error.what()); } catch (...) { ::pengu::abort_callback_panic("excepción desconocida en callback"); }`;
  if (info.result.kind === "void") {
    return `+[](${params.join(", ")}) -> void { ${guard} }`;
  }
  return `+[](${params.join(", ")}) -> ${cpp_type(info.result, g.type_realms)} { ${guard} }`;
}

// La función nativa llamada, si es un `extern "C"`.
function extern_function_of(g: GenContext, callee: ExprNode): FunctionInfo | undefined {
  if (callee.kind === "ident") {
    const info = g.module.functions.get(callee.name);
    return info?.is_extern === true ? info : undefined;
  }
  if (callee.kind === "path" && callee.segments.length === 2) {
    const head = callee.segments[0];
    const tail = callee.segments[1];
    if (head === undefined || tail === undefined) return undefined;
    const info = g.external_modules.get(head)?.functions.get(tail);
    return info?.is_extern === true ? info : undefined;
  }
  return undefined;
}

// Argumentos de una llamada nativa: `string` cruza como `const char*` y los
// varargs de C van sin la caja de `any`, con los valores tal cual.
function emit_extern_args(g: GenContext, node: CallNode, fn: FunctionInfo): string {
  const fixed = fn.variadic ? fn.params.slice(0, -1) : fn.params;
  return node.args
    .map((arg, index) => {
      const param = index < fixed.length ? fixed[index] : fn.variadic ? fn.params[fn.params.length - 1] : undefined;
      let rendered = emit_expr(g, arg.expr);
      const arg_type = type_of(g, arg.expr);
      // Una función de nivel superior pasada a un parámetro `callback` se
      // adapta a la firma C (y a sus conversiones de `string`).
      if (param !== undefined && arg_type.kind === "function") {
        rendered = emit_callback_adapter(g, arg.expr, param.type) ?? rendered;
      }
      if (param !== undefined && is_cstring_buffer(param.type, g)) {
        // `mut ref(buffer)` se emite como `::pengu::Ref<ffi::CString>(buffer)`;
        // el wrapper expone `get()`, que devuelve el `CString` interior.
        return arg_type.kind === "ref" ? `${rendered}.get().ptr()` : `${rendered}.ptr()`;
      }
      // Un enum de C (`omen` unitario) pasado a un entero se convierte
      // explícitamente, como haría C con el enum subyacente.
      if (param !== undefined && integer_shape(param.type) !== undefined && arg_type.kind === "named") {
        return `static_cast<${cpp_type(param.type, g.type_realms)}>(${rendered})`;
      }
      const crosses_as_text = param !== undefined ? is_string(param.type) : is_string(arg_type);
      return crosses_as_text ? `::pengu::c_str(${rendered})` : rendered;
    })
    .join(", ");
}

// Los enhechizados de `std/integers` emiten un `min`/`clamp` por cada ancho:
// con literales `int` la sobrecarga de C++ sería ambigua. Convertimos cada
// argumento a su tipo de parámetro para elegir la sobrecarga exacta.
function emit_enchanting_args(
  g: GenContext,
  node: CallNode,
  params: readonly PenguType[],
  variadic: boolean,
): string {
  const fixed = variadic ? params.slice(0, -1) : params;
  return node.args
    .map((arg, index) => {
      const declared = index < fixed.length ? fixed[index] : variadic ? params[params.length - 1] : undefined;
      const rendered = emit_expr(g, arg.expr);
      const param = declared;
      if (param === undefined || param.kind !== "primitive") return rendered;
      if (type_equals(type_of(g, arg.expr), param)) return rendered;
      return `static_cast<${cpp_type(param, g.type_realms)}>(${rendered})`;
    })
    .join(", ");
}

export function emit_call(g: GenContext, node: CallNode): string {
  const callee_type = type_of(g, node.callee);
  const variadic = callee_type.kind === "function" && callee_type.variadic;
  const params = callee_type.kind === "function" ? callee_type.params : [];
  const element = variadic ? params[params.length - 1] : undefined;
  const extern_function = extern_function_of(g, node.callee);
  const fixed_count = variadic ? Math.max(0, params.length - 1) : params.length;
  const missing =
    extern_function === undefined && callee_type.kind === "function"
      ? Math.max(0, fixed_count - Math.min(node.args.length, fixed_count))
      : 0;
  const nullopts = Array.from({ length: missing }, () => "std::nullopt");
  let args =
    extern_function !== undefined
      ? emit_extern_args(g, node, extern_function)
      : variadic
        ? emit_variadic_args(g, node, element, fixed_count)
        : node.args
            .map((arg, index) => {
              let rendered = emit_expr(g, arg.expr);
              const param = params[index];
              if (param !== undefined && type_of(g, arg.expr).kind === "function") {
                rendered = emit_callback_adapter(g, arg.expr, param) ?? rendered;
              }
              // Pasar un `unique<T>` por valor lo mueve.
              return param?.kind === "unique" && !arg.mutable ? `std::move(${rendered})` : rendered;
            })
            .join(", ");
  if (missing > 0) {
    args = variadic
      ? [...nullopts, args].filter((part) => part.length > 0).join(", ")
      : [args, ...nullopts].filter((part) => part.length > 0).join(", ");
  }
  // Una rune con constructor recibe los parámetros omitidos como slots vacíos.
  const constructor =
    node.callee.kind === "ident"
      ? g.module.env.runes.get(node.callee.name)?.constructor
      : node.callee.kind === "path" && node.callee.segments.length === 2
        ? (() => {
            const tail = node.callee.segments[1];
            return tail === undefined ? undefined : g.external_modules.get(node.callee.segments[0] ?? "")?.env.runes.get(tail)?.constructor;
          })()
        : undefined;
  if (constructor !== undefined && !variadic) {
    const ctor_missing = Math.max(0, constructor.params.length - node.args.length);
    if (ctor_missing > 0) {
      args = [args, ...Array.from({ length: ctor_missing }, () => "std::nullopt")]
        .filter((part) => part.length > 0)
        .join(", ");
    }
  }
  // Un `extern` que devuelve `string` emite `const char*`: se envuelve aquí.
  const wrap_result = (text: string): string =>
    extern_function !== undefined && is_string(extern_function.result)
      ? `::pengu::from_c_string(${text})`
      : text;
  const callee = node.callee;
  if (callee.kind === "path" && callee.segments.length === 2) {
    const target_name = callee.segments[0];
    const operation = callee.segments[1];
    if (
      target_name !== undefined &&
      operation !== undefined &&
      is_wrapping_target(target_name) &&
      WRAPPING_OPS.has(operation)
    ) {
      return emit_wrapping(g, target_name, operation, node);
    }
    if (
      target_name !== undefined &&
      (operation === "try_from" || operation === "from") &&
      is_conversion_target(target_name)
    ) {
      return emit_conversion(g, target_name, operation, node);
    }
  }
  const callee_type_args = callee.kind === "path" ? callee.type_args : undefined;
  const explicit_type_args: readonly TypeNode[] = callee_type_args ?? node.type_args;
  const type_args = explicit_type_args.map((arg: TypeNode) => cpp_type_node(arg, g.module.env, g.type_realms));
  if (callee.kind === "ident") {
    return wrap_result(emit_ident_call(g, callee.name, type_args, args, node));
  }
  if (callee.kind === "path") {
    return wrap_result(emit_path_call(g, callee.segments, type_args, args));
  }
  if (callee.kind === "member") {
    const target = g.member_targets.get(callee);
    let args_text =
      target !== undefined && target.params.length > 0
        ? emit_enchanting_args(g, node, target.params, target.variadic)
        : args;
    if (target !== undefined) {
      const target_fixed = target.variadic ? Math.max(0, target.params.length - 1) : target.params.length;
      const target_missing = Math.max(0, target_fixed - Math.min(node.args.length, target_fixed));
      if (target_missing > 0) {
        args_text = [args_text, ...Array.from({ length: target_missing }, () => "std::nullopt")]
          .filter((part) => part.length > 0)
          .join(", ");
      }
    }
    return emit_member_call(g, callee.object, callee.name, args_text, callee);
  }
  return `(${emit_expr(g, callee)})(${args})`;
}

// Las primitivas de «float» y «long double» se resuelven contra las
// sobrecargas de <cmath>; el nombre del tipo no participa en el C++.


export function emit_ident_call(
  g: GenContext,
  name: string,
  type_args: readonly string[],
  args: string,
  node: CallNode,
): string {
  // Una función `declare` del propio módulo se resuelve contra el
  // runtime (por ejemplo `write_values` dentro de `std/io`).
  const intrinsic = BUILTIN_FUNCTIONS[`${g.module.realm}::${name}`];
  if (intrinsic !== undefined) return `${intrinsic}(${args})`;
  if ((name === "unique" || name === "shared") && type_args.length === 1) {
    const maker = name === "unique" ? "std::make_unique" : "std::make_shared";
    // `atomic<T>` no es copiable: `shared<atomic<int>>(atomic<int>(0))`
    // debe construir el atómico directamente con sus argumentos.
    const first = node.args[0];
    if (
      first !== undefined &&
      first.expr.kind === "container_new" &&
      (first.expr.name === "atomic" ||
        first.expr.name === "condition_variable" ||
        first.expr.name === "mutex" ||
        first.expr.name === "shared_mutex" ||
        first.expr.name === "Mutex" ||
        first.expr.name === "RwLock") &&
      type_args[0] !== undefined
    ) {
      const inner = first.expr.args.map((arg) => emit_expr(g, arg.expr)).join(", ");
      return `${maker}<${type_args[0]}>(${inner})`;
    }
    return `${maker}<${type_args[0]}>(${args})`;
  }

  // Puntero crudo: `raw<T>(ref(x))` toma la dirección; `raw<T>(nullptr)`
  // es el puntero nulo.
  if (name === "raw" && type_args.length === 1) {
    const arg = node.args[0];
    if (arg === undefined) return "nullptr";
    const rendered = emit_expr(g, arg.expr);
    if (type_of(g, arg.expr).kind === "ref") return `&(${rendered}.get())`;
    return arg.expr.kind === "call" ? `&${rendered}` : rendered;
  }

  if (name === "weak") {
    const arg = node.args[0];
    const arg_type = arg === undefined ? undefined : type_of(g, arg.expr);
    const inner = arg_type?.kind === "shared" ? cpp_type(arg_type.inner, g.type_realms) : "auto";
    return `std::weak_ptr<${inner}>(${args})`;
  }

  if (name === "ref") {
    const first = node.args[0];
    if (first === undefined) return "/* ref */";
    let rendered = emit_expr(g, first.expr);
    const source = type_of(g, first.expr);
    if (source.kind === "ref") rendered = `${rendered}.get()`;
    const wrapper = cpp_type(type_of(g, node), g.type_realms);
    // `ref<T>(x)`: upcast explícito de la referencia.
    const target = node.type_args?.[0];
    if (target !== undefined) {
      const constant = source.kind === "ref" && source.mutable ? "" : "const ";
      return `${wrapper}(static_cast<${constant}${cpp_type_node(target, g.module.env, g.type_realms)}&>(${rendered}))`;
    }
    return `${wrapper}(${rendered})`;
  }
  if (name === "panic") return `::pengu::panic(${args})`;

  // Variantes de omen sin prefijo: `Circle(1.0)` → `Shape{Shape_Circle{1.0}}`.
  for (const [omen_name, omen] of g.module.env.omens) {
    const variant = omen.variants.get(name);
    if (variant === undefined) continue;
    if (variant.payload.length === 0) {
      const algebraic = [...omen.variants.values()].some((alternative) => alternative.payload.length > 0);
      const suffix = algebraic ? "()" : "";
      return `${cpp_identifier(omen_name)}::${cpp_identifier(name)}${suffix}`;
    }
    const rendered = variant.payload.map((_type, index) => `v${index}`).join(", ");
    return `${cpp_identifier(omen_name)}{${cpp_identifier(omen_name)}_${cpp_identifier(name)}{${args}}}`;
  }

  const rune = g.module.env.runes.get(name);
  if (rune !== undefined) {
    const rendered_name = type_args.length > 0 ? `${name}<${type_args.join(", ")}>` : name;
    if (rune.constructor !== undefined) return `${rendered_name}(${args})`;
    return `${rendered_name}{${args}}`;
  }

  const alias = g.module.env.aliases.get(name);
  if (alias !== undefined) {
    const rendered = type_args.length > 0 ? `${cpp_identifier(name)}<${type_args.join(", ")}>` : cpp_identifier(name);
    return `${rendered}(${args})`;
  }

  const sigils = type_args.length > 0 ? `<${type_args.join(", ")}>` : "";
  const imported = g.selective_symbols.get(name);
  if (imported !== undefined && !g.module.functions.has(name) && !g.module.consts.has(name)) {
    // Un intrínseco selectivo (`invoke {sqrt as raiz} from "std/math"`) se
    // emite como el helper o la función de C++ que le toca, no como
    // `realm::nombre` (que no existe en C++).
    const intrinsic = BUILTIN_FUNCTIONS[`${imported.realm}::${imported.name}`];
    if (intrinsic !== undefined) return `${intrinsic}(${args})`;
    return `${sanitize_namespace(imported.realm)}::${cpp_identifier(imported.name)}${sigils}(${args})`;
  }
  return `${cpp_identifier(name)}${sigils}(${args})`;
}

// `alias::simbolo` de un módulo importado se traduce a `realm::simbolo`.
export function emit_path(g: GenContext, segments: readonly string[]): string {
  const constant = BUILTIN_CONSTANTS[segments.join("::")];
  if (constant !== undefined) return constant;

  if (segments[0] === "Ordering" && segments.length === 2) {
    return `::pengu::Ordering::${segments[1]}`;
  }

  const first = segments[0];
  const omen = first !== undefined ? g.module.env.omens.get(first) : undefined;
  if (omen !== undefined && segments.length === 2) {
    const variant = omen.variants.get(segments[1] ?? "");
    if (variant !== undefined && variant.payload.length === 0) {
      const algebraic = [...omen.variants.values()].some((alternative) => alternative.payload.length > 0);
      return `${cpp_identifier(first ?? "")}::${cpp_identifier(segments[1] ?? "")}${algebraic ? "()" : ""}`;
    }
  }
  // `realm::Omen::Variante` sin payload de un omen algebraico: el constructor
  // estático es una función y necesita `()` aunque el fuente no lo escriba.
  if (segments.length === 3) {
    const qualified_module = first !== undefined ? g.external_modules.get(first) : undefined;
    const qualified = g.module.env.omens.get(segments[1] ?? "") ?? qualified_module?.env.omens.get(segments[1] ?? "");
    const qualified_realm = first !== undefined ? g.external_realms.get(first) : undefined;
    if (qualified !== undefined && qualified_realm !== undefined) {
      const variant = qualified.variants.get(segments[2] ?? "");
      if (variant !== undefined && variant.payload.length === 0) {
        const algebraic = [...qualified.variants.values()].some((alternative) => alternative.payload.length > 0);
        return `${sanitize_namespace(qualified_realm)}::${cpp_identifier(segments[1] ?? "")}::${cpp_identifier(segments[2] ?? "")}${algebraic ? "()" : ""}`;
      }
    }
  }
  const realm = first !== undefined ? g.external_realms.get(first) : undefined;
  if (realm !== undefined) {
    return [sanitize_namespace(realm), ...segments.slice(1).map(cpp_identifier)].join("::");
  }
  return segments.map(cpp_identifier).join("::");
}

export function emit_path_call(
  g: GenContext,
  segments: readonly string[],
  type_args: readonly string[],
  args: string,
): string {
  const joined = emit_path(g, segments);
  const builtin = BUILTIN_FUNCTIONS[segments.join("::")];
  if (builtin !== undefined) return `${builtin}(${args})`;

  const head = segments[0] ?? "";
  const last = segments[segments.length - 1] ?? "";
  const omen = g.module.env.omens.get(head);
  if (omen !== undefined) {
    if (last === "try_from") return `::pengu::try_from<${head}>(${args})`;
    if (last === "from") return `::pengu::from<${head}>(${args})`;
    const variant = omen.variants.get(last);
    if (variant !== undefined) {
      const sigils = type_args.length > 0 ? `<${type_args.join(", ")}>` : "";
      if (variant.payload.length === 0) {
        const algebraic = [...omen.variants.values()].some((alternative) => alternative.payload.length > 0);
        return `${head}${sigils}::${last}${algebraic ? "()" : ""}`;
      }
      return emit_generic_variant(g, head, last, type_args, args);
    }
  }

  const sigils = type_args.length > 0 ? `<${type_args.join(", ")}>` : "";
  return `${joined}${sigils}(${args})`;
}

export function emit_generic_variant(g: GenContext, head: string, variant: string, type_args: readonly string[], args: string): string {
  const sigils = type_args.length > 0 ? `<${type_args.join(", ")}>` : "";
  return `${head}${sigils}{${head}_${variant}${sigils}{${args}}}`;
}

// Operaciones de wrap explícitas: siempre con cast al tipo destino para que
// la plantilla del runtime no dependa del tipo del literal.
export function emit_wrapping(
  g: GenContext,
  target_name: string,
  operation: string,
  node: CallNode,
): string {
  const target = cpp_type(primitive(target_name), g.type_realms);
  const args = node.args.map((arg, index) => {
    const value = emit_expr(g, arg.expr);
    if ((operation === "wrapping_shl" || operation === "wrapping_shr") && index === 1) {
      return `static_cast<unsigned long long>(${value})`;
    }
    return `static_cast<${target}>(${value})`;
  });
  return `::pengu::${operation}<${target}>(${args.join(", ")})`;
}

// `int::try_from(x)` se traduce a una comprobación en el runtime: el
// resultado es `std::optional<T>` (`from` lo desenvuelve o aborta).
export function emit_conversion(
  g: GenContext,
  target_name: string,
  operation: "try_from" | "from",
  node: CallNode,
): string {
  const target = cpp_type(primitive(target_name), g.type_realms);
  const arg = node.args[0];
  const source = arg === undefined ? UNKNOWN : type_of(g, arg.expr);
  const value = arg === undefined ? "" : emit_expr(g, arg.expr);
  let conversion: string;
  if (is_string(source)) {
    conversion = `::pengu::try_parse<${target}>(${value})`;
  } else if (is_float(source)) {
    conversion = `::pengu::try_from_double<${target}>(static_cast<double>(${value}))`;
  } else {
    conversion = `::pengu::try_from_int<${target}>(static_cast<long long>(${value}))`;
  }
  if (operation === "from") {
    return `::pengu::or_panic(${conversion}, "no se pudo convertir a ${target_name}")`;
  }
  return conversion;
}

// Un método de rune se emite como llamada miembro: vale tanto para los
// runes del módulo actual como para los declarados en otro archivo.
function rune_has_method(g: GenContext, type_name: string, method: string): boolean {
  const own = g.module.env.runes.get(type_name);
  if (own !== undefined) return own.methods.has(method);
  for (const module of g.external_modules.values()) {
    const rune = module.env.runes.get(type_name);
    if (rune !== undefined) return rune.methods.has(method);
  }
  return false;
}

export function emit_member_call(
  g: GenContext,
  object: ExprNode,
  name: string,
  args: string,
  callee?: ExprNode,
): string {
  // `enchanting` sobre un tipo incorporado: el checker anotó la función
  // libre concreta, así que se emite cualificada por su realm.
  const target = callee === undefined ? undefined : g.member_targets.get(callee);
  if (target !== undefined) {
    const raw_object = emit_expr(g, object);
    const rendered_object = type_of(g, object).kind === "ref" ? `${raw_object}.get()` : raw_object;
    const realm = sanitize_namespace(target.realm);
    const separator = args.length > 0 ? ", " : "";
    return `${realm}::${cpp_identifier(target.name)}(${rendered_object}${separator}${args})`;
  }

  const rendered_raw = emit_expr(g, object);
  const rendered = type_of(g, object).kind === "ref" ? `${rendered_raw}.get()` : rendered_raw;
  const object_type = type_of(g, object);
  // Los métodos declarados por el usuario tienen prioridad sobre las
  // tablas de métodos incorporados (por ejemplo `len` en un rune).
  if (object_type.kind === "named") {
    if (rune_has_method(g, object_type.name, name)) {
      return `${rendered}.${cpp_identifier(name)}(${args})`;
    }
    // Omens: los métodos son funciones libres (`nombre(color)`).
    const omen = g.module.env.omens.get(object_type.name);
    if (omen !== undefined && omen_methods_of(omen)?.has(name) === true) {
      return `${cpp_identifier(name)}(${rendered}${args.length > 0 ? `, ${args}` : ""})`;
    }
  }
  // Un `seal` emite métodos reales dentro del struct.
  if (object_type.kind === "named") {
    const alias = g.module.env.aliases.get(object_type.name);
    if (alias?.seal === true && alias.methods.has(name)) {
      return `${rendered}.${cpp_identifier(name)}(${args})`;
    }
  }
  // Un `echo` es un alias: sus métodos también son funciones libres.
  {
    const echo = find_echo_method(g.module.env, object_type, name);
    if (echo !== undefined) {
      return `${cpp_identifier(name)}(${rendered}${args.length > 0 ? `, ${args}` : ""})`;
    }
  }
  if (object_type.kind === "primitive" && (object_type.name === "float" || object_type.name === "double" || object_type.name === "long double")) {
    switch (name) {
      case "sqrt":
        return `std::sqrt(${rendered})`;
      case "abs":
        return `std::abs(${rendered})`;
      case "is_nan":
        return `std::isnan(${rendered})`;
    }
  }
  const cond_object =
    object_type.kind === "named"
      ? object_type
      : object_type.kind === "ref" && object_type.inner.kind === "named"
        ? object_type.inner
        : undefined;
  if (cond_object?.kind === "named" && cond_object.name === "condition_variable" && name === "wait") {
    return `::pengu::condvar_wait(${rendered}, ${args})`;
  }
  switch (name) {
    case "push":
      // `push` en un contenedor secuencial es `push_back`; en stack,
      // queue y priority_queue el nombre real ya es `push`.
      return is_adapter_type(object_type)
        ? `${rendered}.push(${args})`
        : `${rendered}.push_back(${args})`;
    case "pop":
      // `pop()` devuelve el elemento; en stack/queue/priority_queue el
      // `pop()` de C++ devuelve void, así que se lee `top()` antes.
      if (is_adapter_type(object_type)) return `::pengu::adapter_pop(${rendered})`;
      return is_sequence_container(object_type)
        ? `::pengu::pop_back_checked(${rendered})`
        : `${rendered}.pop()`;
    case "pop_front":
      return `::pengu::pop_front_checked(${rendered})`;
    case "push_front":
      return `${rendered}.push_front(${args})`;
    case "insert_at":
      return `::pengu::insert_at(${rendered}, ${args})`;
    case "sum":
      return `::pengu::sum_of(${rendered})`;
    case "shuffle":
      return `::pengu::shuffle_values(${rendered})`;
    case "choose":
      return `::pengu::choose_value(${rendered})`;
    case "product":
      return `::pengu::product_of(${rendered})`;
    case "clear":
      if (is_adapter_type(object_type)) return `::pengu::adapter_clear(${rendered})`;
      return `${rendered}.clear()`;
    case "is_empty":
      return `${rendered}.empty()`;
    case "contains":
      if (is_map_type(object_type) || is_set_type(object_type)) return `${rendered}.contains(${args})`;
      return `::pengu::contains(${rendered}, ${args})`;
    case "is_some":
      return `${rendered}.has_value()`;
    case "is_none":
      return `!${rendered}.has_value()`;
    case "len":
      return `static_cast<std::size_t>(${rendered}.size())`;
    case "has":
      return `::pengu::has(${rendered}, ${args})`;
    case "pop_opt":
      return `::pengu::pop_opt(${rendered})`;
    case "lock":
      if (object_type.kind === "weak") return `::pengu::lock_weak(${rendered})`;
      return `${rendered}.lock(${args})`;
    case "get": {
      if (is_map_type(object_type)) return `::pengu::map_get(${rendered}, ${args})`;
      if (is_sequence_container(object_type)) return `::pengu::get_at(${rendered}, ${args})`;
      return `${rendered}.get(${args})`;
    }
    case "get_unchecked":
      return `::pengu::vec_at(${rendered}, ${args})`;
    case "get_or":
      return `::pengu::map_get_or(${rendered}, ${args})`;
    case "extract":
      return `::pengu::map_extract(${rendered}, ${args})`;
    case "insert":
      if (is_map_type(object_type)) return `::pengu::map_insert(${rendered}, ${args})`;
      if (is_set_type(object_type)) return `::pengu::set_insert(${rendered}, ${args})`;
      if (is_sequence_container(object_type)) {
        return `::pengu::insert_at(${rendered}, ${args})`;
      }
      return `${rendered}.insert(${args})`;
    case "insert_or_assign":
      return `::pengu::map_assign(${rendered}, ${args})`;
    case "remove":
      if (is_map_type(object_type)) return `::pengu::map_extract(${rendered}, ${args})`;
      if (is_set_type(object_type)) return `::pengu::remove_from_set(${rendered}, ${args})`;
      return `::pengu::remove_value(${rendered}, ${args})`;
    case "remove_at":
      return `::pengu::erase_at(${rendered}, ${args})`;
    case "keys":
      return `::pengu::map_keys(${rendered})`;
    case "values":
      return `::pengu::map_values(${rendered})`;
    case "first":
      return `${rendered}.front()`;
    case "last":
      return `${rendered}.back()`;
    case "find":
      if (is_string_type(object_type)) return `::pengu::find_opt(${rendered}, ${args})`;
      return `${rendered}.find(${args})`;
    case "to_uint64":
      return `${rendered}.to_ullong()`;
    case "value":
      return `${rendered}.value()`;
    case "value_or":
      return `${rendered}.value_or(${args})`;
    default:
      return `${rendered}.${cpp_identifier(name)}(${args})`;
  }
}

export function emit_unary(g: GenContext, node: import("../ir/semantic/hir.ts").UnaryNode): string {
  const operand = emit_expr(g, node.operand);
  switch (node.op) {
    case "not":
      return `!(${operand})`;
    case "#":
      return `::pengu::len(${operand})`;
    case "&":
      return `${cpp_type(type_of(g, node), g.type_realms)}(${operand})`;
    case "*": {
      // Un `ref<T>` ya es una referencia en C++: no hay que desreferenciarlo.
      const type = type_of(g, node.operand);
      if (type.kind === "ref") return operand;
      return `*(${operand})`;
    }
    case "-": {
      const type = type_of(g, node.operand);
      const shape = type.kind === "primitive" && is_integer(type) ? integer_shape(type) : undefined;
      if (shape?.signed && shape.bits >= 32) {
        return `::pengu::checked_neg<${cpp_type(type, g.type_realms)}>(${operand})`;
      }
      return `-(${operand})`;
    }
    default:
      return `${node.op}(${operand})`;
  }
}


export function emit_chained_compare(g: GenContext, node: import("../ir/semantic/hir.ts").ChainedCompareNode): string {
  const parts: string[] = ["([&]() -> bool {"];
  const names: string[] = [];
  for (let index = 0; index < node.operands.length; index += 1) {
    const name = fresh_name(g, "cmp");
    names.push(name);
    parts.push(`auto&& ${name} = ${emit_expr(g, node.operands[index]!)};`);
    if (index > 0) {
      const op = node.operators[index - 1]!;
      const left = names[index - 1]!;
      const right = name;
      parts.push(`if (!(${left} ${op} ${right})) return false;`);
    }
  }
  parts.push("return true;");
  parts.push("}())");
  return parts.join(" ");
}

export function emit_binary(g: GenContext, node: BinaryNode): string {
  const left = emit_expr(g, node.left);
  const right = emit_expr(g, node.right);
  switch (node.op) {
    case "and":
      return `(${left} && ${right})`;
    case "or":
      return `(${left} || ${right})`;
    case "in":
      return `::pengu::contains(${right}, ${left})`;
    case "<=>": {
      const left_type = type_of(g, node.left);
      if (is_numeric(left_type) || is_string(left_type)) {
        return `::pengu::compare(${left}, ${right})`;
      }
      return `::pengu::Ordering(${left} <=> ${right})`;
    }
    default: {
      const result_type = type_of(g, node);
      if (
        result_type.kind === "primitive" &&
        is_integer(result_type) &&
        result_type.name !== "bool"
      ) {
        const cpp = cpp_type(result_type, g.type_realms);
        switch (node.op) {
          case "+":
            return `::pengu::checked_add<${cpp}>(${left}, ${right})`;
          case "-":
            return `::pengu::checked_sub<${cpp}>(${left}, ${right})`;
          case "*":
            return `::pengu::checked_mul<${cpp}>(${left}, ${right})`;
          case "/":
            return `::pengu::checked_div<${cpp}>(${left}, ${right})`;
          case "%":
            return `::pengu::checked_mod<${cpp}>(${left}, ${right})`;
          case "<<":
            return `::pengu::checked_shl<${cpp}>(${left}, static_cast<unsigned long long>(${right}))`;
          case ">>":
            return `::pengu::checked_shr<${cpp}>(${left}, static_cast<unsigned long long>(${right}))`;
          default:
            break;
        }
      }
      // Los operadores libres los encuentra C++ por ADL (el argumento
      // es del realm que declara el operador).
      return `(${left} ${node.op} ${right})`;
    }
  }
}

export function emit_cast(g: GenContext, node: CastNode): string {
  const target = cpp_type_node(node.type, g.module.env, g.type_realms);
  const value_type = type_of(g, node.value);
  let value = emit_expr(g, node.value);
  if (value_type.kind === "named" && value_type.name === "variant") {
    return `std::get<${target}>(${value})`;
  }
  const is_seal = value_type.kind === "named" && g.module.env.aliases.get(value_type.name)?.seal === true;
  const is_self_value = g.self_expression === "value" && node.value.kind === "self";
  if (is_seal && !is_self_value) {
    value = `${value}.value`;
  }
  return `static_cast<${target}>(${value})`;
}

export function emit_vector_lit(g: GenContext, node: import("../ir/semantic/hir.ts").VectorLitNode): string {
  const type = type_of(g, node);
  if (type.kind === "array") {
    const prefix = `std::array<${cpp_type(type.element, g.type_realms)}, ${type.size}>`;
    return `${prefix}{${node.items.map((item) => emit_expr(g, item)).join(", ")}}`;
  }
  if (type.kind === "named" && type.args.length === 1) {
    const base = cpp_type(type, g.type_realms);
    return `${base}{${node.items.map((item) => emit_expr(g, item)).join(", ")}}`;
  }
  return `std::vector<auto>{${node.items.map((item) => emit_expr(g, item)).join(", ")}}`;
}

export function emit_map_lit(g: GenContext, node: import("../ir/semantic/hir.ts").MapLitNode): string {
  const type = type_of(g, node);
  const prefix = type.kind === "named" && type.args.length === 2 ? cpp_type(type, g.type_realms) : "std::map<auto, auto>";
  const entries = node.entries
    .map((entry) => `{${emit_expr(g, entry.key)}, ${emit_expr(g, entry.value)}}`)
    .join(", ");
  return `${prefix}{${entries}}`;
}

export function emit_set_lit(g: GenContext, node: import("../ir/semantic/hir.ts").SetLitNode): string {
  const type = type_of(g, node);
  const prefix = type.kind === "named" && type.args.length === 1 ? cpp_type(type, g.type_realms) : "std::set<auto>";
  return `${prefix}{${node.items.map((item) => emit_expr(g, item)).join(", ")}}`;
}


// Emisión de declaraciones de nivel superior.
//
// Los runes se convierten en structs; sus métodos vienen de bloques
// `enchanting`, que pueden estar en cualquier punto del módulo, así
// que primero se recogen y luego se insertan en el struct.

import type {
  ConstDecl,
  DeclNode,
  EchoDecl,
  EnchantingDecl,
  FunctionDecl,
  MethodDecl,
  OmenDecl,
  RuneDecl,
  SealDecl,
} from "../ir/semantic/hir.ts";
import type { ParamNode } from "../ir/semantic/hir.ts";
import type { ExprNode } from "../ir/semantic/hir.ts";
import type { TypeNode } from "../ir/semantic/hir.ts";
import type { Block } from "../ir/semantic/hir.ts";
import type { GenContext } from "./cpp_context.ts";
import { declare_local, line, pop_scope, push_scope } from "./cpp_context.ts";
import { cpp_identifier, cpp_type, cpp_type_node, sanitize_namespace } from "./cpp_types.ts";
import { emit_value_block } from "./cpp_stmt.ts";
import { CODES } from "../diagnostics/codes.ts";
import { error as diagnostic_error } from "../diagnostics/diagnostic.ts";
import { emit_expr } from "./cpp_expr.ts";
import { generic_type, named } from "../semantic/types.ts";
import type { PenguType } from "../semantic/types.ts";
import type { TypeDecl } from "./cpp_type_order.ts";
import { is_type_decl, order_type_decls } from "./cpp_type_order.ts";
import { enchant_target_of, type_pattern_type } from "../semantic/enchant_targets.ts";
import { is_hashable } from "../semantic/key_types.ts";
import { resolve_type_node } from "../semantic/type_env.ts";
import { emit_cpp_try_boundary } from "./cpp_try.ts";


// Los sigilos deben estar activos mientras se emite una declaración
// genérica: `T` se traduce literalmente a `T` (parámetro de plantilla).
function with_sigils(g: GenContext, sigils: readonly string[], body: () => void): void {
  const previous = new Map(g.module.env.sigils);
  for (const sigil of sigils) g.module.env.sigils.set(sigil, generic_type(sigil));
  try {
    body();
  } finally {
    g.module.env.sigils.clear();
    for (const [key, value] of previous) g.module.env.sigils.set(key, value);
  }
}

export function emit_declarations(g: GenContext, decls: readonly DeclNode[]): void {
  emit_type_declarations(g, decls);
  emit_rest_declarations(g, decls);
}

// Solo tipos: se emiten antes de las especializaciones de `std::hash`, que
// a su vez deben estar declaradas antes de cualquier función que use
// contenedores `unordered_*`.
function collect_type_names(node: TypeNode | undefined, out: Set<string>): void {
  if (node === undefined) return;
  switch (node.kind) {
    case "primitive_type":
      return;
    case "named_type":
      out.add(node.name);
      for (const arg of node.args) collect_type_names(arg, out);
      return;
    case "optional_type":
    case "ref_type":
      collect_type_names(node.inner, out);
      return;
    case "tuple_type":
      for (const item of node.items) collect_type_names(item, out);
      return;
    case "array_type":
      collect_type_names(node.element, out);
      return;
    case "function_type":
      for (const param of node.params) collect_type_names(param, out);
      collect_type_names(node.result, out);
      return;
  }
}

// Los métodos de un rune pueden devolver otro rune definido más abajo; C++
// necesita el tipo completo en el punto de definición del método, así que
// estos nombres también cuentan como dependencias de ordenación.
function declaration_type_dependencies(decls: readonly DeclNode[]): ReadonlyMap<string, readonly string[]> {
  const deps = new Map<string, string[]>();
  const add = (owner: string, type: TypeNode | undefined): void => {
    const names = new Set<string>();
    collect_type_names(type, names);
    names.delete(owner);
    if (names.size === 0) return;
    const list = deps.get(owner) ?? [];
    for (const name of names) if (!list.includes(name)) list.push(name);
    deps.set(owner, list);
  };
  for (const decl of decls) {
    if (decl.kind === "enchanting_decl") {
      for (const method of decl.methods) {
        for (const param of method.params) add(decl.target, param.type);
        add(decl.target, method.result);
      }
    } else if (decl.kind === "impl_decl") {
      for (const method of decl.methods) {
        for (const param of method.params) add(decl.target, param.type);
        add(decl.target, method.result);
      }
    }
  }
  return deps;
}

export function emit_type_declarations(g: GenContext, decls: readonly DeclNode[]): void {
  const methods_by_rune = collect_methods(decls);
  const type_decls: TypeDecl[] = [];
  for (const decl of decls) {
    if (is_type_decl(decl)) type_decls.push(decl);
  }
  const types = order_type_decls(type_decls, declaration_type_dependencies(decls));

  // Los opacos son declaraciones incompletas: van antes que cualquier tipo.
  for (const decl of decls) {
    if (decl.kind === "opaque_decl") {
      line(g, `struct ${cpp_identifier(decl.name)};`);
    }
  }

  // Un tipo recursivo puede necesitar otro que se emite después: una rune
  // con un campo `Value` y un `omen Value` con `vector<Member>` no admite un
  // orden topológico. La declaración adelantada deja que `std::vector`
  // nombre el tipo incompleto y el orden de aparición rompa el ciclo.
  for (const decl of types) {
    const forward =
      decl.kind === "rune_decl" ||
      decl.kind === "seal_decl" ||
      (decl.kind === "omen_decl" && decl.variants.some((variant) => variant.payload.length > 0));
    if (!forward) continue;
    emit_template_header(g, decl.sigils);
    line(g, `struct ${cpp_identifier(decl.name)};`);
  }

  // Primero los tipos, en orden de dependencia: C++ necesita el padre
  // completo antes que la hija.
  for (const decl of types) {
    switch (decl.kind) {
      case "rune_decl":
        with_sigils(g, decl.sigils, () => emit_rune(g, decl, methods_by_rune.get(decl.name) ?? []));
        break;
      case "meld_decl":
        emit_meld(g, decl);
        break;
      case "omen_decl":
        with_sigils(g, decl.sigils, () => {
          emit_omen(g, decl);
          emit_free_methods(g, decl.name, methods_by_rune.get(decl.name) ?? []);
        });
        break;
      case "echo_decl":
        with_sigils(g, decl.sigils, () => {
          emit_echo(g, decl);
          emit_free_methods(g, decl.name, methods_by_rune.get(decl.name) ?? []);
        });
        break;
      case "seal_decl":
        with_sigils(g, decl.sigils, () => emit_seal(g, decl, methods_by_rune.get(decl.name) ?? []));
        break;
    }
  }

  // Los constructores estáticos de un `omen` algebraico se definen aquí:
  // sus parámetros pueden ser tipos recursivos que no estaban completos
  // cuando se emitió el `struct` del omen.
  for (const decl of types) {
    if (decl.kind === "omen_decl" && decl.variants.some((variant) => variant.payload.length > 0)) {
      with_sigils(g, decl.sigils, () => emit_omen_constructors(g, decl));
    }
  }

  // Los callbacks son punteros a función, pero su firma puede referirse a
  // runes, omens y alias: se emiten después de los tipos.
  for (const decl of decls) {
    if (decl.kind === "callback_decl") {
      emit_callback(g, decl);
    }
  }

  // `std::hash` sintetizado para runes y sellos: los contenedores
  // `unordered_*` necesitan poder hashear sus claves. Se acumula en
  // `g.std_extra` para emitirlo en el ámbito global.
  emit_hash_specializations(g, types);
}

// Solo las constantes: lo usa el sondeo de tamaños, que necesita poder
// medir `sizeof` de cada valor sin arrastrar los cuerpos de las funciones.
export function emit_const_declarations(g: GenContext, decls: readonly DeclNode[]): void {
  // Las constantes van en orden de dependencia entre ellas.
  for (const decl of order_consts(decls)) emit_const(g, decl);
}

// Constantes, funciones, externos y bloques `enchanting`.
export function emit_rest_declarations(g: GenContext, decls: readonly DeclNode[]): void {
  // Prototipos primero: un `static mut` o una función pueden llamar a otra
  // función declarada más abajo en el archivo.
  emit_function_prototypes(g, decls);

  // Las constantes van antes que las funciones (que pueden usarlas) y
  // en orden de dependencia entre ellas.
  emit_const_declarations(g, decls);

  // Después el resto, en el orden del fuente.
  for (const decl of decls) {
    switch (decl.kind) {
      case "realm_decl":
      case "invoke_decl":
      case "rune_decl":
      case "meld_decl":
      case "omen_decl":
      case "echo_decl":
      case "seal_decl":
      case "opaque_decl":
      case "callback_decl":
      case "link_decl":
        break;
      case "enchanting_decl":
        if (enchant_target_of(decl.target) !== undefined) emit_builtin_enchanting(g, decl);
        break;
      case "impl_decl":
      case "concept_decl":
        break;
      case "const_decl":
        break;
      case "function_decl":
        with_sigils(g, decl.sigils, () => emit_function(g, decl));
        break;
      case "extern_decl":
        emit_extern(g, decl);
        break;
    }
  }
}

// Declaraciones `extern "C"`: prototipos sin cuerpo para enlazar con
// bibliotecas nativas (las genera `pengu bindgen`).
// `string` cruza la frontera C como `const char*`: la conversión vive en el
// punto de llamada (`::pengu::c_str`/`::pengu::from_c_string`), no en una
// sobrecarga, porque una sobrecarga con los mismos parámetros y otro tipo de
// retorno es ilegal en C++.
function c_boundary_type(rendered: string): string {
  return rendered === "std::string" ? "const char*" : rendered;
}

// `ref<ffi::CString>` cruza como el `char*` del buffer interno.
function is_cstring_buffer(node: TypeNode | undefined, g: GenContext): boolean {
  const inner = node?.kind === "ref_type" ? node.inner : undefined;
  if (inner?.kind !== "named_type") return false;
  const bare = inner.name.slice(inner.name.lastIndexOf("::") + 2);
  return bare === "CString" && g.type_realms.get("CString") === "ffi";
}

function emit_extern(g: GenContext, decl: Extract<DeclNode, { kind: "extern_decl" }>): void {
  line(g, `extern "${decl.abi ?? "C"}" {`);
  g.indent += 1;
  for (const declared of decl.declares) {
    const params = declared.params.map((param) => ({
      name: cpp_identifier(param.name),
      type: param.type ? cpp_type_node(param.type, g.module.env, g.type_realms) : "auto",
    }));
    const variadic = declared.params.some((param) => param.variadic);
    const fixed = variadic ? params.slice(0, -1) : params;
    const result = declared.result ? cpp_type_node(declared.result, g.module.env, g.type_realms) : "void";
    const rendered = fixed.map((param, index) => {
      const declared_param = declared.params[index];
      if (is_cstring_buffer(declared_param?.type, g)) return `char* ${param.name}`;
      return `${c_boundary_type(param.type)} ${param.name}`;
    });
    if (variadic) rendered.push("...");
    line(g, `${c_boundary_type(result)} ${cpp_identifier(declared.name)}(${rendered.join(", ")});`);
  }
  g.indent -= 1;
  line(g, "}");
}

function collect_methods(decls: readonly DeclNode[]): Map<string, readonly MethodDecl[]> {
  const result = new Map<string, MethodDecl[]>();
  for (const decl of decls) {
    if (decl.kind !== "enchanting_decl" && decl.kind !== "impl_decl") continue;
    const target = decl as EnchantingDecl | Extract<DeclNode, { kind: "impl_decl" }>;
    const existing = result.get(target.target) ?? [];
    existing.push(...target.methods);
    result.set(target.target, existing);
  }
  return result;
}

function emit_const(g: GenContext, decl: ConstDecl): void {
  const declared = decl.declared_type ? cpp_type_node(decl.declared_type, g.module.env, g.type_realms) : "auto";
  const type = declared === "auto" ? "auto" : declared;
  const name = cpp_identifier(decl.name);
  const value = emit_expr(g, decl.value);
  const info = g.module.consts.get(decl.name);
  const evaluable = info?.evaluable === true && declared !== "auto";

  if (info?.is_define === true) {
    // `define`: constante de compilación exportable (las macros de C).
    line(g, `[[maybe_unused]] inline constexpr ${type} ${name} = ${value};`);
    return;
  }

  if (decl.is_static) {
    // `static mut`: mutable de módulo, no `const`.
    line(g, `static ${type} ${name} = ${value};`);
    return;
  }

  const value_type = info?.type;
  if (is_interior_mutable(declared) || (declared === "auto" && value_type !== undefined && is_interior_mutable_type(value_type))) {
    // `atomic`, `mutex`, …: la vinculación es inmutable pero el objeto no.
    line(g, `inline ${type} ${name} = ${value};`);
    return;
  }

  if (evaluable) {
    line(g, `[[maybe_unused]] constexpr ${type} ${name} = ${value};`);
    return;
  }

  line(g, `const ${type} ${name} = ${value};`);
}

export function is_interior_mutable_type(type: { readonly kind: string; readonly name?: string }): boolean {
  return type.kind === "named" && type.name !== undefined && INTERIOR_MUTABLE_NAMES.has(type.name);
}

const INTERIOR_MUTABLE_NAMES = new Set([
  "atomic",
  "mutex",
  "shared_mutex",
  "condition_variable",
  "Mutex",
  "RwLock",
]);

function is_interior_mutable(type: string): boolean {
  return (
    type.startsWith("std::atomic") ||
    type.startsWith("::pengu::Mutex") ||
    type.startsWith("::pengu::RwLock") ||
    type === "std::mutex" ||
    type === "std::shared_mutex" ||
    type === "std::condition_variable"
  );
}

// Ordena las constantes por dependencia: C++ exige declarar antes de usar
// (las funciones pueden ir después, pero `constexpr` no).
function order_consts(decls: readonly DeclNode[]): readonly ConstDecl[] {
  const consts = decls.filter((decl): decl is ConstDecl => decl.kind === "const_decl");
  const by_name = new Map(consts.map((decl) => [decl.name, decl]));
  const ordered: ConstDecl[] = [];
  const state = new Map<string, "visiting" | "done">();

  function visit(decl: ConstDecl): void {
    const current = state.get(decl.name);
    if (current === "done" || current === "visiting") return;
    state.set(decl.name, "visiting");
    for (const name of referenced_names(decl.value)) {
      const dependency = by_name.get(name);
      if (dependency !== undefined) visit(dependency);
    }
    state.set(decl.name, "done");
    ordered.push(decl);
  }

  for (const decl of consts) visit(decl);
  return ordered;
}

function referenced_names(node: unknown): readonly string[] {
  const found: string[] = [];
  const walk = (value: unknown): void => {
    if (value === null || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) walk(item);
      return;
    }
    const record = value as Record<string, unknown>;
    if (record.kind === "ident" && typeof record.name === "string") found.push(record.name);
    for (const key of Object.keys(record)) {
      if (key === "span") continue;
      walk(record[key]);
    }
  };
  walk(node);
  return found;
}

// En una función genérica, un parámetro con tipo de función no se puede
// deducir contra `std::function<...>`: el parámetro se vuelve una plantilla
// más y acepta tanto funciones como lambdas.
// Sigilos que menciona un nodo de tipo (`<T>(x: T)` → {T}).
function sigils_in_node(node: TypeNode): ReadonlySet<string> {
  const found = new Set<string>();
  const visit = (child: TypeNode): void => {
    switch (child.kind) {
      case "named_type":
        if (child.args.length === 0) {
          if (/^[A-Z][A-Z0-9]?$/.test(child.name)) found.add(child.name);
          return;
        }
        for (const arg of child.args) visit(arg);
        return;
      case "tuple_type":
        for (const item of child.items) visit(item);
        return;
      case "array_type":
        visit(child.element);
        return;
      case "optional_type":
      case "ref_type":
        visit(child.inner);
        return;
      case "function_type":
        for (const param of child.params) visit(param);
        if (child.result !== undefined) visit(child.result);
        return;
      case "primitive_type":
        return;
    }
  };
  visit(node);
  return found;
}

function union_of(sets: readonly ReadonlySet<string>[]): ReadonlySet<string> {
  const all = new Set<string>();
  for (const set of sets) for (const name of set) all.add(name);
  return all;
}

function generic_param_overrides(
  g: GenContext,
  decl: FunctionDecl,
): { readonly template_params: readonly string[]; readonly rendered: readonly string[] } {
  const template_params: string[] = [];
  const slots = new Map(default_slots(g, decl.params).map((slot) => [slot.param, slot]));
  // Un sigilo ya deducible desde un parámetro anterior no hace falta
  // deducirlo otra vez: se marca como no deducido para permitir conversiones
  // (por ejemplo `or_else(optional<size_t>, 0)`). El tipo de resultado no
  // participa en la deducción, así que no cuenta aquí.
  const seen = new Set<string>();
  const rendered = decl.params.map((param, index) => {
    if (param.type?.kind === "function_type" && param.default_value === undefined) {
      const name = `F${index}`;
      template_params.push(name);
      return `const ${name}& ${cpp_identifier(param.name)}`;
    }
    const own = param.type ? sigils_in_node(param.type) : new Set<string>();
    const deducible = own.size > 0 && [...own].every((sigil) => seen.has(sigil));
    for (const sigil of own) seen.add(sigil);
    return emit_param(g, param, deducible, slots.get(param));
  });
  return { template_params, rendered };
}

interface RenderedSignature {
  readonly template_params: readonly string[];
  readonly result: string;
  readonly name: string;
  readonly params: string;
}

function task_type(base: string): string {
  return base === "void" ? "::pengu::Task<void>" : `::pengu::Task<${base}>`;
}

function emit_body(
  g: GenContext,
  block: FunctionDecl["body"],
  result_type: PenguType | undefined,
  base_result: string,
  is_async: boolean,
  prologue: () => void,
): void {
  if (!is_async) {
    emit_cpp_try_boundary(g, block, result_type, base_result, () => {
      prologue();
      emit_value_block(g, block, base_result);
    });
    return;
  }
  line(g, `return ::pengu::make_task([&]() -> ${base_result} {`);
  g.indent += 1;
  emit_cpp_try_boundary(g, block, result_type, base_result, () => {
    prologue();
    emit_value_block(g, block, base_result);
  });
  g.indent -= 1;
  line(g, "});");
}

// Firma completa de una función libre. Los prototipos omiten los valores por
// defecto: C++ no permite repetirlos en la definición.
function render_function_signature(
  g: GenContext,
  decl: FunctionDecl,
  with_defaults: boolean,
): RenderedSignature {
  const generic = decl.sigils.length > 0;
  const overrides = generic ? generic_param_overrides(g, decl) : undefined;
  const slots = new Map(default_slots(g, decl.params).map((slot) => [slot.param, slot]));
  const template_params = generic ? [...decl.sigils, ...(overrides?.template_params ?? [])] : [];
  const base_result = decl.result ? cpp_type_node(decl.result, g.module.env, g.type_realms) : "void";
  const result = decl.is_async ? task_type(base_result) : base_result;
  const params = (overrides?.rendered ?? decl.params.map((param) => emit_param(g, param, false, slots.get(param)))).join(", ");
  const name = decl.operator === undefined ? cpp_identifier(decl.name) : operator_name(decl.operator);
  return { template_params, result, name, params };
}

// Declara todas las funciones libres antes de las constantes y los `static
// mut`: un inicializador o una función pueden llamar a otra declarada más
// abajo, y C++ exige la declaración previa.
export function emit_function_prototypes(g: GenContext, decls: readonly DeclNode[]): void {
  for (const decl of decls) {
    if (decl.kind !== "function_decl") continue;
    // Un parámetro sin tipo se emite como `auto`, que no vale en un prototipo.
    // Los parámetros con valor por defecto y tipo inferido ya tienen tipo.
    if (decl.params.some((param) => param.type === undefined && !g.param_types.has(param))) continue;
    // En una plantilla, C++ solo permite los valores por defecto en la
    // primera declaración: van en el prototipo y no en la definición.
    const sig = render_function_signature(g, decl, false);
    if (sig.template_params.length > 0) {
      const names = sig.template_params.map((sigil) => "typename " + sigil).join(", ");
      line(g, "template <" + names + ">");
    }
    line(g, sig.result + " " + sig.name + "(" + sig.params + ");");
  }
}

function emit_function(g: GenContext, decl: FunctionDecl): void {
  const sig = render_function_signature(g, decl, false);
  // La firma ya renderiza `Task<T>`; el cuerpo trabaja con `T` para poder
  // devolver sus valores desde la lambda de la tarea.
  const base_result = decl.result ? cpp_type_node(decl.result, g.module.env, g.type_realms) : "void";
  if (sig.template_params.length > 0) {
    const names = sig.template_params.map((sigil) => "typename " + sigil).join(", ");
    line(g, "template <" + names + ">");
  }
  line(g, sig.result + " " + sig.name + "(" + sig.params + ") {");
  g.indent += 1;
  push_scope(g);
  for (const param of decl.params) declare_local(g, param.name);
  const result_type = decl.result === undefined
    ? undefined
    : resolve_type_node(decl.result, g.module.env, g.sink);
  emit_body(g, decl.body, result_type, base_result, decl.is_async, () => {
    emit_default_prologue(g, default_slots(g, decl.params));
  });
  pop_scope(g);
  g.indent -= 1;
  line(g, "}");
}

// Los omens y los `echo` no tienen métodos en C++ (son `enum class` y
// alias): sus bloques `enchanting` se emiten como funciones libres y
// las llamadas `valor.m(...)` se reescriben a `m(valor, ...)`.
// `enchanting` sobre un tipo incorporado: se emite como funciones libres
// dentro del realm que las declara, con el receptor como primer parámetro.
function emit_builtin_enchanting(g: GenContext, decl: EnchantingDecl): void {
  if (decl.methods.length === 0) return;
  const self_type = type_pattern_type(decl.target_type);
  // `enchanting array<T>` omite el tamaño: el receptor real es
  // `std::array<T, N>` y el tamaño entra como parámetro de plantilla.
  const is_array = decl.target === "array";
  const pointer =
    decl.target === "unique"
      ? "std::unique_ptr"
      : decl.target === "shared"
        ? "std::shared_ptr"
        : decl.target === "weak"
          ? "std::weak_ptr"
          : undefined;
  const self =
    pointer !== undefined
      ? `${pointer}<${decl.sigils[0] ?? "T"}>`
      : is_array
        ? `std::array<${decl.sigils[0] ?? "T"}, N>`
        : cpp_type(self_type, g.type_realms);
  const previous = g.self_expression;
  with_sigils(g, decl.sigils, () => {
    for (const method of decl.methods) {
      const slots = new Map(default_slots(g, method.params).map((slot) => [slot.param, slot]));
      const overrides = decl.sigils.length > 0
        ? {
            template_params: [] as string[],
            rendered: method.params.map((param) => {
              const own = param.type ? sigils_in_node(param.type) : new Set<string>();
              return emit_param(g, param, own.size > 0, slots.get(param));
            }),
          }
        : undefined;
      const extra = overrides?.template_params ?? [];
      if (is_array) {
        line(g, `template <typename ${decl.sigils[0] ?? "T"}, std::size_t N${extra.map((name) => `, typename ${name}`).join("")}>`);
      } else if (decl.sigils.length > 0) {
        const names = [...decl.sigils, ...extra];
        line(g, `template <${names.map((sigil) => `typename ${sigil}`).join(", ")}>`);
      }
      const result_type = method.result === undefined
        ? undefined
        : resolve_type_node(method.result, g.module.env, g.sink);
      // `shared<T>.get()` devuelve una referencia compartida; para T con
      // mutabilidad interior (atomic, Mutex, RwLock) C++ exige T& aunque el
      // contrato PenguScript sea `ref<T>`. El checker ya decide qué métodos
      // mutables se permiten sobre esa referencia.
      const base_result = method.result
        ? cpp_type_node(method.result, g.module.env, g.type_realms)
        : "void";
      const result = method.is_async ? task_type(base_result) : base_result;
      const params = (overrides?.rendered ?? method.params.map((param) => emit_param(g, param, false, slots.get(param)))).join(", ");
      const separator = params.length > 0 ? ", " : "";
      // En unique/shared la escritura va por `(*self)`: el puntero en sí
      // no cambia, así que el receptor puede ser const aunque el método
      // sea `mut` (si no, pasar un shared_ptr const no compila).
      const through_pointer = pointer !== undefined && pointer !== "std::weak_ptr";
      const receiver =
        method.mutable && !through_pointer ? `${self}& self` : `const ${self}& self`;
      const name = method.operator ? operator_name(method.operator) : cpp_identifier(method.name);
      line(g, `${result} ${name}(${receiver}${separator}${params}) {`);
      g.indent += 1;
      push_scope(g);
      declare_local(g, "self");
      for (const param of method.params) declare_local(g, param.name);
      g.self_expression =
        pointer === undefined || pointer === "std::weak_ptr" ? "self" : "(*self)";
      emit_body(g, method.body, result_type, base_result, method.is_async, () => {
        emit_default_prologue(g, [...slots.values()]);
      });
      g.self_expression = previous;
      pop_scope(g);
      g.indent -= 1;
      line(g, "}");
    }
  });
}

function emit_free_methods(
  g: GenContext,
  target: string,
  methods: readonly MethodDecl[],
): void {
  if (methods.length === 0) return;
  const omen = g.module.env.omens.get(target);
  const alias = g.module.env.aliases.get(target);
  if (omen === undefined && alias === undefined) return;
  const self_type =
    omen !== undefined ? named(target, omen.sigils.map((sigil) => generic_type(sigil))) : alias!.target;
  const self = cpp_type(self_type, g.type_realms);
  const sigils = omen?.sigils ?? [];
  const previous = g.self_expression;
  for (const method of methods) {
    const slots = new Map(default_slots(g, method.params).map((slot) => [slot.param, slot]));
    const base_result = method.result ? cpp_type_node(method.result, g.module.env, g.type_realms) : "void";
    const result = method.is_async ? task_type(base_result) : base_result;
    const result_type = method.result === undefined
      ? undefined
      : resolve_type_node(method.result, g.module.env, g.sink);
    const params = method.params.map((param) => emit_param(g, param, false, slots.get(param))).join(", ");
    const separator = params.length > 0 ? ", " : "";
    const name = method.operator ? operator_name(method.operator) : cpp_identifier(method.name);
    emit_template_header(g, sigils);
    line(g, `${result} ${name}(const ${self}& self${separator}${params}) {`);
    g.indent += 1;
    push_scope(g);
    declare_local(g, "self");
    for (const param of method.params) declare_local(g, param.name);
    g.self_expression = "self";
    emit_body(g, method.body, result_type, base_result, method.is_async, () => {
      emit_default_prologue(g, [...slots.values()]);
    });
    g.self_expression = previous;
    pop_scope(g);
    g.indent -= 1;
    line(g, "}");
  }
}

export interface DefaultSlot {
  readonly param: ParamNode;
  readonly name: string;
  readonly base: string;
}

// Tipo C++ del parámetro. Si no lleva anotación, el checker guardó el tipo
// inferido desde el valor por defecto en `param_types` del HIR.
function default_slot_base(g: GenContext, param: ParamNode): string {
  if (param.type !== undefined) return cpp_type_node(param.type, g.module.env, g.type_realms);
  const inferred = g.param_types.get(param);
  return inferred === undefined ? "::pengu::Value" : cpp_type(inferred, g.type_realms);
}

// Los parámetros con valor por defecto se reciben como `std::optional<T>`.
// El nombre del slot debe ser determinista: el prototipo y la definición
// tienen que declarar exactamente la misma firma.
export function default_slots(g: GenContext, params: readonly ParamNode[]): readonly DefaultSlot[] {
  const used = new Set(params.map((param) => cpp_identifier(param.name)));
  const slots: DefaultSlot[] = [];
  let index = 0;
  for (const param of params) {
    if (param.default_value === undefined) continue;
    let name = `pengu_opt_${index}`;
    while (used.has(name)) name += "_";
    used.add(name);
    slots.push({ param, name, base: default_slot_base(g, param) });
    index += 1;
  }
  return slots;
}

export function emit_default_prologue(g: GenContext, slots: readonly DefaultSlot[]): void {
  for (const slot of slots) {
    const decode = slot.base.startsWith("std::unique_ptr")
      ? `std::move(*${slot.name})`
      : `*${slot.name}`;
    line(
      g,
      `${slot.base} ${cpp_identifier(slot.param.name)} = ${slot.name} ? ${decode} : ${emit_expr(g, slot.param.default_value as ExprNode)};`,
    );
  }
}

// En una lista de inicialización no se pueden declarar locales. Para los
// `parent(...)` que usan parámetros con valor por defecto, el identificador se
// sustituye por una expresión que descodifica el slot en el punto de uso.
function with_default_aliases<T>(g: GenContext, slots: readonly DefaultSlot[], body: () => T): T {
  const previous = g.default_param_aliases;
  const aliases = new Map(previous);
  g.default_param_aliases = aliases;
  try {
    for (const slot of slots) {
      const decoded = `${slot.name} ? *${slot.name} : ${emit_expr(g, slot.param.default_value as ExprNode)}`;
      aliases.set(slot.param.name, `(${decoded})`);
    }
    return body();
  } finally {
    g.default_param_aliases = previous;
  }
}

export function emit_param(
  g: GenContext,
  param: ParamNode,
  wrap = false,
  slot?: { readonly name: string; readonly base: string },
  slot_default = false,
): string {
  const name = cpp_identifier(param.name);
  // Un parámetro `ref<T>` usa el wrapper `::pengu::Ref<T>`; la mutabilidad
  // del préstamo decide si el parámetro interno es `const T` o `T`.
  if (param.type?.kind === "ref_type") {
    // El `mut` del parámetro (`mut x: ref<T>`) también hace mutable el
    // préstamo; no depende solo de que el tipo escriba `mut ref<T>`.
    const mutable = param.mutable || param.type.mutable;
    const ref_node = mutable === param.type.mutable ? param.type : { ...param.type, mutable };
    const rendered = cpp_type_node(ref_node, g.module.env, g.type_realms);
    return wrap
      ? `std::type_identity_t<${rendered}> ${name}`
      : `${rendered} ${name}`;
  }
  if (param.default_value !== undefined && slot !== undefined) {
    const base = wrap && slot.base !== "auto" ? `std::type_identity_t<${slot.base}>` : slot.base;
    const fallback = slot_default ? " = std::nullopt" : "";
    return `std::optional<${base}> ${slot.name}${fallback}`;
  }
  const raw = param.type ? cpp_type_node(param.type, g.module.env, g.type_realms) : "auto";
  const base = wrap && raw !== "auto" ? `std::type_identity_t<${raw}>` : raw;
  if (param.variadic) {
    const element = base === "auto" ? "::pengu::Value" : base;
    return param.mutable
      ? `std::vector<${element}>& ${name}`
      : `const std::vector<${element}>& ${name}`;
  }
  if (base === "auto") return `auto ${name}`;
  // Un `ref<T>` ya se renderiza como referencia: solo hay que quitarle el
  // `const` cuando el parámetro es `mut` (el préstamo mutable del
  // llamador) y no volver a añadir otro `&`.
  if (base.endsWith("&")) {
    const body = param.mutable ? base.replace(/^const /, "") : base;
    const bare = body.slice(0, -1);
    const rendered = `${bare}&`;
    return wrap ? `std::type_identity_t<${bare}>& ${name}` : `${rendered} ${name}`;
  }
  if (param.mutable) return `${base}& ${name}`;
  const is_primitive = param.type?.kind === "primitive_type";
  // Los punteros se reciben por valor: `unique` porque pasarlo lo mueve
  // y `raw` porque es una dirección copiable.
  const is_pointer =
    base.startsWith("std::unique_ptr") || base.endsWith("*");
  const rendered = is_primitive || is_pointer ? base : `const ${base}&`;
  return `${rendered} ${name}`;
}

// Un tipo de un callback cruza con ABI C: `string` es `const char*` y otro
// callback se nombra por su alias.
function callback_boundary(type: TypeNode | undefined, g: GenContext): string {
  if (type === undefined) return "void";
  if (type.kind === "named_type" && g.module.env.callbacks.has(type.name)) {
    return cpp_identifier(type.name);
  }
  return c_boundary_type(cpp_type_node(type, g.module.env, g.type_realms));
}

// `callback Nombre = (params) -> ret`: puntero a función con ABI C.
function emit_callback(g: GenContext, decl: Extract<DeclNode, { kind: "callback_decl" }>): void {
  const params = decl.params.map((param) => {
    return callback_boundary(param.type, g);
  });
  const result = callback_boundary(decl.result, g);
  const list = params.length === 0 ? "void" : params.join(", ");
  line(g, `using ${cpp_identifier(decl.name)} = ${result} (*)(${list});`);
}

// `meld Nombre` + campos: una `union` de C (solo miembros triviales).
function emit_meld(g: GenContext, decl: Extract<DeclNode, { kind: "meld_decl" }>): void {
  if (decl.sigils.length > 0) {
    line(g, `template <${decl.sigils.map((sigil) => `typename ${sigil}`).join(", ")}>`);
  }
  line(g, `union ${cpp_identifier(decl.name)} {`);
  g.indent += 1;
  for (const field of decl.fields) {
    if (field.bits !== undefined) {
      continue;
    }
    const type = cpp_type_node(field.type, g.module.env, g.type_realms);
    line(g, `${type} ${cpp_identifier(field.name)};`);
  }
  g.indent -= 1;
  line(g, "};");
}

function emit_rune(
  g: GenContext,
  decl: RuneDecl,
  methods: readonly MethodDecl[],
): void {
  if (decl.sigils.length > 0) {
    line(g, `template <${decl.sigils.map((sigil) => `typename ${sigil}`).join(", ")}>`);
  }
  const name = cpp_identifier(decl.name);
  const parent = decl.parent ? ` : public ${cpp_identifier(decl.parent)}` : "";
  line(g, `struct ${name}${parent} {`);
  g.indent += 1;
  for (const field of decl.fields) {
    const type = cpp_type_node(field.type, g.module.env, g.type_realms);
    if (field.bits !== undefined) {
      line(g, `${type} ${cpp_identifier(field.name)} : ${field.bits};`);
      continue;
    }
    const default_value = field.default_value ? ` = ${emit_expr(g, field.default_value)}` : "";
    line(g, `${type} ${cpp_identifier(field.name)}${default_value};`);
  }


  if (decl.constructor) {
    const ctor = decl.constructor;
    const slots = default_slots(g, ctor.params);
    const slots_by_param = new Map(slots.map((slot) => [slot.param, slot]));
    const defaulted = new Set(slots.map((slot) => slot.param.name));
    const ctor_variadic = ctor.params.some((param) => param.variadic);
    const params = ctor.params
      .map((param) => emit_param(g, param, false, slots_by_param.get(param), !ctor_variadic))
      .join(", ");
    const field_names = new Set(decl.fields.map((field) => field.name));
    const initializers = ctor.params
      .filter((param) => field_names.has(param.name) && !defaulted.has(param.name))
      .map((param) => `${cpp_identifier(param.name)}(${cpp_identifier(param.name)})`);
    // Un campo alimentado por un parámetro con default se asigna en el
    // cuerpo, después de descodificar el slot una sola vez.
    const assignments = ctor.params
      .filter((param) => field_names.has(param.name) && defaulted.has(param.name))
      .map((param) => `this->${cpp_identifier(param.name)} = ${cpp_identifier(param.name)};`);

    // `parent(...)` como primera sentencia del constructor inicializa
    // la base; el resto del cuerpo sigue siendo normal.
    const body = with_default_aliases(g, slots, () => parent_call_body(g, decl, initializers));
    const init = initializers.length > 0 ? ` : ${initializers.join(", ")}` : "";
    line(g, `${name}(${params})${init} {`);
    g.indent += 1;
    push_scope(g);
    for (const param of ctor.params) declare_local(g, param.name);
    emit_default_prologue(g, slots);
    for (const assignment of assignments) line(g, assignment);
    emit_value_block(g, body, "void");
    pop_scope(g);
    g.indent -= 1;
    line(g, "}");
  }

  if (decl.destructor) {
    line(g, `~${name}() {`);
    g.indent += 1;
    emit_value_block(g, decl.destructor, "void");
    g.indent -= 1;
    line(g, "}");
  }

  for (const method of methods) {
    emit_method(g, method);
  }

  // Las comparaciones se derivan de `<=>`: C++ solo reescribe `<` cuando
  // el operador espacial devuelve un orden estándar, y `Ordering` es
  // nuestro tipo. Emitimos las cuatro explícitamente.
  if (methods.some((method) => method.operator === "<=>")) {
    line(g, `bool operator<(const ${name}& otro) const { return (*this <=> otro).is_lt(); }`);
    line(g, `bool operator>(const ${name}& otro) const { return (*this <=> otro).is_gt(); }`);
    line(g, `bool operator<=(const ${name}& otro) const { auto orden = *this <=> otro; return orden.is_lt() || orden.is_eq(); }`);
    line(g, `bool operator>=(const ${name}& otro) const { auto orden = *this <=> otro; return orden.is_gt() || orden.is_eq(); }`);
  }

  g.indent -= 1;
  line(g, "};");
}

// Hash sintetizado campo a campo, en orden de declaración. Los sellos
// hashean su valor subyacente y las runes genéricas usan una
// especialización parcial.
function emit_hash_specializations(g: GenContext, decls: readonly TypeDecl[]): void {
  const realm = sanitize_namespace(g.module.realm);
  // Las especializaciones de `std::hash` viven en el ámbito global, no
  // dentro del namespace del realm: se acumulan para emitirlas después.
  const saved_lines = g.lines;
  const saved_indent = g.indent;
  const buffer: string[] = [];
  g.lines = buffer;
  g.indent = 0;
  let emitted = false;
  for (const decl of decls) {
    if (decl.kind === "rune_decl") {
      if (decl.fields.length === 0) continue;
      // Un campo función/opaco/`unique` no tiene `std::hash`. El checker ya
      // impide usar esa rune como clave; no emitimos una especialización que
      // rompería cualquier compilación que solo declare el tipo.
      if (
        decl.fields.some((field) =>
          !is_hashable(g.module.env, resolve_type_node(field.type, g.module.env, g.sink))
        )
      ) continue;
      if (!emitted) line(g, "namespace std {");
      emitted = true;
      const name = cpp_identifier(decl.name);
      if (decl.sigils.length > 0) {
        line(g, `template <${decl.sigils.map((sigil) => `typename ${sigil}`).join(", ")}>`);
        line(g, `struct hash<::${realm}::${name}<${decl.sigils.join(", ")}>> {`);
      } else {
        line(g, "template <>");
        line(g, `struct hash<::${realm}::${name}> {`);
      }
      g.indent += 1;
      line(g, `std::size_t operator()(const ::${realm}::${name}${generic_args(decl.sigils)}& value) const noexcept {`);
      g.indent += 1;
      line(g, "std::size_t seed = 0;");
      for (const field of decl.fields) {
        line(g, `::pengu::hash_combine(seed, value.${cpp_identifier(field.name)});`);
      }
      line(g, "return seed;");
      g.indent -= 1;
      line(g, "}");
      g.indent -= 1;
      line(g, "};");
      continue;
    }
    // Una unión no tiene un miembro activo conocido: se hashean sus
    // bytes (sus campos son triviales, requisito de `meld`).
    if (decl.kind === "meld_decl") {
      if (decl.fields.length === 0) continue;
      if (!emitted) line(g, "namespace std {");
      emitted = true;
      const name = cpp_identifier(decl.name);
      if (decl.sigils.length > 0) {
        line(g, `template <${decl.sigils.map((sigil) => `typename ${sigil}`).join(", ")}>`);
        line(g, `struct hash<::${realm}::${name}<${decl.sigils.join(", ")}>> {`);
      } else {
        line(g, "template <>");
        line(g, `struct hash<::${realm}::${name}> {`);
      }
      g.indent += 1;
      line(g, `std::size_t operator()(const ::${realm}::${name}${generic_args(decl.sigils)}& value) const noexcept {`);
      g.indent += 1;
      line(g, "const auto* bytes = reinterpret_cast<const char*>(&value);");
      line(g, "return std::hash<std::string_view>{}(std::string_view(bytes, sizeof(value)));");
      g.indent -= 1;
      line(g, "}");
      g.indent -= 1;
      line(g, "};");
      continue;
    }
    if (decl.kind === "seal_decl") {
      const target_type = resolve_type_node(decl.target, g.module.env, g.sink);
      if (!is_hashable(g.module.env, target_type)) continue;
      if (!emitted) line(g, "namespace std {");
      emitted = true;
      const name = cpp_identifier(decl.name);
      if (decl.sigils.length > 0) {
        line(g, `template <${decl.sigils.map((sigil) => `typename ${sigil}`).join(", ")}>`);
        line(g, `struct hash<::${realm}::${name}<${decl.sigils.join(", ")}>> {`);
      } else {
        line(g, "template <>");
        line(g, `struct hash<::${realm}::${name}> {`);
      }
      const target = cpp_type_node(decl.target, g.module.env, g.type_realms);
      g.indent += 1;
      line(g, `std::size_t operator()(const ::${realm}::${name}${generic_args(decl.sigils)}& value) const noexcept {`);
      g.indent += 1;
      line(g, `return std::hash<${target}>{}(value.value);`);
      g.indent -= 1;
      line(g, "}");
      g.indent -= 1;
      line(g, "};");
    }
  }
  if (emitted) line(g, "}  // namespace std");
  g.lines = saved_lines;
  g.indent = saved_indent;
  if (emitted) g.std_extra.push(...buffer);
}

function generic_args(sigils: readonly string[]): string {
  return sigils.length === 0 ? "" : `<${sigils.join(", ")}>`;
}

// `parent(...)` no es una llamada normal: se convierte en el
// inicializador de la clase base y desaparece del cuerpo.
function parent_call_body(g: GenContext, decl: RuneDecl, initializers: string[]): Block {
  const body = decl.constructor?.body;
  if (body === undefined) return { kind: "block", statements: [], span: decl.span };
  const first = body.statements[0];
  if (first === undefined || first.kind !== "expr_stmt" || first.expr.kind !== "parent_call") {
    return body;
  }
  const args = first.expr.args.map((arg) => emit_expr(g, arg.expr)).join(", ");
  const base = decl.parent ?? "";
  initializers.unshift(`${cpp_identifier(base)}(${args})`);
  return { kind: "block", statements: body.statements.slice(1), span: body.span };
}

function contains_self(node: unknown): boolean {
  if (node === null || typeof node !== "object") return false;
  if (Array.isArray(node)) return node.some((item) => contains_self(item));
  const record = node as Record<string, unknown>;
  if (record["kind"] === "self") return true;
  for (const [key, value] of Object.entries(record)) {
    if (key === "span") continue;
    if (contains_self(value)) return true;
  }
  return false;
}

function emit_method(g: GenContext, method: MethodDecl): void {
  const slots = new Map(default_slots(g, method.params).map((slot) => [slot.param, slot]));
  const base_result = method.result ? cpp_type_node(method.result, g.module.env, g.type_realms) : "void";
  const result = method.is_async ? task_type(base_result) : base_result;
  const result_type = method.result === undefined
    ? undefined
    : resolve_type_node(method.result, g.module.env, g.sink);
  const params = method.params.map((param) => emit_param(g, param, false, slots.get(param))).join(", ");
  const name = method.operator ? operator_name(method.operator) : cpp_identifier(method.name);
  // Un método que no usa `@` es una función asociada: `Tipo::nombre(...)`.
  const associated = method.params.length === 0 && !contains_self(method.body);
  const constness = method.mutable || associated ? "" : " const";
  const storage = associated ? "static " : "";
  // Sin despacho virtual: cada llamada se resuelve con el tipo estático.
  line(g, `${storage}${result} ${name}(${params})${constness} {`);
  g.indent += 1;
  push_scope(g);
  for (const param of method.params) declare_local(g, param.name);
  emit_body(g, method.body, result_type, base_result, method.is_async, () => {
    emit_default_prologue(g, [...slots.values()]);
  });
  pop_scope(g);
  g.indent -= 1;
  line(g, "}");
}

function operator_name(operator: string): string {
  if (operator === "[]") return "operator[]";
  if (operator === "()") return "operator()";
  return `operator${operator}`;
}

function emit_template_header(g: GenContext, sigils: readonly string[]): void {
  if (sigils.length > 0) {
    line(g, `template <${sigils.map((sigil) => `typename ${sigil}`).join(", ")}>`);
  }
}

function emit_omen_constructors(g: GenContext, decl: OmenDecl): void {
  const name = cpp_identifier(decl.name);
  const sigil_args = decl.sigils.length > 0 ? `<${decl.sigils.join(", ")}>` : "";
  for (const variant of decl.variants) {
    const args = variant.payload.map((_, position) => `v${position}`).join(", ");
    const params = variant.payload
      .map((payload, position) => `${cpp_type_node(payload, g.module.env, g.type_realms)} v${position}`)
      .join(", ");
    emit_template_header(g, decl.sigils);
    line(g, `${name}${sigil_args} ${name}${sigil_args}::${variant.name}(${params}) {`);
    g.indent += 1;
    line(g, `return ${name}${sigil_args}{${name}_${variant.name}${sigil_args}{${args}}};`);
    g.indent -= 1;
    line(g, "}");
  }
}

function emit_omen(g: GenContext, decl: OmenDecl): void {
  const name = cpp_identifier(decl.name);
  const variants = decl.variants;
  const algebraic = variants.some((variant) => variant.payload.length > 0);
  const underlying = decl.underlying
    ? cpp_type_node(decl.underlying, g.module.env, g.type_realms)
    : decl.is_flags
      ? "std::uint64_t"
      : "int";

  if (algebraic) {
    const sigil_args = decl.sigils.length > 0 ? `<${decl.sigils.join(", ")}>` : "";
    // Los alternativos pueden referirse al propio `omen` (recursión): hay que
    // declararlo antes para que `std::vector<Name>` pueda nombrarlo.
    emit_template_header(g, decl.sigils);
    line(g, `struct ${name};`);
    for (const variant of variants) {
      emit_template_header(g, decl.sigils);
      line(g, `struct ${name}_${variant.name} {`);
      g.indent += 1;
      variant.payload.forEach((payload, position) => {
        line(g, `${cpp_type_node(payload, g.module.env, g.type_realms)} v${position};`);
      });
      g.indent -= 1;
      line(g, "};");
    }
    const alternatives = variants.map((variant) => `${name}_${variant.name}${sigil_args}`).join(", ");
    emit_template_header(g, decl.sigils);
    line(g, `struct ${name} {`);
    g.indent += 1;
    line(g, `std::variant<${alternatives}> value;`);
    for (const variant of variants) {
      const params = variant.payload
        .map((payload, position) => `${cpp_type_node(payload, g.module.env, g.type_realms)} v${position}`)
        .join(", ");
      // La definición se emite tras todas las declaraciones de tipo: un
      // constructor puede recibir un tipo recursivo que aún está incompleto.
      line(g, `static ${name}${sigil_args} ${variant.name}(${params});`);
    }
    g.indent -= 1;
    line(g, "};");
    return;
  }

  emit_template_header(g, decl.sigils);
  line(g, `enum class ${name} : ${underlying} {`);
  g.indent += 1;
  variants.forEach((variant, index) => {
    const explicit_value = variant.value ? ` = ${emit_expr(g, variant.value)}` : "";
    const implicit_value =
      decl.is_flags && !variant.value ? ` = 1ULL << ${index}` : "";
    line(g, `${variant.name}${explicit_value || implicit_value}${index === variants.length - 1 ? "" : ","}`);
  });
  g.indent -= 1;
  line(g, "};");

  if (decl.is_flags) {
    line(g, `inline constexpr ${name} operator|(${name} a, ${name} b) {`);
    line(g, `  return static_cast<${name}>(static_cast<${underlying}>(a) | static_cast<${underlying}>(b));`);
    line(g, "}");
    line(g, `inline constexpr ${name} operator&(${name} a, ${name} b) {`);
    line(g, `  return static_cast<${name}>(static_cast<${underlying}>(a) & static_cast<${underlying}>(b));`);
    line(g, "}");
    line(g, `inline constexpr ${name} operator^(${name} a, ${name} b) {`);
    line(g, `  return static_cast<${name}>(static_cast<${underlying}>(a) ^ static_cast<${underlying}>(b));`);
    line(g, "}");
    line(g, `inline constexpr ${name} operator~(${name} a) {`);
    line(g, `  return static_cast<${name}>(~static_cast<${underlying}>(a));`);
    line(g, "}");
    line(g, `inline ${name}& operator|=( ${name}& a, ${name} b) { a = a | b; return a; }`);
    line(g, `inline ${name}& operator&=( ${name}& a, ${name} b) { a = a & b; return a; }`);
  }
}

function emit_echo(g: GenContext, decl: EchoDecl): void {
  emit_template_header(g, decl.sigils);
  line(g, `using ${cpp_identifier(decl.name)} = ${cpp_type_node(decl.target, g.module.env, g.type_realms)};`);
}

function emit_seal(g: GenContext, decl: SealDecl, methods: readonly MethodDecl[]): void {
  emit_template_header(g, decl.sigils);
  const name = cpp_identifier(decl.name);
  const target = cpp_type_node(decl.target, g.module.env, g.type_realms);
  line(g, `struct ${name} {`);
  g.indent += 1;
  line(g, `${target} value;`);
  line(g, `explicit ${name}(${target} v) : value(v) {}`);
  g.self_expression = "value";
  for (const method of methods) emit_method(g, method);
  g.self_expression = undefined;
  g.indent -= 1;
  line(g, "};");
}

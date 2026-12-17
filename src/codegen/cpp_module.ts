// Ensamblado de varios módulos PenguScript en un único archivo C++20.
//
// Cada módulo se emite dentro de su `namespace <realm>`; los tipos de
// otros módulos se cualifican con su realm. El `main` del ejecutable
// llama a `main` del módulo de entrada.

import type { DiagnosticSink } from "../diagnostics/sink.ts";
import type { ExprNode, ParamNode } from "../ir/semantic/hir.ts";
import type { Program } from "../ir/semantic/hir.ts";
import type { ModuleInfo } from "../semantic/module_info.ts";
import type { PenguType } from "../semantic/types.ts";
import type { MethodTarget } from "../semantic/type_env.ts";
import type { ExternalImports } from "../semantic/external.ts";
import type { DescriptorInfo } from "../semantic/descriptor.ts";
import type { VerifiedModule } from "../ir/semantic/index.ts";
import { function_decl_of, require_hir } from "../ir/semantic/hir.ts";
import { cpp_type, sanitize_namespace } from "./cpp_types.ts";
import type { TypeRealms } from "./cpp_types.ts";
import { make_gen_context, line } from "./cpp_context.ts";
import { emit_const_declarations, emit_rest_declarations, emit_type_declarations } from "./cpp_decl.ts";

export interface ProgramUnit {
  readonly program: Program;
  readonly module: ModuleInfo;
  readonly types: ReadonlyMap<ExprNode, PenguType>;
  // Nodo del miembro → `realm::nombre` para métodos enhechizados.
  readonly member_targets: ReadonlyMap<ExprNode, MethodTarget>;
  // Tipos inferidos de parámetros con valor por defecto, ya sobre el HIR.
  readonly param_types: ReadonlyMap<ParamNode, PenguType>;
  // Resultado de `mirror<Rune>` ya sobre el HIR.
  readonly descriptor_info: ReadonlyMap<ExprNode, DescriptorInfo>;
  // Alias de `invoke` del módulo → realm importado.
  readonly external_realms: ReadonlyMap<string, string>;
  // Símbolo importado de forma selectiva → realm de origen y nombre real.
  readonly selective_symbols: ReadonlyMap<string, { readonly realm: string; readonly name: string }>;
  // Alias de `invoke` → módulo importado.
  readonly external_modules: ReadonlyMap<string, ModuleInfo>;
  // Símbolos importados con su tipo, tal como los vio el checker. El emisor
  // lo usa para resolver `realm::simbolo` sin repetir búsquedas.
  readonly external?: ExternalImports;
  // Verificador completo del que procede el HIR de emisión. `program`,
  // `types` y `member_targets` son la copia congelada de `verified.hir`.
  readonly verified?: VerifiedModule;
}

export interface GeneratedModule {
  readonly code: string;
  readonly has_main: boolean;
  readonly c_header?: string;
}

// El emisor no puede aceptar una unidad sin HIR congelado ni una copia que
// no coincida con la verificada. Es una comprobación de integración interna,
// no un diagnóstico de usuario.
export function assert_codegen_units(units: readonly ProgramUnit[]): void {
  for (const unit of units) {
    const hir = require_hir(unit.verified?.hir);
    if (
      unit.program !== hir.program ||
      unit.types !== hir.types ||
      unit.member_targets !== hir.member_targets ||
      unit.param_types !== hir.param_types ||
      unit.descriptor_info !== hir.descriptor_info
    ) {
      throw new Error("Codegen interno: la unidad no usa el HIR congelado de su VerifiedModule");
    }
  }
}

// Reúne los tipos de usuario de todos los módulos para cualificarlos.
//
// Un nombre sin cualificar solo puede mapearse a un realm si es único. Cuando
// dos módulos declaran el mismo nombre (`Error`, `ErrorKind`, `Format`), el
// mapa global no puede elegir uno: cada unidad recibe después sus propios
// tipos locales y los tipos importados se resuelven con la clave
// `alias::Tipo`, que sí conserva el módulo de origen.
export function collect_type_realms(units: readonly ProgramUnit[]): TypeRealms {
  const realms = new Map<string, string>();
  const ambiguous = new Set<string>();
  const declare = (name: string, realm: string): void => {
    const existing = realms.get(name);
    if (existing === undefined) {
      realms.set(name, realm);
    } else if (existing !== realm) {
      ambiguous.add(name);
    }
  };
  for (const unit of units) {
    const realm = sanitize_namespace(unit.module.realm);
    for (const name of unit.module.env.runes.keys()) declare(name, realm);
    for (const name of unit.module.env.omens.keys()) declare(name, realm);
    for (const name of unit.module.env.aliases.keys()) declare(name, realm);
    for (const name of unit.module.env.callbacks.keys()) declare(name, realm);
    for (const [alias, imported] of unit.external_modules) {
      const imported_realm = sanitize_namespace(imported.realm);
      for (const name of imported.env.runes.keys()) realms.set(`${alias}::${name}`, imported_realm);
      for (const name of imported.env.omens.keys()) realms.set(`${alias}::${name}`, imported_realm);
      for (const name of imported.env.aliases.keys()) realms.set(`${alias}::${name}`, imported_realm);
      for (const name of imported.env.callbacks.keys()) realms.set(`${alias}::${name}`, imported_realm);
    }
  }
  for (const name of ambiguous) realms.delete(name);
  return realms;
}

// Copia del mapa global donde los tipos declarados por la unidad ganan
// siempre. Sin esto, un `ErrorKind` local se emitiría como `bruma::ErrorKind`
// solo porque otro módulo con el mismo nombre se cargó antes.
export function local_type_realms(unit: ProgramUnit, realms: TypeRealms): TypeRealms {
  const local = new Map(realms);
  // Los tipos importados también necesitan un realm para las anotaciones que
  // el checker ya resolvió a un nombre base. Si dos imports repiten nombre,
  // gana el último; las firmas cualificadas se resuelven aparte por nodo.
  for (const imported of unit.external_modules.values()) {
    const imported_realm = sanitize_namespace(imported.realm);
    for (const name of imported.env.runes.keys()) local.set(name, imported_realm);
    for (const name of imported.env.omens.keys()) local.set(name, imported_realm);
    for (const name of imported.env.aliases.keys()) local.set(name, imported_realm);
    for (const name of imported.env.callbacks.keys()) local.set(name, imported_realm);
  }
  const realm = sanitize_namespace(unit.module.realm);
  for (const name of unit.module.env.runes.keys()) local.set(name, realm);
  for (const name of unit.module.env.omens.keys()) local.set(name, realm);
  for (const name of unit.module.env.aliases.keys()) local.set(name, realm);
  for (const name of unit.module.env.callbacks.keys()) local.set(name, realm);
  return local;
}

export interface GenerateOptions {
  /** Emite solo las declaraciones de tipo (sin cuerpos ni constantes). */
  readonly declarations_only?: boolean;
  // `false` genera solo declaraciones (medición de tamaños).
  readonly emit_main?: boolean;
  // Genera envoltorios `extern "C"` y cabecera para funciones públicas
  // exportables de la unidad de entrada (bibliotecas).
  readonly c_exports?: boolean;
}

export function generate_program(
  units: readonly ProgramUnit[],
  entry: ModuleInfo,
  sink: DiagnosticSink,
  options: GenerateOptions = {},
): GeneratedModule {
  assert_codegen_units(units);
  const type_realms = collect_type_realms(units);
  const header: string[] = ['#include "pengu_rt.hpp"', "#include <cmath>", ""];
  const body: string[] = [];

  for (const unit of units) {
    const unit_realms = local_type_realms(unit, type_realms);
    const g = make_gen_context(
      unit.module,
      unit.types,
      sink,
      unit_realms,
      unit.external_realms,
      unit.selective_symbols,
      unit.member_targets,
      unit.external_modules,
      unit.param_types,
      unit.descriptor_info,
    );
    const realm = sanitize_namespace(unit.module.realm);
    body.push(`namespace ${realm} {`);
    g.lines = body;
    g.indent = 1;
    emit_type_declarations(g, unit.program.decls);
    g.indent = 0;
    body.push(`}  // namespace ${realm}`);
    body.push("");
    // `std::hash` sintetizado: en el ámbito global y antes de las
    // funciones que usan contenedores `unordered_*`.
    for (const extra of g.std_extra) body.push(extra);
    if (g.std_extra.length > 0) body.push("");
    if (options.declarations_only !== true) {
      body.push(`namespace ${realm} {`);
      g.lines = body;
      g.indent = 1;
      emit_rest_declarations(g, unit.program.decls);
      g.indent = 0;
      body.push(`}  // namespace ${realm}`);
      body.push("");
    } else {
      // En el sondeo de tamaños solo hacen falta las constantes: los cuerpos
      // de las funciones no cambian `sizeof` y sí cambian el hash de la caché.
      body.push(`namespace ${realm} {`);
      g.lines = body;
      g.indent = 1;
      emit_const_declarations(g, unit.program.decls);
      g.indent = 0;
      body.push(`}  // namespace ${realm}`);
      body.push("");
    }
  }

  const main = entry.functions.get("main");
  if (main !== undefined && options.emit_main !== false) {
    const realm = sanitize_namespace(entry.realm);
    body.push("int main(int argc, char** argv) {");
    body.push("  ::pengu::set_args(argc, argv);");
    body.push("  try {");
    const is_async_main = main.result.kind === "named" && main.result.name === "future";
    const inner = is_async_main ? main.result.args[0] : undefined;
    const result = inner !== undefined ? cpp_type(inner, type_realms) : cpp_type(main.result, type_realms);
    const call = is_async_main ? `${realm}::main().get()` : `${realm}::main()`;
    if (result === "void") {
      body.push(`    ${call};`);
      body.push("    return 0;");
    } else if (result === "int") {
      body.push(`    return ${call};`);
    } else {
      body.push(`    ${call};`);
      body.push("    return 0;");
    }
    body.push("  } catch (const std::exception& error) {");
    body.push("    std::cout.flush();");
    body.push("    std::fflush(stderr);");
    body.push('    std::fprintf(stderr, "panic: %s\\n", error.what());');
    body.push("    return 1;");
    body.push("  }");
    body.push("}");
    body.push("");
  }

  let c_header: string | undefined;
  if (options.c_exports === true) {
    const realm = sanitize_namespace(entry.realm);
    const c_lines: string[] = [
      "#ifndef PENGU_LIBRARY_H",
      "#define PENGU_LIBRARY_H",
      "#include <stdbool.h>",
      "#include <stdint.h>",
      "#include <stddef.h>",
      "",
      "#ifdef __cplusplus",
      'extern "C" {',
      "#endif",
      "",
    ];
    const wrappers: string[] = [];
    const c_name = (name: string): string => `pengu_${name}`;
    const entry_unit = units.find((unit) => unit.module === entry);
    for (const fn of entry.functions.values()) {
      const decl = entry_unit === undefined ? undefined : function_decl_of(entry_unit.program, fn.name);
      if (
        decl === undefined ||
        decl.is_private === true ||
        decl.is_async ||
        decl.operator !== undefined ||
        decl.sigils.length > 0 ||
        fn.variadic ||
        fn.is_extern ||
        fn.name === "main"
      ) {
        continue;
      }
      const c_type = (type: PenguType): string | undefined => {
        if (type.kind === "void") return "void";
        if (type.kind !== "primitive") return undefined;
        switch (type.name) {
          case "bool": return "bool";
          case "char": return "char";
          case "signed char": return "signed char";
          case "unsigned char": return "unsigned char";
          case "short": return "short";
          case "unsigned short": return "unsigned short";
          case "int": return "int";
          case "unsigned int": return "unsigned int";
          case "long": return "long";
          case "unsigned long": return "unsigned long";
          case "long long": return "long long";
          case "unsigned long long": return "unsigned long long";
          case "float": return "float";
          case "double": return "double";
          case "int8_t": return "int8_t";
          case "int16_t": return "int16_t";
          case "int32_t": return "int32_t";
          case "int64_t": return "int64_t";
          case "uint8_t": return "uint8_t";
          case "uint16_t": return "uint16_t";
          case "uint32_t": return "uint32_t";
          case "uint64_t": return "uint64_t";
          case "size_t": return "size_t";
          case "ptrdiff_t": return "ptrdiff_t";
          case "intptr_t": return "intptr_t";
          case "uintptr_t": return "uintptr_t";
          default: return undefined;
        }
      };
      const params: { name: string; c: string; cpp: string }[] = [];
      let exportable = true;
      for (const param of fn.params) {
        const mapped = c_type(param.type);
        if (mapped === undefined || mapped === "void") {
          exportable = false;
          break;
        }
        params.push({ name: param.name, c: mapped, cpp: cpp_type(param.type, type_realms) });
      }
      const result_c = c_type(fn.result);
      if (!exportable || result_c === undefined) continue;
      const c_params = params.length === 0 ? "void" : params.map((param) => `${param.c} ${param.name}`).join(", ");
      c_lines.push(`${result_c} ${c_name(fn.name)}(${c_params});`);
      const args = params.map((param) => param.name).join(", ");
      const call = `${realm}::${decl.name}(${args})`;
      const body_lines = result_c === "void"
        ? [`  try {`, `    ${call};`, `  } catch (const std::exception& error) {`, `    ::pengu::abort_callback_panic(error.what());`, `  } catch (...) {`, `    ::pengu::abort_callback_panic("excepción desconocida en función C");`, `  }`]
        : [`  try {`, `    return ${call};`, `  } catch (const std::exception& error) {`, `    ::pengu::abort_callback_panic(error.what());`, `  } catch (...) {`, `    ::pengu::abort_callback_panic("excepción desconocida en función C");`, `  }`];
      wrappers.push(
        `extern "C" ${result_c} ${c_name(fn.name)}(${c_params}) {`,
        ...body_lines,
        "}",
        "",
      );
    }
    c_lines.push("#ifdef __cplusplus", "}", "#endif", "", "#endif", "");
    c_header = c_lines.join("\n");
    body.push("// --- ABI C generada (Fase G) ---", ...wrappers);
  }
  return { code: [...header, ...body].join("\n"), has_main: main !== undefined, c_header };
}

export function main_result_type(module: ModuleInfo): PenguType | undefined {
  return module.functions.get("main")?.result;
}

export function cpp_main_return(module: ModuleInfo): string {
  const result = main_result_type(module);
  return result ? cpp_type(result) : "void";
}

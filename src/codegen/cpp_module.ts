// Ensamblado de varios módulos PenguScript en un único archivo C++20.
//
// Cada módulo se emite dentro de su `namespace <realm>`; los tipos de
// otros módulos se cualifican con su realm. El `main` del ejecutable
// llama a `main` del módulo de entrada.

import type { DiagnosticSink } from "../diagnostics/sink.ts";
import type { ExprNode } from "../frontend/ast_expr.ts";
import type { Program } from "../frontend/ast.ts";
import type { ModuleInfo } from "../semantic/module_info.ts";
import type { PenguType } from "../semantic/types.ts";
import type { MethodTarget } from "../semantic/type_env.ts";
import type { ExternalImports } from "../semantic/external.ts";
import type { IrModule } from "../ir/ir.ts";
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
  // Alias de `invoke` del módulo → realm importado.
  readonly external_realms: ReadonlyMap<string, string>;
  // Símbolo importado de forma selectiva → realm de origen y nombre real.
  readonly selective_symbols: ReadonlyMap<string, { readonly realm: string; readonly name: string }>;
  // Alias de `invoke` → módulo importado.
  readonly external_modules: ReadonlyMap<string, ModuleInfo>;
  // Símbolos importados con su tipo, tal como los vio el checker. El emisor
  // lo usa para resolver `realm::simbolo` sin repetir búsquedas.
  readonly external?: ExternalImports;
  // IR tipada del módulo con resúmenes interprocedurales ya aplicados.
  readonly ir?: IrModule;
}

export interface GeneratedModule {
  readonly code: string;
  readonly has_main: boolean;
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
}

export function generate_program(
  units: readonly ProgramUnit[],
  entry: ModuleInfo,
  sink: DiagnosticSink,
  options: GenerateOptions = {},
): GeneratedModule {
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

  return { code: [...header, ...body].join("\n"), has_main: main !== undefined };
}

export function main_result_type(module: ModuleInfo): PenguType | undefined {
  return module.functions.get("main")?.result;
}

export function cpp_main_return(module: ModuleInfo): string {
  const result = main_result_type(module);
  return result ? cpp_type(result) : "void";
}

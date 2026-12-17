// Análisis compartido por `check`, `build`, `run` y el LSP: carga el grafo
// de módulos y ejecuta el checker sobre cada unidad.

import type { DiagnosticSink } from "../diagnostics/sink.ts";
import { make_sink } from "../diagnostics/sink.ts";
import type { Diagnostic } from "../diagnostics/diagnostic.ts";
import { load_graph } from "../project/module_graph.ts";
import { merge_host_types } from "../semantic/host_types.ts";
import type { ParseCache } from "../project/module_graph.ts";
import type { ProjectLayout } from "../project/layout.ts";
import type { Target } from "./target.ts";
import { same_method_signature } from "../semantic/module_info.ts";
import type { EnchantedType } from "../semantic/type_env.ts";
import { check_loaded_module, prepare_module_defaults } from "../semantic/checker.ts";
import type { ProgramUnit } from "../codegen/cpp_module.ts";
import type { ModuleInfo } from "../semantic/module_info.ts";
import type { LoadedModule } from "../project/module_graph.ts";
import type { ExprNode } from "../frontend/ast_expr.ts";
import type { PenguType } from "../semantic/types.ts";
import type { MethodTarget } from "../semantic/type_env.ts";
import type { ModuleGraph } from "../project/module_graph.ts";
import type { LocalSymbol } from "../semantic/symbols.ts";
import type { ExternalImports } from "../semantic/external.ts";
import type { VerifiedModule } from "../ir/semantic/index.ts";

// Lo que el LSP necesita de un archivo: su programa, su módulo, los tipos
// anotados, sus locales y sus diagnósticos, sin volver a analizar nada.
export interface LoadedAnalysis {
  readonly loaded: LoadedModule;
  readonly unit: ProgramUnit;
  readonly types: Map<ExprNode, PenguType>;
  readonly member_targets: Map<ExprNode, MethodTarget>;
  readonly locals: LocalSymbol[];
  readonly diagnostics: readonly Diagnostic[];
  readonly imports: ReadonlyMap<string, { readonly module: ModuleInfo; readonly realm: string }>;
  readonly selective: ReadonlyMap<string, { readonly module: ModuleInfo; readonly name: string }>;
  readonly enchants: ReadonlyMap<string, EnchantedType>;
}

export interface ProjectAnalysis {
  readonly graph: ModuleGraph;
  readonly modules: readonly LoadedAnalysis[];
  readonly entry: LoadedAnalysis | undefined;
}

export interface Analysis {
  readonly graph: ModuleGraph;
  readonly units: readonly ProgramUnit[];
  readonly entry_module: ModuleInfo | undefined;
}

export interface AnalyzeOptions {
  // Sustituye la lectura de disco (buffers sin guardar del editor).
  readonly read_file?: (path: string) => string | undefined;
  // Reutiliza el AST de los archivos cuyo contenido no cambió.
  readonly parse_cache?: ParseCache;
  // Raíz del proyecto cuando no debe deducirse del archivo (LSP con workspace).
  readonly root?: string;
  readonly layout?: ProjectLayout;
  readonly target?: Target;
  readonly require_installed?: boolean;
}

export function analyze_project(source_path: string, options: AnalyzeOptions = {}): ProjectAnalysis {
  const graph = load_graph(source_path, {
    read_file: options.read_file,
    parse_cache: options.parse_cache,
    root: options.root,
    layout: options.layout,
    target: options.target,
    require_installed: options.require_installed,
  });

  interface PendingModule {
    readonly loaded: LoadedModule;
    readonly module: ModuleInfo;
    readonly types: Map<ExprNode, PenguType>;
    readonly member_targets: Map<ExprNode, MethodTarget>;
    readonly locals: LocalSymbol[];
    readonly external_modules: Map<string, ModuleInfo>;
    readonly external_realms: Map<string, string>;
    readonly selective: Map<string, { module: ModuleInfo; name: string }>;
    readonly selective_symbols: Map<string, { realm: string; name: string }>;
    readonly external: ExternalImports;
    readonly enchants: Map<string, EnchantedType>;
    readonly sink: DiagnosticSink;
  }

  const pending: PendingModule[] = [];
  for (const loaded of graph.order) {
    const types = new Map<ExprNode, PenguType>();
    const member_targets = new Map<ExprNode, MethodTarget>();
    const locals: LocalSymbol[] = [];
    const external_modules = new Map<string, ModuleInfo>();
    const external_realms = new Map<string, string>();
    for (const [alias, imported] of loaded.imports) {
      external_modules.set(alias, imported.info);
      external_realms.set(alias, imported.info.realm);
    }
    const enchants = new Map<string, EnchantedType>();
    for (const imported of loaded.imports.values()) {
      for (const [key, entry] of imported.info.env.enchants) {
        const existing = enchants.get(key);
        if (existing === undefined) {
          enchants.set(key, { ...entry, methods: new Map(entry.methods) });
          continue;
        }
        for (const [name, methods] of entry.methods) {
          const list = existing.methods.get(name);
          if (list === undefined) existing.methods.set(name, [...methods]);
          else for (const method of methods) if (!list.some((other) => other.realm === method.realm && same_method_signature(other.info, method.info))) list.push(method);
        }
      }
    }

    const selective = new Map<string, { module: ModuleInfo; name: string }>();
    for (const [name, symbol] of loaded.selective) {
      selective.set(name, { module: symbol.module.info, name: symbol.name });
    }

    const sink = make_sink({ max: 200 });
    for (const diagnostic of graph.by_file.get(loaded.file) ?? []) sink.add(diagnostic);
    const module = loaded.info;
    const external: ExternalImports = { modules: external_modules, selective, enchants };
    merge_host_types(module.env, external_modules.values());

    const selective_symbols = new Map<string, { realm: string; name: string }>();
    for (const [name, symbol] of loaded.selective) {
      selective_symbols.set(name, { realm: symbol.module.info.realm, name: symbol.name });
    }
    pending.push({
      loaded,
      module,
      types,
      member_targets,
      locals,
      external_modules,
      external_realms,
      selective,
      selective_symbols,
      external,
      enchants,
      sink,
    });
  }

  // Prepass global de valores por defecto: las firmas con parámetros sin
  // anotación deben estar resueltas antes de comprobar cualquier cuerpo,
  // incluso entre archivos del mismo realm.
  for (let pass = 0; pass < 8; pass += 1) {
    let changed = false;
    for (const item of pending) {
      if (prepare_module_defaults(item.module, item.loaded.program, { external: item.external })) {
        changed = true;
      }
    }
    if (!changed) break;
  }

  const modules: LoadedAnalysis[] = [];
  for (const item of pending) {
    item.module.defaults_prepared = true;
    let verified: VerifiedModule | undefined;
    check_loaded_module(item.module, item.loaded.program, item.sink, {
      types: item.types,
      member_targets: item.member_targets,
      locals: item.locals,
      external: item.external,
      semantic_ir: (module) => {
        verified = module;
      },
    });
    const hir = verified?.hir;
    modules.push({
      loaded: item.loaded,
      unit: {
        // La única copia que llega al emisor es el HIR congelado del
        // VerifiedModule. Si el módulo tiene errores y no llegó a verificarse,
        // el codegen falla cerrado al no encontrar HIR.
        program: hir?.program ?? item.loaded.program,
        module: item.module,
        types: hir?.types ?? item.types,
        member_targets: hir?.member_targets ?? item.member_targets,
        param_types: hir?.param_types ?? new Map(),
        descriptor_info: hir?.descriptor_info ?? new Map(),
        external_realms: item.external_realms,
        selective_symbols: item.selective_symbols,
        external_modules: item.external_modules,
        external: item.external,
        verified,
      },
      types: item.types,
      member_targets: item.member_targets,
      locals: item.locals,
      diagnostics: item.sink.diagnostics,
      imports: item.external_modules.size === 0
        ? new Map()
        : new Map([...item.loaded.imports].map(([alias, imported]) => [alias, { module: imported.info, realm: imported.info.realm }])),
      selective: item.selective,
      enchants: item.enchants,
    });
  }

  const entry = modules.find((item) => item.loaded === graph.entry)
    ?? modules[modules.length - 1];
  return { graph, modules, entry };
}

export function analyze_graph(source_path: string, sink: DiagnosticSink, options: AnalyzeOptions = {}): Analysis {
  const project = analyze_project(source_path, options);
  for (const diagnostic of project.graph.diagnostics) sink.add(diagnostic);
  for (const module of project.modules) {
    for (const diagnostic of module.diagnostics) sink.add(diagnostic);
  }
  const units = project.modules.map((item) => item.unit);
  const entry_module = project.entry?.loaded.info ?? units[units.length - 1]?.module;
  return { graph: project.graph, units, entry_module };
}

// Carga del grafo de módulos a partir de `invoke`.
//
// Parsea cada archivo alcanzable, detecta ciclos y deja los módulos
// en orden de dependencias. Los diagnósticos se acumulan para que el
// driver los muestre una sola vez.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { Diagnostic } from "../diagnostics/diagnostic.ts";
import { error as make_error } from "../diagnostics/diagnostic.ts";
import { CODES } from "../diagnostics/codes.ts";
import { make_sink } from "../diagnostics/sink.ts";
import { parse_text } from "../frontend/parser.ts";
import type { Program } from "../frontend/ast.ts";
import type { DeclNode } from "../frontend/ast_decl.ts";
import type { Span } from "../util/span.ts";
import { collect_module, same_method_signature } from "../semantic/module_info.ts";
import type { ModuleInfo } from "../semantic/module_info.ts";
import { symbol_type_of } from "../semantic/external.ts";
import { find_project_root, read_source, resolve_module_file, resolve_module_spec } from "./paths.ts";
import type { ResolveFailure } from "./paths.ts";
import type { PackageRecord, ProjectLayout } from "./layout.ts";
import { load_layout, package_of } from "./layout.ts";
import { parse_manifest } from "./manifest.ts";
import type { Target } from "../driver/target.ts";
import { DEFAULT_TARGET } from "../driver/target.ts";

export interface SelectiveImport {
  readonly module: LoadedModule;
  readonly name: string;
}

export interface LoadedModule {
  readonly file: string;
  readonly program: Program;
  readonly info: ModuleInfo;
  readonly imports: Map<string, LoadedModule>;
  readonly selective: Map<string, SelectiveImport>;
  readonly package: PackageRecord | undefined;
}

export interface ModuleGraph {
  readonly entry: LoadedModule | undefined;
  readonly order: readonly LoadedModule[];
  readonly diagnostics: readonly Diagnostic[];
  // Diagnósticos por archivo: el LSP los publica documento a documento.
  readonly by_file: ReadonlyMap<string, readonly Diagnostic[]>;
  // Layout de paquetes cuando el proyecto tiene pengu.toml.
  readonly layout: ProjectLayout | undefined;
}

// Caché de parseo por contenido: si el texto no cambió, el AST se reutiliza.
// Vive en el proceso (el LSP la conserva entre pulsaciones).
export interface ParsedFile {
  readonly hash: string;
  readonly program: Program;
  readonly diagnostics: readonly Diagnostic[];
}

export interface ParseCache {
  readonly entries: Map<string, ParsedFile>;
}

export function make_parse_cache(): ParseCache {
  return { entries: new Map() };
}

// FNV-1a de 32 bits: barato y suficiente para detectar texto distinto.
function content_hash(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

export interface LoadOptions {
  // El LSP lee primero los buffers abiertos, después el disco.
  readonly read_file?: (path: string) => string | undefined;
  // Raíz del proyecto: el LSP usa la del workspace, no la del archivo abierto.
  readonly root?: string;
  // Reutiliza el AST de los archivos cuyo contenido no cambió.
  readonly parse_cache?: ParseCache;
  readonly layout?: ProjectLayout;
  readonly target?: Target;
  readonly require_installed?: boolean;
}

interface LoadState {
  readonly loaded: Map<string, LoadedModule>;
  readonly visiting: Set<string>;
  readonly order: LoadedModule[];
  readonly diagnostics: Diagnostic[];
  readonly by_file: Map<string, Diagnostic[]>;
  readonly root: string;
  readonly read_file: ((path: string) => string | undefined) | undefined;
  readonly parse_cache: ParseCache | undefined;
  readonly layout: ProjectLayout | undefined;
  readonly target: Target;
}

// Un diagnóstico se guarda en la lista global y en la de su archivo.
function report(state: LoadState, diagnostic: Diagnostic): void {
  state.diagnostics.push(diagnostic);
  const list = state.by_file.get(diagnostic.span.file);
  if (list === undefined) state.by_file.set(diagnostic.span.file, [diagnostic]);
  else list.push(diagnostic);
}

// Un realm puede reabrirse en varios archivos, pero un mismo nombre de
// tipo no puede declararse dos veces: en C++ sería una redefinición.
function check_realm_collisions(state: LoadState): void {
  const by_realm = new Map<string, Map<string, { file: string; span: Span }>>();
  for (const module of state.order) {
    const realm = module.info.realm;
    let names = by_realm.get(realm);
    if (names === undefined) {
      names = new Map();
      by_realm.set(realm, names);
    }
    for (const decl of module.program.decls) {
      if (!is_type_declaration(decl)) continue;
      const previous = names.get(decl.name);
      if (previous !== undefined && previous.file !== module.file) {
        report(
          state,
          make_error(
            CODES.realm_duplicate,
            `«${decl.name}» ya está declarado en el realm «${realm}» por «${previous.file}»`,
            decl.span,
            `un realm puede reabrirse, pero cada tipo se declara una sola vez`,
          ),
        );
        continue;
      }
      names.set(decl.name, { file: module.file, span: decl.span });
    }
  }
}

// Reabrir un realm en varios archivos comparte sus símbolos: todos los
// archivos del mismo realm ven los tipos y funciones de los demás.
function merge_realm_envs(state: LoadState): void {
  const groups = new Map<string, LoadedModule[]>();
  for (const module of state.order) {
    const list = groups.get(module.info.realm);
    if (list === undefined) groups.set(module.info.realm, [module]);
    else list.push(module);
  }

  for (const modules of groups.values()) {
    if (modules.length < 2) continue;
    for (const target of modules) {
      for (const source of modules) {
        if (source === target) continue;
        for (const [name, rune] of source.info.env.runes) {
          if (!target.info.env.runes.has(name)) target.info.env.runes.set(name, rune);
        }
        for (const [name, omen] of source.info.env.omens) {
          if (!target.info.env.omens.has(name)) target.info.env.omens.set(name, omen);
        }
        for (const [name, alias] of source.info.env.aliases) {
          if (!target.info.env.aliases.has(name)) target.info.env.aliases.set(name, alias);
        }
        for (const [name, glyph] of source.info.env.concepts) {
          if (!target.info.env.concepts.has(name)) target.info.env.concepts.set(name, glyph);
        }
        for (const [name, fn] of source.info.functions) {
          if (!target.info.functions.has(name)) target.info.functions.set(name, fn);
        }
        for (const [name, constant] of source.info.consts) {
          if (!target.info.consts.has(name)) target.info.consts.set(name, constant);
        }
        // Los enhechizamientos de tipos incorporados se comparten igual:
        // `std/string.pengu` puede repartirse en varios archivos del realm.
        for (const [key, entry] of source.info.env.enchants) {
          const existing = target.info.env.enchants.get(key);
          if (existing === undefined) {
            target.info.env.enchants.set(key, entry);
            continue;
          }
          for (const [name, methods] of entry.methods) {
            const list = existing.methods.get(name);
            if (list === undefined) {
              existing.methods.set(name, [...methods]);
              continue;
            }
            for (const method of methods) {
              if (!list.some((other) => same_method_signature(other.info, method.info))) list.push(method);
            }
          }
        }
      }
    }
  }
}

function is_type_declaration(decl: DeclNode): decl is DeclNode & { readonly name: string; readonly span: Span } {
  switch (decl.kind) {
    case "rune_decl":
    case "omen_decl":
    case "echo_decl":
    case "seal_decl":
      return true;
    default:
      return false;
  }
}

function resolution_error(failure: ResolveFailure, span: Span): Diagnostic {
  if (failure.kind === "not_installed") {
    return make_error(
      CODES.package_not_installed,
      "la dependencia «" + failure.alias + "» no está instalada",
      span,
      "ejecuta pengu install",
    );
  }
  if (failure.kind === "layer") {
    const mismatch = failure.layer !== failure.target;
    return make_error(
      CODES.package_layer,
      mismatch
        ? "la capa «" + failure.layer + "» de «" + failure.alias + "» no se puede usar con «--target " + failure.target + "»"
        : "el paquete «" + failure.alias + "» no tiene capa " + failure.layer.toUpperCase() + " para el target elegido",
      span,
      mismatch
        ? "usa «--target " + failure.layer + "» o invoca el paquete sin capa"
        : "usa un paquete con la capa adecuada o cambia --target",
    );
  }
  if (failure.kind === "package_manifest") {
    return make_error(
      CODES.dependency_manifest,
      "el paquete local «" + failure.name + "» no se puede importar",
      span,
      ...(failure.details.length === 0 ? ["revisa packages/" + failure.name + "/pengu.toml"] : failure.details.slice(0, 3)),
    );
  }
  if (failure.kind === "ambiguous") {
    return make_error(
      CODES.dependency_conflict,
      "el nombre de paquete «" + failure.name + "» es ambiguo",
      span,
      "candidatos: " + failure.candidates.slice(0, 4).join(", "),
      "usa un alias explícito en [dependencies] o renombra el paquete local",
    );
  }
  return make_error(
    CODES.module_not_found,
    "no se encuentra el módulo",
    span,
    ...(failure.suggestion === undefined ? [] : [failure.suggestion]),
    "se buscó: " + failure.tried.slice(0, 8).join(", "),
  );
}

// El núcleo de un paquete hybrid es portable: no puede importar host ni
// declarar FFI/native. Las capas lo hacen por él. El error se emite al cargar,
// antes de que el checker o el codegen intenten representarlo.
function validate_hybrid_core(
  state: LoadState,
  owner: PackageRecord | undefined,
  file: string,
  info: ModuleInfo,
  program: Program,
): void {
  if (owner === undefined || owner.manifest.package.kind !== "hybrid") return;
  if (resolve(file) !== resolve(owner.root, owner.manifest.package.entry)) return;
  const host = [...info.imports.values()].find(
    (imported) => imported.path === "std/js" || imported.path.startsWith("std/js/"),
  );
  if (host !== undefined) {
    report(
      state,
      make_error(
        CODES.package_layer,
        "el núcleo del paquete «" + owner.name + "» no puede importar «" + host.path + "»",
        host.span,
        "el núcleo de un paquete hybrid es portable; mueve ese uso a la capa js",
      ),
    );
  }
  const extern = [...info.functions.values()].find((fn) => fn.is_extern);
  if (extern !== undefined) {
    report(
      state,
      make_error(
        CODES.package_layer,
        "el núcleo del paquete «" + owner.name + "» no puede declarar «extern \"C\"»",
        extern.span,
        "mueve la FFI a la capa cpp del paquete",
      ),
    );
  }
  const host_type = program.decls.find(
    (decl) => decl.kind === "host_decl" || decl.kind === "host_global_decl" || decl.kind === "host_namespace_decl",
  );
  if (host_type !== undefined) {
    report(
      state,
      make_error(
        CODES.package_layer,
        "el núcleo del paquete «" + owner.name + "» no puede declarar tipos del host",
        host_type.span,
        "el núcleo de un paquete hybrid es portable; mueve ese uso a la capa js",
      ),
    );
  }
  const link = program.decls.find((decl) => decl.kind === "link_decl");
  if (link !== undefined) {
    report(
      state,
      make_error(
        CODES.package_layer,
        "el núcleo del paquete «" + owner.name + "» no puede declarar «link»",
        link.span,
        "mueve el enlace nativo a la capa cpp del paquete",
      ),
    );
  }
  const meld = program.decls.find((decl) => decl.kind === "meld_decl");
  if (meld !== undefined) {
    report(
      state,
      make_error(
        CODES.package_layer,
        "el núcleo del paquete «" + owner.name + "» no puede declarar un «meld»",
        meld.span,
        "mueve la unión C a la capa cpp del paquete",
      ),
    );
  }
}

function load_one(state: LoadState, file: string): LoadedModule | undefined {
  const cached = state.loaded.get(file);
  if (cached !== undefined) return cached;

  if (state.visiting.has(file)) {
    report(
      state,
      make_error(CODES.import_cycle, `ciclo de importaciones en «${file}»`, {
        file,
        start: { line: 1, column: 1, offset: 0 },
        end: { line: 1, column: 1, offset: 0 },
      }),
    );
    return undefined;
  }

  let text: string;
  const overlaid = state.read_file?.(file);
  try {
    text = overlaid ?? read_source(file) ?? readFileSync(file, "utf8");
  } catch {
    report(
      state,
      make_error(CODES.module_not_found, `no se puede leer «${file}»`, {
        file,
        start: { line: 1, column: 1, offset: 0 },
        end: { line: 1, column: 1, offset: 0 },
      }),
    );
    return undefined;
  }

  const hash = content_hash(text);
  const cached_parse = state.parse_cache?.entries.get(file);
  const parse =
    cached_parse !== undefined && cached_parse.hash === hash
      ? { program: cached_parse.program, diagnostics: cached_parse.diagnostics }
      : parse_text(file, text);
  if (cached_parse === undefined || cached_parse.hash !== hash) {
    state.parse_cache?.entries.set(file, { hash, program: parse.program, diagnostics: parse.diagnostics });
  }
  for (const diagnostic of parse.diagnostics) report(state, diagnostic);

  const sink = make_sink({ max: 200 });
  const info = collect_module(file, parse.program, sink);
  for (const diagnostic of sink.diagnostics) report(state, diagnostic);

  state.visiting.add(file);

  const owner = state.layout === undefined ? undefined : (package_of(state.layout, file) ?? state.layout.root);
  validate_hybrid_core(state, owner, file, info, parse.program);
  const imports = new Map<string, LoadedModule>();
  const imports_by_alias = new Map<string, LoadedModule>();
  for (const [alias, imported] of info.imports) {
    let resolved: string | undefined;
    if (state.layout !== undefined && owner !== undefined) {
      const result = resolve_module_spec({
        from_file: file,
        spec: imported.path,
        package: owner,
        layout: state.layout,
        target: state.target,
      });
      if (!result.ok) {
        report(state, resolution_error(result.failure, imported.span));
        continue;
      }
      resolved = result.file;
    } else {
      resolved = resolve_module_file(file, imported.path, state.root);
    }
    // Todos los módulos de `std/` son archivos: si uno no resuelve, es un
    // error del proyecto (o un compilador instalado sin esa parte de la
    // biblioteca), no algo que se pueda ignorar en silencio.
    if (resolved === undefined) {
      report(
        state,
        make_error(
          CODES.module_not_found,
          `no se encuentra el módulo «${imported.path}»`,
          imported.span,
          `se buscó «${imported.path}.pengu», «${imported.path}.d.pengu» y «${imported.path}/index.pengu»`,
        ),
      );
      continue;
    }
    const child = load_one(state, resolved);
    if (child === undefined) continue;
    imports_by_alias.set(alias, child);
    // Sin `as`, el módulo se importa con el nombre de su realm.
    imports.set(imported.explicit ? alias : child.info.realm, child);
  }

  const selective = new Map<string, SelectiveImport>();
  for (const [alias, imported] of info.imports) {
    if (imported.items === undefined) continue;
    const child = imports_by_alias.get(alias);
    if (child === undefined) continue;
    for (const item of imported.items) {
      if (
        symbol_type_of(child.info, item.name) === undefined &&
        !child.info.env.runes.has(item.name) &&
        !child.info.env.omens.has(item.name) &&
        !child.info.env.aliases.has(item.name)
      ) {
        report(
          state,
          make_error(CODES.unknown_identifier, `el módulo «${alias}» no exporta «${item.name}»`, imported.span),
        );
        continue;
      }
      selective.set(item.alias ?? item.name, { module: child, name: item.name });
    }
  }

  state.visiting.delete(file);

  const module: LoadedModule = { file, program: parse.program, info, imports, selective, package: owner };
  state.loaded.set(file, module);
  state.order.push(module);
  return module;
}

export function load_graph(entry_file: string, options: LoadOptions = {}): ModuleGraph {
  const root = options.root ?? find_project_root(dirname(entry_file));
  const target = options.target ?? DEFAULT_TARGET;
  let layout = options.layout;
  const manifest_path = join(root, "pengu.toml");
  if (layout === undefined && existsSync(manifest_path)) {
    const loaded = load_layout(manifest_path, {
      target,
      require_installed: options.require_installed ?? true,
    });
    if (!loaded.ok) {
      // Manifiestos mínimos usados solo como marcador de raíz (tests y
      // utilidades que llaman al driver directamente) siguen usando el
      // resolvedor histórico. El CLI valida el manifiesto antes de compilar.
      let root_manifest_valid = false;
      try {
        root_manifest_valid = parse_manifest(manifest_path, readFileSync(manifest_path, "utf8")).ok;
      } catch {
        root_manifest_valid = false;
      }
      if (root_manifest_valid) {
        const by_file = new Map<string, Diagnostic[]>();
        for (const diagnostic of loaded.diagnostics) {
          const list = by_file.get(diagnostic.span.file);
          if (list === undefined) by_file.set(diagnostic.span.file, [diagnostic]);
          else list.push(diagnostic);
        }
        return { entry: undefined, order: [], diagnostics: loaded.diagnostics, by_file, layout: undefined };
      }
    } else {
      layout = loaded.layout;
    }
  }
  const state: LoadState = {
    loaded: new Map(),
    visiting: new Set(),
    order: [],
    diagnostics: [],
    by_file: new Map(),
    root,
    read_file: options.read_file,
    parse_cache: options.parse_cache,
    layout,
    target,
  };
  const entry = load_one(state, entry_file);
  check_realm_collisions(state);
  merge_realm_envs(state);
  return {
    entry,
    order: state.order,
    diagnostics: state.diagnostics,
    by_file: state.by_file,
    layout,
  };
}

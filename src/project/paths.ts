// Rutas de proyecto y resolución de módulos.

import { existsSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { STD_SOURCES } from "./std_bundle.ts";
import type { ManifestTarget } from "./manifest.ts";
import type { PackageRecord, ProjectLayout } from "./layout.ts";
import { entry_for } from "./layout.ts";

const MANIFEST = "pengu.toml";

// Biblioteca estándar que acompaña al compilador (`std/` del repositorio).
const BUNDLED_STD = fileURLToPath(new URL("../../std", import.meta.url));

// Los módulos de `std/` viajan dentro del binario compilado: cuando el
// archivo no está en disco se usa esta ruta virtual.
const STD_PREFIX = "std:";

// `std/` es de solo lectura: el proyecto no debe renombrarlo ni editarlo.
export function is_bundled(path: string): boolean {
  return path.startsWith(STD_PREFIX) || path === BUNDLED_STD || path.startsWith(`${BUNDLED_STD}/`);
}

// Directorio del proyecto: el ancestro más cercano con `pengu.toml`.
export function find_project_root(start: string): string {
  let current = resolve(start);
  while (true) {
    if (existsSync(join(current, MANIFEST))) return current;
    const parent = dirname(current);
    if (parent === current) return resolve(start);
    current = parent;
  }
}

function is_file(path: string): boolean {
  return existsSync(path) && statSync(path).isFile();
}

// Texto del módulo cuando vive dentro del binario (`std:`); `undefined` si es
// un archivo normal, que se lee de disco.
export function read_source(path: string): string | undefined {
  return path.startsWith(STD_PREFIX) ? STD_SOURCES[path.slice(STD_PREFIX.length)] : undefined;
}

function bundled_candidates(spec: string): string[] {
  return [`${spec}.pengu`, `${spec}.d.pengu`, `${spec}/index.pengu`];
}

// Convierte una ruta de `invoke` en un archivo `.pengu`.
export interface ResolveContext {
  readonly from_file: string;
  readonly spec: string;
  readonly package: PackageRecord;
  readonly layout: ProjectLayout;
  readonly target: ManifestTarget;
}

export type ResolveFailure =
  | { readonly kind: "not_found"; readonly tried: readonly string[]; readonly suggestion?: string }
  | { readonly kind: "not_installed"; readonly alias: string; readonly tried: readonly string[] }
  | { readonly kind: "layer"; readonly alias: string; readonly layer: string; readonly target: ManifestTarget }
  | { readonly kind: "package_manifest"; readonly name: string; readonly details: readonly string[] }
  | { readonly kind: "ambiguous"; readonly name: string; readonly candidates: readonly string[] };

export type ResolveResult =
  | { readonly ok: true; readonly file: string }
  | { readonly ok: false; readonly failure: ResolveFailure };

function candidates(base: string): readonly string[] {
  return [base, `${base}.pengu`, `${base}.d.pengu`, join(base, "index.pengu")];
}

function first_file(bases: readonly string[]): string | undefined {
  for (const base of bases) {
    for (const candidate of candidates(base)) {
      if (is_file(candidate)) return candidate;
    }
  }
  return undefined;
}

function tried_for(bases: readonly string[]): readonly string[] {
  return bases.flatMap((base) => candidates(base));
}

interface StdSpec {
  readonly name: string;
  readonly rest: readonly string[];
}

function parse_std_spec(spec: string): StdSpec | undefined {
  if (!spec.startsWith("std/")) return undefined;
  const parts = spec.slice("std/".length).split("/");
  if (parts.length === 0) return undefined;
  if (parts.some((part) => part === "" || part === "." || part === ".." || part.includes("\\"))) return undefined;
  const name = parts[0];
  if (name === undefined || name === "" || name === "js") return undefined;
  return { name, rest: parts.slice(1) };
}

interface PackageCandidate {
  readonly package?: PackageRecord;
  readonly problem?: ResolveFailure;
}

function find_workspace_package(layout: ProjectLayout, name: string): PackageCandidate {
  const issue = layout.workspace_issues.get(name);
  if (issue !== undefined && issue.length > 0) {
    return { problem: { kind: "package_manifest", name, details: issue.map((item) => item.message) } };
  }

  const local = layout.workspace.filter((pkg) => basename(pkg.root) === name || pkg.name === name);
  if (local.length === 1) return { package: local[0] };
  if (local.length > 1) {
    return { problem: { kind: "ambiguous", name, candidates: local.map((pkg) => pkg.root) } };
  }
  return {};
}

// El alias declarado por el proyecto corresponde a una dependencia externa.
// Sirve solo para dar una nota accionable si alguien conserva el prefijo `std/`.
function has_external_alias(owner: PackageRecord, name: string): boolean {
  return owner.requires.has(name);
}

function resolve_package_spec(pkg: PackageRecord, rest: readonly string[], target: ManifestTarget): ResolveResult {
  const alias = pkg.name;
  if (rest.length === 0) {
    const entry = entry_for(pkg.manifest, target);
    if (entry === undefined) {
      return { ok: false, failure: { kind: "layer", alias, layer: target, target } };
    }
    const base = join(pkg.root, entry);
    const file = first_file([base]);
    return file === undefined
      ? { ok: false, failure: { kind: "not_found", tried: tried_for([base]) } }
      : { ok: true, file };
  }

  const layer = rest[0] ?? "";
  const layer_entry = pkg.manifest.targets.get(layer as ManifestTarget)?.entry;
  if ((layer === "cpp" || layer === "js") && layer_entry !== undefined) {
    if (layer !== target) {
      return { ok: false, failure: { kind: "layer", alias, layer, target } };
    }
    const tail = rest.slice(1).join("/");
    if (tail === "") {
      const base = join(pkg.root, layer_entry);
      const file = first_file([base]);
      return file === undefined
        ? { ok: false, failure: { kind: "not_found", tried: tried_for([base]) } }
        : { ok: true, file };
    }
    const bases = [join(pkg.root, layer_entry, tail), join(pkg.root, dirname(layer_entry), tail)];
    const file = first_file(bases);
    return file === undefined
      ? { ok: false, failure: { kind: "not_found", tried: tried_for(bases) } }
      : { ok: true, file };
  }

  const base = join(pkg.root, rest.join("/"));
  const file = first_file([base]);
  return file === undefined
    ? { ok: false, failure: { kind: "not_found", tried: tried_for([base]) } }
    : { ok: true, file };
}

export function resolve_module_spec(context: ResolveContext): ResolveResult {
  const { from_file, spec, package: owner, layout, target } = context;

  // 1. Rutas relativas o absolutas: nunca caen en un alias.
  if (spec.startsWith("./") || spec.startsWith("../") || isAbsolute(spec)) {
    const base = isAbsolute(spec) ? spec : resolve(dirname(from_file), spec);
    const file = first_file([base]);
    return file === undefined ? { ok: false, failure: { kind: "not_found", tried: tried_for([base]) } } : { ok: true, file };
  }

  // 2. `std/` es exclusivo de la biblioteca estándar: la copia empotrada o la
  // del proyecto en `std/`, más los paquetes oficiales del workspace en
  // `packages/`. Las dependencias externas se importan por su alias, sin `std/`.
  if (spec.startsWith("std/")) {
    const file = resolve_module_file(from_file, spec, layout.root.root);
    if (file !== undefined) return { ok: true, file };
    const parsed = parse_std_spec(spec);
    if (parsed !== undefined) {
      const candidate = find_workspace_package(layout, parsed.name);
      if (candidate.problem !== undefined) return { ok: false, failure: candidate.problem };
      if (candidate.package !== undefined) return resolve_package_spec(candidate.package, parsed.rest, target);
    }
    const base = join(layout.root.root, spec);
    const suggestion =
      parsed !== undefined && has_external_alias(owner, parsed.name)
        ? "los paquetes externos se importan sin «std/»: usa «" + spec.slice("std/".length) + "»"
        : undefined;
    return {
      ok: false,
      failure: {
        kind: "not_found",
        tried: tried_for([
          base,
          join(layout.root.root, "packages", parsed?.name ?? ""),
          join(BUNDLED_STD, spec.slice(4)),
        ]),
        ...(suggestion === undefined ? {} : { suggestion }),
      },
    };
  }

  // 3. Dentro del paquete que contiene el archivo actual.
  const local = join(owner.root, spec);
  const local_file = first_file([local]);
  if (local_file !== undefined) return { ok: true, file: local_file };

  // 4. Alias de dependencia del paquete actual (nunca globales).
  const parts = spec.split("/");
  const alias = parts[0] ?? "";
  const dependency = owner.requires.get(alias);
  if (dependency === undefined) {
    const declared = owner.manifest.dependencies.has(alias) || owner.manifest.dev_dependencies.has(alias);
    return {
      ok: false,
      failure: {
        kind: declared ? "not_installed" : "not_found",
        alias,
        tried: tried_for([local]),
      },
    };
  }

  return resolve_package_spec(dependency, parts.slice(1), target);
}

export function resolve_module_file(from_file: string, spec: string, root: string): string | undefined {
  const relative = spec.startsWith(".") ? resolve(dirname(from_file), spec) : isAbsolute(spec) ? spec : undefined;
  const bases = relative !== undefined ? [relative] : [
    join(root, spec),
    ...(spec.startsWith("std/") ? [join(BUNDLED_STD, spec.slice("std/".length))] : []),
  ];
  for (const base of bases) {
    for (const candidate of [`${base}.pengu`, `${base}.d.pengu`, join(base, "index.pengu")]) {
      if (is_file(candidate)) return candidate;
    }
  }
  // Sin `std/` en disco (binario instalado fuera del repositorio): se resuelve
  // contra la copia empotrada.
  if (relative !== undefined || !spec.startsWith("std/")) return undefined;
  for (const candidate of bundled_candidates(spec)) {
    if (STD_SOURCES[candidate] !== undefined) return `${STD_PREFIX}${candidate}`;
  }
  return undefined;
}

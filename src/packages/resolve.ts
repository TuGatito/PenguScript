// Resolución del grafo de dependencias Git y extracción de checkouts.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { DependencyInfo, Manifest, RegistryInfo } from "../project/manifest.ts";
import { parse_manifest } from "../project/manifest.ts";
import type { Diagnostic } from "../diagnostics/diagnostic.ts";
import { error as make_error } from "../diagnostics/diagnostic.ts";
import { CODES } from "../diagnostics/codes.ts";
import { sha256_text, tree_checksum } from "./checksum.ts";
import type { LockPackage, PackageLock } from "./lock.ts";
import {
  ensure_commit,
  ensure_mirror,
  extract_checkout,
  list_tags,
  resolve_ref,
  resolve_tag_commit,
} from "./git.ts";
import { checkout_path, with_cache_lock } from "./cache.ts";
import { canonical_id, parse_git_spec } from "./spec.ts";
import type { RegistryIndex } from "./registry.ts";
import { load_registry, registry_location, select_registry_entry } from "./registry.ts";
import { format_version, parse_requirement, parse_tag, select_version } from "../util/semver.ts";

const MAX_DEPTH = 64;
const MAX_PACKAGES = 512;
const MAX_MANIFEST_BYTES = 32 * 1024 * 1024;

export interface ResolveResult {
  readonly lock: PackageLock;
  readonly checkouts: ReadonlyMap<string, string>;
}

export type ResolveOutcome =
  | { readonly ok: true; readonly result: ResolveResult }
  | { readonly ok: false; readonly diagnostics: readonly Diagnostic[] };

interface RegistryState {
  readonly directory: string;
  readonly identifier: string;
  readonly index: RegistryIndex;
}

interface Context {
  readonly cache: string;
  readonly registry_info: RegistryInfo | undefined;
  readonly registry_base: string;
  registry_state: RegistryState | undefined;
  readonly packages: Map<string, LockPackage>;
  readonly checkouts: Map<string, string>;
  readonly source_commits: Map<string, string>;
}

class ResolutionError extends Error {
  readonly diagnostic: Diagnostic;

  constructor(diagnostic: Diagnostic) {
    super(diagnostic.message);
    this.diagnostic = diagnostic;
  }
}

function failure(code: string, message: string, span: Diagnostic["span"], ...notes: string[]): never {
  throw new ResolutionError(make_error(code, message, span, ...notes));
}

function registry_for(context: Context, span: Diagnostic["span"]): RegistryState {
  if (context.registry_state !== undefined) return context.registry_state;
  if (context.registry_info === undefined) {
    failure(
      CODES.registry_missing,
      "una dependencia por versión necesita configurar [registry]",
      span,
      "añade [registry] con url = \"file:///ruta/al/registro\" o declara git en la dependencia",
    );
  }
  const location = registry_location(context.registry_info.url, context.registry_base);
  if (!location.ok) failure(location.code, location.message, span, ...location.notes);
  const loaded = load_registry(location.directory);
  if (!loaded.ok) failure(loaded.code, loaded.message, span, ...loaded.notes);
  const state: RegistryState = {
    directory: location.directory,
    identifier: location.identifier,
    index: loaded.index,
  };
  context.registry_state = state;
  return state;
}

function resolve_one(
  context: Context,
  alias: string,
  dependency: DependencyInfo,
  stack: readonly string[],
): string {
  if (stack.length >= MAX_DEPTH) {
    failure(CODES.dependency_fetch, "el grafo supera la profundidad máxima de 64 paquetes", dependency.span);
  }

  const range = dependency.version === "" ? undefined : parse_requirement(dependency.version);
  if (range !== undefined && !range.ok) {
    failure(CODES.dependency_spec, range.message, dependency.span, ...range.notes);
  }

  let source: string;
  let subpath: string;
  let commit_sha: string;
  let lock_ref = "";
  let lock_version = "";
  let registry_identifier = "";
  let expected_checksum: string | undefined;
  let registry_name = "";
  let mirror_path: string;

  if (dependency.git === "") {
    if (range === undefined) {
      failure(
        CODES.registry_package,
        "la dependencia «" + alias + "» no declara git ni version",
        dependency.span,
        "usa «version» para resolverla desde [registry]",
      );
    }
    const registry = registry_for(context, dependency.span);
    const selection = select_registry_entry(registry.index, alias, range.requirement, dependency.version);
    if (!selection.ok) failure(selection.code, selection.message, dependency.span, ...selection.notes);
    const entry = selection.entry;
    if (dependency.subpath !== "." && dependency.subpath !== entry.subpath) {
      failure(
        CODES.registry_package,
        "el subpath de «" + alias + "» no coincide con el índice",
        dependency.span,
        "manifiesto: " + dependency.subpath,
        "registro:   " + entry.subpath,
      );
    }
    const mirror = ensure_mirror(entry.source, context.cache);
    if (!mirror.ok) failure(CODES.dependency_fetch, mirror.message, dependency.span, mirror.stderr ?? "");
    mirror_path = mirror.value;
    source = entry.source;
    subpath = entry.subpath;
    commit_sha = entry.commit;
    lock_ref = entry.tag;
    lock_version = entry.version;
    registry_identifier = registry.identifier;
    expected_checksum = entry.checksum;
    registry_name = entry.name;
  } else {
    const parsed = parse_git_spec(dependency.git, { name: alias, subpath: dependency.subpath });
    if (!parsed.ok) failure(CODES.dependency_spec, parsed.message, dependency.span);

    const requested_ref = dependency.ref !== "" ? dependency.ref : parsed.spec.ref;
    if (dependency.ref !== "" && parsed.spec.ref !== "" && dependency.ref !== parsed.spec.ref) {
      failure(
        CODES.dependency_spec,
        "la ref está declarada dos veces con valores distintos: «" + dependency.ref + "» y «" + parsed.spec.ref + "»",
        dependency.span,
      );
    }
    if (range !== undefined && requested_ref !== "") {
      failure(
        CODES.dependency_spec,
        "la dependencia «" + alias + "» combina un rango «version» con la ref «" + requested_ref + "»",
        dependency.span,
        "usa solo uno de los dos: «version» para un rango semver o «ref» para un tag/commit exacto",
      );
    }

    const mirror = ensure_mirror(parsed.spec.source, context.cache);
    if (!mirror.ok) failure(CODES.dependency_fetch, mirror.message, dependency.span, mirror.stderr ?? "");
    mirror_path = mirror.value;
    source = parsed.spec.source;
    subpath = parsed.spec.subpath;
    lock_ref = requested_ref;

    if (range !== undefined) {
      const tags = list_tags(mirror.value, source);
      if (!tags.ok) failure(CODES.dependency_fetch, tags.message, dependency.span, tags.stderr ?? "");
      const candidates = tags.value.flatMap((tag) => {
        const version = parse_tag(tag);
        return version === undefined ? [] : [{ tag, version }];
      });
      const selection = select_version(candidates, range.requirement, dependency.version);
      if (!selection.ok) {
        failure(CODES.dependency_spec, selection.message, dependency.span, ...selection.notes);
      }
      const commit = resolve_tag_commit(mirror.value, source, selection.tag);
      if (!commit.ok) failure(CODES.dependency_fetch, commit.message, dependency.span, commit.stderr ?? "");
      commit_sha = commit.value;
      lock_ref = selection.tag;
      lock_version = format_version(selection.version);
    } else {
      const commit = resolve_ref(mirror.value, source, requested_ref);
      if (!commit.ok) failure(CODES.dependency_fetch, commit.message, dependency.span, commit.stderr ?? "");
      commit_sha = commit.value;
    }
  }

  const previous_commit = context.source_commits.get(source);
  if (previous_commit !== undefined && previous_commit !== commit_sha) {
    failure(
      CODES.dependency_conflict,
      "el source «" + source + "» se pidió en dos commits distintos",
      dependency.span,
      "commit anterior: " + previous_commit,
      "commit nuevo: " + commit_sha,
    );
  }
  context.source_commits.set(source, commit_sha);

  const id = canonical_id(source, commit_sha, subpath);
  if (stack.includes(id)) {
    failure(CODES.dependency_conflict, "ciclo de paquetes: " + [...stack, id].join(" → "), dependency.span);
  }
  if (context.packages.has(id)) return id;

  const checkout = checkout_path(commit_sha, subpath, context.cache);
  if (!existsSync(checkout)) {
    const ensured = ensure_commit(mirror_path, source, commit_sha);
    if (!ensured.ok) failure(CODES.dependency_fetch, ensured.message, dependency.span, ensured.stderr ?? "");
    const locked = with_cache_lock(id, context.cache, () => extract_checkout(mirror_path, commit_sha, checkout));
    if (!locked.ok) failure(CODES.dependency_fetch, locked.message, dependency.span);
    if (!locked.value.ok) failure(CODES.dependency_fetch, locked.value.message, dependency.span, locked.value.stderr ?? "");
  }
  context.checkouts.set(id, checkout);

  const package_root = subpath === "." ? checkout : join(checkout, subpath);
  const manifest_path = join(package_root, "pengu.toml");
  if (!existsSync(manifest_path)) {
    failure(
      CODES.package_subpath,
      "el subpath «" + subpath + "» no contiene pengu.toml",
      dependency.span,
      "revisa la ruta en el manifiesto del paquete",
    );
  }
  let text: string;
  try {
    text = readFileSync(manifest_path, "utf8");
  } catch {
    failure(CODES.dependency_manifest, "no se pudo leer el manifiesto del paquete", dependency.span);
  }
  if (text.length > MAX_MANIFEST_BYTES) {
    failure(CODES.dependency_fetch, "el manifiesto del paquete supera los 32 MiB", dependency.span);
  }
  const package_manifest = parse_manifest(manifest_path, text);
  if (!package_manifest.ok) {
    const first = package_manifest.diagnostics[0];
    failure(
      CODES.dependency_manifest,
      "el paquete «" + alias + "» tiene un pengu.toml inválido",
      first?.span ?? dependency.span,
      ...(first === undefined ? [] : [first.code + ": " + first.message]),
    );
  }
  if (expected_checksum !== undefined) {
    if (package_manifest.manifest.package.name !== registry_name) {
      failure(
        CODES.registry_package,
        "el registro declara «" + registry_name + "» pero el manifiesto se llama «" +
          package_manifest.manifest.package.name + "»",
        dependency.span,
        "publica otra versión o corrige el índice",
      );
    }
    if (package_manifest.manifest.package.version !== lock_version) {
      failure(
        CODES.registry_package,
        "el registro declara «" + registry_name + "» " + lock_version + " pero el manifiesto declara " +
          package_manifest.manifest.package.version,
        dependency.span,
        "el commit del índice no corresponde a la versión publicada",
      );
    }
  }
  if (context.packages.size >= MAX_PACKAGES) {
    failure(CODES.dependency_fetch, "el grafo supera los 512 paquetes", dependency.span);
  }

  const checksum = tree_checksum(package_root);
  if (expected_checksum !== undefined && checksum !== expected_checksum) {
    failure(
      CODES.registry_checksum,
      "el contenido de «" + alias + "» no coincide con el checksum del registro",
      dependency.span,
      "esperado: " + expected_checksum,
      "actual:   " + checksum,
      "el índice o el commit han sido manipulados; no se escribe el lock",
    );
  }

  const requires = new Map<string, string>();
  context.packages.set(id, {
    id,
    name: package_manifest.manifest.package.name,
    source,
    ref: lock_ref,
    version: lock_version,
    commit: commit_sha,
    subpath,
    checksum,
    kind: package_manifest.manifest.package.kind,
    registry: registry_identifier,
    requires,
  });

  const next_stack = [...stack, id];
  for (const [child_alias, child] of [...package_manifest.manifest.dependencies.entries()].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    requires.set(child_alias, resolve_one(context, child_alias, child, next_stack));
  }

  return id;
}

export function resolve_graph(manifest: Manifest, manifest_text: string, cache: string): ResolveOutcome {
  const context: Context = {
    cache,
    registry_info: manifest.registry,
    registry_base: dirname(manifest.file),
    registry_state: undefined,
    packages: new Map(),
    checkouts: new Map(),
    source_commits: new Map(),
  };

  try {
    const root_requires = new Map<string, string>();
    for (const [alias, dependency] of [...manifest.dependencies.entries()].sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    )) {
      root_requires.set(alias, resolve_one(context, alias, dependency, []));
    }
    const root_dev_requires = new Map<string, string>();
    for (const [alias, dependency] of [...manifest.dev_dependencies.entries()].sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    )) {
      root_dev_requires.set(alias, resolve_one(context, alias, dependency, []));
    }
    return {
      ok: true,
      result: {
        lock: {
          lock_version: 1,
          manifest: sha256_text(manifest_text),
          root_requires,
          root_dev_requires,
          packages: context.packages,
        },
        checkouts: context.checkouts,
      },
    };
  } catch (error) {
    if (error instanceof ResolutionError) return { ok: false, diagnostics: [error.diagnostic] };
    return {
      ok: false,
      diagnostics: [
        make_error(
          CODES.dependency_fetch,
          "no se pudo resolver el grafo de dependencias",
          undefinedSpan(),
        ),
      ],
    };
  }
}

function undefinedSpan(): Diagnostic["span"] {
  return {
    file: "pengu.toml",
    start: { line: 1, column: 1, offset: 0 },
    end: { line: 1, column: 1, offset: 0 },
  };
}

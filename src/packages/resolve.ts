// Resolución del grafo de dependencias Git y extracción de checkouts.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { DependencyInfo, Manifest } from "../project/manifest.ts";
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

interface Context {
  readonly cache: string;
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

function resolve_one(
  context: Context,
  alias: string,
  dependency: DependencyInfo,
  stack: readonly string[],
): string {
  if (stack.length >= MAX_DEPTH) {
    failure(CODES.dependency_fetch, "el grafo supera la profundidad máxima de 64 paquetes", dependency.span);
  }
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

  const range = dependency.version === "" ? undefined : parse_requirement(dependency.version);
  if (range !== undefined && !range.ok) {
    failure(CODES.dependency_spec, range.message, dependency.span, ...range.notes);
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

  let commit_sha: string;
  let lock_ref = requested_ref;
  let lock_version = "";
  if (range !== undefined) {
    const tags = list_tags(mirror.value, parsed.spec.source);
    if (!tags.ok) failure(CODES.dependency_fetch, tags.message, dependency.span, tags.stderr ?? "");
    const candidates = tags.value.flatMap((tag) => {
      const version = parse_tag(tag);
      return version === undefined ? [] : [{ tag, version }];
    });
    const selection = select_version(candidates, range.requirement, dependency.version);
    if (!selection.ok) {
      failure(CODES.dependency_spec, selection.message, dependency.span, ...selection.notes);
    }
    const commit = resolve_tag_commit(mirror.value, parsed.spec.source, selection.tag);
    if (!commit.ok) failure(CODES.dependency_fetch, commit.message, dependency.span, commit.stderr ?? "");
    commit_sha = commit.value;
    lock_ref = selection.tag;
    lock_version = format_version(selection.version);
  } else {
    const commit = resolve_ref(mirror.value, parsed.spec.source, requested_ref);
    if (!commit.ok) failure(CODES.dependency_fetch, commit.message, dependency.span, commit.stderr ?? "");
    commit_sha = commit.value;
  }

  const previous_commit = context.source_commits.get(parsed.spec.source);
  if (previous_commit !== undefined && previous_commit !== commit_sha) {
    failure(
      CODES.dependency_conflict,
      "el source «" + parsed.spec.source + "» se pidió en dos commits distintos",
      dependency.span,
      "commit anterior: " + previous_commit,
      "commit nuevo: " + commit_sha,
    );
  }
  context.source_commits.set(parsed.spec.source, commit_sha);

  const id = canonical_id(parsed.spec.source, commit_sha, parsed.spec.subpath);
  if (stack.includes(id)) {
    failure(CODES.dependency_conflict, "ciclo de paquetes: " + [...stack, id].join(" → "), dependency.span);
  }
  if (context.packages.has(id)) return id;

  const checkout = checkout_path(commit_sha, parsed.spec.subpath, context.cache);
  if (!existsSync(checkout)) {
    const ensured = ensure_commit(mirror.value, parsed.spec.source, commit_sha);
    if (!ensured.ok) failure(CODES.dependency_fetch, ensured.message, dependency.span, ensured.stderr ?? "");
    const locked = with_cache_lock(id, context.cache, () => extract_checkout(mirror.value, commit_sha, checkout));
    if (!locked.ok) failure(CODES.dependency_fetch, locked.message, dependency.span);
    if (!locked.value.ok) failure(CODES.dependency_fetch, locked.value.message, dependency.span, locked.value.stderr ?? "");
  }
  context.checkouts.set(id, checkout);

  const package_root = parsed.spec.subpath === "." ? checkout : join(checkout, parsed.spec.subpath);
  const manifest_path = join(package_root, "pengu.toml");
  if (!existsSync(manifest_path)) {
    failure(
      CODES.package_subpath,
      "el subpath «" + parsed.spec.subpath + "» no contiene pengu.toml",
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
  if (context.packages.size >= MAX_PACKAGES) {
    failure(CODES.dependency_fetch, "el grafo supera los 512 paquetes", dependency.span);
  }

  const requires = new Map<string, string>();
  context.packages.set(id, {
    id,
    name: package_manifest.manifest.package.name,
    source: parsed.spec.source,
    ref: lock_ref,
    version: lock_version,
    commit: commit_sha,
    subpath: parsed.spec.subpath,
    checksum: tree_checksum(package_root),
    kind: package_manifest.manifest.package.kind,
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

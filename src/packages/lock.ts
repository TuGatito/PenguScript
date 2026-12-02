// pengu.lock: lectura tipada y emisión determinista.
//
// El lock es autosuficiente: ids canónicos, commits completos, checksums y
// requerimientos por paquete. No guarda rutas de la caché ni timestamps.

import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PackageKind } from "../project/manifest.ts";
import type { Diagnostic } from "../diagnostics/diagnostic.ts";
import { error as make_error } from "../diagnostics/diagnostic.ts";
import { CODES } from "../diagnostics/codes.ts";
import type { Span } from "../util/span.ts";
import type { TomlTable } from "../project/toml.ts";
import { is_table, parse_toml } from "../project/toml.ts";
import { canonical_id, normalize_subpath } from "./spec.ts";
import { parse_version } from "../util/semver.ts";

export interface LockPackage {
  readonly id: string;
  readonly name: string;
  readonly source: string;
  readonly ref: string;
  readonly version: string;
  readonly commit: string;
  readonly subpath: string;
  readonly checksum: string;
  readonly kind: PackageKind;
  /** Identificador del registro cuando la dependencia se resolvió por versión. */
  readonly registry: string;
  readonly requires: ReadonlyMap<string, string>;
}

export interface PackageLock {
  readonly lock_version: 1;
  readonly manifest: string;
  readonly root_requires: ReadonlyMap<string, string>;
  readonly root_dev_requires: ReadonlyMap<string, string>;
  readonly packages: ReadonlyMap<string, LockPackage>;
}

export type LockParse =
  | { readonly ok: true; readonly lock: PackageLock }
  | { readonly ok: false; readonly diagnostics: readonly Diagnostic[] };

const PACKAGE_KEYS = new Set([
  "name",
  "source",
  "ref",
  "version",
  "commit",
  "subpath",
  "checksum",
  "kind",
  "registry",
  "requires",
]);
const TOP_KEYS = new Set(["lock_version", "manifest", "root", "packages"]);
const ROOT_KEYS = new Set(["requires", "dev-requires"]);
const KINDS = new Set<PackageKind>(["pengu", "cpp", "js", "hybrid"]);
const HEX40 = /^[0-9a-f]{40}$/;
const CHECKSUM = /^sha256:[0-9a-f]{64}$/;

function fail(message: string, span: Span): Diagnostic {
  return make_error(CODES.dependency_lock, message, span);
}

function lock_error(diagnostic: Diagnostic): Diagnostic {
  return make_error(CODES.dependency_lock, "pengu.lock no es válido: " + diagnostic.message, diagnostic.span, ...diagnostic.notes);
}

function read_string(table: TomlTable, key: string, required: boolean, diagnostics: Diagnostic[]): string | undefined {
  const node = table.entries.get(key);
  if (node === undefined) {
    if (required) diagnostics.push(fail("falta «" + key + "» en el lock", table.span));
    return undefined;
  }
  if (is_table(node) || node.kind !== "string") {
    diagnostics.push(fail("«" + key + "» debe ser una cadena", node.span));
    return undefined;
  }
  return node.value;
}

function read_requires(table: TomlTable | undefined, diagnostics: Diagnostic[]): Map<string, string> {
  const result = new Map<string, string>();
  if (table === undefined) return result;
  for (const [alias, node] of [...table.entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (is_table(node) || node.kind !== "string") {
      diagnostics.push(fail("el requerimiento «" + alias + "» debe ser una cadena", node.span));
      continue;
    }
    result.set(alias, node.value);
  }
  return result;
}

function table_of(table: TomlTable, key: string, diagnostics: Diagnostic[]): TomlTable | undefined {
  const node = table.entries.get(key);
  if (node === undefined) return undefined;
  if (!is_table(node)) {
    diagnostics.push(fail("«" + key + "» debe ser una tabla", node.span));
    return undefined;
  }
  return node;
}

export function parse_lock(file: string, text: string): LockParse {
  const parsed = parse_toml(file, text);
  if (!parsed.ok) return { ok: false, diagnostics: parsed.diagnostics.map(lock_error) };
  const root = parsed.document.root;
  const diagnostics: Diagnostic[] = [];
  for (const [key, node] of root.entries) {
    if (!TOP_KEYS.has(key)) diagnostics.push(fail("clave desconocida «" + key + "» en el lock", node.span));
  }

  const version = root.entries.get("lock_version");
  if (version === undefined) diagnostics.push(fail("falta «lock_version»", root.span));
  else if (is_table(version) || version.kind !== "integer" || version.value !== 1) {
    diagnostics.push(fail("solo se admite lock_version = 1", version.span));
  }

  const manifest = read_string(root, "manifest", true, diagnostics);
  const root_table = table_of(root, "root", diagnostics);
  if (root_table !== undefined) {
    for (const [key, node] of root_table.entries) {
      if (!ROOT_KEYS.has(key)) diagnostics.push(fail("clave desconocida «" + key + "» en [root]", node.span));
    }
  }
  const packages_table = table_of(root, "packages", diagnostics);
  const root_requires =
    root_table === undefined ? new Map<string, string>() : read_requires(table_of(root_table, "requires", diagnostics), diagnostics);
  const root_dev_requires =
    root_table === undefined ? new Map<string, string>() : read_requires(table_of(root_table, "dev-requires", diagnostics), diagnostics);

  const packages = new Map<string, LockPackage>();
  if (packages_table !== undefined) {
    for (const [id, node] of [...packages_table.entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      if (!is_table(node)) {
        diagnostics.push(fail("el paquete «" + id + "» debe ser una tabla", node.span));
        continue;
      }
      for (const key of node.entries.keys()) {
        if (!PACKAGE_KEYS.has(key)) diagnostics.push(fail("clave desconocida «" + key + "» en el paquete «" + id + "»", node.entries.get(key)?.span ?? node.span));
      }
      const name = read_string(node, "name", true, diagnostics);
      const source = read_string(node, "source", true, diagnostics);
      const ref = read_string(node, "ref", true, diagnostics);
      const version = read_string(node, "version", false, diagnostics);
      const commit = read_string(node, "commit", true, diagnostics);
      const subpath = read_string(node, "subpath", true, diagnostics);
      const checksum = read_string(node, "checksum", true, diagnostics);
      const kind = read_string(node, "kind", true, diagnostics);
      const registry = read_string(node, "registry", false, diagnostics);
      if (commit !== undefined && !HEX40.test(commit)) diagnostics.push(fail("commit inválido en «" + id + "»", node.span));
      if (version !== undefined && parse_version(version) === undefined) {
        diagnostics.push(fail("versión inválida en «" + id + "»: usa «1.2.3»", node.span));
      }
      if (checksum !== undefined && !CHECKSUM.test(checksum)) diagnostics.push(fail("checksum inválido en «" + id + "»", node.span));
      if (kind !== undefined && !KINDS.has(kind as PackageKind)) diagnostics.push(fail("kind inválido en «" + id + "»", node.span));
      const normalized = subpath === undefined ? undefined : normalize_subpath(subpath);
      if (subpath !== undefined && (normalized === undefined || normalized !== subpath)) {
        diagnostics.push(fail("subpath inválido en «" + id + "»", node.span));
      }
      if (name === undefined || source === undefined || ref === undefined || commit === undefined || subpath === undefined || checksum === undefined || kind === undefined) {
        continue;
      }
      packages.set(id, {
        id,
        name,
        source,
        ref,
        version: version ?? "",
        commit,
        subpath,
        checksum,
        kind: kind as PackageKind,
        registry: registry ?? "",
        requires: read_requires(table_of(node, "requires", diagnostics), diagnostics),
      });
    }
  }

  for (const [alias, id] of [...root_requires.entries(), ...root_dev_requires.entries()]) {
    if (!packages.has(id)) diagnostics.push(fail("el requerimiento «" + alias + "» apunta a un paquete ausente", root.span));
  }
  for (const pkg of packages.values()) {
    if (pkg.id !== canonical_id(pkg.source, pkg.commit, pkg.subpath)) {
      diagnostics.push(fail("el id «" + pkg.id + "» no es canónico", root.span));
    }
    for (const [alias, id] of pkg.requires) {
      if (!packages.has(id)) diagnostics.push(fail("el requerimiento «" + alias + "» de «" + pkg.name + "» apunta a un paquete ausente", root.span));
    }
  }

  if (diagnostics.length > 0) return { ok: false, diagnostics };
  return {
    ok: true,
    lock: {
      lock_version: 1,
      manifest: manifest ?? "",
      root_requires,
      root_dev_requires,
      packages,
    },
  };
}

function quote(value: string): string {
  return JSON.stringify(value);
}

function key(value: string): string {
  return /^[A-Za-z0-9_-]+$/.test(value) ? value : quote(value);
}

function emit_requires(lines: string[], header: string, requires: ReadonlyMap<string, string>): void {
  if (requires.size === 0) return;
  lines.push(header);
  for (const [alias, id] of [...requires.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    lines.push(key(alias) + " = " + quote(id));
  }
  lines.push("");
}

export function write_lock_file(root: string, lock: PackageLock): boolean {
  const path = join(root, "pengu.lock");
  const text = emit_lock(lock);
  if (existsSync(path)) {
    try {
      if (readFileSync(path, "utf8") === text) return false;
    } catch {
      // Si no se puede leer, se reescribe de forma atómica.
    }
  }
  const temporary = join(root, ".pengu.lock.tmp");
  writeFileSync(temporary, text, "utf8");
  renameSync(temporary, path);
  return true;
}

export function emit_lock(lock: PackageLock): string {
  const lines: string[] = ["lock_version = 1", "manifest = " + quote(lock.manifest), ""];
  lines.push("[root.requires]");
  for (const [alias, id] of [...lock.root_requires.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    lines.push(key(alias) + " = " + quote(id));
  }
  lines.push("");
  lines.push("[root.dev-requires]");
  for (const [alias, id] of [...lock.root_dev_requires.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    lines.push(key(alias) + " = " + quote(id));
  }
  lines.push("");

  for (const [id, pkg] of [...lock.packages.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    lines.push("[packages." + quote(id) + "]");
    lines.push("name = " + quote(pkg.name));
    lines.push("source = " + quote(pkg.source));
    lines.push("ref = " + quote(pkg.ref));
    if (pkg.version !== "") lines.push("version = " + quote(pkg.version));
    lines.push("commit = " + quote(pkg.commit));
    lines.push("subpath = " + quote(pkg.subpath));
    lines.push("checksum = " + quote(pkg.checksum));
    lines.push("kind = " + quote(pkg.kind));
    if (pkg.registry !== "") lines.push("registry = " + quote(pkg.registry));
    lines.push("");
    emit_requires(lines, "[packages." + quote(id) + ".requires]", pkg.requires);
  }

  return lines.join("\n").replace(/\n+$/, "\n");
}

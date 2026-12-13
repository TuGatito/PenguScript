// Layout de paquetes instalados: manifiestos, checkouts y aliases locales.
//
// No descarga nada. Para compilar/analizar, un checkout ausente es E0317;
// para el LSP se puede construir un layout parcial y dejar que el grafo
// reporte el error al resolver el invoke.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import type { Diagnostic } from "../diagnostics/diagnostic.ts";
import { error as make_error } from "../diagnostics/diagnostic.ts";
import { CODES } from "../diagnostics/codes.ts";
import type { Manifest, ManifestTarget } from "./manifest.ts";
import { parse_manifest } from "./manifest.ts";
import type { PackageLock } from "../packages/lock.ts";
import { parse_lock } from "../packages/lock.ts";
import { cache_root, checkout_path } from "../packages/cache.ts";
import { make_source, span_from } from "../util/span.ts";

export interface PackageRecord {
  readonly id: string;
  readonly name: string;
  readonly root: string;
  readonly manifest: Manifest;
  readonly requires: ReadonlyMap<string, PackageRecord>;
  readonly dev: boolean;
}

export interface ProjectLayout {
  readonly root: PackageRecord;
  readonly packages: readonly PackageRecord[];
  readonly by_root: ReadonlyMap<string, PackageRecord>;
}

export type LayoutResult =
  | { readonly ok: true; readonly layout: ProjectLayout }
  | { readonly ok: false; readonly diagnostics: readonly Diagnostic[] };

export interface LayoutOptions {
  readonly target?: ManifestTarget;
  readonly require_installed?: boolean;
  readonly cache?: string;
}

function failure(code: string, message: string, file: string, text: string, ...notes: string[]): Diagnostic {
  return make_error(code, message, span_from(make_source(file, text), 0, 0), ...notes);
}

function dependency_span(manifest: Manifest, alias: string): Diagnostic["span"] {
  return manifest.dependencies.get(alias)?.span ?? manifest.dev_dependencies.get(alias)?.span ?? {
    file: manifest.file,
    start: { line: 1, column: 1, offset: 0 },
    end: { line: 1, column: 1, offset: 0 },
  };
}

function missing_installed(manifest: Manifest, alias: string): Diagnostic {
  return make_error(
    CODES.package_not_installed,
    "la dependencia «" + alias + "» no está instalada",
    dependency_span(manifest, alias),
    "ejecuta pengu install",
  );
}

export function entry_for(manifest: Manifest, target: ManifestTarget): string | undefined {
  if (manifest.package.kind === "cpp" && target === "js") return undefined;
  if (manifest.package.kind === "js" && target === "cpp") return undefined;
  // El núcleo portable es el contrato de un paquete hybrid. Las capas se
  // piden explícitamente con `invoke "pkg/cpp"` o `invoke "pkg/js"`.
  if (manifest.package.kind === "hybrid") return manifest.package.entry;
  return manifest.targets.get(target)?.entry ?? manifest.package.entry;
}

function join_subpath(checkout: string, subpath: string): string {
  return subpath === "." ? checkout : join(checkout, subpath);
}

export function package_of(layout: ProjectLayout, file: string): PackageRecord | undefined {
  const target = resolve(file);
  for (const [root, pkg] of layout.by_root) {
    if (target === root || target.startsWith(root + sep)) return pkg;
  }
  return undefined;
}

export function is_cache_file(layout: ProjectLayout, file: string): boolean {
  const pkg = package_of(layout, file);
  return pkg !== undefined && pkg.id !== layout.root.id;
}

export function load_layout(manifest_path: string, options: LayoutOptions = {}): LayoutResult {
  const manifest_file = resolve(manifest_path);
  const root = dirname(manifest_file);
  let text: string;
  try {
    text = readFileSync(manifest_file, "utf8");
  } catch {
    return {
      ok: false,
      diagnostics: [
        failure(CODES.manifest_invalid, "no se puede leer pengu.toml", manifest_file, "", "revisa permisos y la ruta"),
      ],
    };
  }
  const parsed = parse_manifest(manifest_file, text);
  if (!parsed.ok) return { ok: false, diagnostics: parsed.diagnostics };
  const manifest = parsed.manifest;
  const require_installed = options.require_installed ?? true;
  const cache = options.cache ?? cache_root();
  const lock_path = join(root, "pengu.lock");
  const has_dependencies = manifest.dependencies.size > 0 || manifest.dev_dependencies.size > 0;

  let lock: PackageLock | undefined;
  if (existsSync(lock_path)) {
    let lock_text: string;
    try {
      lock_text = readFileSync(lock_path, "utf8");
    } catch {
      return { ok: false, diagnostics: [failure(CODES.dependency_lock, "no se puede leer pengu.lock", lock_path, "")] };
    }
    const parsed_lock = parse_lock(lock_path, lock_text);
    if (!parsed_lock.ok) return { ok: false, diagnostics: parsed_lock.diagnostics };
    lock = parsed_lock.lock;
  } else if (has_dependencies && require_installed) {
    const first = [...manifest.dependencies.keys(), ...manifest.dev_dependencies.keys()][0] ?? "";
    return { ok: false, diagnostics: [missing_installed(manifest, first)] };
  }

  const root_requires = new Map<string, PackageRecord>();
  const root_record: PackageRecord = {
    id: "root",
    name: manifest.package.name,
    root,
    manifest,
    requires: root_requires,
    dev: false,
  };

  if (lock === undefined) {
    const by_root = new Map([[root, root_record]]);
    return { ok: true, layout: { root: root_record, packages: [root_record], by_root } };
  }

  const diagnostics: Diagnostic[] = [];
  const records = new Map<string, PackageRecord>();
  const missing = new Set<string>();
  const aliases = new Map<string, string>();
  for (const [alias, id] of [...lock.root_requires, ...lock.root_dev_requires]) aliases.set(id, alias);
  for (const pkg of lock.packages.values()) {
    const checkout = checkout_path(pkg.commit, pkg.subpath, cache);
    if (!existsSync(checkout)) {
      if (require_installed && !missing.has(pkg.id)) {
        diagnostics.push(missing_installed(manifest, aliases.get(pkg.id) ?? pkg.name));
        missing.add(pkg.id);
      }
      continue;
    }
    const label = aliases.get(pkg.id) ?? pkg.name;
    const package_root = join_subpath(checkout, pkg.subpath);
    const package_manifest_file = join(package_root, "pengu.toml");
    if (!existsSync(package_manifest_file)) {
      diagnostics.push(
        make_error(
          CODES.dependency_manifest,
          "el paquete «" + label + "» no tiene pengu.toml",
          dependency_span(manifest, label),
          "revisa el subpath declarado en pengu.lock",
        ),
      );
      continue;
    }
    let package_text: string;
    try {
      package_text = readFileSync(package_manifest_file, "utf8");
    } catch {
      diagnostics.push(
        make_error(CODES.dependency_manifest, "no se puede leer el manifiesto de «" + label + "»", dependency_span(manifest, label)),
      );
      continue;
    }
    const package_parsed = parse_manifest(package_manifest_file, package_text);
    if (!package_parsed.ok) {
      diagnostics.push(...package_parsed.diagnostics);
      continue;
    }
    if (package_parsed.manifest.arca !== undefined) {
      diagnostics.push(
        make_error(
          CODES.arca_invalid,
          "[arca] solo se admite en el proyecto raíz",
          package_parsed.manifest.arca.span,
          "los recursos embebidos pertenecen al ejecutable que compila, no a una dependencia",
        ),
      );
      continue;
    }
    records.set(pkg.id, {
      id: pkg.id,
      name: package_parsed.manifest.package.name,
      root: package_root,
      manifest: package_parsed.manifest,
      requires: new Map(),
      dev: false,
    });
  }

  if (require_installed) {
    for (const alias of manifest.dependencies.keys()) {
      if (!lock.root_requires.has(alias)) diagnostics.push(missing_installed(manifest, alias));
    }
    for (const alias of manifest.dev_dependencies.keys()) {
      if (!lock.root_dev_requires.has(alias)) diagnostics.push(missing_installed(manifest, alias));
    }
  }

  const link = (alias: string, id: string): PackageRecord | undefined => {
    const record = records.get(id);
    if (record !== undefined) return record;
    if (require_installed && !missing.has(id)) {
      diagnostics.push(missing_installed(manifest, alias));
      missing.add(id);
    }
    return undefined;
  };
  for (const [alias, id] of lock.root_requires) {
    const record = link(alias, id);
    if (record !== undefined) root_requires.set(alias, record);
  }
  for (const [alias, id] of lock.root_dev_requires) {
    const record = link(alias, id);
    if (record !== undefined) root_requires.set(alias, record);
  }
  for (const pkg of lock.packages.values()) {
    const record = records.get(pkg.id);
    if (record === undefined) continue;
    const mutable = record.requires as Map<string, PackageRecord>;
    for (const [alias, id] of pkg.requires) {
      const child = records.get(id);
      if (child !== undefined) mutable.set(alias, child);
      else if (require_installed && !missing.has(id)) {
        diagnostics.push(
          make_error(
            CODES.package_not_installed,
            "la dependencia «" + alias + "» de «" + pkg.name + "» no está instalada",
            dependency_span(record.manifest, alias),
            "ejecuta pengu install",
          ),
        );
        missing.add(id);
      }
    }
  }

  if (diagnostics.length > 0) return { ok: false, diagnostics };
  const packages = [root_record, ...records.values()];
  const sorted = [...packages].sort((a, b) => b.root.length - a.root.length);
  const by_root = new Map(sorted.map((pkg) => [pkg.root, pkg]));
  return { ok: true, layout: { root: root_record, packages, by_root } };
}

export function layout_for_root(root: string, target: ManifestTarget = "cpp", require_installed = true): LayoutResult {
  return load_layout(join(root, "pengu.toml"), { target, require_installed });
}

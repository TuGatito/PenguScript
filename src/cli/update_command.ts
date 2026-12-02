// Comando §pengu update§: re-resuelve todo o solo un requerimiento,
// conservando los commits de los demás paquetes.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cache_root } from "../packages/cache.ts";
import { sha256_text } from "../packages/checksum.ts";
import type { PackageLock } from "../packages/lock.ts";
import { parse_lock, write_lock_file } from "../packages/lock.ts";
import { set_dependency_ref_edit, write_manifest_atomic } from "../packages/manifest_edit.ts";
import { resolve_graph } from "../packages/resolve.ts";
import type { Manifest } from "../project/manifest.ts";
import { parse_manifest } from "../project/manifest.ts";
import { remove_dependency } from "../project/toml_edit.ts";
import type { DependencyTable } from "../project/toml_edit.ts";
import { flag_string, type ParsedArgs } from "./args.ts";
import { load_project, render_edit_diagnostics } from "./package_context.ts";

export interface CommandResult {
  readonly exit_code: number;
  readonly output: string;
}

interface Location {
  readonly table: DependencyTable;
}

function locate(manifest: Manifest, alias: string): Location | undefined {
  if (manifest.dependencies.has(alias)) return { table: "dependencies" };
  return manifest.dev_dependencies.has(alias) ? { table: "dev-dependencies" } : undefined;
}

function merge_lock(old: PackageLock, fresh: PackageLock, alias: string, table: DependencyTable, text: string): PackageLock {
  const packages = new Map(old.packages);
  for (const [id, pkg] of fresh.packages) packages.set(id, pkg);
  const root_requires = new Map(old.root_requires);
  const root_dev_requires = new Map(old.root_dev_requires);
  const fresh_id =
    table === "dependencies" ? fresh.root_requires.get(alias) : fresh.root_dev_requires.get(alias);
  if (table === "dependencies") {
    if (fresh_id === undefined) root_requires.delete(alias);
    else root_requires.set(alias, fresh_id);
  } else {
    if (fresh_id === undefined) root_dev_requires.delete(alias);
    else root_dev_requires.set(alias, fresh_id);
  }

  const reachable = new Set<string>();
  const queue = [...root_requires.values(), ...root_dev_requires.values()];
  while (queue.length > 0) {
    const id = queue.pop()!;
    if (reachable.has(id)) continue;
    reachable.add(id);
    const pkg = packages.get(id);
    if (pkg !== undefined) queue.push(...pkg.requires.values());
  }
  const pruned = new Map([...packages].filter(([id]) => reachable.has(id)));
  return {
    lock_version: 1,
    manifest: sha256_text(text),
    root_requires,
    root_dev_requires,
    packages: pruned,
  };
}

function target_commit(lock: PackageLock, alias: string): string {
  const id = lock.root_requires.get(alias) ?? lock.root_dev_requires.get(alias);
  const pkg = id === undefined ? undefined : lock.packages.get(id);
  return pkg?.commit.slice(0, 12) ?? "resuelto";
}

export function run_update(args: ParsedArgs, cwd = process.cwd()): CommandResult {
  const alias = args.positionals[0];
  const precise = flag_string(args, "precise");
  if (alias === undefined && precise !== undefined) {
    return { exit_code: 2, output: "uso: pengu update [alias] [--precise <ref>]" };
  }
  const loaded = load_project(cwd);
  if (!loaded.ok) return { exit_code: 1, output: loaded.output };
  const cache = cache_root();
  const lock_path = join(loaded.project.root, "pengu.lock");

  if (alias === undefined) {
    const resolved = resolve_graph(loaded.project.manifest, loaded.project.text, cache);
    if (!resolved.ok) {
      return { exit_code: 1, output: render_edit_diagnostics(loaded.project.file, loaded.project.text, resolved.diagnostics) };
    }
    try {
      write_lock_file(loaded.project.root, resolved.result.lock);
    } catch (error) {
      return { exit_code: 1, output: "error: no se pudo escribir pengu.lock: " + String(error) };
    }
    return {
      exit_code: 0,
      output: "✓ " + resolved.result.lock.packages.size + " paquete(s) actualizados; pengu.lock actualizado",
    };
  }

  const location = locate(loaded.project.manifest, alias);
  if (location === undefined) {
    return { exit_code: 1, output: "error: no existe la dependencia «" + alias + "»" };
  }
  const dependency =
    location.table === "dependencies"
      ? loaded.project.manifest.dependencies.get(alias)
      : loaded.project.manifest.dev_dependencies.get(alias);
  if (precise !== undefined && dependency !== undefined && dependency.version !== "") {
    return {
      exit_code: 1,
      output:
        "error[E0311]: «" +
        alias +
        "» se resuelve por rango («" +
        dependency.version +
        "»); --precise solo reescribe refs",
    };
  }

  let text = loaded.project.text;
  if (precise !== undefined) {
    const edited = set_dependency_ref_edit(loaded.project.file, text, alias, precise);
    if (!edited.ok) {
      return { exit_code: 1, output: render_edit_diagnostics(loaded.project.file, text, edited.diagnostics) };
    }
    text = edited.text;
  }
  const final_manifest = parse_manifest(loaded.project.file, text);
  if (!final_manifest.ok) {
    return { exit_code: 1, output: render_edit_diagnostics(loaded.project.file, text, final_manifest.diagnostics) };
  }

  if (!existsSync(lock_path)) {
    const resolved = resolve_graph(final_manifest.manifest, text, cache);
    if (!resolved.ok) {
      return { exit_code: 1, output: render_edit_diagnostics(loaded.project.file, text, resolved.diagnostics) };
    }
    if (precise !== undefined) {
      const written = write_manifest_atomic(loaded.project.file, text);
      if (!written.ok) return { exit_code: 1, output: "error: no se pudo escribir pengu.toml: " + written.message };
    }
    try {
      write_lock_file(loaded.project.root, resolved.result.lock);
    } catch (error) {
      return { exit_code: 1, output: "error: no se pudo escribir pengu.lock: " + String(error) };
    }
    return {
      exit_code: 0,
      output: "✓ " + alias + " actualizado → " + target_commit(resolved.result.lock, alias),
    };
  }

  let lock_text: string;
  try {
    lock_text = readFileSync(lock_path, "utf8");
  } catch {
    return { exit_code: 1, output: "error: no se pudo leer pengu.lock" };
  }
  const old_lock = parse_lock(lock_path, lock_text);
  if (!old_lock.ok) {
    return { exit_code: 1, output: render_edit_diagnostics(lock_path, lock_text, old_lock.diagnostics) };
  }

  let isolated = text;
  for (const table of ["dependencies", "dev-dependencies"] as const) {
    const deps = table === "dependencies" ? final_manifest.manifest.dependencies : final_manifest.manifest.dev_dependencies;
    for (const other of deps.keys()) {
      if (table === location.table && other === alias) continue;
      const removed = remove_dependency(loaded.project.file, isolated, table, other);
      if (!removed.ok) {
        return { exit_code: 1, output: render_edit_diagnostics(loaded.project.file, isolated, removed.diagnostics) };
      }
      isolated = removed.text;
    }
  }
  const isolated_manifest = parse_manifest(loaded.project.file, isolated);
  if (!isolated_manifest.ok) {
    return { exit_code: 1, output: render_edit_diagnostics(loaded.project.file, isolated, isolated_manifest.diagnostics) };
  }
  const fresh = resolve_graph(isolated_manifest.manifest, isolated, cache);
  if (!fresh.ok) {
    return { exit_code: 1, output: render_edit_diagnostics(loaded.project.file, isolated, fresh.diagnostics) };
  }

  const merged = merge_lock(old_lock.lock, fresh.result.lock, alias, location.table, text);
  if (precise !== undefined) {
    const written = write_manifest_atomic(loaded.project.file, text);
    if (!written.ok) return { exit_code: 1, output: "error: no se pudo escribir pengu.toml: " + written.message };
  }
  try {
    write_lock_file(loaded.project.root, merged);
  } catch (error) {
    return { exit_code: 1, output: "error: no se pudo escribir pengu.lock: " + String(error) };
  }
  return {
    exit_code: 0,
    output: "✓ " + alias + " actualizado → " + target_commit(merged, alias),
  };
}

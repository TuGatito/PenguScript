// Comando §pengu remove§: borra un bloque y recalcula el lock desde cero.

import { cache_root } from "../packages/cache.ts";
import { write_lock_file } from "../packages/lock.ts";
import { remove_dependency_edit, write_manifest_atomic } from "../packages/manifest_edit.ts";
import { resolve_graph } from "../packages/resolve.ts";
import { parse_manifest } from "../project/manifest.ts";
import type { ParsedArgs } from "./args.ts";
import { load_project, render_edit_diagnostics } from "./package_context.ts";

export interface CommandResult {
  readonly exit_code: number;
  readonly output: string;
}

export function run_remove(args: ParsedArgs, cwd = process.cwd()): CommandResult {
  const alias = args.positionals[0];
  if (alias === undefined) {
    return { exit_code: 2, output: "uso: pengu remove <alias> [--dev]" };
  }
  const loaded = load_project(cwd);
  if (!loaded.ok) return { exit_code: 1, output: loaded.output };

  const edited = remove_dependency_edit(loaded.project.file, loaded.project.text, alias, args.flags.dev === true);
  if (!edited.ok) {
    return { exit_code: 1, output: render_edit_diagnostics(loaded.project.file, loaded.project.text, edited.diagnostics) };
  }
  const parsed = parse_manifest(loaded.project.file, edited.text);
  if (!parsed.ok) {
    return { exit_code: 1, output: render_edit_diagnostics(loaded.project.file, edited.text, parsed.diagnostics) };
  }

  const resolved = resolve_graph(parsed.manifest, edited.text, cache_root());
  if (!resolved.ok) {
    return { exit_code: 1, output: render_edit_diagnostics(loaded.project.file, edited.text, resolved.diagnostics) };
  }

  const written = write_manifest_atomic(loaded.project.file, edited.text);
  if (!written.ok) return { exit_code: 1, output: "error: no se pudo escribir pengu.toml: " + written.message };
  try {
    write_lock_file(loaded.project.root, resolved.result.lock);
  } catch (error) {
    return { exit_code: 1, output: "error: no se pudo escribir pengu.lock: " + String(error) };
  }

  return {
    exit_code: 0,
    output:
      "✓ " + alias + " eliminado; " + resolved.result.lock.packages.size + " paquete(s) en el lock",
  };
}

// Comando §pengu add§: resuelve antes de tocar el manifiesto y el lock.

import { cache_root } from "../packages/cache.ts";
import { add_dependency, write_manifest_atomic } from "../packages/manifest_edit.ts";
import { write_lock_file } from "../packages/lock.ts";
import { resolve_graph } from "../packages/resolve.ts";
import { parse_git_spec } from "../packages/spec.ts";
import { parse_manifest } from "../project/manifest.ts";
import { flag_string, type ParsedArgs } from "./args.ts";
import { load_project, render_edit_diagnostics } from "./package_context.ts";
import type { DependencyTable } from "../project/toml_edit.ts";

export interface CommandResult {
  readonly exit_code: number;
  readonly output: string;
}

export function run_add(args: ParsedArgs, cwd = process.cwd()): CommandResult {
  const raw = args.positionals[0];
  if (raw === undefined) {
    return { exit_code: 2, output: "uso: pengu add <spec> [--version <rango>] [--subpath <ruta>] [--dev] [--name <alias>]" };
  }
  if (args.flags.version === true) {
    return { exit_code: 2, output: "error: --version necesita un rango semver, por ejemplo --version \"^1.2.0\"" };
  }
  const loaded = load_project(cwd);
  if (!loaded.ok) return { exit_code: 1, output: loaded.output };

  const parsed_spec = parse_git_spec(raw, {
    subpath: flag_string(args, "subpath"),
    name: flag_string(args, "name"),
  });
  if (!parsed_spec.ok) {
    return { exit_code: 1, output: "error[E0311]: " + parsed_spec.message };
  }
  const spec = parsed_spec.spec;
  const version = flag_string(args, "version");
  if (version !== undefined && spec.ref !== "") {
    return {
      exit_code: 1,
      output: "error[E0311]: el spec ya lleva la ref «" + spec.ref + "»; no la combines con --version",
    };
  }
  const table: DependencyTable = args.flags.dev === true ? "dev-dependencies" : "dependencies";
  const fields = {
    git: spec.source,
    ref: spec.ref === "" ? undefined : spec.ref,
    version,
    subpath: spec.subpath === "." ? undefined : spec.subpath,
  };

  const edited = add_dependency(loaded.project.file, loaded.project.text, table, spec.alias, fields);
  if (!edited.ok) {
    return { exit_code: 1, output: render_edit_diagnostics(loaded.project.file, loaded.project.text, edited.diagnostics) };
  }
  const parsed = parse_manifest(loaded.project.file, edited.text);
  if (!parsed.ok) {
    return { exit_code: 1, output: render_edit_diagnostics(loaded.project.file, edited.text, parsed.diagnostics) };
  }

  const resolved = resolve_graph(parsed.manifest, edited.text, cache_root());
  if (!resolved.ok) {
    return {
      exit_code: 1,
      output: render_edit_diagnostics(loaded.project.file, edited.text, resolved.diagnostics),
    };
  }

  const written = write_manifest_atomic(loaded.project.file, edited.text);
  if (!written.ok) return { exit_code: 1, output: "error: no se pudo escribir pengu.toml: " + written.message };
  try {
    write_lock_file(loaded.project.root, resolved.result.lock);
  } catch (error) {
    return { exit_code: 1, output: "error: no se pudo escribir pengu.lock: " + String(error) };
  }

  const id =
    resolved.result.lock.root_requires.get(spec.alias) ??
    resolved.result.lock.root_dev_requires.get(spec.alias);
  const pkg = id === undefined ? undefined : resolved.result.lock.packages.get(id);
  const ref = pkg === undefined || pkg.ref === "" ? "(default)" : pkg.ref;
  const shown_version = pkg === undefined || pkg.version === "" ? "" : pkg.version + " ";
  return {
    exit_code: 0,
    output: "✓ " + spec.alias + " " + shown_version + ref + " → " + (pkg?.commit.slice(0, 12) ?? "resuelto"),
  };
}

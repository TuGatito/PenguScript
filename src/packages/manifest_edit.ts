// Operaciones con validación sobre el manifiesto: upsert, borrado y cambio de
// ref. Nada se escribe aquí: los comandos deciden cuándo persistir.

import { renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Diagnostic } from "../diagnostics/diagnostic.ts";
import { error as make_error } from "../diagnostics/diagnostic.ts";
import { CODES } from "../diagnostics/codes.ts";
import { make_source, span_from } from "../util/span.ts";
import type { DependencyInfo } from "../project/manifest.ts";
import { parse_manifest } from "../project/manifest.ts";
import type { DependencyFields, DependencyTable } from "../project/toml_edit.ts";
import { remove_dependency, set_dependency_ref, upsert_dependency } from "../project/toml_edit.ts";

export interface DependencyLocation {
  readonly table: DependencyTable;
  readonly dependency: DependencyInfo;
}

export type ManifestEditOutcome =
  | {
      readonly ok: true;
      readonly text: string;
      readonly changed: boolean;
      readonly table: DependencyTable;
    }
  | { readonly ok: false; readonly diagnostics: readonly Diagnostic[] };

function empty_error(file: string, text: string, code: string, message: string, ...notes: string[]): Diagnostic {
  return make_error(code, message, span_from(make_source(file, text), 0, 0), ...notes);
}

function locate(manifest: ReturnType<typeof parse_manifest>, alias: string, dev?: boolean): DependencyLocation | undefined {
  if (!manifest.ok) return undefined;
  if (dev === true) {
    const dependency = manifest.manifest.dev_dependencies.get(alias);
    return dependency === undefined ? undefined : { table: "dev-dependencies", dependency };
  }
  const runtime = manifest.manifest.dependencies.get(alias);
  if (runtime !== undefined) return { table: "dependencies", dependency: runtime };
  const dependency = manifest.manifest.dev_dependencies.get(alias);
  return dependency === undefined ? undefined : { table: "dev-dependencies", dependency };
}

export function add_dependency(
  file: string,
  text: string,
  table: DependencyTable,
  alias: string,
  fields: DependencyFields,
): ManifestEditOutcome {
  const parsed = parse_manifest(file, text);
  if (!parsed.ok) return { ok: false, diagnostics: parsed.diagnostics };
  const other_table: DependencyTable = table === "dependencies" ? "dev-dependencies" : "dependencies";
  const other = locate(parsed, alias, other_table === "dev-dependencies");
  if (other !== undefined && other.table === other_table) {
    return {
      ok: false,
      diagnostics: [
        make_error(
          CODES.dependency_conflict,
          "la dependencia «" + alias + "» ya existe en [" + other_table + "]",
          other.dependency.span,
          "elimínala antes de moverla a [" + table + "]",
        ),
      ],
    };
  }

  const edited = upsert_dependency(file, text, table, alias, fields);
  if (!edited.ok) return edited;
  const reparsed = parse_manifest(file, edited.text);
  if (!reparsed.ok) return { ok: false, diagnostics: reparsed.diagnostics };
  return { ok: true, text: edited.text, changed: edited.changed, table };
}

export function remove_dependency_edit(
  file: string,
  text: string,
  alias: string,
  dev: boolean,
): ManifestEditOutcome {
  const parsed = parse_manifest(file, text);
  if (!parsed.ok) return { ok: false, diagnostics: parsed.diagnostics };
  const location = locate(parsed, alias, dev ? true : undefined);
  if (location === undefined) {
    return {
      ok: false,
      diagnostics: [
        empty_error(
          file,
          text,
          CODES.manifest_invalid,
          "no existe la dependencia «" + alias + "»" + (dev ? " en [dev-dependencies]" : ""),
        ),
      ],
    };
  }
  const edited = remove_dependency(file, text, location.table, alias);
  if (!edited.ok) return edited;
  const reparsed = parse_manifest(file, edited.text);
  if (!reparsed.ok) return { ok: false, diagnostics: reparsed.diagnostics };
  return { ok: true, text: edited.text, changed: edited.changed, table: location.table };
}

export function set_dependency_ref_edit(
  file: string,
  text: string,
  alias: string,
  ref: string,
): ManifestEditOutcome {
  const parsed = parse_manifest(file, text);
  if (!parsed.ok) return { ok: false, diagnostics: parsed.diagnostics };
  const location = locate(parsed, alias);
  if (location === undefined) {
    return {
      ok: false,
      diagnostics: [empty_error(file, text, CODES.manifest_invalid, "no existe la dependencia «" + alias + "»")],
    };
  }
  const edited = set_dependency_ref(file, text, location.table, alias, ref);
  if (!edited.ok) return edited;
  const reparsed = parse_manifest(file, edited.text);
  if (!reparsed.ok) return { ok: false, diagnostics: reparsed.diagnostics };
  return { ok: true, text: edited.text, changed: edited.changed, table: location.table };
}

export function write_manifest_atomic(file: string, text: string): { readonly ok: true } | { readonly ok: false; message: string } {
  const temporary = join(dirname(file), "." + basename(file) + ".tmp-" + process.pid);
  try {
    writeFileSync(temporary, text, "utf8");
    renameSync(temporary, file);
    return { ok: true };
  } catch (error) {
    try {
      unlinkSync(temporary);
    } catch {
      // El temporal pudo no haberse creado.
    }
    return { ok: false, message: String(error) };
  }
}

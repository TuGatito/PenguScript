// Resolución del archivo de entrada de un proyecto PenguScript.
//
// Sin argumentos, un comando busca el pengu.toml más cercano y usa su entry;
// si no hay proyecto, cae en main.pengu como antes. Un manifiesto inválido se
// reporta con su propio diagnóstico en vez de caer en silencio a main.pengu.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { Diagnostic } from "../diagnostics/diagnostic.ts";
import { render_diagnostics } from "../diagnostics/render.ts";
import type { Manifest } from "../project/manifest.ts";
import { parse_manifest } from "../project/manifest.ts";
import { find_project_root } from "../project/paths.ts";
import type { Source } from "../util/span.ts";

export interface EntryFailure {
  readonly diagnostics: readonly Diagnostic[];
  readonly source: Source;
}

export type EntryResolution =
  | { readonly ok: true; readonly file: string; readonly manifest?: Manifest }
  | { readonly ok: false; readonly failure: EntryFailure };

function project_entry(root: string): EntryResolution | undefined {
  const manifest_path = join(root, "pengu.toml");
  if (!existsSync(manifest_path)) return undefined;
  let text: string;
  try {
    text = readFileSync(manifest_path, "utf8");
  } catch {
    return undefined;
  }
  const parsed = parse_manifest(manifest_path, text);
  if (!parsed.ok) {
    return { ok: false, failure: { diagnostics: parsed.diagnostics, source: parsed.source } };
  }
  return { ok: true, file: join(root, parsed.manifest.package.entry), manifest: parsed.manifest };
}

export function resolve_entry(positionals: readonly string[]): EntryResolution {
  const explicit = positionals[0];
  if (explicit !== undefined) return { ok: true, file: resolve(explicit) };
  const root = find_project_root(process.cwd());
  const found = project_entry(root);
  if (found !== undefined) return found;
  return { ok: true, file: resolve(dirname(join(root, "x")), "main.pengu") };
}

export function render_entry_failure(failure: EntryFailure, color: boolean): string {
  const sources = new Map<string, Source>([[failure.source.file, failure.source]]);
  return render_diagnostics(failure.diagnostics, sources, { color });
}

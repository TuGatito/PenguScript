// Lectura compartida de un proyecto para add/remove/update.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { find_project_root } from "../project/paths.ts";
import { parse_manifest } from "../project/manifest.ts";
import type { Manifest } from "../project/manifest.ts";
import type { Diagnostic } from "../diagnostics/diagnostic.ts";
import { render_diagnostics } from "../diagnostics/render.ts";
import { make_source } from "../util/span.ts";

export interface ProjectManifest {
  readonly root: string;
  readonly file: string;
  readonly text: string;
  readonly manifest: Manifest;
}

export type ProjectLoad =
  | { readonly ok: true; readonly project: ProjectManifest }
  | { readonly ok: false; readonly output: string };

export function load_project(cwd: string): ProjectLoad {
  const root = find_project_root(cwd);
  const file = join(root, "pengu.toml");
  if (!existsSync(file)) return { ok: false, output: "error: no hay pengu.toml; ejecuta pengu init" };
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return { ok: false, output: "error: no se pudo leer pengu.toml" };
  }
  const parsed = parse_manifest(file, text);
  if (!parsed.ok) {
    return {
      ok: false,
      output: render_diagnostics(parsed.diagnostics, new Map([[file, parsed.source]])),
    };
  }
  return { ok: true, project: { root, file, text, manifest: parsed.manifest } };
}

export function render_edit_diagnostics(file: string, text: string, diagnostics: readonly Diagnostic[]): string {
  return render_diagnostics(diagnostics, new Map([[file, make_source(file, text)]]));
}

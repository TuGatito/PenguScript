// Enlaces y lentes: los `invoke` se pueden abrir y `main` se puede ejecutar
// desde el editor.

import { resolve } from "node:path";
import type { FileAnalysis, ProjectState } from "./project.ts";
import type { LspRange } from "./features.ts";
import { file_uri } from "./navigation.ts";
import { to_lsp_range } from "./features.ts";
import { find_project_root, read_source, resolve_module_file, resolve_module_spec } from "../project/paths.ts";
import { package_of } from "../project/layout.ts";
import type { ManifestTarget } from "../project/manifest.ts";

export interface DocumentLink {
  readonly range: LspRange;
  readonly target: string;
  readonly tooltip?: string;
}

// Cada `invoke "ruta"` enlaza con el archivo que resuelve, si existe.
export function document_links(file: FileAnalysis): DocumentLink[];
export function document_links(project: ProjectState, file: FileAnalysis): DocumentLink[];
export function document_links(project_or_file: ProjectState | FileAnalysis, maybe_file?: FileAnalysis): DocumentLink[] {
  const project = maybe_file === undefined ? undefined : (project_or_file as ProjectState);
  const file = maybe_file ?? (project_or_file as FileAnalysis);
  const links: DocumentLink[] = [];
  const root = find_project_root(file.file);
  const owner = project?.layout === undefined ? undefined : (package_of(project.layout, file.file) ?? project.layout.root);
  for (const decl of file.program.decls) {
    if (decl.kind !== "invoke_decl") continue;
    let resolved: string | undefined;
    if (project?.layout !== undefined && owner !== undefined) {
      const target: ManifestTarget = owner.manifest.package.kind === "js" ? "js" : "cpp";
      const result = resolve_module_spec({
        from_file: file.file,
        spec: decl.path,
        package: owner,
        layout: project.layout,
        target,
      });
      resolved = result.ok ? result.file : undefined;
    } else {
      resolved = resolve_module_file(file.file, decl.path, root);
    }
    // Los módulos empotrados no tienen archivo que abrir.
    if (resolved === undefined || read_source(resolved) !== undefined) continue;
    links.push({
      range: to_lsp_range(file.source, decl.span),
      target: file_uri(resolve(resolved)),
      tooltip: `Abrir ${decl.path}`,
    });
  }
  return links;
}

export interface CodeLens {
  readonly range: LspRange;
  readonly command: { readonly title: string; readonly command: string; readonly arguments?: readonly unknown[] };
}

// Lente sobre `main` para ejecutar el archivo sin salir del editor.
export function code_lenses(file: FileAnalysis): CodeLens[] {
  const lenses: CodeLens[] = [];
  for (const [name, fn] of file.module.functions) {
    if (name !== "main") continue;
    lenses.push({
      range: to_lsp_range(file.source, fn.span),
      command: { title: "▶ Ejecutar", command: "pengu.runFile", arguments: [file.file] },
    });
  }
  return lenses;
}

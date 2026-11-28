// Escritura de una plantilla en disco. Comprueba todos los destinos antes de
// escribir para no dejar un proyecto a medias.

import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { is_package_name } from "../project/manifest.ts";
import { render_template, template_instructions } from "./registry.ts";
import type { TemplateFile, TemplateKind } from "./types.ts";

export interface ScaffoldOptions {
  readonly target: string;
  readonly name: string;
  readonly version: string;
  readonly kind: TemplateKind;
}

export type ScaffoldResult =
  | { readonly ok: true; readonly files: readonly TemplateFile[] }
  | { readonly ok: false; readonly message: string };

export function format_scaffold(kind: TemplateKind, target: string, files: readonly TemplateFile[]): string {
  return [
    "Plantilla «" + kind + "» creada en " + target,
    ...files.map((file) => "  " + file.path),
    "",
    template_instructions(kind),
  ].join("\n");
}

export function scaffold_project(options: ScaffoldOptions): ScaffoldResult {
  if (!is_package_name(options.name)) {
    return {
      ok: false,
      message: "nombre no válido: usa minúsculas, números, «-» o «_» y empieza por letra",
    };
  }
  if (existsSync(options.target) && statSync(options.target).isFile()) {
    return { ok: false, message: "«" + options.target + "» ya existe y no es un directorio" };
  }

  const realm = options.name.replace(/-/g, "_");
  const files = render_template(options.kind, {
    name: options.name,
    version: options.version,
    realm,
  });

  for (const file of files) {
    const destination = join(options.target, file.path);
    if (existsSync(destination)) {
      return { ok: false, message: "ya existe «" + destination + "»" };
    }
  }

  try {
    for (const file of files) {
      const destination = join(options.target, file.path);
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, file.text, "utf8");
    }
  } catch (error) {
    return { ok: false, message: "no se pudo escribir la plantilla: " + String(error) };
  }

  return { ok: true, files };
}

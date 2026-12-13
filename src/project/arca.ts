// Catálogo de recursos embebidos de Arca.
//
// El escaneo es determinista y no sigue enlaces simbólicos: la misma carpeta
// produce siempre el mismo orden, el mismo digest y los mismos diagnósticos.

import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, relative, resolve, sep } from "node:path";
import type { Diagnostic } from "../diagnostics/diagnostic.ts";
import { error as make_error } from "../diagnostics/diagnostic.ts";
import { CODES } from "../diagnostics/codes.ts";
import type { ArcaInfo } from "./manifest.ts";

export interface ArcaEntry {
  /** Ruta lógica relativa, normalizada a NFC y separada por `/`. */
  readonly name: string;
  /** Ruta absoluta del archivo en disco. */
  readonly path: string;
  readonly size: number;
  /** SHA-256 en hexadecimal minúsculas. */
  readonly sha256: string;
}

export interface ArcaCatalog {
  readonly root: string;
  readonly dir: string;
  readonly entries: readonly ArcaEntry[];
  /** SHA-256 del catálogo completo, independiente del orden de `readdir`. */
  readonly digest: string;
}

export type ArcaScan =
  | { readonly ok: true; readonly catalog: ArcaCatalog }
  | { readonly ok: false; readonly diagnostics: readonly Diagnostic[] };

function error(info: ArcaInfo, message: string, ...notes: string[]): Diagnostic {
  return make_error(CODES.arca_asset_invalid, message, info.span, ...notes);
}

function catalog_error(info: ArcaInfo, message: string, ...notes: string[]): Diagnostic {
  return make_error(CODES.arca_invalid, message, info.span, ...notes);
}

function sha256(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

function glob_to_regex(pattern: string): RegExp {
  let out = "";
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index]!;
    if (char === "*") {
      if (pattern[index + 1] === "*") {
        index += 1;
        if (pattern[index + 1] === "/") {
          index += 1;
          out += "(?:.*/)?";
        } else {
          out += ".*";
        }
      } else {
        out += "[^/]*";
      }
      continue;
    }
    if (char === "?") {
      out += "[^/]";
      continue;
    }
    out += char.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
  }
  return new RegExp("^" + out + "$");
}

function glob_matches(pattern: string, name: string): boolean {
  if (pattern.includes("/")) return glob_to_regex(pattern).test(name);
  return glob_to_regex(pattern).test(basename(name));
}

function excluded(name: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => glob_matches(pattern, name));
}

function valid_utf8_path(value: string): boolean {
  return !value.includes("\uFFFD");
}

function to_entry(root: string, path: string, name: string): ArcaEntry | undefined {
  let data: Buffer;
  try {
    data = readFileSync(path);
  } catch {
    return undefined;
  }
  return { name, path: resolve(root, path), size: data.length, sha256: sha256(data) };
}

export function scan_arca(root: string, info: ArcaInfo): ArcaScan {
  const project_root = resolve(root);
  const dir = resolve(project_root, info.dir);
  if (dir !== project_root && !dir.startsWith(project_root + sep)) {
    return {
      ok: false,
      diagnostics: [catalog_error(info, "la carpeta de [arca] queda fuera del proyecto", "usa una ruta relativa sin «..»")],
    };
  }
  let dir_stat;
  try {
    dir_stat = lstatSync(dir);
  } catch {
    return {
      ok: false,
      diagnostics: [catalog_error(info, "no existe la carpeta de recursos «" + info.dir + "»", "crea la carpeta o ajusta [arca].dir")],
    };
  }
  if (dir_stat.isSymbolicLink()) {
    return {
      ok: false,
      diagnostics: [catalog_error(info, "la carpeta de [arca] no puede ser un enlace simbólico", "usa una carpeta real dentro del proyecto")],
    };
  }
  if (!dir_stat.isDirectory()) {
    return {
      ok: false,
      diagnostics: [catalog_error(info, "«" + info.dir + "» no es una carpeta", "ajusta [arca].dir")],
    };
  }
  for (const pattern of info.exclude) {
    if (pattern.length === 0 || pattern.includes("\\") || pattern.startsWith("/") || pattern.includes("\uFFFD")) {
      return {
        ok: false,
        diagnostics: [catalog_error(info, "patrón de exclusión inválido: «" + pattern + "»", "usa globs con «/», «*», «?» o «**»")],
      };
    }
  }

  const entries: ArcaEntry[] = [];
  const names = new Map<string, string>();
  const folded = new Map<string, string>();
  const diagnostics: Diagnostic[] = [];

  const walk = (absolute: string, logical: string): void => {
    let children;
    try {
      children = readdirSync(absolute, { withFileTypes: true, encoding: "utf8" });
    } catch {
      diagnostics.push(error(info, "no se puede leer la carpeta «" + logical + "»", "revisa permisos"));
      return;
    }
    children.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
    for (const child of children) {
      const child_logical = logical.length === 0 ? child.name : logical + "/" + child.name;
      if (excluded(child_logical, info.exclude)) continue;
      if (!valid_utf8_path(child.name)) {
        diagnostics.push(error(info, "nombre de recurso no UTF-8 en «" + child_logical + "»", "renombra el archivo"));
        continue;
      }
      const normalized = child_logical.normalize("NFC");
      const absolute_child = resolve(absolute, child.name);
      let stat;
      try {
        stat = lstatSync(absolute_child);
      } catch {
        diagnostics.push(error(info, "no se puede leer «" + normalized + "»", "revisa permisos"));
        continue;
      }
      if (stat.isSymbolicLink()) {
        diagnostics.push(error(info, "el recurso «" + normalized + "» es un enlace simbólico", "Arca no sigue enlaces; copia el archivo real"));
        continue;
      }
      if (stat.isDirectory()) {
        walk(absolute_child, normalized);
        continue;
      }
      if (!stat.isFile()) {
        diagnostics.push(error(info, "el recurso «" + normalized + "» no es un archivo regular", "solo se admiten archivos regulares"));
        continue;
      }
      const previous = names.get(normalized);
      if (previous !== undefined) {
        diagnostics.push(error(info, "nombre de recurso duplicado: «" + normalized + "»", "renombra uno de los archivos"));
        continue;
      }
      const folded_name = normalized.toLowerCase();
      const folded_previous = folded.get(folded_name);
      if (folded_previous !== undefined && folded_previous !== normalized) {
        diagnostics.push(
          error(
            info,
            "colisión de mayúsculas en recursos: «" + folded_previous + "» y «" + normalized + "»",
            "usa nombres que no difieran solo en mayúsculas/minúsculas",
          ),
        );
        continue;
      }
      names.set(normalized, normalized);
      folded.set(folded_name, normalized);
      const entry = to_entry(project_root, absolute_child, normalized);
      if (entry === undefined) {
        diagnostics.push(error(info, "no se puede leer el recurso «" + normalized + "»", "revisa permisos"));
        continue;
      }
      entries.push(entry);
    }
  };

  walk(dir, "");
  if (diagnostics.length > 0) return { ok: false, diagnostics };

  entries.sort((left, right) => Buffer.compare(Buffer.from(left.name, "utf8"), Buffer.from(right.name, "utf8")));
  const catalog_text = entries.map((entry) => entry.name + "\0" + entry.sha256 + "\0" + entry.size + "\n").join("");
  return {
    ok: true,
    catalog: { root: project_root, dir: info.dir, entries, digest: sha256(catalog_text) },
  };
}

/** Ruta lógica usada por el runtime; nunca incluye la raíz del proyecto. */
export function arca_relative_name(root: string, path: string): string {
  return relative(root, path).split(sep).join("/");
}

// Auditoría de la metadata `[binding]`: fija el upstream y verifica lo que
// está en disco. No descarga fuentes ni regenera `.d.pengu`.

import { existsSync, lstatSync } from "node:fs";
import { join } from "node:path";
import type { BindingInfo, GeneratedBindingFile, UpstreamInfo } from "../project/manifest.ts";
import type { Diagnostic } from "../diagnostics/diagnostic.ts";
import { error as make_error } from "../diagnostics/diagnostic.ts";
import { CODES } from "../diagnostics/codes.ts";
import { sha256_file, tree_checksum } from "./checksum.ts";

export interface BindingAudit {
  readonly diagnostics: readonly Diagnostic[];
  readonly summary: string;
}

function fail(message: string, span: Diagnostic["span"], ...notes: string[]): Diagnostic {
  return make_error(CODES.binding_integrity, message, span, ...notes);
}

function hash_error(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function lstat_or_undefined(path: string): ReturnType<typeof lstatSync> | undefined {
  try {
    return lstatSync(path);
  } catch {
    return undefined;
  }
}

function upstream_label(upstream: UpstreamInfo): string {
  return upstream.id === ""
    ? "«" + upstream.upstream + "»"
    : "«" + upstream.upstream + "» (id «" + upstream.id + "»)";
}

function upstream_field(upstream: UpstreamInfo): string {
  return upstream.id === "" ? "[binding]" : "[binding.upstreams." + upstream.id + "]";
}

function audit_vendored(root: string, upstream: UpstreamInfo): Diagnostic | undefined {
  if (upstream.vendored === "") return undefined;
  const directory = join(root, upstream.vendored);
  const field = upstream_field(upstream);
  if (!existsSync(directory)) {
    return fail(
      "falta el árbol vendorizado de " + upstream_label(upstream),
      upstream.span,
      "ruta: " + upstream.vendored,
      "vendoriza la fuente upstream o corrige " + field + ".vendored",
    );
  }
  const stat = lstat_or_undefined(directory);
  if (stat === undefined) {
    return fail(
      "no se pudo inspeccionar el árbol vendorizado de " + upstream_label(upstream),
      upstream.span,
      "ruta: " + upstream.vendored,
      "revisa permisos y la ruta",
    );
  }
  if (!stat.isDirectory()) {
    return fail(
      "el árbol vendorizado de " + upstream_label(upstream) + " no es un directorio",
      upstream.span,
      "ruta: " + upstream.vendored,
      "usa una copia real del directorio, no un archivo ni un enlace simbólico",
    );
  }
  let actual: string;
  try {
    actual = tree_checksum(directory);
  } catch (error) {
    return fail(
      "no se pudo leer el árbol vendorizado de " + upstream_label(upstream),
      upstream.span,
      "ruta: " + upstream.vendored,
      "detalle: " + hash_error(error),
    );
  }
  if (actual !== upstream.checksum) {
    return fail(
      "el árbol vendorizado de " + upstream_label(upstream) + " no coincide con el checksum",
      upstream.span,
      "esperado: " + upstream.checksum,
      "actual:   " + actual,
      "revisa el contenido vendorizado o actualiza " + field + ".checksum",
    );
  }
  return undefined;
}

function audit_generated(root: string, file: GeneratedBindingFile): Diagnostic | undefined {
  const path = join(root, file.path);
  if (!existsSync(path)) {
    return fail(
      "falta el archivo generado «" + file.path + "»",
      file.span,
      "regenera el archivo con pengu bindgen y declara su checksum en [binding.generated]",
    );
  }
  const stat = lstat_or_undefined(path);
  if (stat === undefined) {
    return fail(
      "no se pudo inspeccionar el archivo generado «" + file.path + "»",
      file.span,
      "revisa permisos y la ruta",
    );
  }
  if (!stat.isFile()) {
    return fail(
      "el archivo generado «" + file.path + "» no es un archivo regular",
      file.span,
      "usa un archivo real, no un directorio ni un enlace simbólico",
    );
  }
  let actual: string;
  try {
    actual = sha256_file(path);
  } catch (error) {
    return fail(
      "no se pudo leer el archivo generado «" + file.path + "»",
      file.span,
      "detalle: " + hash_error(error),
    );
  }
  if (actual !== file.checksum) {
    return fail(
      "el archivo generado «" + file.path + "» no coincide con su checksum",
      file.span,
      "esperado: " + file.checksum,
      "actual:   " + actual,
      "regenera el archivo con pengu bindgen y actualiza su checksum",
    );
  }
  return undefined;
}

export function audit_binding(root: string, binding: BindingInfo): BindingAudit {
  const diagnostics: Diagnostic[] = [];
  const simple =
    binding.upstreams.length === 1 &&
    binding.upstreams[0]?.id === "" &&
    binding.upstream !== "";
  const statuses: string[] = [];
  for (const upstream of binding.upstreams) {
    const invalid = audit_vendored(root, upstream);
    if (invalid !== undefined) diagnostics.push(invalid);
    const state =
      upstream.vendored === ""
        ? "checksum de upstream declarativo (no se descarga)"
        : "árbol vendorizado íntegro";
    statuses.push(simple ? state : upstream.upstream + " " + upstream.version + " (" + state + ")");
  }

  let generated_ok = 0;
  for (const file of binding.generated) {
    const invalid = audit_generated(root, file);
    if (invalid !== undefined) diagnostics.push(invalid);
    else generated_ok += 1;
  }

  const generated_summary =
    generated_ok + "/" + binding.generated.length + " archivo(s) generado(s) íntegro(s)";
  const summary = simple
    ? "binding «" + binding.upstream + "» " + binding.version + ": " + statuses[0] + "; " + generated_summary
    : "binding multi-upstream: " + statuses.join("; ") + "; " + generated_summary;
  return { diagnostics, summary };
}

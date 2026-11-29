// Validación del backend elegido.
//
// El checker no sabe de backends: `host` y `std/js/*` son semánticamente
// válidos siempre. Pero el backend C++20 no puede representar un objeto del
// navegador, así que la compilación a C++ rechaza el programa con E0518 antes
// de generar código (con un mensaje que dice qué hacer), en vez de fallar con
// un error de emisión o un tipo C++ inexistente.

import type { DiagnosticSink } from "../diagnostics/sink.ts";
import { CODES } from "../diagnostics/codes.ts";
import { error } from "../diagnostics/diagnostic.ts";
import type { Target } from "./target.ts";
import type { ProgramUnit } from "../codegen/cpp_module.ts";
import type { Span } from "../util/span.ts";
import { resolve } from "node:path";
import type { ProjectLayout } from "../project/layout.ts";
import { package_of } from "../project/layout.ts";

const HOST_MODULE_PREFIX = "std/js/";

export function is_host_module(path: string): boolean {
  return path.startsWith(HOST_MODULE_PREFIX) || path.includes(`/${HOST_MODULE_PREFIX}`);
}

// Un módulo usa el host si lo invoca o si él mismo es parte de `std/js/`.
function uses_host(unit: ProgramUnit): { paths: string[]; span: Span } | undefined {
  if (is_host_module(unit.module.file)) return undefined;
  const paths: string[] = [];
  let first: Span | undefined;
  for (const info of unit.module.imports.values()) {
    if (!is_host_module(info.path)) continue;
    paths.push(display_path(info.path));
    first = first ?? info.span;
  }
  if (paths.length === 0 || first === undefined) return undefined;
  return { paths, span: first };
}

// Ruta legible: `std/js/dom` en vez de la ruta absoluta del bundle.
function display_path(path: string): string {
  const marker = `/${HOST_MODULE_PREFIX}`;
  const cut = path.indexOf(marker);
  return cut < 0 ? path : HOST_MODULE_PREFIX + path.slice(cut + marker.length);
}

function layer_error(
  unit: ProgramUnit,
  target: Target,
  layout: ProjectLayout,
): { message: string; note: string } | undefined {
  const pkg = package_of(layout, unit.module.file);
  if (pkg === undefined) return undefined;
  const kind = pkg.manifest.package.kind;
  if (kind === "cpp" && target === "js") {
    return {
      message: "el paquete «" + pkg.name + "» solo tiene capa C++ y se está compilando con «--target js»",
      note: "usa «--target cpp» o un paquete js/hybrid",
    };
  }
  if (kind === "js" && target === "cpp") {
    return {
      message: "el paquete «" + pkg.name + "» solo tiene capa JS y se está compilando con «--target cpp»",
      note: "usa «--target js» o un paquete cpp/hybrid",
    };
  }
  const file = resolve(unit.module.file);
  for (const layer of ["cpp", "js"] as const) {
    if (layer === target) continue;
    const entry = pkg.manifest.targets.get(layer)?.entry;
    if (entry !== undefined && resolve(pkg.root, entry) === file) {
      return {
        message: "la capa «" + layer + "» de «" + pkg.name + "» no se puede compilar con «--target " + target + "»",
        note: "usa «--target " + layer + "» o invoca el núcleo del paquete",
      };
    }
  }
  return undefined;
}

export function validate_target(
  units: readonly ProgramUnit[],
  target: Target,
  sink: DiagnosticSink,
  layout?: ProjectLayout,
): void {
  if (layout !== undefined) {
    const seen = new Set<string>();
    for (const unit of units) {
      const failure = layer_error(unit, target, layout);
      if (failure === undefined || seen.has(unit.module.file)) continue;
      seen.add(unit.module.file);
      sink.add(error(CODES.package_layer, failure.message, unit.program.span, failure.note));
    }
  }
  if (target !== "cpp") return;
  const seen = new Set<string>();
  for (const unit of units) {
    const used = uses_host(unit);
    if (used === undefined) continue;
    const key = `${unit.module.file}\0${used.paths.join(",")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const lista = used.paths.map((path) => `«${path}»`).join(", ");
    const verbo = used.paths.length === 1 ? "describe" : "describen";
    sink.add(
      error(
        CODES.host_unsupported_target,
        `${lista} ${verbo} objetos de JavaScript: no se puede compilar con «--target cpp»`,
        used.span,
        "compila con «pengu build --target js» o quita esos «invoke»",
        "el backend C++20 no tiene DOM, Canvas, Storage ni Promise",
      ),
    );
  }
}

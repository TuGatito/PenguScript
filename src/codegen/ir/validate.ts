// Validación estructural de LIR, independiente del target.

import type { IrInternalIssue } from "../../ir/semantic/ir.ts";
import type { LirModule } from "./model.ts";
import { LIR_FORMAT, LIR_VERSION } from "./model.ts";

export interface LirValidateOptions {
  // Exige que todas las funciones puedan emitirse sin operaciones opacas.
  readonly require_codegen_ready?: boolean;
}

export function validate_lir(module: LirModule, options: LirValidateOptions = {}): readonly IrInternalIssue[] {
  const issues: IrInternalIssue[] = [];
  const issue = (path: string, message: string): void => {
    issues.push({ path, message });
  };
  if (module.format !== LIR_FORMAT) issue("$.format", `formato LIR inesperado: ${String(module.format)}`);
  if (module.version !== LIR_VERSION) issue("$.version", `versión LIR no soportada: ${String(module.version)}`);
  const function_ids = new Set<string>();
  module.functions.forEach((fn, index) => {
    const base = `$.functions[${index}]`;
    if (function_ids.has(fn.id)) issue(`${base}.id`, `función LIR duplicada «${fn.id}»`);
    function_ids.add(fn.id);
    if (fn.blocks.length === 0) issue(`${base}.blocks`, "la función no tiene bloques");
    const block_ids = new Set<number>();
    for (const block of fn.blocks) {
      if (block_ids.has(block.id)) issue(`${base}.blocks`, `bloque duplicado ${block.id}`);
      block_ids.add(block.id);
    }
    if (!block_ids.has(fn.entry)) issue(`${base}.entry`, `bloque de entrada inexistente ${fn.entry}`);
    const place_ids = new Set(fn.places.map((place) => place.id));
    for (const block of fn.blocks) {
      for (const cleanup of block.cleanup) {
        for (const place of cleanup.places) {
          if (!place_ids.has(place)) issue(`${base}.blocks`, `drop sobre lugar inexistente ${place}`);
        }
      }
    }
    if (options.require_codegen_ready === true && fn.codegen_blockers.length > 0) {
      issue(`${base}.codegen_blockers`, `la función aún no es emitible: ${fn.codegen_blockers.join("; ")}`);
    }
  });
  return issues;
}

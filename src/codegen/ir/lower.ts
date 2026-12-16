// Lowering VerifiedModule → LIR target-neutral.
//
// Conserva el CFG y las instrucciones verificadas, adjunta el plan de drops
// por bloque y calcula los bloqueos de emisión (operaciones opacas,
// funciones incompletas, efectos sin operación verificada). No decide
// seguridad ni consulta el HIR.

import type { DropPlanEntry, Rvalue, SemanticFunction, SemanticInstruction, VerifiedModule } from "../../ir/semantic/ir.ts";
import { LIR_FORMAT, LIR_VERSION } from "./model.ts";
import type { LirBlock, LirCleanup, LirFunction, LirLowerResult, LirModule } from "./model.ts";

function rvalue_blockers(rvalue: Rvalue, out: string[]): void {
  switch (rvalue.kind) {
    case "opaque":
      out.push(`rvalue opaco: ${rvalue.description}`);
      for (const operand of rvalue.operands) void operand;
      return;
    case "call":
      for (const arg of rvalue.args) void arg;
      return;
    case "aggregate":
      return;
    case "string":
      return;
    case "binary":
    case "unary":
    case "place":
    case "literal":
      return;
  }
}

function instruction_blockers(instruction: SemanticInstruction, out: string[]): void {
  switch (instruction.kind) {
    case "init":
    case "assign":
      rvalue_blockers(instruction.rvalue, out);
      return;
    case "effect":
      // Un `effect` sin operación semántica no es emitible todavía; evita que
      // un `defer` o una operación desconocida se conviertan en no-op.
      out.push(`efecto sin operación verificada: ${instruction.description}`);
      return;
    case "storage_live":
    case "storage_dead":
    case "copy":
    case "move":
    case "drop":
    case "borrow":
    case "end_borrow":
    case "use":
    case "suspend":
      return;
  }
}

function cleanup_for(entries: readonly DropPlanEntry[], block: number): readonly LirCleanup[] {
  const result: LirCleanup[] = [];
  for (const entry of entries) {
    if (entry.block !== block) continue;
    if (entry.at === "return") {
      result.push({ block, trigger: "return", at: null, places: entry.places });
    } else {
      result.push({ block, trigger: "instruction", at: entry.at, places: entry.places });
    }
  }
  return result;
}

function lower_function(fn: SemanticFunction, verified: VerifiedModule): LirFunction {
  const blockers: string[] = [];
  if (!fn.type_complete) blockers.push("función con tipos incompletos (type_complete=false)");
  for (const block of fn.blocks) {
    for (const instruction of block.instructions) instruction_blockers(instruction, blockers);
  }
  const plans = verified.drop_plans.get(fn.id) ?? [];
  const blocks: LirBlock[] = fn.blocks.map((block) => ({
    id: block.id,
    label: block.label,
    instructions: block.instructions,
    terminator: block.terminator,
    cleanup: cleanup_for(plans, block.id),
  }));
  if (blocks.length === 0) blockers.push("función sin bloques");
  return {
    id: fn.id,
    name: fn.name,
    symbol: fn.symbol,
    params: fn.params,
    result: fn.result,
    locals: fn.locals,
    places: fn.places,
    blocks,
    entry: fn.entry,
    is_unsafe: fn.is_unsafe,
    is_async: fn.is_async,
    boundaries: fn.boundaries,
    type_complete: fn.type_complete,
    codegen_blockers: [...new Set(blockers)],
    contract: verified.contracts.contracts.get(fn.id),
  };
}

export function lower_verified_to_lir(verified: VerifiedModule): LirLowerResult {
  const module: LirModule = {
    format: LIR_FORMAT,
    version: LIR_VERSION,
    file: verified.module.file,
    symbols: verified.module.symbols,
    functions: verified.module.functions.map((fn) => lower_function(fn, verified)),
  };
  return { module, cleanup: verified.drop_plans };
}

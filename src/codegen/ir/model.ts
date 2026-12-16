// Modelo LIR target-neutral.
//
// Se deriva exclusivamente de VerifiedModule (CFG, lugares, instrucciones,
// contratos y planes de drops). No depende de HIR, del AST fuente ni de la
// sintaxis de C++/JS. Es la entrada prevista de los emisores de target.

import type {
  BlockId,
  BoundaryKind,
  DropPlanEntry,
  FunctionContract,
  FunctionId,
  LocalId,
  PlaceId,
  SemanticInstruction,
  SemanticLocal,
  SemanticParam,
  SemanticPlace,
  SemanticSymbol,
  SemanticTerminator,
  SymbolId,
} from "../../ir/semantic/ir.ts";
import type { PenguType } from "../../semantic/types.ts";

export const LIR_FORMAT = "pengu.lir" as const;
export const LIR_VERSION = 1 as const;

export interface LirCleanup {
  readonly block: BlockId;
  // "instruction": antes/después del índice indicado; "return": al salir.
  readonly trigger: "instruction" | "return";
  readonly at: number | null;
  readonly places: readonly PlaceId[];
}

export interface LirBlock {
  readonly id: BlockId;
  readonly label: string;
  readonly instructions: readonly SemanticInstruction[];
  readonly terminator: SemanticTerminator;
  readonly cleanup: readonly LirCleanup[];
}

export interface LirFunction {
  readonly id: FunctionId;
  readonly name: string;
  readonly symbol: SymbolId;
  readonly params: readonly SemanticParam[];
  readonly result: PenguType;
  readonly locals: readonly SemanticLocal[];
  readonly places: readonly SemanticPlace[];
  readonly blocks: readonly LirBlock[];
  readonly entry: BlockId;
  readonly is_unsafe: boolean;
  readonly is_async: boolean;
  readonly boundaries: readonly BoundaryKind[];
  readonly type_complete: boolean;
  // Motivos por los que aún no puede emitirse sin ambigüedad. Vacío = listo.
  readonly codegen_blockers: readonly string[];
  readonly contract: FunctionContract | undefined;
}

export interface LirModule {
  readonly format: typeof LIR_FORMAT;
  readonly version: typeof LIR_VERSION;
  readonly file: string;
  readonly symbols: readonly SemanticSymbol[];
  readonly functions: readonly LirFunction[];
}

export interface LirLowerResult {
  readonly module: LirModule;
  readonly cleanup: ReadonlyMap<FunctionId, readonly DropPlanEntry[]>;
}

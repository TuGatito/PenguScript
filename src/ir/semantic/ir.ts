// IR semántica de PenguScript (Fase 1).
//
// Esta IR es la entrada del verificador único de seguridad. Es serializable,
// versionada y explícita en lugares, proyecciones, movimientos, préstamos y
// clasificación de operaciones. El checker resuelve tipos y nombres; el
// lowering produce obligaciones; el verificador decide si son válidas.

import type { Span } from "../../util/span.ts";
import type { PenguType } from "../../semantic/types.ts";
import { is_any } from "../../semantic/types.ts";
import type { CodegenHirModule } from "./hir.ts";
import { rebuild_codegen_hir_maps } from "./hir.ts";

export const SEMANTIC_IR_FORMAT = "pengu.semantic-ir" as const;
export const SEMANTIC_IR_VERSION = 1 as const;

export type SemanticVersion = typeof SEMANTIC_IR_VERSION;
export type SemanticFormat = typeof SEMANTIC_IR_FORMAT;

export type FunctionId = string;
export type SymbolId = string;
export type LocalId = number;
export type PlaceId = number;
export type BlockId = number;
export type LoanId = number;

export type SafetyClass = "checked" | "wrapping" | "unchecked" | "unsafe";

export type BoundaryKind = "extern" | "raw" | "callback" | "static_mut" | "unsafe_block";

export type Projection =
  | { readonly kind: "field"; readonly name: string }
  | { readonly kind: "tuple_index"; readonly index: number }
  | { readonly kind: "index"; readonly index: number }
  | { readonly kind: "index_dynamic" }
  | { readonly kind: "deref" };

export type LocalKind = "param" | "local" | "temp" | "result";

export interface SemanticLocal {
  readonly id: LocalId;
  readonly name: string;
  readonly type: PenguType;
  readonly mutable: boolean;
  readonly kind: LocalKind;
  readonly span: Span;
}

export interface SemanticPlace {
  readonly id: PlaceId;
  readonly root: LocalId;
  readonly projections: readonly Projection[];
  readonly type: PenguType;
  readonly span: Span;
}

export interface SemanticSymbol {
  readonly id: SymbolId;
  readonly name: string;
  readonly kind: "function" | "extern" | "intrinsic" | "method";
  readonly span: Span;
}

export type LiteralValue = string | number | boolean | null;

export interface CallArgument {
  readonly place: PlaceId;
  readonly mode: "value" | "shared" | "mutable";
  readonly consumes: boolean;
  readonly span: Span;
}

export type Rvalue =
  | {
    readonly kind: "literal";
    readonly value: LiteralValue;
    readonly type: PenguType;
  }
  | { readonly kind: "place"; readonly place: PlaceId }
  | {
    readonly kind: "binary";
    readonly op: string;
    readonly left: PlaceId;
    readonly right: PlaceId;
    readonly type: PenguType;
  }
  | {
    readonly kind: "unary";
    readonly op: string;
    readonly operand: PlaceId;
    readonly type: PenguType;
  }
  | {
    readonly kind: "call";
    readonly callee: string;
    readonly args: readonly CallArgument[];
    readonly type: PenguType;
    readonly boundaries: readonly BoundaryKind[];
  }
  | {
    readonly kind: "aggregate";
    readonly aggregate: "tuple" | "vector" | "map" | "set" | "new";
    readonly items: readonly PlaceId[];
    readonly type: PenguType;
  }
  | {
    readonly kind: "string";
    readonly parts: readonly { readonly text?: string; readonly place?: PlaceId }[];
    readonly type: PenguType;
  }
  | {
    readonly kind: "opaque";
    readonly description: string;
    readonly operands: readonly PlaceId[];
    readonly type: PenguType;
  };

interface InstructionBase {
  readonly span: Span;
  readonly safety: SafetyClass;
  readonly boundaries: readonly BoundaryKind[];
}

export interface StorageLiveInstruction extends InstructionBase {
  readonly kind: "storage_live";
  readonly locals: readonly LocalId[];
}

export interface StorageDeadInstruction extends InstructionBase {
  readonly kind: "storage_dead";
  readonly locals: readonly LocalId[];
}

export interface InitInstruction extends InstructionBase {
  readonly kind: "init";
  readonly place: PlaceId;
  readonly rvalue: Rvalue;
}

export interface AssignInstruction extends InstructionBase {
  readonly kind: "assign";
  readonly place: PlaceId;
  readonly rvalue: Rvalue;
}

export interface CopyInstruction extends InstructionBase {
  readonly kind: "copy";
  readonly from: PlaceId;
  readonly to: PlaceId;
}

export interface MoveInstruction extends InstructionBase {
  readonly kind: "move";
  readonly from: PlaceId;
  readonly to: PlaceId;
}

export interface DropInstruction extends InstructionBase {
  readonly kind: "drop";
  readonly place: PlaceId;
}

export interface BorrowInstruction extends InstructionBase {
  readonly kind: "borrow";
  readonly place: PlaceId;
  readonly loan: LoanId;
  readonly mutable: boolean;
}

export interface EndBorrowInstruction extends InstructionBase {
  readonly kind: "end_borrow";
  readonly loan: LoanId;
}

export interface UseInstruction extends InstructionBase {
  readonly kind: "use";
  readonly place: PlaceId;
  readonly mode: "read" | "borrow";
}

export interface EffectInstruction extends InstructionBase {
  readonly kind: "effect";
  readonly description: string;
  readonly uses: readonly PlaceId[];
}

export interface SuspendInstruction extends InstructionBase {
  readonly kind: "suspend";
  readonly reason: "await";
}

export type SemanticInstruction =
  | StorageLiveInstruction
  | StorageDeadInstruction
  | InitInstruction
  | AssignInstruction
  | CopyInstruction
  | MoveInstruction
  | DropInstruction
  | BorrowInstruction
  | EndBorrowInstruction
  | UseInstruction
  | EffectInstruction
  | SuspendInstruction;

export interface JumpTerminator {
  readonly kind: "jump";
  readonly target: BlockId;
  readonly span: Span;
}

export interface BranchTerminator {
  readonly kind: "branch";
  readonly condition: PlaceId;
  readonly then_target: BlockId;
  readonly else_target: BlockId;
  readonly span: Span;
}

export interface ReturnTerminator {
  readonly kind: "return";
  readonly value: PlaceId | null;
  readonly span: Span;
}

export interface UnreachableTerminator {
  readonly kind: "unreachable";
  readonly span: Span;
}

export type SemanticTerminator = JumpTerminator | BranchTerminator | ReturnTerminator | UnreachableTerminator;

export interface SemanticBlock {
  readonly id: BlockId;
  readonly label: string;
  readonly instructions: readonly SemanticInstruction[];
  readonly terminator: SemanticTerminator;
  readonly span: Span;
}

export interface SemanticParam {
  readonly name: string;
  readonly local: LocalId;
  readonly type: PenguType;
  readonly mutable: boolean;
  readonly span: Span;
}

export interface SemanticFunction {
  readonly id: FunctionId;
  readonly symbol: SymbolId;
  readonly name: string;
  readonly params: readonly SemanticParam[];
  readonly result: PenguType;
  readonly locals: readonly SemanticLocal[];
  readonly places: readonly SemanticPlace[];
  readonly blocks: readonly SemanticBlock[];
  readonly entry: BlockId;
  readonly span: Span;
  readonly is_unsafe: boolean;
  readonly is_async: boolean;
  readonly type_complete: boolean;
  readonly boundaries: readonly BoundaryKind[];
}

export interface SemanticIrModule {
  readonly format: SemanticFormat;
  readonly version: SemanticVersion;
  readonly file: string;
  readonly symbols: readonly SemanticSymbol[];
  readonly functions: readonly SemanticFunction[];
  // HIR tipada y congelada para el emisor; no es la autoridad de seguridad,
  // pero es la única representación de cuerpos que consume codegen.
  readonly hir?: CodegenHirModule;
}

export interface SemanticDiagnostic {
  readonly code: "E0601" | "E0602" | "E0603" | "E0604" | "E0605" | "E0606" | "E0607" | "E0608" | "E0609" | "E0610" | "E0611";
  readonly message: string;
  readonly span: Span;
  readonly function_id: FunctionId;
  readonly note?: string;
}

export interface DropEvent {
  readonly function_id: FunctionId;
  readonly block: BlockId;
  readonly place: PlaceId;
  readonly local: LocalId;
  readonly executed: boolean;
}

export interface DropPlanEntry {
  readonly block: BlockId;
  readonly at: number | "return";
  readonly places: readonly PlaceId[];
}

export interface FunctionContract {
  readonly function_id: FunctionId;
  readonly params: readonly {
    readonly index: number;
    readonly name: string;
    readonly consumed: boolean;
    readonly borrowed_shared: boolean;
    readonly borrowed_mutable: boolean;
  }[];
  readonly consumes: readonly number[];
  readonly borrows_shared: readonly number[];
  readonly borrows_mutable: readonly number[];
}

export interface ModuleContracts {
  readonly contracts: ReadonlyMap<FunctionId, FunctionContract>;
  readonly sccs: readonly (readonly FunctionId[])[];
}

declare const VERIFIED_MODULE_BRAND: unique symbol;
const VERIFIED_MODULE_RUNTIME = Symbol("pengu.verified-module");

export interface VerifiedModule {
  readonly [VERIFIED_MODULE_BRAND]: "verified";
  readonly module: SemanticIrModule;
  readonly diagnostics: readonly SemanticDiagnostic[];
  readonly drops: readonly DropEvent[];
  readonly drop_plans: ReadonlyMap<FunctionId, readonly DropPlanEntry[]>;
  readonly contracts: ModuleContracts;
  readonly type_complete: boolean;
  readonly hir?: CodegenHirModule;
}

// Solo el verificador (y el validador que lo invoca) deben llamar a esta
// función. El símbolo de tipo no se exporta: un consumidor externo no puede
// fabricar un `VerifiedModule` sin un cast explícito.
export function seal_verified_module(data: Omit<VerifiedModule, typeof VERIFIED_MODULE_BRAND>): VerifiedModule {
  return Object.freeze({ ...data, [VERIFIED_MODULE_RUNTIME]: true }) as unknown as VerifiedModule;
}

export interface VerifyOptions {
  // Exige que todas las funciones sean `type_complete`; útil para tests y
  // para el futuro camino de codegen que consuma la IR verificada.
  readonly strict_types?: boolean;
  // Diagnósticos de seguridad ya decididos por los dominios del verificador
  // que trabajan sobre hechos de la sesión (préstamos, regiones, capturas,
  // hilos y frontera unsafe). Se publican junto a los de la IR.
  readonly additional_diagnostics?: readonly SemanticDiagnostic[];
}

export interface IrInternalIssue {
  readonly path: string;
  readonly message: string;
}

export class IrInternalError extends Error {
  readonly issues: readonly IrInternalIssue[];
  readonly ir_json: string;

  constructor(issues: readonly IrInternalIssue[], ir: SemanticIrModule) {
    super(`IR semántica inválida: ${issues.length} problema(s) estructural(es)`);
    this.name = "IrInternalError";
    this.issues = issues;
    this.ir_json = serialize_semantic_ir(ir);
  }
}

export function make_function_id(file: string, name: string): FunctionId {
  return `${file}#${name}`;
}

export function make_symbol_id(file: string, name: string, kind: SemanticSymbol["kind"]): SymbolId {
  return `${file}#${kind}:${name}`;
}

export function has_unknown_type(type: PenguType): boolean {
  if (is_any(type)) return true;
  switch (type.kind) {
    case "optional":
    case "ref":
    case "raw":
    case "unique":
    case "shared":
    case "weak":
      return has_unknown_type(type.inner);
    case "named":
      return type.args.some((arg) => has_unknown_type(arg));
    case "function":
      return type.params.some((param) => has_unknown_type(param)) || has_unknown_type(type.result);
    case "tuple":
      return type.items.some((item) => has_unknown_type(item));
    case "array":
      return has_unknown_type(type.element);
    default:
      return false;
  }
}

export function serialize_semantic_ir(module: SemanticIrModule): string {
  if (module.hir === undefined) return JSON.stringify(module, null, 2);
  const {
    types: _types,
    member_targets: _targets,
    param_types: _param_types,
    descriptor_info: _descriptor_info,
    ...hir_rest
  } = module.hir;
  return JSON.stringify({
    ...module,
    hir: {
      ...hir_rest,
      // Las anotaciones viven en los nodos; los mapas se reconstruyen al leer
      // para conservar la identidad nodo → tipo sin duplicar el árbol.
      types: null,
      member_targets: null,
      param_types: null,
      descriptor_info: null,
    },
  }, null, 2);
}

export function parse_semantic_ir(text: string): SemanticIrModule {
  const data: unknown = JSON.parse(text);
  if (typeof data !== "object" || data === null) {
    throw new IrInternalError([{ path: "$", message: "la IR no es un objeto JSON" }], empty_module());
  }
  const record = data as Record<string, unknown>;
  if (record.format !== SEMANTIC_IR_FORMAT) {
    throw new IrInternalError([{ path: "$.format", message: `formato inesperado: ${String(record.format)}` }], empty_module());
  }
  if (record.version !== SEMANTIC_IR_VERSION) {
    throw new IrInternalError(
      [{ path: "$.version", message: `versión de IR no soportada: ${String(record.version)} (se esperaba ${SEMANTIC_IR_VERSION})` }],
      empty_module(),
    );
  }
  const module = data as SemanticIrModule;
  if (module.hir !== undefined && module.hir !== null) {
    // La reconstrucción de mapas se hace en `parse` para que el round-trip
    // conserve exactamente los nodos anotados.
    const rebuilt = rebuild_hir_maps_from_parsed(module.hir);
    return { ...module, hir: rebuilt };
  }
  return module;
}

function rebuild_hir_maps_from_parsed(raw: unknown): CodegenHirModule {
  const candidate = raw as CodegenHirModule;
  return rebuild_codegen_hir_maps({
    format: candidate.format,
    version: candidate.version,
    program: candidate.program,
    types: new Map(),
    member_targets: new Map(),
    param_types: new Map(),
    descriptor_info: new Map(),
  });
}

function empty_module(): SemanticIrModule {
  return { format: SEMANTIC_IR_FORMAT, version: SEMANTIC_IR_VERSION, file: "", symbols: [], functions: [] };
}

export function is_verified_module(value: unknown): value is VerifiedModule {
  return typeof value === "object" && value !== null && VERIFIED_MODULE_RUNTIME in value;
}

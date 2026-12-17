// HIR verificado para codegen.
//
// El verificador semántico (CFG, lugares, drops, préstamos y fronteras)
// decide la seguridad. Para emitir todas las construcciones del lenguaje sin
// volver a consultar el AST mutable del parser, el lowering congela una copia
// tipada del programa, con el mapa de tipos y los destinos de métodos ya
// resueltos. El emisor solo recibe esta copia desde `VerifiedModule`.

import type { Program } from "../../frontend/ast.ts";
import type { ExprNode } from "../../frontend/ast_expr.ts";
import type { DeclNode } from "../../frontend/ast_decl.ts";
import type { StmtNode } from "../../frontend/ast_stmt.ts";
import type { PatternNode } from "../../frontend/ast_pattern.ts";
import type { TypeNode } from "../../frontend/ast_type.ts";
import type { ParamNode } from "../../frontend/ast_param.ts";
import type { MethodTarget } from "../../semantic/type_env.ts";
import type { PenguType } from "../../semantic/types.ts";
import type { DescriptorInfo } from "../../semantic/descriptor.ts";

export type * from "../../frontend/ast_expr.ts";
export type * from "../../frontend/ast_stmt.ts";
export type * from "../../frontend/ast_decl.ts";
export type * from "../../frontend/ast_type.ts";
export type * from "../../frontend/ast_pattern.ts";
export type * from "../../frontend/ast_param.ts";
export type { Program } from "../../frontend/ast.ts";
export { STRING_TYPES, is_primitive_type, type_node_name } from "../../frontend/ast_type.ts";

export const CODEGEN_HIR_FORMAT = "pengu.codegen-hir" as const;
export const CODEGEN_HIR_VERSION = 1 as const;

const TYPE_KEY = "__pengu_hir_type";
const TARGET_KEY = "__pengu_hir_target";
const PARAM_TYPE_KEY = "__pengu_hir_param_type";
const DESCRIPTOR_KEY = "__pengu_hir_descriptor";

export interface CodegenHirModule {
  readonly format: typeof CODEGEN_HIR_FORMAT;
  readonly version: typeof CODEGEN_HIR_VERSION;
  readonly program: Program;
  readonly types: ReadonlyMap<ExprNode, PenguType>;
  readonly member_targets: ReadonlyMap<ExprNode, MethodTarget>;
  readonly param_types: ReadonlyMap<ParamNode, PenguType>;
  readonly descriptor_info: ReadonlyMap<ExprNode, DescriptorInfo>;
}

interface AnnotatedObject {
  [TYPE_KEY]?: PenguType;
  [TARGET_KEY]?: MethodTarget;
  [PARAM_TYPE_KEY]?: PenguType;
  [DESCRIPTOR_KEY]?: DescriptorInfo;
  [key: string]: unknown;
}

function clone_value(
  value: unknown,
  old_types: ReadonlyMap<ExprNode, PenguType>,
  old_targets: ReadonlyMap<ExprNode, MethodTarget>,
  old_param_types: ReadonlyMap<ParamNode, PenguType>,
  old_descriptors: ReadonlyMap<ExprNode, DescriptorInfo>,
  seen: Map<object, object>,
): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => clone_value(item, old_types, old_targets, old_param_types, old_descriptors, seen));
  }
  if (typeof value !== "object" || value === null) return value;
  const old = value as object;
  const existing = seen.get(old);
  if (existing !== undefined) return existing;
  const copy: Record<string, unknown> = {};
  seen.set(old, copy);
  for (const [key, item] of Object.entries(old)) {
    copy[key] = clone_value(item, old_types, old_targets, old_param_types, old_descriptors, seen);
  }
  const annotated = copy as AnnotatedObject;
  const type = old_types.get(old as ExprNode);
  if (type !== undefined) annotated[TYPE_KEY] = type;
  const target = old_targets.get(old as ExprNode);
  if (target !== undefined) annotated[TARGET_KEY] = target;
  const param_type = old_param_types.get(old as ParamNode);
  if (param_type !== undefined) annotated[PARAM_TYPE_KEY] = param_type;
  const descriptor = old_descriptors.get(old as ExprNode);
  if (descriptor !== undefined) annotated[DESCRIPTOR_KEY] = descriptor;
  return copy;
}

function collect_maps(root: unknown): {
  readonly types: Map<ExprNode, PenguType>;
  readonly member_targets: Map<ExprNode, MethodTarget>;
  readonly param_types: Map<ParamNode, PenguType>;
  readonly descriptor_info: Map<ExprNode, DescriptorInfo>;
} {
  const types = new Map<ExprNode, PenguType>();
  const member_targets = new Map<ExprNode, MethodTarget>();
  const param_types = new Map<ParamNode, PenguType>();
  const descriptor_info = new Map<ExprNode, DescriptorInfo>();
  const seen = new Set<object>();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (typeof value !== "object" || value === null) return;
    if (seen.has(value)) return;
    seen.add(value);
    const annotated = value as AnnotatedObject;
    if (annotated[TYPE_KEY] !== undefined) types.set(value as ExprNode, annotated[TYPE_KEY]);
    if (annotated[TARGET_KEY] !== undefined) member_targets.set(value as ExprNode, annotated[TARGET_KEY]);
    if (annotated[PARAM_TYPE_KEY] !== undefined) param_types.set(value as ParamNode, annotated[PARAM_TYPE_KEY]);
    if (annotated[DESCRIPTOR_KEY] !== undefined) descriptor_info.set(value as ExprNode, annotated[DESCRIPTOR_KEY]);
    for (const [key, item] of Object.entries(value)) {
      if (key === TYPE_KEY || key === TARGET_KEY || key === PARAM_TYPE_KEY || key === DESCRIPTOR_KEY) continue;
      visit(item);
    }
  };
  visit(root);
  return { types, member_targets, param_types, descriptor_info };
}

export function build_codegen_hir(
  program: Program,
  types: ReadonlyMap<ExprNode, PenguType>,
  member_targets: ReadonlyMap<ExprNode, MethodTarget>,
  param_types: ReadonlyMap<ParamNode, PenguType> = new Map(),
  descriptor_info: ReadonlyMap<ExprNode, DescriptorInfo> = new Map(),
): CodegenHirModule {
  const seen = new Map<object, object>();
  const cloned = clone_value(program, types, member_targets, param_types, descriptor_info, seen) as Program;
  const maps = collect_maps(cloned);
  return {
    format: CODEGEN_HIR_FORMAT,
    version: CODEGEN_HIR_VERSION,
    program: cloned,
    types: maps.types,
    member_targets: maps.member_targets,
    param_types: maps.param_types,
    descriptor_info: maps.descriptor_info,
  };
}

export function rebuild_codegen_hir_maps(hir: CodegenHirModule): CodegenHirModule {
  const maps = collect_maps(hir.program);
  return {
    format: CODEGEN_HIR_FORMAT,
    version: CODEGEN_HIR_VERSION,
    program: hir.program,
    types: maps.types,
    member_targets: maps.member_targets,
    param_types: maps.param_types,
    descriptor_info: maps.descriptor_info,
  };
}

export function const_value_of(program: Program, name: string): ExprNode | undefined {
  for (const decl of program.decls) {
    if (decl.kind === "const_decl" && decl.name === name) return decl.value;
  }
  return undefined;
}

export function function_decl_of(program: Program, name: string) {
  for (const decl of program.decls) {
    if (decl.kind === "function_decl" && decl.name === name) return decl;
  }
  return undefined;
}

function assert_node(value: unknown, label: string): void {
  if (typeof value !== "object" || value === null) {
    throw new Error(`HIR de codegen inválida: ${label}`);
  }
}

export function validate_codegen_hir(hir: CodegenHirModule): readonly string[] {
  const issues: string[] = [];
  if (hir.format !== CODEGEN_HIR_FORMAT) issues.push(`formato HIR inesperado: ${String(hir.format)}`);
  if (hir.version !== CODEGEN_HIR_VERSION) issues.push(`versión HIR no soportada: ${String(hir.version)}`);
  if (!Array.isArray(hir.program.decls)) issues.push("el programa HIR no tiene declaraciones");
  if (!(hir.types instanceof Map)) issues.push("el mapa de tipos HIR no está reconstruido");
  if (!(hir.member_targets instanceof Map)) issues.push("el mapa de miembros HIR no está reconstruido");
  if (!(hir.param_types instanceof Map)) issues.push("el mapa de parámetros HIR no está reconstruido");
  if (!(hir.descriptor_info instanceof Map)) issues.push("el mapa de descriptores HIR no está reconstruido");
  if (!Array.isArray(hir.program.decls)) return issues;
  for (const decl of hir.program.decls as readonly DeclNode[]) {
    assert_node(decl, "declaración");
    if (decl.kind === "function_decl" || decl.kind === "const_decl") {
      if (typeof decl.name !== "string") issues.push("declaración sin nombre en HIR");
    }
  }
  return issues;
}

// Evita que un emisor use el AST original si aún no hay HIR verificada.
export function require_hir(hir: CodegenHirModule | undefined): CodegenHirModule {
  if (hir === undefined) {
    throw new Error("Codegen interno: falta el HIR congelado de un VerifiedModule");
  }
  const issues = validate_codegen_hir(hir);
  if (issues.length > 0) {
    throw new Error(`Codegen interno: HIR inválida (${issues.join("; ")})`);
  }
  return hir;
}

export type { PatternNode, TypeNode, ParamNode, StmtNode, DeclNode };

// Unidad tipada del checker (Fase 1).
//
// El checker decide nombres, tipos, genéricos y resolución de llamadas. Esta
// unidad conserva esas decisiones de forma explícita para que el lowering a
// IR semántica no tenga que volver a deducirlas ni consultar el AST de forma
// ambigua. El mapa `ExprNode -> PenguType` sigue existiendo como vista
// derivada para el codegen y el LSP durante la transición.

import type { ExprNode, FunctionDecl, MethodDecl, Program } from "../frontend/ast.ts";
import type { DeclNode, ImplDecl } from "../frontend/ast_decl.ts";
import type { ParamNode } from "../frontend/ast_param.ts";
import type { ModuleInfo } from "./module_info.ts";
import type { MethodInfo, MethodTarget, TypeEnv } from "./type_env.ts";
import type { PenguType } from "./types.ts";
import { UNKNOWN, VOID, is_any } from "./types.ts";
import type { Span } from "../util/span.ts";

export type TypedFunctionDecl = FunctionDecl | MethodDecl;

export interface TypedParam {
  readonly name: string;
  readonly type: PenguType;
  readonly mutable: boolean;
  readonly variadic: boolean;
  readonly span: Span;
}

export interface TypedFunction {
  readonly id: string;
  readonly name: string;
  readonly kind: "function" | "method";
  readonly decl: TypedFunctionDecl;
  readonly params: readonly TypedParam[];
  readonly result: PenguType;
  readonly is_unsafe: boolean;
  readonly is_async: boolean;
  readonly span: Span;
}

export interface TypedConst {
  readonly name: string;
  readonly type: PenguType;
  readonly mutable: boolean;
  readonly span: Span;
}

export interface TypedUnit {
  readonly file: string;
  readonly program: Program;
  readonly module: ModuleInfo;
  readonly types: ReadonlyMap<ExprNode, PenguType>;
  readonly member_targets?: ReadonlyMap<ExprNode, MethodTarget>;
  readonly functions: readonly TypedFunction[];
  readonly consts: readonly TypedConst[];
}

function find_method_info(env: TypeEnv, method: MethodDecl): MethodInfo | undefined {
  for (const rune of env.runes.values()) {
    for (const info of rune.methods.values()) {
      if (info.decl === method) return info;
    }
  }
  for (const alias of env.aliases.values()) {
    for (const info of alias.methods.values()) {
      if (info.decl === method) return info;
    }
  }
  for (const omen of env.omens.values()) {
    const methods = env.enchants.get(`${omen.name}/0`);
    if (methods === undefined) continue;
    for (const list of methods.methods.values()) {
      for (const item of list) {
        if (item.info.decl === method) return item.info;
      }
    }
  }
  for (const entry of env.enchants.values()) {
    for (const list of entry.methods.values()) {
      for (const item of list) {
        if (item.info.decl === method) return item.info;
      }
    }
  }
  return undefined;
}

function param_type(of: ModuleInfo, types: ReadonlyMap<ExprNode, PenguType>, param: ParamNode, info_params: readonly PenguType[] | undefined, index: number): PenguType {
  const from_info = info_params?.[index];
  if (from_info !== undefined) return from_info;
  const from_module = of.param_types.get(param);
  if (from_module !== undefined) return from_module;
  const from_types = types.get(param as unknown as ExprNode);
  if (from_types !== undefined) return from_types;
  return UNKNOWN;
}

function typed_function(
  file: string,
  name: string,
  kind: "function" | "method",
  decl: TypedFunctionDecl,
  info_params: readonly PenguType[] | undefined,
  result: PenguType,
  is_unsafe: boolean,
  is_async: boolean,
  module: ModuleInfo,
  types: ReadonlyMap<ExprNode, PenguType>,
): TypedFunction {
  const params: TypedParam[] = decl.params.map((param, index) => ({
    name: param.name,
    type: param_type(module, types, param, info_params, index),
    mutable: param.mutable,
    variadic: param.variadic,
    span: param.span,
  }));
  return {
    id: `${file}#${kind}:${name}`,
    name,
    kind,
    decl,
    params,
    result,
    is_unsafe,
    is_async,
    span: decl.span,
  };
}

export function build_typed_unit(
  file: string,
  program: Program,
  module: ModuleInfo,
  types: ReadonlyMap<ExprNode, PenguType>,
  member_targets?: ReadonlyMap<ExprNode, MethodTarget>,
): TypedUnit {
  const functions: TypedFunction[] = [];
  const consts: TypedConst[] = [];

  const visit = (decl: DeclNode): void => {
    if (decl.kind === "function_decl") {
      const info = module.functions.get(decl.name);
      const result = decl.result === undefined && info !== undefined && is_any(info.result)
        ? VOID
        : info?.result ?? UNKNOWN;
      functions.push(
        typed_function(
          file,
          decl.name,
          "function",
          decl,
          info?.params.map((param) => param.type),
          result,
          decl.is_unsafe,
          decl.is_async,
          module,
          types,
        ),
      );
      return;
    }
    if (decl.kind === "impl_decl") {
      const inscribe: ImplDecl = decl;
      for (const method of inscribe.methods) {
        const info = find_method_info(module.env, method);
        const name = `${inscribe.glyph}::${inscribe.target}.${method.name}`;
        const result = method.result === undefined && info !== undefined && is_any(info.result)
          ? VOID
          : info?.result ?? UNKNOWN;
        functions.push(
          typed_function(file, name, "method", method, info?.params, result, method.is_unsafe, method.is_async, module, types),
        );
      }
      return;
    }
    if (decl.kind === "const_decl") {
      const info = module.consts.get(decl.name);
      consts.push({
        name: decl.name,
        type: info?.type ?? types.get(decl.value) ?? UNKNOWN,
        mutable: decl.mutable,
        span: decl.span,
      });
    }
  };

  for (const decl of program.decls) visit(decl);

  return { file, program, module, types, member_targets, functions, consts };
}

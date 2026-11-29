// Compatibility between ordinary function values and C callback types.
//
// A `callback Name = (...) -> ...` type is a C function pointer. Only values
// that are guaranteed to have no captured state may cross that boundary: a
// module-level function (or a module-level const holding a function) is safe,
// while a local `function<...>` value may capture its environment and cannot
// be passed to C.

import type { CheckContext } from "./checker_context.ts";
import type { CallbackInfo } from "./type_env.ts";
import type { ExprNode } from "../frontend/ast.ts";
import type { PenguType } from "./types.ts";
import { type_equals } from "./types.ts";
import { lookup } from "./scopes.ts";

// Callback signature for a named type, looking in the current module and in
// every imported module (callback types arrive as bare names).
export function callback_info(ctx: CheckContext, type: PenguType): CallbackInfo | undefined {
  if (type.kind !== "named" || type.args.length > 0) return undefined;
  const local = ctx.module.env.callbacks.get(type.name);
  if (local !== undefined) return local;
  for (const module of ctx.external?.modules.values() ?? []) {
    const found = module.env.callbacks.get(type.name);
    if (found !== undefined) return found;
  }
  return undefined;
}

// True when the expression refers to module-level state, which cannot capture
// anything: a top-level const, a declared function or an imported symbol.
export function is_abi_safe_function_value(ctx: CheckContext, expr: ExprNode | undefined): boolean {
  if (expr === undefined) return false;

  if (expr.kind === "ident") {
    // A local or parameter shadows the module symbol and may capture.
    if (lookup(ctx.scope, expr.name) !== undefined) return false;
    if (ctx.module.consts.get(expr.name) !== undefined) return true;
    if (ctx.module.functions.get(expr.name) !== undefined) return true;
    if (ctx.external?.selective.get(expr.name) !== undefined) return true;
    return false;
  }

  if (expr.kind === "lambda") return expr.captures !== true;

  if (expr.kind === "path") {
    const segments = expr.segments;
    if (segments.length < 2) return false;
    const symbol = segments[segments.length - 1] ?? "";
    const alias = segments[0] ?? "";
    const module = ctx.external?.modules.get(alias);
    if (module === undefined) return false;
    return module.consts.get(symbol) !== undefined || module.functions.get(symbol) !== undefined;
  }

  return false;
}

// True when a literal captures state from its surrounding scope.
export function captures_state(expr: ExprNode | undefined): boolean {
  return expr?.kind === "lambda" && expr.captures === true;
}

// A function value fits a callback type when both signatures match and the
// value has no captured state.
export function callback_accepts(
  ctx: CheckContext,
  expected: PenguType,
  actual: PenguType,
  expr: ExprNode | undefined,
): boolean {
  const info = callback_info(ctx, expected);
  if (info === undefined) return false;
  if (actual.kind !== "function" || actual.variadic) return false;
  if (actual.params.length !== info.params.length) return false;
  if (!type_equals(actual.result, info.result)) return false;
  for (let index = 0; index < info.params.length; index += 1) {
    if (!type_equals(actual.params[index] as PenguType, info.params[index] as PenguType)) return false;
  }
  return is_abi_safe_function_value(ctx, expr);
}

// Frontera `unsafe`: decide si una operación que exige un contexto inseguro
// está dentro de uno. El checker solo describe la operación y su ubicación.

import { CODES } from "../../../diagnostics/codes.ts";
import { error as make_error } from "../../../diagnostics/diagnostic.ts";
import type { Span } from "../../../util/span.ts";
import type { CheckContext } from "../../../semantic/checker_context.ts";
import type { CallNode } from "../../../frontend/ast.ts";

export function require_unsafe(
  ctx: CheckContext,
  span: Span,
  message: string,
  notes: readonly string[] = [],
): boolean {
  if (ctx.unsafe_depth > 0) return false;
  ctx.sink.add(make_error(CODES.unsafe_required, message, span, ...notes));
  return true;
}

export function report_unsafe(
  ctx: CheckContext,
  span: Span,
  message: string,
  notes: readonly string[] = [],
): void {
  ctx.sink.add(make_error(CODES.unsafe_required, message, span, ...notes));
}

// Una función `unsafe` o `extern` solo se puede llamar desde `unsafe`.
export function check_unsafe_call(ctx: CheckContext, node: CallNode): void {
  if (ctx.unsafe_depth > 0) return;
  let unsafe_function = false;
  let callee_name = "?";
  if (node.callee.kind === "ident") {
    const fn = ctx.module.functions.get(node.callee.name);
    unsafe_function = fn?.is_unsafe === true || fn?.is_extern === true;
    callee_name = node.callee.name;
  } else if (node.callee.kind === "path" && node.callee.segments.length >= 2) {
    const imported = ctx.external?.modules.get(node.callee.segments[0] ?? "");
    const fn = imported?.functions.get(node.callee.segments[1] ?? "");
    unsafe_function = fn?.is_unsafe === true || fn?.is_extern === true;
    callee_name = node.callee.segments.join("::");
  }
  if (!unsafe_function) return;
  const callee = node.callee;
  const name = callee.kind === "ident" ? callee.name : callee.kind === "path" ? callee.segments.join("::") : callee_name;
  const is_extern_call =
    (callee.kind === "ident" && ctx.module.functions.get(callee.name)?.is_extern === true) ||
    (callee.kind === "path" &&
      ctx.external?.modules.get(callee.segments[0] ?? "")?.functions.get(callee.segments[1] ?? "")?.is_extern === true);
  ctx.sink.add(
    make_error(
      CODES.unsafe_required,
      is_extern_call
        ? `«${name}» es «extern»: llámala dentro de un bloque «unsafe»`
        : `«${name}» es «unsafe»: llámala dentro de un bloque «unsafe»`,
      node.span,
    ),
  );
}

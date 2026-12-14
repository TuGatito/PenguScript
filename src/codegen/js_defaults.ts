// Los valores por defecto de JavaScript se descodifican dentro del cuerpo,
// en orden de declaración. Así pueden referirse a parámetros anteriores y solo
// se evalúan cuando el argumento se omite (`undefined`).

import type { ParamNode } from "../frontend/ast_param.ts";
import type { JsContext } from "./js_context.ts";
import { line } from "./js_context.ts";
import { js_identifier } from "./js_names.ts";

export function emit_js_default_prologue(
  g: JsContext,
  params: readonly ParamNode[],
  emit_default: (param: ParamNode) => string,
): void {
  for (const param of params) {
    if (param.default_value === undefined || param.variadic) continue;
    const name = js_identifier(param.name);
    line(g, `if (${name} === undefined) ${name} = ${emit_default(param)};`);
  }
}

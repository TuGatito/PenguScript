// Registro único de plantillas oficiales.

import { render as render_bin } from "./bin.ts";
import { render as render_cpp_lib } from "./cpp_lib.ts";
import { render as render_hybrid_lib } from "./hybrid_lib.ts";
import { render as render_js_lib } from "./js_lib.ts";
import { render as render_pengu_lib } from "./pengu_lib.ts";
import type { TemplateContext, TemplateFile, TemplateKind } from "./types.ts";

const RENDERERS: Readonly<Record<TemplateKind, (ctx: TemplateContext) => readonly TemplateFile[]>> = {
  bin: render_bin,
  "pengu-lib": render_pengu_lib,
  "cpp-lib": render_cpp_lib,
  "js-lib": render_js_lib,
  "hybrid-lib": render_hybrid_lib,
};

export function render_template(kind: TemplateKind, ctx: TemplateContext): readonly TemplateFile[] {
  return RENDERERS[kind](ctx);
}

export function template_instructions(kind: TemplateKind): string {
  switch (kind) {
    case "bin":
      return "Ejecuta: pengu run src/main.pengu";
    case "pengu-lib":
      return "Verifica: pengu check --target cpp && pengu check --target js";
    case "cpp-lib":
      return "Verifica: pengu check; ejecuta el ejemplo cuando haya toolchain nativo";
    case "js-lib":
      return "Verifica: pengu check --target js";
    case "hybrid-lib":
      return "Verifica: pengu check --target cpp && pengu check --target js";
  }
}

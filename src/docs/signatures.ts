// Formato textual de tipos, parámetros y firmas para la documentación
// generada.
//
// `scripts/gen_stdlib_docs.ts` y `pengu doc` comparten estas funciones para
// que la notación de la referencia de `std/` y la de un proyecto no diverjan.

import type { ExprNode } from "../frontend/ast_expr.ts";
import type { ParamNode } from "../frontend/ast_param.ts";
import type { TypeNode } from "../frontend/ast_type.ts";

export function type_text(type: TypeNode | undefined): string {
  if (type === undefined) return "void";
  switch (type.kind) {
    case "primitive_type":
      return type.name;
    case "named_type":
      return type.args.length === 0 ? type.name : `${type.name}<${type.args.map(type_text).join(", ")}>`;
    case "optional_type":
      return `${type_text(type.inner)}?`;
    case "ref_type":
      return `ref<${type_text(type.inner)}>`;
    case "function_type": {
      const params = type.params.map(type_text).join(", ");
      return `function<(${params}) -> ${type_text(type.result)}>`;
    }
    case "tuple_type":
      return `(${type.items.map(type_text).join(", ")})`;
    case "array_type":
      return `array<${type_text(type.element)}>`;
  }
}

function default_text(expr: ExprNode): string | undefined {
  switch (expr.kind) {
    case "int_lit":
    case "float_lit":
      return expr.value;
    case "bool_lit":
      return expr.value ? "true" : "false";
    case "char_lit":
      return `'${expr.value}'`;
    case "string_lit":
      return expr.parts.every((part) => part.kind === "text_part")
        ? `"${expr.parts.map((part) => (part.kind === "text_part" ? part.text : "")).join("")}"`
        : undefined;
    default:
      return undefined;
  }
}

export function params_text(params: readonly ParamNode[]): string {
  return params
    .map((param) => {
      const mutable = param.mutable ? "mut " : "";
      const name = param.variadic ? `...${param.name}` : param.name;
      const type = param.type === undefined ? "" : `: ${type_text(param.type)}`;
      const fallback = param.default_value === undefined ? undefined : default_text(param.default_value);
      const value = param.default_value === undefined ? "" : ` = ${fallback ?? "…"}`;
      return `${mutable}${name}${type}${value}`;
    })
    .join(", ");
}

export function sigils_text(sigils: readonly string[]): string {
  return sigils.length === 0 ? "" : `<${sigils.join(", ")}>`;
}

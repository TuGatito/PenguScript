// Declaraciones del emisor JavaScript: funciones y constantes de un realm.
//
// Las funciones se emiten como `export function` (hoisted, así que el orden
// no importa) y las constantes como `const`/`let` en orden de dependencias
// (JS evalúa los módulos de arriba abajo y una referencia adelantada sería
// un error de zona muerta temporal).

import type { FunctionDecl } from "../ir/semantic/hir.ts";
import type { FunctionInfo } from "../semantic/module_info.ts";
import type { ProgramUnit } from "./cpp_module.ts";
import {
  declare_local,
  declare_local_type,
  line,
  pop_scope,
  push_scope,
  symbol_name,
  with_fresh_locals,
  type JsContext,
} from "./js_context.ts";
import { free_operator_name, js_identifier } from "./js_names.ts";
import { emit_jsdoc, type DocParam } from "./js_doc.ts";
import { future_inner } from "../semantic/types.ts";
import { const_value_of } from "../ir/semantic/hir.ts";
import { capture_lines, emit_expr, emit_js_try_boundary, emit_value_block } from "./js_expr.ts";
import { emit_js_default_prologue } from "./js_defaults.ts";

// Parámetros documentables de una función ya analizada.
export function doc_params(info: FunctionInfo | undefined): DocParam[] {
  if (info === undefined) return [];
  return info.params.map((param) => ({ name: param.name, type: param.type }));
}

// Cuerpo de una función de PenguScript. Los genéricos no se emiten: en JS los
// tipos no existen y las funciones son polimórficas por naturaleza.
export function emit_function(g: JsContext, unit: ProgramUnit, decl: FunctionDecl): void {
  const info = unit.module.functions.get(decl.name);
  // Un operador libre se exporta como `op_mul`, `op_eq`… (§4.4).
  const name = symbol_name(g, free_operator_name(decl.name) ?? decl.name);
  const params = decl.params.map((param) => {
    const param_name = js_identifier(param.name);
    if (param.variadic) return `...${param_name}`;
    return param_name;
  });

  const saved_self = g.self_expression;
  const saved_return = g.return_type;
  const saved_async = g.await_depth;
  // El cuerpo devuelve `T`, no `future<T>`: `await` desenvuelve el futuro y
  // la función `async` lo vuelve a envolver al salir (una `Promise`).
  const result = info === undefined ? undefined : future_inner(info.result) ?? info.result;
  g.self_expression = undefined;
  g.return_type = result;
  g.await_depth = decl.is_async ? saved_async + 1 : 0;
  const file = g.file;
  const text = with_fresh_locals(g, () => {
    push_scope(g);
    for (const param of decl.params) declare_local(g, param.name);
    for (const param of info?.params ?? []) declare_local_type(g, param.name, param.type);
    return capture_lines(g, () => {
      emit_jsdoc(g, {
        params: doc_params(info),
        result: info === undefined ? undefined : future_inner(info.result) ?? info.result,
      });
      line(g, `export ${decl.is_async ? "async " : ""}function ${name}(${params.join(", ")}) {`);
      g.indent += 1;
      emit_js_try_boundary(g, decl.body, result, () => {
        emit_js_default_prologue(g, decl.params, (param) => emit_expr(g, param.default_value!));
        emit_value_block(g, decl.body, result);
      });
      g.indent -= 1;
      line(g, "}");
    });
  });
  g.self_expression = saved_self;
  g.return_type = saved_return;
  g.await_depth = saved_async;
  file.functions.push(text);
}

// Constante de módulo: `const` salvo que sea mutable (`let`).
export function emit_constant(g: JsContext, unit: ProgramUnit, name: string): void {
  const info = unit.module.consts.get(name);
  const initializer = const_value_of(unit.program, name);
  if (info === undefined || initializer === undefined) return;
  const local = symbol_name(g, name);
  const value = emit_expr(g, initializer, info.type);
  const keyword = info.mutable ? "let" : "const";
  // Las constantes viven en la cabecera del módulo, sin importar desde qué
  // profundidad de llamada se emitan.
  g.file.lines.push(`export ${keyword} ${local} = ${value};`);
}

// Constantes de un realm en orden de dependencias (una constante puede usar
// otra declarada más abajo en el archivo, y en C++ el backend las reordena).
export function emit_constants(g: JsContext, unit: ProgramUnit): void {
  const pending = [...unit.module.consts.keys()];
  const emitted = new Set<string>();
  const visiting = new Set<string>();
  const order: string[] = [];

  const visit = (name: string): void => {
    if (emitted.has(name) || visiting.has(name)) return;
    const info = unit.module.consts.get(name);
    const initializer = const_value_of(unit.program, name);
    if (info === undefined || initializer === undefined) {
      emitted.add(name);
      return;
    }
    visiting.add(name);
    const references = new Set<string>();
    collect_idents(initializer, references);
    for (const reference of references) {
      if (unit.module.consts.has(reference)) visit(reference);
    }
    visiting.delete(name);
    emitted.add(name);
    order.push(name);
  };

  for (const name of pending) visit(name);
  for (const name of order) emit_constant(g, unit, name);
}

// Identificadores mencionados en una expresión (para ordenar constantes).
function collect_idents(value: unknown, out: Set<string>): void {
  if (value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) collect_idents(item, out);
    return;
  }
  const record = value as Record<string, unknown>;
  if (record.kind === "ident" && typeof record.name === "string") {
    out.add(record.name);
    return;
  }
  if (record.kind === "path") return;
  for (const key of Object.keys(record)) {
    if (key === "span" || key === "kind") continue;
    collect_idents(record[key], out);
  }
}

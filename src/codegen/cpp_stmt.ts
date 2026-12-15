// Emisión de sentencias y bloques.
//
// Un bloque de función se emite como sentencias C++ normales; cuando
// el bloque produce el valor de una función o de una rama, su última
// expresión se convierte en `return`.

import type { Block, StmtNode } from "../frontend/ast_stmt.ts";
import type { ExprNode } from "../frontend/ast_expr.ts";
import { emit_expr } from "./cpp_expr.ts";
import { has_user_index } from "./cpp_expr_call.ts";
import { cpp_type_node, cpp_identifier } from "./cpp_types.ts";
import type { GenContext } from "./cpp_context.ts";
import { declare_local, fresh_name, gc_error, line, pop_scope, push_scope, type_of } from "./cpp_context.ts";
import { emit_as_statement } from "./cpp_expr.ts";
import { is_interior_mutable_type } from "./cpp_decl.ts";

export function emit_block(g: GenContext, block: Block): void {
  push_scope(g);
  for (const statement of block.statements) {
    emit_statement(g, statement, false);
  }
  pop_scope(g);
}

export function emit_value_block(g: GenContext, block: Block, result_type: string): void {
  push_scope(g);
  const statements = block.statements;
  let emitted_return = false;
  for (let index = 0; index < statements.length; index += 1) {
    const statement = statements[index] as StmtNode;
    const is_last = index === statements.length - 1;
    if (is_last && result_type !== "void" && statement.kind === "expr_stmt") {
      line(g, `return ${emit_expr(g, statement.expr)};`);
      emitted_return = true;
      continue;
    }
    if (statement.kind === "return") emitted_return = true;
    emit_statement(g, statement, is_last && result_type !== "void");
  }
  if (!emitted_return && result_type !== "void" && result_type !== "auto") {
    line(g, "return {};");
  }
  pop_scope(g);
}

function is_discardable_literal(node: ExprNode): boolean {
  switch (node.kind) {
    case "int_lit":
    case "float_lit":
    case "bool_lit":
    case "char_lit":
    case "none_lit":
    case "nullptr_lit":
      return true;
    case "string_lit":
      return node.parts.every((part) => part.kind === "text_part");
    default:
      return false;
  }
}

export function emit_statement(g: GenContext, statement: StmtNode, need_value: boolean): void {
  switch (statement.kind) {
    case "expr_stmt": {
      if (!need_value && emit_as_statement(g, statement.expr)) return;
      // Un literal suelto no tiene efectos: emitirlo produce `0;` y clang lo
      // marca como -Wunused-value. Es habitual al final de `main`.
      if (!need_value && is_discardable_literal(statement.expr)) return;
      const value = emit_expr(g, statement.expr);
      line(g, need_value ? `return ${value};` : `${value};`);
      return;
    }
    case "assign":
      emit_assign(g, statement);
      return;
    case "const_stmt": {
      const value = emit_expr(g, statement.value);
      if (statement.declared_type) {
        line(g, `const ${cpp_type_node(statement.declared_type, g.module.env, g.type_realms)} ${cpp_identifier(statement.name)} = ${value};`);
      } else {
        const qualifier = type_of(g, statement.value).kind === "unique" ? "auto" : "const auto";
        line(g, `${qualifier} ${cpp_identifier(statement.name)} = ${value};`);
      }
      declare_local(g, statement.name);
      return;
    }
    case "return":
      line(g, statement.value ? `return ${emit_expr(g, statement.value)};` : "return;");
      return;
    case "break": {
      const flag = g.break_flags[g.break_flags.length - 1];
      const result = g.break_values[g.break_values.length - 1];
      if (statement.value !== undefined) {
        const value = emit_expr(g, statement.value);
        if (result !== undefined) {
          const mark = flag !== undefined ? ` ${flag} = true;` : "";
          line(g, `{ ${result} = ${value};${mark} break; }`);
        } else {
          gc_error(g, "«break» con valor fuera de un bucle con resultado", statement.span);
        }
        return;
      }
      if (flag !== undefined) {
        line(g, `{ ${flag} = true; break; }`);
      } else {
        line(g, "break;");
      }
      return;
    }
    case "continue":
      line(g, "continue;");
      return;
    case "pass":
      line(g, ";");
      return;
    case "defer": {
      const collected = { captures: new Set<string>(), self: false };
      collect_defer_expr(g, statement.body, new Set(), collected);
      const captureList = [...collected.captures].map((name) => `&${cpp_identifier(name)}`);
      if (collected.self) {
        captureList.push(is_local_declared(g, "self") ? "&self" : "this");
      }
      const guard = fresh_name(g, "defer");
      line(g, `auto ${guard} = ::pengu::make_defer([${captureList.join(", ")}]() {`);
      g.indent += 1;
      emit_block(g, statement.body);
      g.indent -= 1;
      line(g, "});");
      return;
    }
  }
}

interface DeferCaptureState {
  readonly captures: Set<string>;
  self: boolean;
}

// Recoge los locales exteriores que usa el cuerpo del defer. Las variables
// declaradas dentro del propio defer no se capturan (sombran al exterior).
function collect_defer_expr(
  g: GenContext,
  node: unknown,
  locals: ReadonlySet<string>,
  state: DeferCaptureState,
): void {
  if (node === null || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) collect_defer_expr(g, item, locals, state);
    return;
  }
  const record = node as Record<string, unknown>;
  switch (record.kind) {
    case "ident": {
      const name = record.name;
      if (typeof name === "string" && !locals.has(name) && is_local_declared(g, name)) {
        state.captures.add(name);
      }
      return;
    }
    case "self":
      state.self = true;
      return;
    case "block":
      collect_defer_stmt_list(g, record.statements, locals, state);
      return;
    case "const_stmt": {
      collect_defer_expr(g, record.value, locals, state);
      const next = new Set(locals);
      if (typeof record.name === "string") next.add(record.name);
      return;
    }
    case "assign": {
      collect_defer_expr(g, record.value, locals, state);
      const targets = Array.isArray(record.targets) ? record.targets : [];
      const mutable = record.mutable === true;
      const hasDeclared = record.declared_type !== undefined && record.declared_type !== null;
      const single = targets.length === 1 ? targets[0] as Record<string, unknown> | undefined : undefined;
      const isLocal = single?.kind === "ident" && typeof single.name === "string" && locals.has(single.name);
      const declares = hasDeclared && single?.kind === "ident" && typeof single.name === "string" && !isLocal;
      if (declares) return;
      const declaresInferred =
        mutable && single?.kind === "ident" && typeof single.name === "string" &&
        !isLocal && !is_local_declared(g, single.name);
      if (declaresInferred) return;
      for (const target of targets) collect_defer_expr(g, target, locals, state);
      return;
    }
    case "lambda": {
      const next = new Set(locals);
      const params = Array.isArray(record.params) ? record.params : [];
      for (const param of params) {
        const p = param as Record<string, unknown>;
        if (typeof p.name === "string") next.add(p.name);
      }
      collect_defer_expr(g, record.body, next, state);
      return;
    }
    case "for_numeric": {
      collect_defer_expr(g, record.start, locals, state);
      collect_defer_expr(g, record.end, locals, state);
      const next = new Set(locals);
      if (typeof record.variable === "string") next.add(record.variable);
      collect_defer_expr(g, record.body, next, state);
      return;
    }
    case "for_iter": {
      collect_defer_expr(g, record.iterable, locals, state);
      const next = new Set(locals);
      const variables = Array.isArray(record.variables) ? record.variables : [];
      for (const variable of variables) if (typeof variable === "string") next.add(variable);
      collect_defer_expr(g, record.body, next, state);
      return;
    }
    case "comprehension": {
      const clauses = Array.isArray(record.clauses) ? record.clauses : [];
      let next = new Set(locals);
      for (const clause of clauses) {
        const c = clause as Record<string, unknown>;
        collect_defer_expr(g, c.iterable, next, state);
        collect_defer_expr(g, c.condition, next, state);
        const variables = Array.isArray(c.variables) ? c.variables : [];
        for (const variable of variables) if (typeof variable === "string") next.add(variable);
      }
      collect_defer_expr(g, record.key, next, state);
      collect_defer_expr(g, record.body, next, state);
      return;
    }
    case "match": {
      collect_defer_expr(g, record.subject, locals, state);
      const arms = Array.isArray(record.arms) ? record.arms : [];
      for (const arm of arms) {
        const a = arm as Record<string, unknown>;
        collect_defer_expr(g, a.guard, locals, state);
        const next = new Set(locals);
        collect_pattern_locals(a.pattern, next);
        collect_defer_expr(g, a.body, next, state);
      }
      if (record.else_block !== undefined) collect_defer_expr(g, record.else_block, locals, state);
      return;
    }
  }
  for (const [key, value] of Object.entries(record)) {
    if (key === "span" || key === "kind" || key === "declared_type" || key === "result" || key === "type") continue;
    collect_defer_expr(g, value, locals, state);
  }
}

function collect_defer_stmt_list(
  g: GenContext,
  statements: unknown,
  outerLocals: ReadonlySet<string>,
  state: DeferCaptureState,
): void {
  if (!Array.isArray(statements)) return;
  const locals = new Set(outerLocals);
  for (const statement of statements) {
    if (statement === null || typeof statement !== "object") continue;
    const record = statement as Record<string, unknown>;
    collect_defer_expr(g, statement, locals, state);
    if (record.kind === "const_stmt" && typeof record.name === "string") {
      locals.add(record.name);
    } else if (record.kind === "assign") {
      const targets = Array.isArray(record.targets) ? record.targets : [];
      const single = targets.length === 1 ? targets[0] as Record<string, unknown> | undefined : undefined;
      if (single?.kind === "ident" && typeof single.name === "string") {
        const hasDeclared = record.declared_type !== undefined && record.declared_type !== null;
        const mutable = record.mutable === true;
        if (hasDeclared || (mutable && !locals.has(single.name) && !is_local_declared(g, single.name))) {
          locals.add(single.name);
        }
      }
    }
  }
}

function collect_pattern_locals(pattern: unknown, locals: Set<string>): void {
  if (pattern === null || typeof pattern !== "object") return;
  const record = pattern as Record<string, unknown>;
  if (record.kind === "binding_pattern" && typeof record.name === "string") locals.add(record.name);
  for (const [key, value] of Object.entries(record)) {
    if (key === "span" || key === "kind") continue;
    if (Array.isArray(value)) for (const item of value) collect_pattern_locals(item, locals);
    else collect_pattern_locals(value, locals);
  }
}

interface AssignLike {
  readonly kind: "assign";
  readonly targets: readonly ExprNode[];
  readonly op: string;
  readonly value: ExprNode;
  readonly mutable: boolean;
  readonly declared_type: import("../frontend/ast_type.ts").TypeNode | undefined;
}

function assignment_target(g: GenContext, target: ExprNode): string {
  const rendered = emit_expr(g, target);
  if (type_of(g, target).kind === "ref") return `${rendered}.get()`;
  if (target.kind === "index" && has_user_index(g, type_of(g, target.object))) {
    return `${rendered}.get()`;
  }
  return rendered;
}

function emit_assign(g: GenContext, statement: AssignLike): void {
  const value = emit_expr(g, statement.value);
  if (statement.op !== "=") {
    const target = statement.targets[0];
    if (target === undefined) return;
    line(g, `${assignment_target(g, target)} ${statement.op} ${value};`);
    return;
  }

  const first = statement.targets[0];
  const is_single = statement.targets.length === 1 && first !== undefined && first.kind === "ident";
  if (is_single && !is_local_declared(g, (first as { name: string }).name)) {
    const name = cpp_identifier((first as { name: string }).name);
    if (statement.declared_type) {
      const type = cpp_type_node(statement.declared_type, g.module.env, g.type_realms);
      line(g, `${type} ${name} = ${value};`);
    } else if (statement.mutable || is_interior_mutable_type(type_of(g, statement.value))) {
      line(g, `auto ${name} = ${value};`);
    } else if (type_of(g, statement.value).kind === "unique") {
      // `unique<T>` no se puede copiar: sin `const` para poder moverlo.
      line(g, `auto ${name} = ${value};`);
    } else {
      line(g, `const auto ${name} = ${value};`);
    }
    declare_local(g, (first as { name: string }).name);
    return;
  }

  if (!is_single && statement.targets.every((target) => target.kind === "ident")) {
    const names = statement.targets.map((target) => cpp_identifier((target as { name: string }).name));
    line(g, `auto [${names.join(", ")}] = ${value};`);
    for (const target of statement.targets) {
      declare_local(g, (target as { name: string }).name);
    }
    return;
  }

  const targets = statement.targets.map((target) => assignment_target(g, target)).join(", ");
  line(g, `${targets} = ${value};`);
}

function is_local_declared(g: GenContext, name: string): boolean {
  const cpp_name = cpp_identifier(name);
  for (let index = g.scopes.length - 1; index >= 0; index -= 1) {
    const scope = g.scopes[index];
    if (scope !== undefined && scope.includes(cpp_name)) return true;
  }
  return false;
}

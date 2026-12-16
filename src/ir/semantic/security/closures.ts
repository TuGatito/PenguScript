// Captura de closures por copia.
//
// Una lambda que sale de su ámbito debe poseer lo que usa: capturamos
// variables exteriores por copia. Las referencias, `@` y los valores no
// copiables (por ejemplo `unique<T>`) se rechazan con E0607. Escribir una
// variable exterior desde dentro de la lambda es E0608: la copia no puede
// modificar el original y un `[&]` implícito rompería la garantía de escape.

import { CODES } from "../../../diagnostics/codes.ts";
import { error as make_error } from "../../../diagnostics/diagnostic.ts";
import type { Span } from "../../../util/span.ts";
import type { CheckContext } from "../../../semantic/checker_context.ts";
import type { LambdaFrame } from "../session.ts";
import type { Scope, VarInfo } from "../../../semantic/scopes.ts";
import type { TypeEnv } from "../../../semantic/type_env.ts";
import { substitute_generics, type_display, UNKNOWN } from "../../../semantic/types.ts";
import type { PenguType } from "../../../semantic/types.ts";

// Tipos incorporados que C++ no puede copiar aunque no contengan `unique`:
// primitivas de sincronización e hilos. Capturarlos por copia no compilaría
// y, en el caso de `thread`, duplicaría la propiedad de un recurso.
const NON_COPYABLE_NAMED = new Set([
  "atomic",
  "mutex",
  "shared_mutex",
  "condition_variable",
  "thread",
  "Mutex",
  "RwLock",
  "MutexGuard",
  "RwLockReadGuard",
  "RwLockWriteGuard",
]);

// ¿La variable se declaró dentro de esta lambda? Recorremos el ámbito actual
// hasta el ámbito anterior al cuerpo de la lambda. Si la encontramos por el
// camino, es local (parámetro, variable o bloque interno); si llegamos a
// `base_scope`, viene de fuera.
function declared_inside(scope: Scope, base_scope: Scope, variable: VarInfo): boolean {
  let current: Scope | undefined = scope;
  while (current !== undefined && current !== base_scope) {
    if (current.vars.get(variable.name) === variable) return true;
    current = current.parent;
  }
  return false;
}

// ¿La variable viene de fuera de la lambda actual? Es la misma condición que
// usan las lecturas para decidir si hay captura.
export function is_captured_from_lambda(ctx: CheckContext, variable: VarInfo): boolean {
  const frame = ctx.current_lambda;
  if (frame === undefined) return false;
  return !declared_inside(ctx.scope, frame.base_scope, variable);
}

function add_capture(
  frame: LambdaFrame,
  name: string,
  moved = false,
  span?: Span,
): void {
  const list = frame.node.capture_list ?? (frame.node.capture_list = []);
  const existing = list.find((capture) => capture.name === name);
  if (existing !== undefined) {
    if (moved && existing.moved !== true) {
      const index = list.indexOf(existing);
      list[index] = { ...existing, moved: true, ...(span === undefined ? {} : { span }) };
    }
    return;
  }
  list.push({ name, ...(moved ? { moved: true } : {}), ...(span === undefined ? {} : { span }) });
}

function report_error(
  ctx: CheckContext,
  code: string,
  message: string,
  span: Span,
  notes: readonly string[] = [],
): void {
  ctx.sink.add(make_error(code, message, span, ...notes));
}

// Registra una lectura de `name` dentro de las lambdas activas. Cada lambda
// que no declaró la variable la captura por copia; si el tipo no se puede
// copiar, E0607 y no se añade a la lista de captura.
export function record_lambda_read(ctx: CheckContext, name: string, variable: VarInfo, span: Span): void {
  if (ctx.session.lambda_stack.length === 0) return;
  let reported = false;
  for (const frame of ctx.session.lambda_stack) {
    if (declared_inside(ctx.scope, frame.base_scope, variable)) continue;
    frame.node.captures = true;
    if (
      frame.node === ctx.session.thread_lambda &&
      ctx.session.lambda_stack.length === 1 &&
      variable.type.kind === "unique"
    ) {
      add_capture(frame, name, true, span);
      continue;
    }
    if (variable.type.kind === "ref") {
      if (!reported) {
        report_error(
          ctx,
          CODES.invalid_closure_capture,
          `no se puede capturar «${name}» por valor: es una referencia`,
          span,
          [
            "copia el valor al que apunta la referencia o pasa el dato como parámetro",
            "la captura por referencia queda fuera de esta versión",
          ],
        );
        reported = true;
      }
      continue;
    }
    if (!is_copyable(ctx.module.env, variable.type)) {
      if (!reported) {
        report_error(
          ctx,
          CODES.invalid_closure_capture,
          `no se puede capturar «${name}» por valor: «${type_display(variable.type)}» no es copiable`,
          span,
          [
            "mueve el valor fuera de la closure o usa un contenedor compartido",
            "capturar valores move-only requiere un tipo de función move-only, aún no disponible",
          ],
        );
        reported = true;
      }
      continue;
    }
    add_capture(frame, name);
  }
}

// `@` dentro de una lambda capturaría el receptor. Se rechaza: el cierre no
// puede quedarse con un puntero al objeto que quizá ya no exista.
export function record_lambda_self(ctx: CheckContext, span: Span): void {
  if (ctx.session.lambda_stack.length === 0) return;
  for (const frame of ctx.session.lambda_stack) frame.node.captures = true;
  report_error(
    ctx,
    CODES.invalid_closure_capture,
    "no se puede capturar «@» dentro de una closure",
    span,
    ["asigna el campo a una variable local antes de crear la closure o pásalo como parámetro"],
  );
}

// Una escritura a una variable exterior a la lambda actual es E0608. No se
// permite `mut` implícito: la copia capturada no puede modificar el original.
export function reject_captured_write(ctx: CheckContext, variable: VarInfo, span: Span): boolean {
  if (!is_captured_from_lambda(ctx, variable)) return false;
  const frame = ctx.current_lambda;
  if (
    frame !== undefined &&
    frame.node.capture_list?.some((capture) => capture.name === variable.name && capture.moved === true)
  ) {
    // La captura movida es propiedad de la lambda: puede mutarse.
    return false;
  }
  report_error(
    ctx,
    CODES.captured_mutation,
    `no se puede modificar «${variable.name}» desde una closure: se captura por copia`,
    span,
    [
      "devuelve el valor nuevo desde la closure y asígnalo fuera",
      "o comparte el estado explícitamente con «shared» y sincronización",
    ],
  );
  return true;
}

// Copia superficial de C++: basta con que el tipo no contenga `unique<T>`.
// `shared`/`weak`/`raw` son copiables aunque su interior no lo sea; una
// función también lo es (std::function es copiable).
export function is_copyable(env: TypeEnv, type: PenguType, seen: Set<string> = new Set()): boolean {
  switch (type.kind) {
    case "unique":
    case "ref":
      return false;
    case "optional":
      return is_copyable(env, type.inner, seen);
    case "raw":
    case "shared":
    case "weak":
    case "function":
    case "primitive":
    case "range":
    case "void":
    case "none":
    case "nullptr":
    case "any":
      return true;
    case "array":
      return is_copyable(env, type.element, seen);
    case "tuple":
      return type.items.every((item) => is_copyable(env, item, seen));
    case "named": {
      if (NON_COPYABLE_NAMED.has(type.name)) return false;
      if (!type.args.every((arg) => is_copyable(env, arg, seen))) return false;
      const rune = env.runes.get(type.name);
      if (rune !== undefined) {
        const added: string[] = [];
        let current: typeof rune | undefined = rune;
        while (current !== undefined) {
          if (seen.has(current.name)) {
            for (const name of added) seen.delete(name);
            return false;
          }
          seen.add(current.name);
          added.push(current.name);
          if (current.has_destructor) {
            for (const name of added) seen.delete(name);
            return false;
          }
          if (![...current.fields.values()].every((field) => is_copyable(env, field.type, seen))) {
            for (const name of added) seen.delete(name);
            return false;
          }
          current = current.parent === undefined ? undefined : env.runes.get(current.parent);
        }
        for (const name of added) seen.delete(name);
        return true;
      }
      const omen = env.omens.get(type.name);
      if (omen !== undefined) {
        if (seen.has(type.name)) return false;
        seen.add(type.name);
        const mapping = new Map<string, PenguType>();
        omen.sigils.forEach((sigil, index) => {
          mapping.set(sigil, type.args[index] ?? UNKNOWN);
        });
        const copyable = [...omen.variants.values()].every((variant) =>
          variant.payload.every((payload) =>
            is_copyable(env, substitute_generics(payload, mapping), seen)
          )
        );
        seen.delete(type.name);
        return copyable;
      }
      const alias = env.aliases.get(type.name);
      if (alias !== undefined) {
        if (seen.has(type.name)) return false;
        seen.add(type.name);
        const mapping = new Map<string, PenguType>();
        alias.sigils.forEach((sigil, index) => {
          mapping.set(sigil, type.args[index] ?? UNKNOWN);
        });
        const copyable = is_copyable(env, substitute_generics(alias.target, mapping), seen);
        seen.delete(type.name);
        return copyable;
      }
      // Omen, callback, contenedor y tipo genérico: copiables salvo que sus
      // argumentos contengan `unique`.
      return true;
    }
  }
}

// Tomar una referencia a un valor capturado por copia desde una closure
// apuntaría a la copia local. Es E0608; el llamante solo continúa con el
// préstamo si la variable no está capturada.
export function reject_reference_capture(
  ctx: CheckContext,
  variable: VarInfo,
  span: Span,
): boolean {
  if (!is_captured_from_lambda(ctx, variable)) return false;
  ctx.sink.add(
    make_error(
      CODES.captured_mutation,
      `no se puede tomar una referencia a «${variable.name}» desde una closure: se captura por copia`,
      span,
      "la referencia apuntaría a una copia local de la closure",
      "pasa el dato como parámetro o comparte el estado con «shared»",
    ),
  );
  return true;
}

// Reglas de préstamos persistentes, iteración y suspensión async.
// Este módulo es parte del verificador: el checker solo registra las
// operaciones y el ámbito en que ocurren.

import { CODES } from "../../../diagnostics/codes.ts";
import { error as make_error } from "../../../diagnostics/diagnostic.ts";
import type { Span } from "../../../util/span.ts";
import type { CheckContext } from "../../../semantic/checker_context.ts";

// Comprueba que se puede crear un préstamo de `name`. Los préstamos
// compartidos pueden coexistir; uno mutable exige exclusividad.
export function ensure_can_borrow(
  ctx: CheckContext,
  name: string,
  span: Span,
  mutable: boolean,
): boolean {
  for (let index = ctx.session.borrows.length - 1; index >= 0; index -= 1) {
    const borrow = ctx.session.borrows[index];
    if (borrow === undefined || borrow.name !== name) continue;
    if (!mutable && !borrow.mutable) continue;
    ctx.sink.add(
      make_error(
        CODES.exclusive_borrow,
        `no se puede crear un préstamo ${mutable ? "mutable" : "compartido"} de «${name}»: ya existe un préstamo ${borrow.mutable ? "mutable" : "compartido"} activo`,
        span,
        `el préstamo se creó en la línea ${borrow.span.start.line}`,
        mutable
          ? "espera a que el préstamo anterior deje de usarse o cierra su ámbito"
          : "solo puede haber un préstamo mutable a la vez; los compartidos sí pueden coexistir",
      ),
    );
    return false;
  }
  return true;
}

// Registra un préstamo persistente de `name` en el ámbito actual.
export function add_borrow(
  ctx: CheckContext,
  name: string,
  span: Span,
  mutable = false,
): boolean {
  if (!ensure_can_borrow(ctx, name, span, mutable)) return false;
  ctx.session.borrows.push({ name, depth: ctx.scope_depth, span, mutable });
  return true;
}

// Devuelve el préstamo activo de `name`, si lo hay.
export function borrow_of(ctx: CheckContext, name: string) {
  for (let index = ctx.session.borrows.length - 1; index >= 0; index -= 1) {
    const borrow = ctx.session.borrows[index];
    if (borrow !== undefined && borrow.name === name) return borrow;
  }
  return undefined;
}

// Error si `name` se está recorriendo con `for`.
export function ensure_not_iterating(
  ctx: CheckContext,
  name: string,
  span: Span,
  action: string,
): boolean {
  const active = ctx.session.iterating.find((item) => item.name === name);
  if (active === undefined) return true;
  ctx.sink.add(
    make_error(
      CODES.mutation_during_iteration,
      `no se puede ${action} «${name}» mientras se recorre con «for»`,
      span,
      `el bucle empieza en la línea ${active.span.start.line}`,
      "recorre una copia o recoge los cambios y aplícalos después",
    ),
  );
  return false;
}

// Error si `name` está prestado: mutar mientras hay un alias activo
// rompe la exclusividad.
export function ensure_not_borrowed(
  ctx: CheckContext,
  name: string,
  span: Span,
  action: string,
): boolean {
  const borrow = borrow_of(ctx, name);
  if (borrow === undefined) return true;
  ctx.sink.add(
    make_error(
      CODES.exclusive_borrow,
      `no se puede ${action} «${name}» mientras existe un préstamo activo`,
      span,
      `el préstamo se creó en la línea ${borrow.span.start.line}`,
      "cierra el préstamo en un bloque «do» o deja de usar la referencia",
    ),
  );
  return false;
}

// Error si un préstamo local sigue vivo al suspender una tarea.
export function ensure_no_borrow_across_await(ctx: CheckContext, span: Span): boolean {
  const borrow = ctx.session.borrows[ctx.session.borrows.length - 1];
  if (borrow === undefined) return false;
  ctx.sink.add(
    make_error(
      CODES.borrow_across_await,
      `«${borrow.name}» sigue prestado cuando la tarea se suspende`,
      span,
      "suelta el préstamo antes del «await»: una referencia no puede cruzar un punto de suspensión",
    ),
  );
  return true;
}

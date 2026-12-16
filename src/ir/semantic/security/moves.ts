// Reglas de movimientos de valores `unique<T>`. El estado de qué lugares se
// movieron vive en la sesión del verificador; el checker solo notifica
// lecturas, reasignaciones y consumos.

import { CODES } from "../../../diagnostics/codes.ts";
import { error as make_error } from "../../../diagnostics/diagnostic.ts";
import type { Span } from "../../../util/span.ts";
import type { CheckContext } from "../../../semantic/checker_context.ts";
import type { VarInfo } from "../../../semantic/scopes.ts";
import { lookup } from "../../../semantic/scopes.ts";
import { is_moved, set_moved } from "../session.ts";

// Una lectura de una variable ya movida es E0601.
export function check_moved_use(
  ctx: CheckContext,
  name: string,
  variable: VarInfo,
  span: Span,
): void {
  // Los movimientos ordinarios los comprueba la IR semántica. El dominio
  // conserva el caso de captura movida a `thread`, que el lowering representa
  // como una frontera opaca.
  if (!is_moved(ctx.session, variable) || !ctx.session.special_moves.has(variable)) return;
  ctx.sink.add(
    make_error(CODES.use_after_move, `«${name}» se usó después de moverse`, span),
  );
}

// Registra el consumo de `variable`. Un `defer` no puede consumir valores
// declarados fuera de él (E0209) ni perder un valor que usará después (E0601).
export function register_move(
  ctx: CheckContext,
  name: string,
  variable: VarInfo,
  span: Span,
): void {
  for (let index = ctx.defer_outer_scopes.length - 1; index >= 0; index -= 1) {
    const outer = ctx.defer_outer_scopes[index];
    if (outer !== undefined && lookup(outer, name) === variable) {
      ctx.sink.add(
        make_error(
          CODES.invalid_defer,
          `un «defer» no puede mover «${name}», declarado fuera de él`,
          span,
          "lee el valor o usa un método que tome un préstamo; los valores externos siguen viviendo hasta que el defer termina",
        ),
      );
      return;
    }
  }
  for (let index = ctx.session.deferred_use_frames.length - 1; index >= 0; index -= 1) {
    const frame = ctx.session.deferred_use_frames[index];
    if (frame !== undefined && frame.names.has(name)) {
      ctx.sink.add(
        make_error(
          CODES.use_after_move,
          `«${name}» se mueve antes de que se ejecute el «defer» que la usa`,
          span,
          `el «defer» se registró en la línea ${frame.span.start.line}`,
          "mueve el valor después del bloque o quita el defer",
        ),
      );
      break;
    }
  }
  set_moved(ctx.session, variable, true);
}

export function mark_variable_moved(ctx: CheckContext, variable: VarInfo): void {
  set_moved(ctx.session, variable, true);
}

export function reset_variable_moved(ctx: CheckContext, variable: VarInfo): void {
  set_moved(ctx.session, variable, false);
}

export function mark_thread_capture_moved(ctx: CheckContext, variable: VarInfo): void {
  ctx.session.special_moves.add(variable);
}

// Análisis de flujo de movimientos.
//
// El checker recorre el AST una vez; para que `E0601` (uso tras movimiento)
// no dependa del orden textual de las ramas, cada rama parte del estado
// anterior y al unir caminos un valor está movido si lo está en cualquier
// camino alcanzable. Un `return`, `break` o `continue` cierra el camino y no
// aporta su estado al punto de unión.

import type { Block } from "../frontend/ast.ts";
import type { CheckContext } from "./checker_context.ts";
import type { VarInfo } from "./scopes.ts";

export interface FlowFrame {
  terminated: boolean;
}

export interface MoveSnapshot {
  readonly moved: ReadonlyMap<VarInfo, boolean>;
}

export function push_flow_frame(ctx: CheckContext): FlowFrame {
  const frame: FlowFrame = { terminated: false };
  ctx.flow_frames.push(frame);
  return frame;
}

export function pop_flow_frame(ctx: CheckContext, frame: FlowFrame): void {
  const index = ctx.flow_frames.lastIndexOf(frame);
  if (index >= 0) ctx.flow_frames.splice(index, 1);
}

export function current_flow_frame(ctx: CheckContext): FlowFrame | undefined {
  return ctx.flow_frames[ctx.flow_frames.length - 1];
}

export function mark_path_terminated(ctx: CheckContext): void {
  const frame = current_flow_frame(ctx);
  if (frame !== undefined) frame.terminated = true;
}

export function block_terminated(ctx: CheckContext, block: Block): boolean {
  return ctx.block_terminated.get(block) === true;
}

export function record_block_termination(ctx: CheckContext, block: Block, terminated: boolean): void {
  ctx.block_terminated.set(block, terminated);
}

// Estado de todos los `VarInfo` visibles en la pila de ámbitos.
export function capture_moves(ctx: CheckContext): MoveSnapshot {
  const moved = new Map<VarInfo, boolean>();
  let scope: CheckContext["scope"] | undefined = ctx.scope;
  while (scope !== undefined) {
    for (const variable of scope.vars.values()) moved.set(variable, variable.moved);
    scope = scope.parent;
  }
  return { moved };
}

// Restaura el estado de las variables que ya existían en la instantánea.
// Las variables declaradas dentro de una rama desaparecen con su ámbito y no
// forman parte del punto de unión.
export function restore_moves(ctx: CheckContext, snapshot: MoveSnapshot): void {
  let scope: CheckContext["scope"] | undefined = ctx.scope;
  while (scope !== undefined) {
    for (const variable of scope.vars.values()) {
      const moved = snapshot.moved.get(variable);
      if (moved !== undefined) variable.moved = moved;
    }
    scope = scope.parent;
  }
}

// Unión de caminos alcanzables: movido si lo está en al menos uno.
export function merge_moves(snapshots: readonly MoveSnapshot[]): MoveSnapshot {
  const moved = new Map<VarInfo, boolean>();
  for (const snapshot of snapshots) {
    for (const [variable, value] of snapshot.moved) {
      if (value) moved.set(variable, true);
      else if (!moved.has(variable)) moved.set(variable, false);
    }
  }
  return { moved };
}

export interface BranchOutcome {
  readonly state: MoveSnapshot;
  readonly terminated: boolean;
}

// Une las ramas de un `if`/`switch`/`match`. Si todas terminan, el camino
// actual queda cerrado; si alguna cae al punto de unión, se restaura la
// unión de movimientos alcanzables. `fallthrough` añade el camino en el que
// ninguna rama se ejecuta (condición falsa sin `else` o variante no cubierta).
export function join_branches(
  ctx: CheckContext,
  before: MoveSnapshot,
  outcomes: readonly BranchOutcome[],
  fallthrough: boolean,
): boolean {
  const states: MoveSnapshot[] = [];
  for (const outcome of outcomes) {
    if (!outcome.terminated) states.push(outcome.state);
  }
  if (fallthrough) states.push(before);
  if (states.length === 0) {
    restore_moves(ctx, before);
    mark_path_terminated(ctx);
    return true;
  }
  restore_moves(ctx, merge_moves(states));
  return false;
}

// Estado de verificación de seguridad recogido durante el recorrido del
// módulo. El checker solo aporta hechos y tipos; las decisiones sobre
// movimientos, préstamos, orígenes, capturas y hilos viven aquí y en los
// módulos de `security/`. Al final del módulo el verificador publica estos
// diagnósticos junto con los de la IR semántica.

import type { CallNode, LambdaNode } from "../../frontend/ast.ts";
import type { Scope, VarInfo } from "../../semantic/scopes.ts";
import type { Span } from "../../util/span.ts";

// Préstamo activo de una variable (`r = ref(x)`): mientras viva, `x`
// no se puede mutar ni pasar como `mut` (Ley de Exclusividad).
export interface Borrow {
  readonly name: string;
  readonly depth: number;
  readonly span: Span;
  // Un préstamo mutable es exclusivo: no admite otro préstamo del mismo
  // lugar, ni siquiera compartido.
  readonly mutable: boolean;
}

// Lambda cuyo cuerpo se está chequeando. `base_scope` es el ámbito anterior
// al cuerpo: una variable declarada dentro de la lambda no se captura.
export interface LambdaFrame {
  readonly node: LambdaNode;
  readonly base_scope: Scope;
}

export interface DeferredUseFrame {
  readonly depth: number;
  readonly names: ReadonlySet<string>;
  readonly span: Span;
}

export interface MoveSnapshot {
  readonly moved: ReadonlyMap<VarInfo, boolean>;
}

export interface SecuritySession {
  borrows: Borrow[];
  iterating: { readonly name: string; readonly span: Span }[];
  call_origins: Map<CallNode, ReadonlyMap<string, string>>;
  expr_origins: Map<object, ReadonlyMap<string, string>>;
  return_origins: Set<string> | undefined;
  lambda_stack: LambdaFrame[];
  thread_lambda?: LambdaNode;
  deferred_use_frames: DeferredUseFrame[];
  moves: Map<VarInfo, boolean>;
  special_moves: Set<VarInfo>;
}

export function make_security_session(): SecuritySession {
  return {
    borrows: [],
    iterating: [],
    call_origins: new Map(),
    expr_origins: new Map(),
    return_origins: undefined,
    lambda_stack: [],
    deferred_use_frames: [],
    moves: new Map(),
    special_moves: new Set(),
  };
}

export function is_moved(session: SecuritySession, variable: VarInfo): boolean {
  return session.moves.get(variable) === true;
}

export function set_moved(session: SecuritySession, variable: VarInfo, moved: boolean): void {
  if (moved) session.moves.set(variable, true);
  else session.moves.delete(variable);
}

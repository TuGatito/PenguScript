// Ámbitos léxicos del checker.
//
// Un ámbito es un mapa de variables con su tipo y si se pueden
// reasignar. Los ámbitos se anidan y se consultan hacia arriba.

import type { Span } from "../util/span.ts";
import type { PenguType } from "./types.ts";

export type VarKind = "param" | "local" | "const" | "global";

export interface VarInfo {
  readonly name: string;
  // Profundidad del ámbito donde se declaró; las referencias solo pueden
  // apuntar a lugares de una región igual o más externa.
  readonly region: number;
  readonly type: PenguType;
  readonly mutable: boolean;
  readonly kind: VarKind;
  readonly span: Span;
  // Identidad estable del lugar que representa esta variable. Un `ref`
  // solo puede volver al llamante si su origen es un parámetro `ref`/`mut`
  // o el receptor del método.
  readonly origin: string;
  // Orígenes que puede alcanzar el valor actual. Un `ref` local guarda aquí
  // el lugar prestado, no su propia identidad.
  origins: Map<string, string>;
  moved: boolean;
  borrowed: boolean;
}

export interface Scope {
  readonly parent: Scope | undefined;
  readonly depth: number;
  readonly vars: Map<string, VarInfo>;
}

export function make_scope(parent?: Scope): Scope {
  return { parent, depth: parent === undefined ? 0 : parent.depth + 1, vars: new Map() };
}

export function declare(
  scope: Scope,
  name: string,
  type: PenguType,
  options: { mutable?: boolean; kind?: VarKind; span: Span },
): VarInfo | undefined {
  if (scope.vars.has(name)) return undefined;
  const kind = options.kind ?? "local";
  const info: VarInfo = {
    name,
    region: scope.depth,
    type,
    mutable: options.mutable ?? false,
    kind,
    span: options.span,
    origin: `${kind}:${options.span.file}:${options.span.start.offset}:${name}`,
    origins: new Map(),
    moved: false,
    borrowed: false,
  };
  scope.vars.set(name, info);
  return info;
}

export function declare_any(scope: Scope, info: VarInfo): void {
  scope.vars.set(info.name, info);
}

export function lookup(scope: Scope, name: string): VarInfo | undefined {
  let current: Scope | undefined = scope;
  while (current) {
    const found = current.vars.get(name);
    if (found) return found;
    current = current.parent;
  }
  return undefined;
}

export function current_scope_has(scope: Scope, name: string): boolean {
  return scope.vars.has(name);
}

// IR tipada y CFG de funciones PenguScript.
//
// Es una representación explícita para análisis de inicialización, movimientos
// y colocación exacta de drops. El checker sigue siendo la autoridad de tipos;
// el codegen C++/JS podrá consumir esta IR cuando sus análisis estén validados.

import type { Span } from "../util/span.ts";
import type { PenguType } from "../semantic/types.ts";

export type IrVarId = number;
export type IrBlockId = number;

export interface IrVar {
  readonly id: IrVarId;
  readonly name: string;
  readonly type: PenguType;
  readonly mutable: boolean;
  readonly span: Span;
}

export interface IrUse {
  readonly vars: readonly IrVar[];
}

export interface IrDeclare {
  readonly kind: "declare";
  readonly var: IrVar;
  readonly uses: readonly IrVar[];
  readonly span: Span;
}

export interface IrAssign {
  readonly kind: "assign";
  readonly var: IrVar;
  readonly uses: readonly IrVar[];
  readonly moves: readonly IrVar[];
  readonly span: Span;
}

export interface IrMove {
  readonly kind: "move";
  readonly var: IrVar;
  readonly span: Span;
}

export interface IrDrop {
  readonly kind: "drop";
  readonly var: IrVar;
  readonly span: Span;
}

export type IrCallMode = "value" | "shared" | "mutable";

export interface IrCallArgEffect {
  readonly var: IrVar;
  readonly mode: IrCallMode;
  readonly unique?: boolean;
}

export interface IrCallEffect {
  readonly callee: string;
  readonly args: readonly IrCallArgEffect[];
}

export interface IrEffect {
  readonly kind: "effect";
  readonly description: string;
  readonly uses: readonly IrVar[];
  readonly span: Span;
  readonly calls?: readonly IrCallEffect[];
}

export interface IrBorrow {
  readonly kind: "borrow";
  readonly var: IrVar;
  readonly mutable: boolean;
  readonly span: Span;
}

export type IrInstr = IrDeclare | IrAssign | IrMove | IrDrop | IrEffect | IrBorrow;

export interface IrJump {
  readonly kind: "jump";
  readonly target: IrBlockId;
}

export interface IrBranch {
  readonly kind: "branch";
  readonly condition: string;
  readonly uses: readonly IrVar[];
  readonly then_target: IrBlockId;
  readonly else_target: IrBlockId;
  readonly span: Span;
}

export interface IrReturn {
  readonly kind: "return";
  readonly uses: readonly IrVar[];
  readonly span: Span;
}

export interface IrUnreachable {
  readonly kind: "unreachable";
  readonly span: Span;
}

export type IrTerminator = IrJump | IrBranch | IrReturn | IrUnreachable;

export interface IrBasicBlock {
  readonly id: IrBlockId;
  readonly label: string;
  readonly instructions: readonly IrInstr[];
  readonly terminator: IrTerminator;
  readonly span: Span;
}

export interface IrParam {
  readonly name: string;
  readonly type: PenguType;
  readonly var: IrVar;
}

export interface IrFunction {
  readonly name: string;
  readonly params: readonly IrParam[];
  readonly result: PenguType;
  readonly vars: readonly IrVar[];
  readonly blocks: readonly IrBasicBlock[];
  readonly entry: IrBlockId;
  readonly span: Span;
}

export interface IrModule {
  readonly file: string;
  readonly functions: readonly IrFunction[];
  readonly prepared?: boolean;
}

export interface IrDiagnostic {
  readonly code: "E0610" | "E0611";
  readonly message: string;
  readonly span: Span;
}

// Resúmenes interprocedurales de funciones sobre la IR.
//
// Cada resumen describe qué hace una función con sus parámetros: si los
// consume (move), si los presta de forma compartida o mutable y si el préstamo
// sobrevive a la llamada. El punto fijo propaga esos efectos a través de
// llamadas a funciones del mismo módulo. Con el resumen se insertan los
// movimientos que el codegen/análisis deben ver en el llamador.

import type {
  IrCallArgEffect,
  IrFunction,
  IrInstr,
  IrModule,
} from "./ir.ts";

export interface ParamSummary {
  readonly index: number;
  readonly name: string;
  readonly consumed: boolean;
  readonly borrowed_shared: boolean;
  readonly borrowed_mutable: boolean;
}

export interface FunctionSummary {
  readonly name: string;
  readonly params: readonly ParamSummary[];
  readonly consumes: readonly number[];
  readonly borrows_shared: readonly number[];
  readonly borrows_mutable: readonly number[];
}

export interface ModuleSummaries {
  readonly summaries: ReadonlyMap<string, FunctionSummary>;
}

function param_indices(fn: IrFunction): Map<number, number> {
  const map = new Map<number, number>();
  fn.params.forEach((param, index) => map.set(param.var.id, index));
  return map;
}

interface MutableParam {
  consumed: boolean;
  borrowed_shared: boolean;
  borrowed_mutable: boolean;
}

function initial_params(fn: IrFunction): MutableParam[] {
  return fn.params.map(() => ({ consumed: false, borrowed_shared: false, borrowed_mutable: false }));
}

function collect_direct_effects(fn: IrFunction, states: MutableParam[]): void {
  const indices = param_indices(fn);
  const mark = (var_id: number, mode: "consumed" | "shared" | "mutable"): void => {
    const index = indices.get(var_id);
    if (index === undefined) return;
    const state = states[index];
    if (state === undefined) return;
    if (mode === "consumed") state.consumed = true;
    if (mode === "shared") state.borrowed_shared = true;
    if (mode === "mutable") state.borrowed_mutable = true;
  };
  for (const block of fn.blocks) {
    for (const instr of block.instructions) {
      if (instr.kind === "move") {
        mark(instr.var.id, "consumed");
      } else if (instr.kind === "assign") {
        for (const moved of instr.moves) mark(moved.id, "consumed");
      } else if (instr.kind === "borrow") {
        mark(instr.var.id, instr.mutable ? "mutable" : "shared");
      } else if (instr.kind === "effect") {
        for (const call of instr.calls ?? []) {
          for (const arg of call.args) {
            if (arg.mode === "mutable") mark(arg.var.id, "mutable");
            else if (arg.mode === "shared") mark(arg.var.id, "shared");
            else if (arg.unique === true || arg.var.type.kind === "unique") mark(arg.var.id, "consumed");
          }
        }
      }
    }
  }
}

function freeze_summary(fn: IrFunction, states: readonly MutableParam[]): FunctionSummary {
  const params: ParamSummary[] = fn.params.map((param, index) => {
    const state = states[index] ?? { consumed: false, borrowed_shared: false, borrowed_mutable: false };
    return {
      index,
      name: param.name,
      consumed: state.consumed,
      borrowed_shared: state.borrowed_shared,
      borrowed_mutable: state.borrowed_mutable,
    };
  });
  return {
    name: fn.name,
    params,
    consumes: params.filter((item) => item.consumed).map((item) => item.index),
    borrows_shared: params.filter((item) => item.borrowed_shared).map((item) => item.index),
    borrows_mutable: params.filter((item) => item.borrowed_mutable).map((item) => item.index),
  };
}

function propagate_from_calls(
  fn: IrFunction,
  states: MutableParam[],
  summaries: ReadonlyMap<string, FunctionSummary>,
): boolean {
  const indices = param_indices(fn);
  let changed = false;
  const apply = (index: number, field: "consumed" | "borrowed_shared" | "borrowed_mutable"): void => {
    const state = states[index];
    if (state === undefined || state[field]) return;
    state[field] = true;
    changed = true;
  };
  for (const block of fn.blocks) {
    for (const instr of block.instructions) {
      if (instr.kind !== "effect") continue;
      for (const call of instr.calls ?? []) {
        const summary = summaries.get(call.callee);
        if (summary === undefined) continue;
        call.args.forEach((arg, arg_index) => {
          const callee_param = summary.params[arg_index];
          if (callee_param === undefined) return;
          const caller_index = indices.get(arg.var.id);
          if (caller_index === undefined) return;
          if (callee_param.consumed || (arg.mode === "value" && (arg.unique === true || arg.var.type.kind === "unique"))) {
            apply(caller_index, "consumed");
          }
          if (callee_param.borrowed_shared) apply(caller_index, "borrowed_shared");
          if (callee_param.borrowed_mutable) apply(caller_index, "borrowed_mutable");
        });
      }
    }
  }
  return changed;
}

export function summarize_functions(module: IrModule): ModuleSummaries {
  const states = new Map<string, MutableParam[]>();
  for (const fn of module.functions) {
    const current = initial_params(fn);
    collect_direct_effects(fn, current);
    states.set(fn.name, current);
  }
  let summaries = new Map<string, FunctionSummary>();
  let changed = true;
  let guard = 0;
  while (changed && guard < 64) {
    guard += 1;
    changed = false;
    summaries = new Map();
    for (const fn of module.functions) {
      const current = states.get(fn.name) ?? initial_params(fn);
      summaries.set(fn.name, freeze_summary(fn, current));
    }
    for (const fn of module.functions) {
      const current = states.get(fn.name) ?? initial_params(fn);
      if (propagate_from_calls(fn, current, summaries)) changed = true;
    }
  }
  summaries = new Map();
  for (const fn of module.functions) {
    summaries.set(fn.name, freeze_summary(fn, states.get(fn.name) ?? initial_params(fn)));
  }
  return { summaries };
}

function should_move(arg: IrCallArgEffect, callee_param: ParamSummary | undefined): boolean {
  if (callee_param?.consumed === true) return true;
  return arg.mode === "value" && (arg.unique === true || arg.var.type.kind === "unique");
}

export function apply_summaries(module: IrModule, summaries: ModuleSummaries): IrModule {
  const functions = module.functions.map((fn) => {
    const blocks = fn.blocks.map((block) => {
      const instructions: IrInstr[] = [];
      for (const instr of block.instructions) {
        instructions.push(instr);
        if (instr.kind !== "effect") continue;
        const moved = new Set<number>();
        for (const call of instr.calls ?? []) {
          const summary = summaries.summaries.get(call.callee);
          call.args.forEach((arg, arg_index) => {
            const callee_param = summary?.params[arg_index];
            if (!should_move(arg, callee_param)) return;
            if (moved.has(arg.var.id)) return;
            moved.add(arg.var.id);
            instructions.push({ kind: "move", var: arg.var, span: instr.span });
          });
        }
      }
      return { ...block, instructions };
    });
    return { ...fn, blocks };
  });
  return { ...module, functions };
}

export function prepare_module(module: IrModule): { readonly module: IrModule; readonly summaries: ModuleSummaries } {
  const summaries = summarize_functions(module);
  if (module.prepared === true) return { module, summaries };
  return { module: { ...apply_summaries(module, summaries), prepared: true }, summaries };
}

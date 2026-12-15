// Resúmenes interprocedurales por ID de función y SCC.
//
// Cada contrato describe qué hace una función con sus parámetros: si los
// consume, si los presta de forma compartida o mutable. Los resúmenes se
// indexan por `FunctionId`, nunca por nombre, y se calculan con un punto fijo
// monótono sobre el grafo de llamadas. Las llamadas a funciones desconocidas
// (extern, intrínsecas, punteros) usan el contrato conservador del argumento.

import type {
  CallArgument,
  FunctionContract,
  FunctionId,
  ModuleContracts,
  SemanticFunction,
  SemanticInstruction,
  SemanticIrModule,
} from "./ir.ts";

interface MutableParam {
  consumed: boolean;
  borrowed_shared: boolean;
  borrowed_mutable: boolean;
}

function initial_params(fn: SemanticFunction): MutableParam[] {
  return fn.params.map(() => ({ consumed: false, borrowed_shared: false, borrowed_mutable: false }));
}

function param_indices(fn: SemanticFunction): Map<number, number> {
  const map = new Map<number, number>();
  for (const [index, param] of fn.params.entries()) map.set(param.local, index);
  return map;
}

function local_root(module: SemanticIrModule, fn: SemanticFunction, place_id: number): number | undefined {
  void module;
  for (const place of fn.places) {
    if (place.id === place_id) return place.root;
  }
  return undefined;
}

function call_rvalues(fn: SemanticFunction): readonly { readonly callee: string; readonly args: readonly CallArgument[] }[] {
  const calls: { readonly callee: string; readonly args: readonly CallArgument[] }[] = [];
  for (const block of fn.blocks) {
    for (const instr of block.instructions) {
      if ((instr.kind === "init" || instr.kind === "assign") && instr.rvalue.kind === "call") {
        calls.push({ callee: instr.rvalue.callee, args: instr.rvalue.args });
      }
    }
  }
  return calls;
}

function mark_direct_effects(module: SemanticIrModule, fn: SemanticFunction, states: MutableParam[]): void {
  const indices = param_indices(fn);
  const mark_place = (place_id: number, mode: "consumed" | "shared" | "mutable"): void => {
    const root = local_root(module, fn, place_id);
    if (root === undefined) return;
    const index = indices.get(root);
    if (index === undefined) return;
    const state = states[index];
    if (state === undefined) return;
    if (mode === "consumed") state.consumed = true;
    else if (mode === "shared") state.borrowed_shared = true;
    else state.borrowed_mutable = true;
  };
  for (const block of fn.blocks) {
    for (const instr of block.instructions) {
      if (instr.kind === "move") mark_place(instr.from, "consumed");
      else if (instr.kind === "borrow") mark_place(instr.place, instr.mutable ? "mutable" : "shared");
      else if (instr.kind === "effect") {
        for (const place of instr.uses) mark_place(place, "shared");
      } else if ((instr.kind === "init" || instr.kind === "assign") && instr.rvalue.kind === "call") {
        for (const arg of instr.rvalue.args) {
          if (arg.mode === "mutable") mark_place(arg.place, "mutable");
          else if (arg.mode === "shared") mark_place(arg.place, "shared");
          else if (arg.consumes) mark_place(arg.place, "consumed");
        }
      }
    }
  }
}

function freeze_contract(fn: SemanticFunction, states: readonly MutableParam[]): FunctionContract {
  const params = fn.params.map((param, index) => {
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
    function_id: fn.id,
    params,
    consumes: params.filter((param) => param.consumed).map((param) => param.index),
    borrows_shared: params.filter((param) => param.borrowed_shared).map((param) => param.index),
    borrows_mutable: params.filter((param) => param.borrowed_mutable).map((param) => param.index),
  };
}

function call_graph(module: SemanticIrModule, by_name: ReadonlyMap<string, SemanticFunction>): Map<FunctionId, Set<FunctionId>> {
  const graph = new Map<FunctionId, Set<FunctionId>>();
  for (const fn of module.functions) graph.set(fn.id, new Set());
  for (const fn of module.functions) {
    const edges = graph.get(fn.id);
    if (edges === undefined) continue;
    for (const call of call_rvalues(fn)) {
      const target = by_name.get(call.callee);
      if (target !== undefined) edges.add(target.id);
    }
  }
  return graph;
}

function tarjan_sccs(module: SemanticIrModule, graph: ReadonlyMap<FunctionId, ReadonlySet<FunctionId>>): readonly (readonly FunctionId[])[] {
  let index = 0;
  const indices = new Map<FunctionId, number>();
  const low = new Map<FunctionId, number>();
  const stack: FunctionId[] = [];
  const on_stack = new Set<FunctionId>();
  const result: FunctionId[][] = [];

  const strong = (node: FunctionId): void => {
    indices.set(node, index);
    low.set(node, index);
    index += 1;
    stack.push(node);
    on_stack.add(node);
    for (const next of graph.get(node) ?? []) {
      if (!indices.has(next)) {
        strong(next);
        low.set(node, Math.min(low.get(node) ?? 0, low.get(next) ?? 0));
      } else if (on_stack.has(next)) {
        low.set(node, Math.min(low.get(node) ?? 0, indices.get(next) ?? 0));
      }
    }
    if ((low.get(node) ?? 0) === (indices.get(node) ?? -1)) {
      const component: FunctionId[] = [];
      while (stack.length > 0) {
        const item = stack.pop();
        if (item === undefined) break;
        on_stack.delete(item);
        component.push(item);
        if (item === node) break;
      }
      result.push(component);
    }
  };

  for (const fn of module.functions) {
    if (!indices.has(fn.id)) strong(fn.id);
  }
  return result;
}

export function compute_contracts(module: SemanticIrModule): ModuleContracts {
  const by_name = new Map<string, SemanticFunction>();
  for (const fn of module.functions) by_name.set(fn.name, fn);
  const graph = call_graph(module, by_name);
  const sccs = tarjan_sccs(module, graph);

  const states = new Map<FunctionId, MutableParam[]>();
  for (const fn of module.functions) {
    const current = initial_params(fn);
    mark_direct_effects(module, fn, current);
    states.set(fn.id, current);
  }

  const apply = (fn: SemanticFunction, callee: SemanticFunction, arg: CallArgument, arg_index: number, summaries: ReadonlyMap<FunctionId, FunctionContract>): void => {
    const indices = param_indices(fn);
    const root = local_root(module, fn, arg.place);
    if (root === undefined) return;
    const caller_index = indices.get(root);
    if (caller_index === undefined) return;
    const state = states.get(fn.id)?.[caller_index];
    if (state === undefined) return;
    const callee_contract = summaries.get(callee.id);
    const callee_param = callee_contract?.params[arg_index];
    if (callee_param?.consumed === true || arg.consumes) state.consumed = true;
    if (callee_param?.borrowed_shared === true || arg.mode === "shared") state.borrowed_shared = true;
    if (callee_param?.borrowed_mutable === true || arg.mode === "mutable") state.borrowed_mutable = true;
  };

  const max_iterations = module.functions.length * 4 + 8;
  for (let pass = 0; pass < max_iterations; pass += 1) {
    const summaries = new Map<FunctionId, FunctionContract>();
    for (const fn of module.functions) summaries.set(fn.id, freeze_contract(fn, states.get(fn.id) ?? initial_params(fn)));
    let changed = false;
    for (const fn of module.functions) {
      for (const call of call_rvalues(fn)) {
        const callee = by_name.get(call.callee);
        if (callee === undefined) continue;
        call.args.forEach((arg, arg_index) => {
          const before = states.get(fn.id)?.[param_indices(fn).get(local_root(module, fn, arg.place) ?? -1) ?? -1];
          const snapshot = before === undefined ? undefined : { ...before };
          apply(fn, callee, arg, arg_index, summaries);
          const after = states.get(fn.id)?.[param_indices(fn).get(local_root(module, fn, arg.place) ?? -1) ?? -1];
          if (snapshot !== undefined && after !== undefined && (snapshot.consumed !== after.consumed || snapshot.borrowed_shared !== after.borrowed_shared || snapshot.borrowed_mutable !== after.borrowed_mutable)) {
            changed = true;
          }
        });
      }
    }
    if (!changed) break;
  }

  const contracts = new Map<FunctionId, FunctionContract>();
  for (const fn of module.functions) {
    contracts.set(fn.id, freeze_contract(fn, states.get(fn.id) ?? initial_params(fn)));
  }
  return { contracts, sccs };
}

// Análisis de datos sobre la IR: alcanzabilidad, dominadores, inicialización
// definitiva, movimientos y drops. Los diagnósticos de esta capa son internos
// de la IR (E0610/E0611) y se expondrán al usuario cuando el codegen consuma
// la IR; los tests fijan sus invariantes desde ya.

import type {
  IrBasicBlock,
  IrDiagnostic,
  IrFunction,
  IrInstr,
  IrModule,
  IrVar,
  IrVarId,
} from "./ir.ts";
import type { FunctionSummary } from "./summary.ts";
import { prepare_module } from "./summary.ts";

export type LifeStatus = "live" | "moved" | "dropped";
export type BlockState = ReadonlyMap<IrVarId, LifeStatus>;

export interface DropEvent {
  readonly var: IrVarId;
  readonly block: number;
  readonly executed: boolean;
}

export interface IrAnalysis {
  readonly reachable: ReadonlySet<number>;
  readonly predecessors: ReadonlyMap<number, readonly number[]>;
  readonly dominators: ReadonlyMap<number, ReadonlySet<number>>;
  readonly block_in: ReadonlyMap<number, BlockState>;
  readonly block_out: ReadonlyMap<number, BlockState>;
  readonly diagnostics: readonly IrDiagnostic[];
  readonly drops: readonly DropEvent[];
}

function successors(block: IrBasicBlock): readonly number[] {
  const term = block.terminator;
  switch (term.kind) {
    case "jump":
      return [term.target];
    case "branch":
      return [term.then_target, term.else_target];
    case "return":
    case "unreachable":
      return [];
  }
}

function status_of(state: BlockState, varId: IrVarId): LifeStatus | undefined {
  return state.get(varId);
}

function join_states(states: readonly BlockState[]): Map<IrVarId, LifeStatus> {
  const result = new Map<IrVarId, LifeStatus>();
  if (states.length === 0) return result;
  const first = states[0];
  if (first === undefined) return result;
  for (const [varId, status] of first) {
    let anyMoved = status === "moved";
    let allLive = status === "live";
    let allDropped = status === "dropped";
    let present = true;
    for (let index = 1; index < states.length; index += 1) {
      const other = states[index]?.get(varId);
      if (other === undefined) present = false;
      if (other === "moved") anyMoved = true;
      if (other !== "live") allLive = false;
      if (other !== "dropped") allDropped = false;
    }
    if (!present) continue;
    if (anyMoved) result.set(varId, "moved");
    else if (allLive) result.set(varId, "live");
    else if (allDropped) result.set(varId, "dropped");
  }
  return result;
}

function same_state(left: BlockState, right: BlockState): boolean {
  if (left.size !== right.size) return false;
  for (const [varId, status] of left) {
    if (right.get(varId) !== status) return false;
  }
  return true;
}

export function analyze_function(fn: IrFunction): IrAnalysis {
  const byId = new Map<number, IrBasicBlock>();
  for (const block of fn.blocks) byId.set(block.id, block);

  const reachable = new Set<number>();
  const stack = [fn.entry];
  while (stack.length > 0) {
    const id = stack.pop();
    if (id === undefined || reachable.has(id)) continue;
    const block = byId.get(id);
    if (block === undefined) continue;
    reachable.add(id);
    for (const target of successors(block)) {
      if (!reachable.has(target)) stack.push(target);
    }
  }

  // Orden de recorrido desde la entrada para que el punto fijo procese
  // cabeceras de bucle antes que sus cuerpos en la primera pasada.
  const order: number[] = [];
  const seen_order = new Set<number>();
  const queue = [fn.entry];
  while (queue.length > 0) {
    const id = queue.shift();
    if (id === undefined || seen_order.has(id)) continue;
    const block = byId.get(id);
    if (block === undefined) continue;
    seen_order.add(id);
    order.push(id);
    for (const target of successors(block)) {
      if (!seen_order.has(target)) queue.push(target);
    }
  }

  const predecessors = new Map<number, number[]>();
  for (const block of fn.blocks) predecessors.set(block.id, []);
  for (const block of fn.blocks) {
    if (!reachable.has(block.id)) continue;
    for (const target of successors(block)) {
      if (reachable.has(target)) predecessors.get(target)?.push(block.id);
    }
  }

  // Dominadores por intersección iterativa sobre bloques alcanzables.
  const allReachable = new Set(reachable);
  const dominators = new Map<number, Set<number>>();
  for (const id of reachable) {
    dominators.set(id, id === fn.entry ? new Set([id]) : new Set(allReachable));
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of reachable) {
      if (id === fn.entry) continue;
      const preds = (predecessors.get(id) ?? []).filter((pred) => pred !== id);
      let intersection: Set<number> | undefined;
      for (const pred of preds) {
        const predDom = dominators.get(pred) ?? new Set<number>();
        if (intersection === undefined) intersection = new Set(predDom);
        else {
          for (const item of [...intersection]) {
            if (!predDom.has(item)) intersection.delete(item);
          }
        }
      }
      const next = new Set(intersection ?? []);
      next.add(id);
      const previous = dominators.get(id) ?? new Set<number>();
      if (next.size !== previous.size || [...next].some((item) => !previous.has(item))) {
        dominators.set(id, next);
        changed = true;
      }
    }
  }

  const diagnostics: IrDiagnostic[] = [];
  const drops: DropEvent[] = [];
  const block_in = new Map<number, Map<IrVarId, LifeStatus>>();
  const block_out = new Map<number, Map<IrVarId, LifeStatus>>();

  const entryState = new Map<IrVarId, LifeStatus>();
  for (const param of fn.params) entryState.set(param.var.id, "live");

  const report = (block: IrBasicBlock, message: string, span = block.span): void => {
    diagnostics.push({ code: "E0610", message, span });
  };
  const report_drop = (block: IrBasicBlock, message: string, span = block.span): void => {
    diagnostics.push({ code: "E0611", message, span });
  };

  let reporting = false;

  const check_uses = (
    block: IrBasicBlock,
    uses: readonly IrVar[],
    state: Map<IrVarId, LifeStatus>,
    span = block.span,
  ): void => {
    if (!reporting) return;
    for (const variable of uses) {
      const status = status_of(state, variable.id);
      if (status === undefined) {
        report(block, `la variable «${variable.name}» se usa sin inicializarse`, variable.span ?? span);
      } else if (status === "moved") {
        report(block, `la variable «${variable.name}» se usa después de moverse`, variable.span ?? span);
      }
    }
  };

  const transfer_instruction = (block: IrBasicBlock, instr: IrInstr, state: Map<IrVarId, LifeStatus>): void => {
    switch (instr.kind) {
      case "declare": {
        check_uses(block, instr.uses, state, instr.span);
        state.set(instr.var.id, "live");
        return;
      }
      case "assign": {
        check_uses(block, instr.uses, state, instr.span);
        for (const moved of instr.moves) state.set(moved.id, "moved");
        state.set(instr.var.id, "live");
        return;
      }
      case "move": {
        const status = state.get(instr.var.id);
        if (status === undefined) {
          if (reporting) report(block, `la variable «${instr.var.name}» se mueve sin inicializarse`, instr.span);
        } else if (status === "moved") {
          if (reporting) report(block, `la variable «${instr.var.name}» se mueve dos veces`, instr.span);
        } else state.set(instr.var.id, "moved");
        return;
      }
      case "drop": {
        const status = state.get(instr.var.id);
        if (status === "live") {
          state.set(instr.var.id, "dropped");
          if (reporting) drops.push({ var: instr.var.id, block: block.id, executed: true });
        } else if (status === "moved") {
          // Un valor movido no necesita drop: la instrucción es una guarda
          // condicional, no un doble drop.
          if (reporting) drops.push({ var: instr.var.id, block: block.id, executed: false });
        } else if (status === "dropped") {
          if (reporting) {
            report_drop(block, `la variable «${instr.var.name}» se destruye dos veces`, instr.span);
            drops.push({ var: instr.var.id, block: block.id, executed: false });
          }
        } else {
          if (reporting) {
            report_drop(block, `se intenta destruir «${instr.var.name}» sin inicializarse`, instr.span);
            drops.push({ var: instr.var.id, block: block.id, executed: false });
          }
        }
        return;
      }
      case "borrow": {
        const status = state.get(instr.var.id);
        if (reporting && status === undefined) report(block, `se presta «${instr.var.name}» sin inicializarse`, instr.span);
        else if (reporting && status === "moved") report(block, `se presta «${instr.var.name}» después de moverse`, instr.span);
        return;
      }
      case "effect": {
        check_uses(block, instr.uses, state, instr.span);
        return;
      }
    }
  };

  const transfer_block = (block: IrBasicBlock, incoming: Map<IrVarId, LifeStatus>): Map<IrVarId, LifeStatus> => {
    const state = new Map(incoming);
    for (const instr of block.instructions) transfer_instruction(block, instr, state);
    const term = block.terminator;
    if (term.kind === "branch" || term.kind === "return") {
      check_uses(block, term.uses, state, term.span);
    }
    return state;
  };

  let dirty = true;
  while (dirty) {
    dirty = false;
    for (const block_id of order) {
      const block = byId.get(block_id);
      if (block === undefined || !reachable.has(block.id)) continue;
      let incoming: Map<IrVarId, LifeStatus>;
      if (block.id === fn.entry) {
        incoming = new Map(entryState);
      } else {
        const preds = predecessors.get(block.id) ?? [];
        const states = preds
          .map((pred) => block_out.get(pred))
          .filter((state): state is Map<IrVarId, LifeStatus> => state !== undefined);
        incoming = join_states(states);
      }
      const previousIn = block_in.get(block.id);
      if (previousIn === undefined || !same_state(previousIn, incoming)) {
        block_in.set(block.id, incoming);
        dirty = true;
      }
      const outgoing = transfer_block(block, incoming);
      const previousOut = block_out.get(block.id);
      if (previousOut === undefined || !same_state(previousOut, outgoing)) {
        block_out.set(block.id, outgoing);
        dirty = true;
      }
    }
  }

  // Pasada final de diagnóstico/drops desde un punto fijo, sin duplicados.
  reporting = true;
  for (const block_id of order) {
    const block = byId.get(block_id);
    if (block === undefined || !reachable.has(block.id)) continue;
    const incoming = block_in.get(block.id);
    if (incoming !== undefined) transfer_block(block, new Map(incoming));
  }

  return { reachable, predecessors, dominators, block_in, block_out, diagnostics, drops };
}

export function dominates(analysis: IrAnalysis, dominator: number, block: number): boolean {
  return analysis.dominators.get(block)?.has(dominator) ?? false;
}

export function diagnostics_for_module(functions: readonly IrFunction[]): readonly IrDiagnostic[] {
  return functions.flatMap((fn) => analyze_function(fn).diagnostics);
}

export interface IrModuleAnalysis {
  readonly module: IrModule;
  readonly summaries: ReadonlyMap<string, FunctionSummary>;
  readonly analyses: ReadonlyMap<string, IrAnalysis>;
  readonly diagnostics: readonly IrDiagnostic[];
}

export function analyze_module(module: IrModule): IrModuleAnalysis {
  const prepared = prepare_module(module);
  const analyses = new Map<string, IrAnalysis>();
  const diagnostics: IrDiagnostic[] = [];
  for (const fn of prepared.module.functions) {
    const analysis = analyze_function(fn);
    analyses.set(fn.name, analysis);
    diagnostics.push(...analysis.diagnostics);
  }
  return {
    module: prepared.module,
    summaries: prepared.summaries.summaries,
    analyses,
    diagnostics,
  };
}

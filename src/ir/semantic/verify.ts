// Verificador único de seguridad de la IR semántica (Fase 1).
//
// En esta fase verifica inicialización, movimientos, préstamos básicos y
// drops, calcula los planes de drops y devuelve un `VerifiedModule` opaco.
// Las funciones marcadas `type_complete: false` (por errores de tipos del
// checker o construcciones aún no representadas) no reciben garantías: se
// omiten del análisis (fail-closed) en lugar de inventar decisiones.

import type {
  BlockId,
  DropEvent,
  DropPlanEntry,
  FunctionId,
  LocalId,
  ModuleContracts,
  PlaceId,
  Rvalue,
  SemanticBlock,
  SemanticDiagnostic,
  SemanticFunction,
  SemanticInstruction,
  SemanticIrModule,
  SemanticPlace,
  VerifiedModule,
  VerifyOptions,
} from "./ir.ts";
import { assert_valid_semantic_ir } from "./validate.ts";
import { compute_contracts } from "./summary.ts";
import { seal_verified_module } from "./ir.ts";

type PlaceStatus = "uninit" | "init" | "moved" | "dropped";

interface LocalFlowState {
  init: boolean;
  moved: boolean;
  dropped: boolean;
  moved_projections: readonly string[];
}

type FlowState = Map<LocalId, LocalFlowState>;

interface AnalysisContext {
  readonly fn: SemanticFunction;
  readonly places: ReadonlyMap<PlaceId, SemanticPlace>;
  readonly locals: ReadonlyMap<LocalId, { readonly name: string; readonly order: number }>;
  readonly diagnostics: SemanticDiagnostic[];
  readonly drops: DropEvent[];
  readonly plans: DropPlanEntry[];
  readonly seen_diagnostics: Set<string>;
  reporting: boolean;
  block: SemanticBlock;
}

function empty_state(fn: SemanticFunction): FlowState {
  const state: FlowState = new Map();
  const params = new Set(fn.params.map((param) => param.local));
  for (const local of fn.locals) {
    state.set(local.id, { init: params.has(local.id), moved: false, dropped: false, moved_projections: [] });
  }
  return state;
}

// Estado optimista para el arranque del punto fijo de inicialización
// definitiva: los lugares aún no visitados se suponen inicializados y el
// análisis converge hacia abajo (intersección en las uniones). Sin esto, un
// bloque con un predecesor todavía no procesado en un bucle podría fijar un
// falso «sin inicializar».
function optimistic_state(fn: SemanticFunction): FlowState {
  const state: FlowState = new Map();
  for (const local of fn.locals) {
    state.set(local.id, { init: true, moved: false, dropped: false, moved_projections: [] });
  }
  return state;
}

function clone_state(state: FlowState): FlowState {
  const next: FlowState = new Map();
  for (const [id, value] of state) next.set(id, { init: value.init, moved: value.moved, dropped: value.dropped, moved_projections: [...value.moved_projections] });
  return next;
}

function same_state(left: FlowState, right: FlowState): boolean {
  if (left.size !== right.size) return false;
  for (const [id, value] of left) {
    const other = right.get(id);
    if (other === undefined || other.init !== value.init || other.moved !== value.moved || other.dropped !== value.dropped) return false;
    if (other.moved_projections.length !== value.moved_projections.length) return false;
    for (const projection of value.moved_projections) {
      if (!other.moved_projections.includes(projection)) return false;
    }
  }
  return true;
}

function join_states(states: readonly FlowState[], fn: SemanticFunction): FlowState {
  if (states.length === 0) return empty_state(fn);
  const result: FlowState = new Map();
  for (const local of fn.locals) {
    const values = states.map((state) => state.get(local.id) ?? { init: false, moved: false, dropped: false, moved_projections: [] });
    const projections = new Set<string>();
    for (const value of values) for (const projection of value.moved_projections) projections.add(projection);
    result.set(local.id, {
      init: values.every((value) => value.init),
      moved: values.some((value) => value.moved),
      dropped: values.some((value) => value.dropped),
      moved_projections: [...projections],
    });
  }
  return result;
}

function projection_key(place: SemanticPlace): string {
  return JSON.stringify(place.projections);
}

function projection_prefix_moved(place: SemanticPlace, moved: readonly string[]): boolean {
  if (place.projections.length === 0) return moved.length > 0;
  for (const entry of moved) {
    if (entry === projection_key(place)) return true;
  }
  return false;
}

function place_status(state: FlowState, place: SemanticPlace, fn: SemanticFunction): PlaceStatus {
  void fn;
  const local = state.get(place.root);
  if (local === undefined) return "uninit";
  if (local.moved) return "moved";
  if (local.dropped) return "dropped";
  if (!local.init) return "uninit";
  if (projection_prefix_moved(place, local.moved_projections)) return "moved";
  return "init";
}

function mark_place_moved(state: FlowState, place: SemanticPlace, fn: SemanticFunction): void {
  const local = state.get(place.root);
  if (local === undefined) return;
  if (place.projections.length === 0) {
    local.moved = true;
    local.moved_projections = [];
    return;
  }
  const key = projection_key(place);
  if (!local.moved_projections.includes(key)) {
    local.moved_projections = [...local.moved_projections, key];
  }
}

function mark_place_init(state: FlowState, place: SemanticPlace): void {
  const local = state.get(place.root);
  if (local === undefined) return;
  if (place.projections.length === 0) {
    local.init = true;
    local.moved = false;
    local.dropped = false;
    local.moved_projections = [];
    return;
  }
  local.init = true;
  local.moved = false;
  local.dropped = false;
  const key = projection_key(place);
  local.moved_projections = local.moved_projections.filter((entry) => entry !== key);
}

function report(ctx: AnalysisContext, code: SemanticDiagnostic["code"], message: string, span: SemanticDiagnostic["span"]): void {
  if (!ctx.reporting) return;
  const key = `${code}:${span.file}:${span.start.offset}:${message}`;
  if (ctx.seen_diagnostics.has(key)) return;
  ctx.seen_diagnostics.add(key);
  ctx.diagnostics.push({ code, message, span, function_id: ctx.fn.id, note: "el verificador único de seguridad de la IR detectó este error" });
}

function read_place(ctx: AnalysisContext, state: FlowState, place_id: PlaceId, span: SemanticDiagnostic["span"], action = "se usa"): boolean {
  const place = ctx.places.get(place_id);
  if (place === undefined) return true;
  const local = ctx.locals.get(place.root);
  const name = local?.name ?? `#${place.root}`;
  const status = place_status(state, place, ctx.fn);
  if (status === "uninit") {
    report(ctx, "E0610", `la variable «${name}» ${action} sin inicializarse`, span);
    return false;
  }
  if (status === "moved") {
    report(ctx, "E0601", `«${name}» se usó después de moverse`, span);
    return false;
  }
  if (status === "dropped") {
    report(ctx, "E0610", `la variable «${name}» ${action} después de destruirse`, span);
    return false;
  }
  return true;
}

interface RvalueCheck {
  readonly places: readonly PlaceId[];
  readonly calls: readonly { readonly callee: string; readonly args: readonly { readonly place: PlaceId; readonly mode: "value" | "shared" | "mutable"; readonly consumes: boolean; readonly span: SemanticDiagnostic["span"] }[] }[];
}

function collect_rvalue(rvalue: Rvalue): RvalueCheck {
  const places: PlaceId[] = [];
  const calls: RvalueCheck["calls"][number][] = [];
  switch (rvalue.kind) {
    case "literal":
      break;
    case "place":
      places.push(rvalue.place);
      break;
    case "binary":
      places.push(rvalue.left, rvalue.right);
      break;
    case "unary":
      places.push(rvalue.operand);
      break;
    case "call": {
      const args = rvalue.args.map((arg) => {
        places.push(arg.place);
        return { place: arg.place, mode: arg.mode, consumes: arg.consumes, span: arg.span };
      });
      calls.push({ callee: rvalue.callee, args });
      break;
    }
    case "aggregate":
      for (const item of rvalue.items) places.push(item);
      break;
    case "string":
      for (const part of rvalue.parts) if (part.place !== undefined) places.push(part.place);
      break;
    case "opaque":
      for (const operand of rvalue.operands) places.push(operand);
      break;
  }
  return { places, calls };
}

function check_rvalue(ctx: AnalysisContext, state: FlowState, rvalue: Rvalue, span: SemanticDiagnostic["span"]): void {
  const collected = collect_rvalue(rvalue);
  for (const place_id of collected.places) read_place(ctx, state, place_id, span);
  for (const call of collected.calls) {
    for (const arg of call.args) {
      const place = ctx.places.get(arg.place);
      if (place === undefined) continue;
      if (arg.consumes || (arg.mode === "value" && ctx.places.get(arg.place) !== undefined && place.type.kind === "unique")) {
        mark_place_moved(state, place, ctx.fn);
      }
    }
  }
}

function drop_place(ctx: AnalysisContext, state: FlowState, place_id: PlaceId, span: SemanticDiagnostic["span"], executed_only: boolean): void {
  const place = ctx.places.get(place_id);
  if (place === undefined) return;
  const local = ctx.locals.get(place.root);
  const name = local?.name ?? `#${place.root}`;
  const status = place_status(state, place, ctx.fn);
  if (status === "init") {
    const flow = state.get(place.root);
    if (flow !== undefined) {
      flow.init = false;
      flow.moved = false;
      flow.dropped = true;
      flow.moved_projections = [];
    }
    if (ctx.reporting) {
      ctx.drops.push({ function_id: ctx.fn.id, block: ctx.block.id, place: place_id, local: place.root, executed: true });
    }
    return;
  }
  if (status === "moved") {
    if (ctx.reporting && !executed_only) {
      ctx.drops.push({ function_id: ctx.fn.id, block: ctx.block.id, place: place_id, local: place.root, executed: false });
    }
    return;
  }
  if (status === "dropped") {
    report(ctx, "E0611", `la variable «${name}» se destruye dos veces`, span);
    if (ctx.reporting) {
      ctx.drops.push({ function_id: ctx.fn.id, block: ctx.block.id, place: place_id, local: place.root, executed: false });
    }
    return;
  }
  report(ctx, "E0611", `se intenta destruir «${name}» sin inicializarse`, span);
  if (ctx.reporting) {
    ctx.drops.push({ function_id: ctx.fn.id, block: ctx.block.id, place: place_id, local: place.root, executed: false });
  }
}

function place_of_local(ctx: AnalysisContext, local_id: LocalId): PlaceId | undefined {
  for (const place of ctx.fn.places) {
    if (place.root === local_id && place.projections.length === 0) return place.id;
  }
  return undefined;
}

function live_locals_in_reverse(ctx: AnalysisContext, state: FlowState, exclude?: LocalId): readonly LocalId[] {
  const result: LocalId[] = [];
  for (let index = ctx.fn.locals.length - 1; index >= 0; index -= 1) {
    const local = ctx.fn.locals[index];
    if (local === undefined || local.id === exclude) continue;
    const flow = state.get(local.id);
    if (flow !== undefined && flow.init && !flow.moved && !flow.dropped) result.push(local.id);
  }
  return result;
}

function transfer_instruction(ctx: AnalysisContext, state: FlowState, instr: SemanticInstruction, index: number): void {
  switch (instr.kind) {
    case "storage_live": {
      for (const local of instr.locals) {
        state.set(local, { init: false, moved: false, dropped: false, moved_projections: [] });
      }
      return;
    }
    case "storage_dead": {
      const places: PlaceId[] = [];
      for (let i = instr.locals.length - 1; i >= 0; i -= 1) {
        const local = instr.locals[i];
        if (local === undefined) continue;
        const flow = state.get(local);
        if (flow === undefined) continue;
        if (flow.init || flow.moved) {
          const place_id = place_of_local(ctx, local);
          const place = place_id === undefined ? undefined : ctx.places.get(place_id);
          if (place !== undefined) {
            if (flow.init && !flow.moved) places.push(place_id as PlaceId);
            drop_place(ctx, state, place_id as PlaceId, instr.span, flow.moved);
          }
        }
      }
      if (ctx.reporting && places.length > 0) {
        ctx.plans.push({ block: ctx.block.id, at: index, places });
      }
      return;
    }
    case "init":
    case "assign": {
      const place = ctx.places.get(instr.place);
      if (place === undefined) return;
      check_rvalue(ctx, state, instr.rvalue, instr.span);
      if (instr.kind === "assign") {
        const target_status = place_status(state, place, ctx.fn);
        if (target_status === "uninit") {
          const local = ctx.locals.get(place.root);
          report(ctx, "E0610", `la variable «${local?.name ?? `#${place.root}`}» se asigna sin estar inicializada`, instr.span);
        }
      }
      mark_place_init(state, place);
      // Un argumento consumido por una llamada se mueve aunque la llamada sea
      // el rvalue que inicializa el destino.
      const collected = collect_rvalue(instr.rvalue);
      for (const call of collected.calls) {
        for (const arg of call.args) {
          const arg_place = ctx.places.get(arg.place);
          if (arg_place === undefined) continue;
          if (arg.consumes || (arg.mode === "value" && arg_place.type.kind === "unique")) {
            mark_place_moved(state, arg_place, ctx.fn);
          }
        }
      }
      return;
    }
    case "copy": {
      read_place(ctx, state, instr.from, instr.span);
      const to = ctx.places.get(instr.to);
      const from = ctx.places.get(instr.from);
      if (to !== undefined && from !== undefined) {
        mark_place_init(state, to);
        const target_local = state.get(to.root);
        if (target_local !== undefined) target_local.moved_projections = [];
      }
      return;
    }
    case "move": {
      const from = ctx.places.get(instr.from);
      const to = ctx.places.get(instr.to);
      if (from === undefined || to === undefined) return;
      const status = place_status(state, from, ctx.fn);
      const local = ctx.locals.get(from.root);
      const name = local?.name ?? `#${from.root}`;
      if (status === "uninit") report(ctx, "E0610", `la variable «${name}» se mueve sin inicializarse`, instr.span);
      else if (status === "moved") report(ctx, "E0610", `la variable «${name}» se mueve dos veces`, instr.span);
      else if (status === "dropped") report(ctx, "E0610", `la variable «${name}» se mueve después de destruirse`, instr.span);
      mark_place_moved(state, from, ctx.fn);
      mark_place_init(state, to);
      return;
    }
    case "drop": {
      drop_place(ctx, state, instr.place, instr.span, false);
      if (ctx.reporting) {
        const place = ctx.places.get(instr.place);
        if (place !== undefined) ctx.plans.push({ block: ctx.block.id, at: index, places: [instr.place] });
      }
      return;
    }
    case "borrow": {
      read_place(ctx, state, instr.place, instr.span, "se presta");
      return;
    }
    case "end_borrow":
    case "suspend":
      return;
    case "use":
      read_place(ctx, state, instr.place, instr.span);
      return;
    case "effect":
      for (const place of instr.uses) read_place(ctx, state, place, instr.span);
      return;
  }
}

function transfer_block(ctx: AnalysisContext, block: SemanticBlock, incoming: FlowState, reporting: boolean): FlowState {
  const previous = ctx.reporting;
  ctx.reporting = reporting;
  const state = clone_state(incoming);
  block.instructions.forEach((instr, index) => transfer_instruction(ctx, state, instr, index));
  const term = block.terminator;
  if (term.kind === "branch") {
    read_place(ctx, state, term.condition, term.span);
  } else if (term.kind === "return") {
    let exclude: LocalId | undefined;
    if (term.value !== null) {
      read_place(ctx, state, term.value, term.span);
      const place = ctx.places.get(term.value);
      if (place !== undefined && place.projections.length === 0) {
        const local = ctx.fn.locals.find((item) => item.id === place.root);
        if (local?.kind === "temp" || local?.kind === "local") exclude = local.id;
      }
    }
    const live = live_locals_in_reverse(ctx, state, exclude);
    const places: PlaceId[] = [];
    for (const local of live) {
      const place_id = place_of_local(ctx, local);
      if (place_id === undefined) continue;
      places.push(place_id);
      drop_place(ctx, state, place_id, term.span, false);
    }
    if (ctx.reporting && places.length > 0) {
      ctx.plans.push({ block: block.id, at: "return", places });
    }
  }
  ctx.reporting = previous;
  return state;
}

function successors(block: SemanticBlock): readonly BlockId[] {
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

function analyze_function(fn: SemanticFunction, diagnostics: SemanticDiagnostic[], drops: DropEvent[]): readonly DropPlanEntry[] {
  const places = new Map<PlaceId, SemanticPlace>();
  for (const place of fn.places) places.set(place.id, place);
  const locals = new Map<LocalId, { readonly name: string; readonly order: number }>();
  fn.locals.forEach((local, order) => locals.set(local.id, { name: local.name, order }));
  const plans: DropPlanEntry[] = [];
  if (!fn.type_complete) return plans;

  const blocks = new Map<BlockId, SemanticBlock>();
  for (const block of fn.blocks) blocks.set(block.id, block);
  const entry = blocks.get(fn.entry);
  if (entry === undefined) return plans;

  // Alcanzabilidad desde la entrada.
  const reachable = new Set<BlockId>();
  const queue: BlockId[] = [fn.entry];
  while (queue.length > 0) {
    const id = queue.shift();
    if (id === undefined || reachable.has(id)) continue;
    const block = blocks.get(id);
    if (block === undefined) continue;
    reachable.add(id);
    for (const target of successors(block)) queue.push(target);
  }
  const predecessors = new Map<BlockId, BlockId[]>();
  for (const block of fn.blocks) predecessors.set(block.id, []);
  for (const block of fn.blocks) {
    if (!reachable.has(block.id)) continue;
    for (const target of successors(block)) {
      if (reachable.has(target)) predecessors.get(target)?.push(block.id);
    }
  }

  const ctx: AnalysisContext = {
    fn,
    places,
    locals,
    diagnostics,
    drops,
    plans,
    seen_diagnostics: new Set(),
    reporting: false,
    block: entry,
  };

  const block_in = new Map<BlockId, FlowState>();
  const block_out = new Map<BlockId, FlowState>();
  for (const block of fn.blocks) {
    if (reachable.has(block.id) && block.id !== fn.entry) {
      block_out.set(block.id, optimistic_state(fn));
    }
  }
  let changed = true;
  let guard = 0;
  while (changed && guard < 256) {
    changed = false;
    guard += 1;
    for (const block of fn.blocks) {
      if (!reachable.has(block.id)) continue;
      let incoming: FlowState;
      if (block.id === fn.entry) {
        incoming = empty_state(fn);
      } else {
        const preds = predecessors.get(block.id) ?? [];
        const states = preds.map((pred) => block_out.get(pred)).filter((state): state is FlowState => state !== undefined);
        incoming = states.length === 0 ? empty_state(fn) : join_states(states, fn);
      }
      const previous_in = block_in.get(block.id);
      if (previous_in === undefined || !same_state(previous_in, incoming)) {
        block_in.set(block.id, incoming);
        changed = true;
      }
      const outgoing = transfer_block(ctx, block, incoming, false);
      const previous_out = block_out.get(block.id);
      if (previous_out === undefined || !same_state(previous_out, outgoing)) {
        block_out.set(block.id, outgoing);
        changed = true;
      }
    }
  }

  // Pasada final de diagnósticos y planes desde el punto fijo.
  for (const block of fn.blocks) {
    if (!reachable.has(block.id)) continue;
    const incoming = block_in.get(block.id);
    if (incoming === undefined) continue;
    ctx.block = block;
    transfer_block(ctx, block, incoming, true);
  }
  return plans;
}

export function verify_module(module: SemanticIrModule, options: VerifyOptions = {}): VerifiedModule {
  assert_valid_semantic_ir(module, { strict: options.strict_types === true });
  const contracts: ModuleContracts = compute_contracts(module);
  const diagnostics: SemanticDiagnostic[] = [...(options.additional_diagnostics ?? [])];
  const drops: DropEvent[] = [];
  const plans = new Map<FunctionId, readonly DropPlanEntry[]>();
  for (const fn of module.functions) {
    plans.set(fn.id, analyze_function(fn, diagnostics, drops));
  }
  return seal_verified_module({
    module,
    diagnostics,
    drops,
    drop_plans: plans,
    contracts,
    type_complete: module.functions.every((fn) => fn.type_complete),
    ...(module.hir === undefined ? {} : { hir: module.hir }),
  });
}

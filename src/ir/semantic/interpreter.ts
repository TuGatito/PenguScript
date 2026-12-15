// Intérprete de referencia de la IR semántica verificada (Fase 1).
//
// Es el oráculo de pruebas para el subconjunto puro y seguro. Ejecuta solo
// `VerifiedModule`; ante una construcción que no puede modelar con fidelidad
// (FFI, hilos, await, efectos opacos, préstamos en llamadas, etc.) falla de
// forma cerrada con `InterpreterError` en lugar de aproximar semántica.

import type {
  CallArgument,
  DropPlanEntry,
  FunctionId,
  LocalId,
  PlaceId,
  Rvalue,
  SemanticBlock,
  SemanticFunction,
  SemanticInstruction,
  SemanticPlace,
  VerifiedModule,
} from "./ir.ts";
import { is_verified_module } from "./ir.ts";

export type InterpreterValue =
  | number
  | boolean
  | string
  | null
  | undefined
  | { readonly kind: "tuple" | "vector"; readonly items: readonly InterpreterValue[] };

export type InterpreterErrorKind = "unsupported" | "step_limit" | "runtime";

export class InterpreterError extends Error {
  readonly kind: InterpreterErrorKind;
  readonly steps: number;

  constructor(kind: InterpreterErrorKind, message: string, steps = 0) {
    super(message);
    this.name = "InterpreterError";
    this.kind = kind;
    this.steps = steps;
  }
}

export interface InterpreterOptions {
  readonly max_steps?: number;
  readonly max_depth?: number;
}

export interface InterpretedDrop {
  readonly function_id: FunctionId;
  readonly block: number;
  readonly place: PlaceId;
}

export interface InterpreterResult {
  readonly value: InterpreterValue;
  readonly steps: number;
  readonly drops: readonly InterpretedDrop[];
}

const UNINIT = Symbol("pengu.interpreter.uninit");
type Slot = InterpreterValue | typeof UNINIT;

interface Frame {
  readonly fn: SemanticFunction;
  readonly locals: Map<LocalId, Slot>;
  readonly places: Map<PlaceId, SemanticPlace>;
  readonly blocks: Map<number, SemanticBlock>;
  readonly plans: Map<string, readonly PlaceId[]>;
}

interface Machine {
  readonly verified: VerifiedModule;
  steps: number;
  depth: number;
  readonly max_steps: number;
  readonly max_depth: number;
  readonly drops: InterpretedDrop[];
  readonly plans: Map<FunctionId, Map<string, readonly PlaceId[]>>;
}

function plan_map(verified: VerifiedModule): Map<FunctionId, Map<string, readonly PlaceId[]>> {
  const result = new Map<FunctionId, Map<string, readonly PlaceId[]>>();
  for (const [function_id, entries] of verified.drop_plans) {
    const map = new Map<string, readonly PlaceId[]>();
    for (const entry of entries as readonly DropPlanEntry[]) {
      map.set(`${entry.block}:${String(entry.at)}`, entry.places);
    }
    result.set(function_id, map);
  }
  return result;
}

function make_frame(machine: Machine, fn: SemanticFunction): Frame {
  const places = new Map<PlaceId, SemanticPlace>();
  for (const place of fn.places) places.set(place.id, place);
  const blocks = new Map<number, SemanticBlock>();
  for (const block of fn.blocks) blocks.set(block.id, block);
  const locals = new Map<LocalId, Slot>();
  for (const local of fn.locals) locals.set(local.id, UNINIT);
  return { fn, locals, places, blocks, plans: machine.plans.get(fn.id) ?? new Map() };
}

function tick(machine: Machine): void {
  machine.steps += 1;
  if (machine.steps > machine.max_steps) {
    throw new InterpreterError("step_limit", `se superó el límite de ${machine.max_steps} pasos de ejecución`, machine.steps);
  }
}

function read_place(machine: Machine, frame: Frame, place_id: PlaceId): InterpreterValue {
  const place = frame.places.get(place_id);
  if (place === undefined) throw new InterpreterError("runtime", `lugar inexistente ${place_id}`, machine.steps);
  let value = frame.locals.get(place.root);
  if (value === undefined || value === UNINIT) {
    throw new InterpreterError("runtime", `lectura de la variable no inicializada #${place.root}`, machine.steps);
  }
  let current: InterpreterValue = value;
  for (const projection of place.projections) {
    if (projection.kind === "tuple_index" || projection.kind === "index") {
      if (typeof current !== "object" || current === null || !("items" in current)) {
        throw new InterpreterError("unsupported", `proyección sobre un valor no indexable en el lugar ${place.id}`, machine.steps);
      }
      const item = current.items[projection.index] as InterpreterValue | undefined;
      if (item === undefined) throw new InterpreterError("runtime", `índice ${projection.index} fuera de rango`, machine.steps);
      current = item;
      continue;
    }
    throw new InterpreterError("unsupported", `proyección «${projection.kind}» no soportada por el intérprete`, machine.steps);
  }
  return current;
}

function write_place(machine: Machine, frame: Frame, place_id: PlaceId, value: InterpreterValue): void {
  const place = frame.places.get(place_id);
  if (place === undefined) throw new InterpreterError("runtime", `lugar inexistente ${place_id}`, machine.steps);
  if (place.projections.length > 0) {
    throw new InterpreterError("unsupported", "escritura en un lugar proyectado no soportada", machine.steps);
  }
  frame.locals.set(place.root, value);
}

function clear_place(machine: Machine, frame: Frame, place_id: PlaceId): void {
  const place = frame.places.get(place_id);
  if (place === undefined) return;
  if (place.projections.length > 0) return;
  frame.locals.set(place.root, UNINIT);
}

function apply_drop_plan(machine: Machine, frame: Frame, key: string, block_id: number): void {
  const places = frame.plans.get(key);
  if (places === undefined) return;
  for (const place_id of places) {
    const place = frame.places.get(place_id);
    if (place === undefined) continue;
    const value = frame.locals.get(place.root);
    if (value === undefined || value === UNINIT) continue;
    machine.drops.push({ function_id: frame.fn.id, block: block_id, place: place_id });
    if (place.projections.length === 0) frame.locals.set(place.root, UNINIT);
  }
}

function apply_binary(machine: Machine, op: string, left: InterpreterValue, right: InterpreterValue, int_result: boolean): InterpreterValue {
  if (op === "&&" || op === "and") return Boolean(left) && Boolean(right);
  if (op === "||" || op === "or") return Boolean(left) || Boolean(right);
  if (typeof left === "number" && typeof right === "number") {
    switch (op) {
      case "+": return left + right;
      case "-": return left - right;
      case "*": return left * right;
      case "/": {
        if (right === 0) throw new InterpreterError("runtime", "división entre cero", machine.steps);
        const result = left / right;
        return int_result ? Math.trunc(result) : result;
      }
      case "%": {
        if (right === 0) throw new InterpreterError("runtime", "resto entre cero", machine.steps);
        return int_result ? left - Math.trunc(left / right) * right : left % right;
      }
      case "==": return left === right;
      case "!=": return left !== right;
      case "<": return left < right;
      case "<=": return left <= right;
      case ">": return left > right;
      case ">=": return left >= right;
      case "&": return left & right;
      case "|": return left | right;
      case "^": return left ^ right;
      case "<<": return left << right;
      case ">>": return left >> right;
      default:
        throw new InterpreterError("unsupported", `operador binario no soportado «${op}»`, machine.steps);
    }
  }
  if (typeof left === "string" && typeof right === "string") {
    switch (op) {
      case "+": return left + right;
      case "==": return left === right;
      case "!=": return left !== right;
      case "<": return left < right;
      case "<=": return left <= right;
      case ">": return left > right;
      case ">=": return left >= right;
    }
  }
  if (typeof left === "boolean" && typeof right === "boolean") {
    if (op === "==") return left === right;
    if (op === "!=") return left !== right;
  }
  throw new InterpreterError("unsupported", `operador binario «${op}» no soportado para estos valores`, machine.steps);
}

function evaluate_rvalue(machine: Machine, frame: Frame, rvalue: Rvalue): InterpreterValue {
  switch (rvalue.kind) {
    case "literal":
      return rvalue.value;
    case "place":
      return read_place(machine, frame, rvalue.place);
    case "binary": {
      const left = read_place(machine, frame, rvalue.left);
      const right = read_place(machine, frame, rvalue.right);
      const int_result = rvalue.type.kind === "primitive" && rvalue.type.name === "int";
      return apply_binary(machine, rvalue.op, left, right, int_result);
    }
    case "unary": {
      const operand = read_place(machine, frame, rvalue.operand);
      switch (rvalue.op) {
        case "-":
          if (typeof operand !== "number") throw new InterpreterError("unsupported", "negación sobre un valor no numérico", machine.steps);
          return -operand;
        case "not":
        case "!":
          return !operand;
        case "~":
          if (typeof operand !== "number") throw new InterpreterError("unsupported", "negación bit a bit sobre un valor no numérico", machine.steps);
          return ~operand;
        case "as":
          return operand;
        default:
          throw new InterpreterError("unsupported", `operador unario no soportado «${rvalue.op}»`, machine.steps);
      }
    }
    case "call": {
      if (rvalue.boundaries.length > 0) {
        throw new InterpreterError("unsupported", `llamada «${rvalue.callee}» fuera del subconjunto puro`, machine.steps);
      }
      const target = machine.verified.module.functions.find((fn) => fn.name === rvalue.callee);
      if (target === undefined) {
        throw new InterpreterError("unsupported", `llamada a «${rvalue.callee}» no interpretable (sin cuerpo en el módulo)`, machine.steps);
      }
      if (!target.type_complete) {
        throw new InterpreterError("unsupported", `la función «${target.name}» no está verificada`, machine.steps);
      }
      const values: InterpreterValue[] = [];
      for (const arg of rvalue.args as readonly CallArgument[]) {
        if (arg.mode !== "value") {
          throw new InterpreterError("unsupported", "el intérprete no modela argumentos prestados", machine.steps);
        }
        values.push(read_place(machine, frame, arg.place));
        if (arg.consumes) clear_place(machine, frame, arg.place);
      }
      machine.depth += 1;
      if (machine.depth > machine.max_depth) {
        throw new InterpreterError("runtime", `se superó la profundidad máxima de llamadas (${machine.max_depth})`, machine.steps);
      }
      try {
        return execute_function(machine, target, values).value;
      } finally {
        machine.depth -= 1;
      }
    }
    case "aggregate": {
      if (rvalue.aggregate === "tuple" || rvalue.aggregate === "vector") {
        return {
          kind: rvalue.aggregate,
          items: rvalue.items.map((item) => read_place(machine, frame, item)),
        };
      }
      throw new InterpreterError("unsupported", `agregado «${rvalue.aggregate}» no soportado`, machine.steps);
    }
    case "string": {
      let text = "";
      for (const part of rvalue.parts) {
        if (part.text !== undefined) text += part.text;
        else if (part.place !== undefined) {
          const value = read_place(machine, frame, part.place);
          text += String(value);
        }
      }
      return text;
    }
    case "opaque":
      throw new InterpreterError("unsupported", `operación opaca «${rvalue.description}» no interpretable`, machine.steps);
  }
}

function execute_instruction(machine: Machine, frame: Frame, block: SemanticBlock, instr: SemanticInstruction, index: number): void {
  if (instr.boundaries.length > 0 || instr.safety === "unsafe") {
    throw new InterpreterError("unsupported", `la instrucción «${instr.kind}» contiene una frontera no segura`, machine.steps);
  }
  switch (instr.kind) {
    case "storage_live":
      for (const local of instr.locals) frame.locals.set(local, UNINIT);
      return;
    case "storage_dead": {
      apply_drop_plan(machine, frame, `${block.id}:${index}`, block.id);
      for (const local of instr.locals) frame.locals.set(local, UNINIT);
      return;
    }
    case "init":
    case "assign": {
      const value = evaluate_rvalue(machine, frame, instr.rvalue);
      write_place(machine, frame, instr.place, value);
      return;
    }
    case "copy": {
      const value = read_place(machine, frame, instr.from);
      write_place(machine, frame, instr.to, value);
      return;
    }
    case "move": {
      const value = read_place(machine, frame, instr.from);
      write_place(machine, frame, instr.to, value);
      clear_place(machine, frame, instr.from);
      return;
    }
    case "drop": {
      const place = frame.places.get(instr.place);
      if (place !== undefined) {
        machine.drops.push({ function_id: frame.fn.id, block: block.id, place: instr.place });
        clear_place(machine, frame, instr.place);
      }
      return;
    }
    case "borrow":
    case "end_borrow":
    case "use":
      return;
    case "effect":
      throw new InterpreterError("unsupported", `efecto «${instr.description}» no interpretable`, machine.steps);
    case "suspend":
      throw new InterpreterError("unsupported", "el intérprete no ejecuta puntos de suspensión (await)", machine.steps);
  }
}

function execute_function(machine: Machine, fn: SemanticFunction, args: readonly InterpreterValue[]): InterpreterResult {
  if (!fn.type_complete) {
    throw new InterpreterError("unsupported", `la función «${fn.name}» no está verificada`, machine.steps);
  }
  if (fn.is_unsafe || fn.boundaries.length > 0) {
    throw new InterpreterError("unsupported", `la función «${fn.name}» cruza una frontera no segura`, machine.steps);
  }
  if (args.length !== fn.params.length) {
    throw new InterpreterError("runtime", `la función «${fn.name}» espera ${fn.params.length} argumento(s) y recibió ${args.length}`, machine.steps);
  }
  const frame = make_frame(machine, fn);
  fn.params.forEach((param, index) => {
    frame.locals.set(param.local, args[index]);
  });
  let current = fn.entry;
  while (true) {
    const block = frame.blocks.get(current);
    if (block === undefined) throw new InterpreterError("runtime", `bloque inexistente ${current}`, machine.steps);
    for (let index = 0; index < block.instructions.length; index += 1) {
      const instr = block.instructions[index];
      if (instr === undefined) continue;
      tick(machine);
      execute_instruction(machine, frame, block, instr, index);
    }
    tick(machine);
    const term = block.terminator;
    switch (term.kind) {
      case "jump":
        current = term.target;
        continue;
      case "branch": {
        const condition = read_place(machine, frame, term.condition);
        current = Boolean(condition) ? term.then_target : term.else_target;
        continue;
      }
      case "return": {
        const value = term.value === null ? undefined : read_place(machine, frame, term.value);
        apply_drop_plan(machine, frame, `${block.id}:return`, block.id);
        return { value, steps: machine.steps, drops: machine.drops };
      }
      case "unreachable":
        throw new InterpreterError("runtime", "se ejecutó un bloque inalcanzable", machine.steps);
    }
  }
}

export function run_verified(
  verified: VerifiedModule,
  entry: string,
  args: readonly InterpreterValue[] = [],
  options: InterpreterOptions = {},
): InterpreterResult {
  if (!is_verified_module(verified)) {
    throw new InterpreterError("unsupported", "el intérprete solo acepta un VerifiedModule");
  }
  const fn = verified.module.functions.find((item) => item.name === entry || item.id === entry);
  if (fn === undefined) {
    throw new InterpreterError("unsupported", `no existe la función «${entry}» en la IR verificada`);
  }
  const machine: Machine = {
    verified,
    steps: 0,
    depth: 0,
    max_steps: options.max_steps ?? 10000,
    max_depth: options.max_depth ?? 128,
    drops: [],
    plans: plan_map(verified),
  };
  return execute_function(machine, fn, args);
}

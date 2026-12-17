// Lowering de la unidad tipada a IR semántica (Fase 1).
//
// El lowering no decide seguridad: construye lugares, proyecciones, CFG,
// movimientos/copias/préstamos y obligaciones explícitas. Las operaciones que
// no puede representar con precisión se conservan como `opaque` y el
// verificador las trata como no verificables (fail-closed).

import type {
  Block,
  ExprNode,
  PatternNode,
  Program,
  StmtNode,
  StringPartNode,
  ArgNode,
  ForClauseNode,
} from "../../frontend/ast.ts";
import type { TypedFunction, TypedUnit } from "../../semantic/typed_unit.ts";
import { build_codegen_hir } from "./hir.ts";
import type { PenguType } from "../../semantic/types.ts";
import { UNKNOWN, VOID, primitive } from "../../semantic/types.ts";
import type { Span } from "../../util/span.ts";
import type {
  BlockId,
  BoundaryKind,
  CallArgument,
  LiteralValue,
  LocalId,
  LoanId,
  PlaceId,
  Projection,
  Rvalue,
  SafetyClass,
  SemanticBlock,
  SemanticFunction,
  SemanticInstruction,
  SemanticIrModule,
  SemanticLocal,
  SemanticParam,
  SemanticPlace,
  SemanticSymbol,
  SemanticTerminator,
} from "./ir.ts";
import {
  SEMANTIC_IR_FORMAT,
  SEMANTIC_IR_VERSION,
  has_unknown_type,
  make_function_id,
  make_symbol_id,
} from "./ir.ts";

interface MutableBlock {
  readonly id: BlockId;
  readonly label: string;
  readonly instructions: SemanticInstruction[];
  terminator: SemanticTerminator | undefined;
  readonly span: Span;
}

interface LoopContext {
  readonly break_target: BlockId;
  readonly continue_target: BlockId;
  readonly scope_depth: number;
}

interface Value {
  readonly place: PlaceId;
  readonly type: PenguType;
}

function is_lvalue(expr: ExprNode): boolean {
  return expr.kind === "ident" || expr.kind === "self" || expr.kind === "member" || expr.kind === "index";
}

function is_unique(type: PenguType): boolean {
  return type.kind === "unique";
}

function is_void_like(type: PenguType): boolean {
  return type.kind === "void" || type.kind === "none" || type.kind === "nullptr";
}

class SemanticLowerer {
  private readonly locals: SemanticLocal[] = [];
  private readonly places: SemanticPlace[] = [];
  private readonly blocks: MutableBlock[] = [];
  private readonly scopes: Map<string, LocalId>[] = [];
  private readonly drop_scopes: LocalId[][] = [];
  private readonly loops: LoopContext[] = [];
  private readonly root_places = new Map<LocalId, PlaceId>();
  private readonly projected_places = new Map<string, PlaceId>();
  private current: MutableBlock;
  private next_local = 0;
  private next_place = 0;
  private next_block = 0;
  private next_loan = 0;
  private unsafe_depth = 0;

  constructor(
    private readonly fn: TypedFunction,
    private readonly unit: TypedUnit,
  ) {
    this.current = this.new_block("entry", fn.span);
    this.scopes.push(new Map());
    this.drop_scopes.push([]);
  }

  private new_block(label: string, span: Span): MutableBlock {
    const block: MutableBlock = { id: this.next_block, label, instructions: [], terminator: undefined, span };
    this.next_block += 1;
    this.blocks.push(block);
    return block;
  }

  private terminated(): boolean {
    return this.current.terminator !== undefined;
  }

  private emit(instr: SemanticInstruction): void {
    if (!this.terminated()) this.current.instructions.push(instr);
  }

  private terminate(term: SemanticTerminator): void {
    if (!this.terminated()) this.current.terminator = term;
  }

  private jump(target: BlockId): void {
    this.terminate({ kind: "jump", target, span: this.current.span });
  }

  private type_of(expr: ExprNode | undefined): PenguType {
    if (expr === undefined) return UNKNOWN;
    return this.unit.types.get(expr) ?? UNKNOWN;
  }

  private boundaries(): readonly BoundaryKind[] {
    return this.unsafe_depth > 0 ? ["unsafe_block"] : [];
  }

  private safety(extra?: SafetyClass): SafetyClass {
    if (extra !== undefined) return extra;
    return this.unsafe_depth > 0 ? "unsafe" : "checked";
  }

  private new_local(name: string, type: PenguType, mutable: boolean, kind: SemanticLocal["kind"], span: Span): SemanticLocal {
    const local: SemanticLocal = { id: this.next_local, name, type, mutable, kind, span };
    this.next_local += 1;
    this.locals.push(local);
    return local;
  }

  private root_place(local: SemanticLocal): PlaceId {
    const existing = this.root_places.get(local.id);
    if (existing !== undefined) return existing;
    const place: SemanticPlace = {
      id: this.next_place,
      root: local.id,
      projections: [],
      type: local.type,
      span: local.span,
    };
    this.next_place += 1;
    this.places.push(place);
    this.root_places.set(local.id, place.id);
    return place.id;
  }

  private project(base: PlaceId, projection: Projection, type: PenguType, span: Span): PlaceId {
    const source = this.places.find((item) => item.id === base);
    if (source === undefined) return base;
    const projections = [...source.projections, projection];
    const key = `${source.root}:${JSON.stringify(projections)}`;
    const existing = this.projected_places.get(key);
    if (existing !== undefined) return existing;
    const place: SemanticPlace = {
      id: this.next_place,
      root: source.root,
      projections,
      type,
      span,
    };
    this.next_place += 1;
    this.places.push(place);
    this.projected_places.set(key, place.id);
    return place.id;
  }

  private place_info(place_id: PlaceId): SemanticPlace {
    const found = this.places.find((item) => item.id === place_id);
    if (found === undefined) throw new Error(`lugar inexistente ${place_id}`);
    return found;
  }

  private lookup(name: string): SemanticLocal | undefined {
    for (let index = this.scopes.length - 1; index >= 0; index -= 1) {
      const id = this.scopes[index]?.get(name);
      if (id === undefined) continue;
      return this.locals.find((item) => item.id === id);
    }
    return undefined;
  }

  private emit_storage_live(locals: readonly LocalId[], span: Span): void {
    if (locals.length === 0) return;
    this.emit({
      kind: "storage_live",
      locals,
      span,
      safety: this.safety(),
      boundaries: this.boundaries(),
    });
  }

  private emit_storage_dead(locals: readonly LocalId[], span: Span): void {
    if (locals.length === 0) return;
    this.emit({
      kind: "storage_dead",
      locals,
      span,
      safety: this.safety(),
      boundaries: this.boundaries(),
    });
  }

  private push_scope(): void {
    this.scopes.push(new Map());
    this.drop_scopes.push([]);
  }

  private pop_scope(span: Span): void {
    const locals = this.drop_scopes.pop() ?? [];
    this.scopes.pop();
    if (!this.terminated()) this.emit_storage_dead(locals, span);
  }

  private declare_named(name: string, type: PenguType, mutable: boolean, span: Span): SemanticLocal {
    const local = this.new_local(name, type, mutable, "local", span);
    this.scopes[this.scopes.length - 1]?.set(name, local.id);
    this.drop_scopes[this.drop_scopes.length - 1]?.push(local.id);
    this.emit_storage_live([local.id], span);
    this.root_place(local);
    return local;
  }

  private temp(type: PenguType, span: Span): Value {
    const local = this.new_local("$tmp", type, false, "temp", span);
    const place = this.root_place(local);
    return { place, type };
  }

  private emit_init(target: PlaceId, rvalue: Rvalue, span: Span, safety?: SafetyClass, boundaries?: readonly BoundaryKind[]): void {
    this.emit({
      kind: "init",
      place: target,
      rvalue,
      span,
      safety: this.safety(safety),
      boundaries: boundaries ?? this.boundaries(),
    });
  }

  private lower_lvalue(expr: ExprNode): Value {
    switch (expr.kind) {
      case "ident": {
        const local = this.lookup(expr.name);
        const type = local?.type ?? this.type_of(expr);
        if (local === undefined) {
          // Constante, global o símbolo de módulo: se materializa como opaco.
          const value = this.temp(type, expr.span);
          this.emit_init(value.place, { kind: "opaque", description: `global ${expr.name}`, operands: [], type }, expr.span);
          return value;
        }
        return { place: this.root_place(local), type: local.type };
      }
      case "self": {
        const local = this.lookup("@");
        const type = local?.type ?? this.type_of(expr);
        if (local !== undefined) return { place: this.root_place(local), type: local.type };
        const value = this.temp(type, expr.span);
        this.emit_init(value.place, { kind: "opaque", description: "self", operands: [], type }, expr.span);
        return value;
      }
      case "member": {
        const object = this.lower_lvalue(expr.object);
        const type = this.type_of(expr);
        const place = this.project(object.place, { kind: "field", name: expr.name }, type, expr.span);
        return { place, type };
      }
      case "index": {
        const object = this.lower_lvalue(expr.object);
        let index: number | undefined;
        if (expr.index.kind === "int_lit") {
          const parsed = Number.parseInt(expr.index.value, 10);
          if (Number.isInteger(parsed)) index = parsed;
        }
        if (index !== undefined) {
          const type = this.type_of(expr);
          return { place: this.project(object.place, { kind: "index", index }, type, expr.span), type };
        }
        const index_value = this.lower_value(expr.index, false);
        const type = this.type_of(expr);
        const place = this.project(object.place, { kind: "index_dynamic" }, type, expr.span);
        // El índice dinámico se conserva como uso para que el verificador lo
        // compruebe aunque la proyección sea opaca.
        this.emit({
          kind: "use",
          place: index_value.place,
          mode: "read",
          span: expr.index.span,
          safety: this.safety(),
          boundaries: this.boundaries(),
        });
        return { place, type };
      }
      case "unary": {
        if (expr.op === "*") {
          const operand = this.lower_value(expr.operand, false);
          const type = this.type_of(expr);
          return { place: this.project(operand.place, { kind: "deref" }, type, expr.span), type };
        }
        return this.lower_value(expr, false);
      }
      default:
        return this.lower_value(expr, false);
    }
  }

  private copy_or_move(from: PlaceId, type: PenguType, consume: boolean, span: Span): Value {
    const target = this.temp(type, span);
    if (consume && is_unique(type)) {
      this.emit({
        kind: "move",
        from,
        to: target.place,
        span,
        safety: this.safety(),
        boundaries: this.boundaries(),
      });
    } else {
      this.emit({
        kind: "copy",
        from,
        to: target.place,
        span,
        safety: this.safety(),
        boundaries: this.boundaries(),
      });
    }
    return target;
  }

  private lower_value(expr: ExprNode, consume: boolean): Value {
    if (is_lvalue(expr)) {
      const lvalue = this.lower_lvalue(expr);
      return this.copy_or_move(lvalue.place, lvalue.type, consume, expr.span);
    }
    const lowered = this.lower_expr(expr, true);
    if (lowered === undefined) {
      const type = this.type_of(expr);
      const value = this.temp(type, expr.span);
      this.emit_init(value.place, { kind: "opaque", description: expr.kind, operands: [], type }, expr.span);
      return value;
    }
    if (consume && is_unique(lowered.type)) {
      const target = this.temp(lowered.type, expr.span);
      this.emit({
        kind: "move",
        from: lowered.place,
        to: target.place,
        span: expr.span,
        safety: this.safety(),
        boundaries: this.boundaries(),
      });
      return target;
    }
    return lowered;
  }

  private literal_value(expr: ExprNode): LiteralValue | undefined {
    switch (expr.kind) {
      case "int_lit": {
        const parsed = Number.parseInt(expr.value, 10);
        return Number.isNaN(parsed) ? expr.value : parsed;
      }
      case "float_lit": {
        const parsed = Number.parseFloat(expr.value);
        return Number.isNaN(parsed) ? expr.value : parsed;
      }
      case "bool_lit":
        return expr.value;
      case "char_lit":
        return expr.value;
      case "none_lit":
      case "nullptr_lit":
        return null;
      default:
        return undefined;
    }
  }

  private lower_string(expr: Extract<ExprNode, { kind: "string_lit" }>): Value {
    const type = this.type_of(expr) ?? primitive("string");
    const value = this.temp(type, expr.span);
    if (expr.parts.every((part: StringPartNode) => part.kind === "text_part")) {
      const text = expr.parts.map((part) => (part.kind === "text_part" ? part.text : "")).join("");
      this.emit_init(value.place, { kind: "literal", value: text, type }, expr.span);
      return value;
    }
    const parts: { readonly text?: string; readonly place?: PlaceId }[] = [];
    for (const part of expr.parts) {
      if (part.kind === "text_part") parts.push({ text: part.text });
      else {
        const lowered = this.lower_value(part.expr, false);
        parts.push({ place: lowered.place });
      }
    }
    this.emit_init(value.place, { kind: "string", parts, type }, expr.span);
    return value;
  }

  private callee_name(expr: ExprNode): string | undefined {
    if (expr.kind === "ident") return expr.name;
    if (expr.kind === "path") return expr.segments.join("::");
    if (expr.kind === "member") {
      const base = this.callee_name(expr.object);
      return base === undefined ? expr.name : `${base}.${expr.name}`;
    }
    return undefined;
  }

  private is_ref_call(expr: ExprNode): boolean {
    return expr.kind === "call" && this.callee_name(expr.callee) === "ref";
  }

  private lower_call_argument(arg: ArgNode): { readonly place: PlaceId; readonly mode: "value" | "shared" | "mutable"; readonly consumes: boolean; readonly span: Span; readonly borrowed: boolean } {
    let source = arg.expr;
    let mode: "value" | "shared" | "mutable" = arg.mutable ? "mutable" : "value";
    let borrowed = false;
    if (source.kind === "unary" && source.op === "&") {
      source = source.operand;
      mode = "shared";
      borrowed = true;
    } else if (this.is_ref_call(source)) {
      const call = source as Extract<ExprNode, { kind: "call" }>;
      const first = call.args[0];
      if (first !== undefined) {
        source = first.expr;
        mode = arg.mutable || first.mutable ? "mutable" : "shared";
        borrowed = true;
      }
    }
    let place: PlaceId;
    if (is_lvalue(source)) {
      place = this.lower_lvalue(source).place;
    } else {
      const type = this.type_of(source);
      const consume = mode === "value" && is_unique(type);
      place = this.lower_value(source, consume).place;
    }
    const type = this.place_info(place).type;
    const consumes = mode === "value" && is_unique(type);
    return { place, mode, consumes, span: arg.span, borrowed };
  }

  private lower_call(expr: Extract<ExprNode, { kind: "call" }>): Value {
    const call = expr;
    const callee = this.callee_name(call.callee);
    const args: CallArgument[] = [];
    const loans: LoanId[] = [];
    for (const arg of call.args) {
      const lowered = this.lower_call_argument(arg);
      if (lowered.borrowed) {
        const loan = this.next_loan;
        this.next_loan += 1;
        this.emit({
          kind: "borrow",
          place: lowered.place,
          loan,
          mutable: lowered.mode === "mutable",
          span: arg.span,
          safety: this.safety(),
          boundaries: this.boundaries(),
        });
        loans.push(loan);
      }
      args.push({ place: lowered.place, mode: lowered.mode, consumes: lowered.consumes, span: lowered.span });
    }
    const boundaries: BoundaryKind[] = [...this.boundaries()];
    const info = callee === undefined ? undefined : this.unit.module.functions.get(callee);
    if (info?.is_extern === true) boundaries.push("extern");
    const type = this.type_of(expr);
    const target = this.temp(type, expr.span);
    this.emit_init(
      target.place,
      {
        kind: "call",
        callee: callee ?? "<expr>",
        args,
        type,
        boundaries: [...new Set(boundaries)],
      },
      expr.span,
      boundaries.includes("unsafe_block") || boundaries.includes("extern") ? "unsafe" : "checked",
      boundaries,
    );
    for (const loan of loans) {
      this.emit({
        kind: "end_borrow",
        loan,
        span: expr.span,
        safety: this.safety(),
        boundaries: this.boundaries(),
      });
    }
    return target;
  }

  private lower_binary(expr: Extract<ExprNode, { kind: "binary" }>): Value {
    const left = this.lower_value(expr.left, false);
    const right = this.lower_value(expr.right, false);
    const type = this.type_of(expr);
    const target = this.temp(type, expr.span);
    this.emit_init(target.place, { kind: "binary", op: expr.op, left: left.place, right: right.place, type }, expr.span);
    return target;
  }

  private lower_unary(expr: Extract<ExprNode, { kind: "unary" }>): Value {
    if (expr.op === "&") {
      const operand = this.lower_lvalue(expr.operand);
      const loan = this.next_loan;
      this.next_loan += 1;
      this.emit({
        kind: "borrow",
        place: operand.place,
        loan,
        mutable: false,
        span: expr.span,
        safety: this.safety(),
        boundaries: this.boundaries(),
      });
      const type = this.type_of(expr);
      const target = this.temp(type, expr.span);
      this.emit_init(target.place, { kind: "opaque", description: "&", operands: [operand.place], type }, expr.span);
      this.emit({
        kind: "end_borrow",
        loan,
        span: expr.span,
        safety: this.safety(),
        boundaries: this.boundaries(),
      });
      return target;
    }
    const operand = this.lower_value(expr.operand, false);
    const type = this.type_of(expr);
    const target = this.temp(type, expr.span);
    this.emit_init(target.place, { kind: "unary", op: expr.op, operand: operand.place, type }, expr.span);
    return target;
  }

  private lower_aggregate(expr: ExprNode, aggregate: "tuple" | "vector" | "map" | "set"): Value {
    const items: PlaceId[] = [];
    if (expr.kind === "tuple") {
      for (const item of expr.items) items.push(this.lower_value(item, false).place);
    } else if (expr.kind === "vector_lit") {
      for (const item of expr.items) items.push(this.lower_value(item, false).place);
    } else if (expr.kind === "map_lit") {
      for (const entry of expr.entries) {
        items.push(this.lower_value(entry.key, false).place);
        items.push(this.lower_value(entry.value, false).place);
      }
    } else if (expr.kind === "set_lit") {
      for (const item of expr.items) items.push(this.lower_value(item, false).place);
    }
    const type = this.type_of(expr);
    const target = this.temp(type, expr.span);
    this.emit_init(target.place, { kind: "aggregate", aggregate, items, type }, expr.span);
    return target;
  }

  private lower_container_new(expr: Extract<ExprNode, { kind: "container_new" }>): Value {
    const args: CallArgument[] = [];
    if (expr.size !== undefined) {
      const size = this.lower_value(expr.size, false);
      args.push({ place: size.place, mode: "value", consumes: false, span: expr.size.span });
    }
    for (const arg of expr.args) {
      const lowered = this.lower_call_argument(arg);
      args.push({ place: lowered.place, mode: lowered.mode, consumes: lowered.consumes, span: lowered.span });
    }
    const type = this.type_of(expr);
    const target = this.temp(type, expr.span);
    this.emit_init(
      target.place,
      {
        kind: "call",
        callee: expr.name,
        args,
        type,
        boundaries: this.boundaries(),
      },
      expr.span,
    );
    return target;
  }

  private lower_opaque(expr: ExprNode, operands: readonly PlaceId[]): Value {
    const type = this.type_of(expr);
    const target = this.temp(type, expr.span);
    this.emit_init(
      target.place,
      { kind: "opaque", description: expr.kind, operands, type },
      expr.span,
      "unchecked",
    );
    return target;
  }

  private lower_if(expr: Extract<ExprNode, { kind: "if" }>, want_value: boolean): Value | undefined {
    const condition = this.lower_value(expr.condition, false);
    const then_block = this.new_block("if_then", expr.then_block.span);
    const else_block = this.new_block("if_else", expr.else_block?.span ?? expr.span);
    const join = this.new_block("if_join", expr.span);
    const result_type = this.type_of(expr);
    let result: Value | undefined;
    if (want_value) {
      result = this.temp(result_type, expr.span);
      // Un `if`/`unless` sin `else` en posición de valor produce `none` en el
      // camino que no entra en la rama. Inicializar el temporal en el bloque
      // previo (antes de terminar el branch) evita un falso E0610 en el join.
      if (expr.else_block === undefined) {
        this.emit_init(result.place, { kind: "literal", value: null, type: result_type }, expr.span);
      }
    }
    this.terminate({
      kind: "branch",
      condition: condition.place,
      then_target: expr.unless ? else_block.id : then_block.id,
      else_target: expr.unless ? then_block.id : else_block.id,
      span: expr.span,
    });

    this.current = then_block;
    const then_value = this.lower_block(expr.then_block, want_value);
    if (!this.terminated()) {
      if (result !== undefined && then_value !== undefined) {
        this.emit({
          kind: "copy",
          from: then_value.place,
          to: result.place,
          span: expr.span,
          safety: this.safety(),
          boundaries: this.boundaries(),
        });
      }
      this.jump(join.id);
    }

    this.current = else_block;
    if (expr.else_block !== undefined) {
      const else_value = this.lower_block(expr.else_block, want_value);
      if (!this.terminated()) {
        if (result !== undefined && else_value !== undefined) {
          this.emit({
            kind: "copy",
            from: else_value.place,
            to: result.place,
            span: expr.span,
            safety: this.safety(),
            boundaries: this.boundaries(),
          });
        }
        this.jump(join.id);
      }
    } else {
      this.jump(join.id);
    }

    this.current = join;
    return result;
  }

  private lower_while(expr: Extract<ExprNode, { kind: "while" }>): void {
    const header = this.new_block("while_header", expr.span);
    const body = this.new_block("while_body", expr.body.span);
    const exit = this.new_block("while_exit", expr.span);
    this.jump(header.id);
    this.current = header;
    const condition = this.lower_value(expr.condition, false);
    this.terminate({
      kind: "branch",
      condition: condition.place,
      then_target: expr.until ? exit.id : body.id,
      else_target: expr.until ? body.id : exit.id,
      span: expr.span,
    });
    this.current = body;
    this.loops.push({ break_target: exit.id, continue_target: header.id, scope_depth: this.drop_scopes.length });
    this.lower_block(expr.body, false);
    this.loops.pop();
    if (!this.terminated()) this.jump(header.id);
    this.current = exit;
  }

  private lower_repeat(expr: Extract<ExprNode, { kind: "repeat" }>): void {
    const body = this.new_block("repeat_body", expr.body.span);
    const check = this.new_block("repeat_cond", expr.span);
    const exit = this.new_block("repeat_exit", expr.span);
    this.jump(body.id);
    this.current = body;
    this.loops.push({ break_target: exit.id, continue_target: check.id, scope_depth: this.drop_scopes.length });
    this.lower_block(expr.body, false);
    this.loops.pop();
    if (!this.terminated()) this.jump(check.id);
    this.current = check;
    const condition = this.lower_value(expr.condition, false);
    this.terminate({
      kind: "branch",
      condition: condition.place,
      then_target: body.id,
      else_target: exit.id,
      span: expr.span,
    });
    this.current = exit;
  }

  private lower_for(expr: Extract<ExprNode, { kind: "for_numeric" | "for_iter" }>): void {
    this.lower_value(expr.kind === "for_numeric" ? expr.start : expr.iterable, false);
    if (expr.kind === "for_numeric") {
      this.lower_value(expr.end, false);
      if (expr.step !== undefined) this.lower_value(expr.step, false);
    }
    const header = this.new_block("for_header", expr.span);
    const body = this.new_block("for_body", expr.body.span);
    const exit = this.new_block("for_exit", expr.span);
    this.jump(header.id);
    this.current = header;
    const condition = this.temp(primitive("bool"), expr.span);
    this.emit_init(condition.place, { kind: "literal", value: true, type: condition.type }, expr.span);
    this.terminate({
      kind: "branch",
      condition: condition.place,
      then_target: body.id,
      else_target: exit.id,
      span: expr.span,
    });
    this.current = body;
    this.push_scope();
    const names = expr.kind === "for_numeric" ? [expr.variable] : expr.variables;
    for (const name of names) {
      const type = expr.kind === "for_numeric" ? this.type_of(expr.start) : UNKNOWN;
      const local = this.declare_named(name, type, expr.mutable, expr.span);
      const place = this.root_place(local);
      this.emit_init(place, { kind: "opaque", description: "iter", operands: [], type }, expr.span);
    }
    this.loops.push({ break_target: exit.id, continue_target: header.id, scope_depth: this.drop_scopes.length - 1 });
    this.lower_block(expr.body, false);
    this.loops.pop();
    this.pop_scope(expr.span);
    if (!this.terminated()) this.jump(header.id);
    this.current = exit;
  }

  private lower_match(expr: Extract<ExprNode, { kind: "switch" | "match" }>): Value | undefined {
    const subject = this.lower_value(expr.subject, false);
    const result_type = this.type_of(expr);
    const result = this.temp(result_type, expr.span);
    const join = this.new_block("match_join", expr.span);
    const arms: readonly Block[] = expr.kind === "switch"
      ? [...expr.arms.map((arm) => arm.body), ...(expr.else_block !== undefined ? [expr.else_block] : [])]
      : [...expr.arms.map((arm) => arm.body), ...(expr.else_block !== undefined ? [expr.else_block] : [])];
    if (arms.length === 0) {
      return result;
    }
    const arm_blocks = arms.map((arm, index) => this.new_block(`arm_${index}`, arm.span));
    let dispatch = this.new_block("match_dispatch", expr.span);
    this.jump(dispatch.id);
    let fallthrough: MutableBlock | undefined;
    for (let index = 0; index < arms.length; index += 1) {
      this.current = dispatch;
      const last = index + 1 >= arms.length;
      const next = last ? this.new_block("match_fallthrough", expr.span) : this.new_block("match_next", expr.span);
      if (last) fallthrough = next;
      const arm_block = arm_blocks[index];
      if (arm_block === undefined) continue;
      this.terminate({
        kind: "branch",
        condition: subject.place,
        then_target: arm_block.id,
        else_target: next.id,
        span: expr.span,
      });
      this.current = arm_block;
      const match_arm = expr.kind === "match" ? expr.arms[index] : undefined;
      if (match_arm !== undefined) {
        this.declare_pattern_bindings(match_arm.pattern, expr.span);
      }
      const value = this.lower_block(arms[index] ?? { kind: "block", statements: [], span: expr.span }, true);
      if (!this.terminated()) {
        if (value !== undefined) {
          this.emit({
            kind: "copy",
            from: value.place,
            to: result.place,
            span: expr.span,
            safety: this.safety(),
            boundaries: this.boundaries(),
          });
        }
        this.jump(join.id);
      }
      dispatch = next;
    }
    if (fallthrough !== undefined) {
      this.current = fallthrough;
      this.terminate({ kind: "unreachable", span: expr.span });
    }
    this.current = join;
    return result;
  }

  private declare_pattern_bindings(pattern: PatternNode, span: Span): void {
    switch (pattern.kind) {
      case "binding_pattern": {
        if (this.lookup(pattern.name) === undefined) {
          const local = this.declare_named(pattern.name, UNKNOWN, pattern.mutable, pattern.span);
          const place = this.root_place(local);
          this.emit_init(place, { kind: "opaque", description: "pattern", operands: [], type: UNKNOWN }, pattern.span);
        }
        return;
      }
      case "tuple_pattern":
        for (const item of pattern.items) this.declare_pattern_bindings(item, span);
        return;
      case "variant_pattern":
        for (const item of pattern.args) this.declare_pattern_bindings(item, span);
        return;
      case "wildcard_pattern":
      case "literal_pattern":
        return;
    }
  }

  private lower_comprehension(expr: Extract<ExprNode, { kind: "comprehension" }>): Value {
    const operands: PlaceId[] = [];
    for (const clause of expr.clauses as readonly ForClauseNode[]) {
      operands.push(this.lower_value(clause.iterable, false).place);
      if (clause.condition !== undefined) operands.push(this.lower_value(clause.condition, false).place);
    }
    operands.push(this.lower_value(expr.body, false).place);
    if (expr.key !== undefined) operands.push(this.lower_value(expr.key, false).place);
    return this.lower_opaque(expr, operands);
  }

  private lower_expr(expr: ExprNode, want_value: boolean): Value | undefined {
    const literal = this.literal_value(expr);
    if (literal !== undefined) {
      const type = this.type_of(expr);
      const target = this.temp(type, expr.span);
      this.emit_init(target.place, { kind: "literal", value: literal, type }, expr.span);
      return target;
    }
    switch (expr.kind) {
      case "string_lit":
        return this.lower_string(expr);
      case "ident":
      case "self":
      case "member":
      case "index":
        return this.lower_value(expr, false);
      case "path": {
        const type = this.type_of(expr);
        const target = this.temp(type, expr.span);
        this.emit_init(target.place, { kind: "opaque", description: `path ${expr.segments.join("::")}`, operands: [], type }, expr.span);
        return target;
      }
      case "call":
        return this.lower_call(expr);
      case "unary":
        return this.lower_unary(expr);
      case "binary":
        return this.lower_binary(expr);
      case "chained_compare": {
        const operands = expr.operands.map((operand) => this.lower_value(operand, false).place);
        return this.lower_opaque(expr, operands);
      }
      case "cast": {
        const value = this.lower_value(expr.value, false);
        const type = this.type_of(expr);
        const target = this.temp(type, expr.span);
        this.emit_init(target.place, { kind: "unary", op: "as", operand: value.place, type }, expr.span, "unchecked");
        return target;
      }
      case "range": {
        const start = this.lower_value(expr.start, false);
        const end = this.lower_value(expr.end, false);
        return this.lower_opaque(expr, [start.place, end.place]);
      }
      case "tuple":
        return this.lower_aggregate(expr, "tuple");
      case "vector_lit":
        return this.lower_aggregate(expr, "vector");
      case "map_lit":
        return this.lower_aggregate(expr, "map");
      case "set_lit":
        return this.lower_aggregate(expr, "set");
      case "container_new":
        return this.lower_container_new(expr);
      case "comprehension":
        return this.lower_comprehension(expr);
      case "if":
        return this.lower_if(expr, want_value);
      case "switch":
      case "match": {
        const value = this.lower_match(expr);
        return want_value ? value : undefined;
      }
      case "do": {
        const value = this.lower_block(expr.block, want_value);
        return value ?? (want_value ? this.void_value(expr.span) : undefined);
      }
      case "while":
        this.lower_while(expr);
        return want_value ? this.void_value(expr.span) : undefined;
      case "repeat":
        this.lower_repeat(expr);
        return want_value ? this.void_value(expr.span) : undefined;
      case "for_numeric":
      case "for_iter":
        this.lower_for(expr);
        return want_value ? this.void_value(expr.span) : undefined;
      case "lambda": {
        const type = this.type_of(expr);
        const target = this.temp(type, expr.span);
        this.emit_init(
          target.place,
          { kind: "opaque", description: "lambda", operands: [], type },
          expr.span,
          "unchecked",
          ["callback"],
        );
        return target;
      }
      case "await": {
        const inner = this.lower_value(expr.value, false);
        this.emit({
          kind: "suspend",
          reason: "await",
          span: expr.span,
          safety: this.safety(),
          boundaries: this.boundaries(),
        });
        return this.lower_opaque(expr, [inner.place]);
      }
      case "try": {
        const inner = this.lower_value(expr.value, false);
        return this.lower_opaque(expr, [inner.place]);
      }
      case "mirror":
        return this.lower_opaque(expr, []);
      case "parent_call": {
        const operands = expr.args.map((arg) => this.lower_value(arg.expr, false).place);
        return this.lower_opaque(expr, operands);
      }
      case "unsafe": {
        this.unsafe_depth += 1;
        try {
          const value = this.lower_block(expr.block, want_value);
          return value ?? (want_value ? this.void_value(expr.span) : undefined);
        } finally {
          this.unsafe_depth -= 1;
        }
      }
      default: {
        const type = this.type_of(expr);
        const target = this.temp(type, expr.span);
        this.emit_init(target.place, { kind: "opaque", description: (expr as ExprNode).kind, operands: [], type }, expr.span);
        return target;
      }
    }
  }

  private void_value(span: Span): Value {
    const type = VOID;
    const target = this.temp(type, span);
    this.emit_init(target.place, { kind: "literal", value: null, type }, span);
    return target;
  }

  private emit_drops_for_scopes(from_depth: number, span: Span): void {
    for (let index = this.drop_scopes.length - 1; index >= from_depth; index -= 1) {
      const locals = this.drop_scopes[index] ?? [];
      this.emit_storage_dead(locals, span);
    }
  }

  private lower_statement(statement: StmtNode): Value | undefined {
    switch (statement.kind) {
      case "pass":
        return undefined;
      case "expr_stmt":
        return this.lower_expr(statement.expr, false);
      case "const_stmt": {
        const type = this.type_of(statement.value);
        const value = this.lower_value(statement.value, is_unique(type));
        const local = this.declare_named(statement.name, type, false, statement.span);
        const place = this.root_place(local);
        this.emit_init(place, { kind: "place", place: value.place }, statement.span);
        return undefined;
      }
      case "assign":
        this.lower_assign(statement);
        return undefined;
      case "return": {
        let value: Value | undefined;
        if (statement.value !== undefined) {
          const type = this.type_of(statement.value);
          value = this.lower_value(statement.value, is_unique(type));
        }
        this.terminate({
          kind: "return",
          value: value?.place ?? null,
          span: statement.span,
        });
        return undefined;
      }
      case "break": {
        if (statement.value !== undefined) this.lower_value(statement.value, false);
        const loop = this.loops[this.loops.length - 1];
        if (loop !== undefined) {
          this.emit_drops_for_scopes(loop.scope_depth, statement.span);
          this.jump(loop.break_target);
        } else {
          this.terminate({ kind: "unreachable", span: statement.span });
        }
        return undefined;
      }
      case "continue": {
        const loop = this.loops[this.loops.length - 1];
        if (loop !== undefined) {
          this.emit_drops_for_scopes(loop.scope_depth, statement.span);
          this.jump(loop.continue_target);
        } else {
          this.terminate({ kind: "unreachable", span: statement.span });
        }
        return undefined;
      }
      case "defer": {
        // El cuerpo del defer se conserva como efecto observable para el
        // verificador; su ejecución diferida se modelará al bajar drops en la
        // fase de codegen desde IR.
        this.emit({
          kind: "effect",
          description: "defer",
          uses: [],
          span: statement.span,
          safety: this.safety(),
          boundaries: this.boundaries(),
        });
        return undefined;
      }
    }
  }

  private lower_assign(statement: Extract<StmtNode, { kind: "assign" }>): void {
    const value_type = this.type_of(statement.value);
    const consume = is_unique(value_type);
    const value = this.lower_value(statement.value, consume);
    for (const target of statement.targets) {
      if (target.kind === "ident") {
        const existing = this.lookup(target.name);
        if (existing === undefined) {
          const local = this.declare_named(target.name, value_type, statement.mutable, target.span);
          const place = this.root_place(local);
          this.emit_init(place, { kind: "place", place: value.place }, statement.span);
          continue;
        }
        const place = this.root_place(existing);
        if (statement.op === "=") {
          if (is_unique(existing.type)) {
            this.emit({
              kind: "move",
              from: value.place,
              to: place,
              span: statement.span,
              safety: this.safety(),
              boundaries: this.boundaries(),
            });
          } else {
            this.emit({
              kind: "assign",
              place,
              rvalue: { kind: "place", place: value.place },
              span: statement.span,
              safety: this.safety(),
              boundaries: this.boundaries(),
            });
          }
        } else {
          const op = statement.op.slice(0, -1);
          this.emit({
            kind: "assign",
            place,
            rvalue: { kind: "binary", op, left: place, right: value.place, type: existing.type },
            span: statement.span,
            safety: this.safety(),
            boundaries: this.boundaries(),
          });
        }
        continue;
      }
      const lowered = this.lower_lvalue(target);
      this.emit({
        kind: "assign",
        place: lowered.place,
        rvalue: { kind: "place", place: value.place },
        span: statement.span,
        safety: this.safety(),
        boundaries: this.boundaries(),
      });
    }
  }

  private lower_block(block: Block, want_value: boolean): Value | undefined {
    this.push_scope();
    let last: Value | undefined;
    const statements = block.statements;
    for (let index = 0; index < statements.length; index += 1) {
      const statement = statements[index];
      if (statement === undefined) continue;
      if (this.terminated()) break;
      const is_last = index === statements.length - 1;
      if (is_last && want_value && statement.kind === "expr_stmt") {
        last = this.lower_expr(statement.expr, true);
        if (last === undefined) last = this.void_value(statement.span);
      } else {
        this.lower_statement(statement);
      }
    }
    this.pop_scope(block.span);
    return last;
  }

  lower(): SemanticFunction {
    const params: SemanticParam[] = [];
    for (const param of this.fn.params) {
      const local = this.new_local(param.name, param.type, param.mutable, "param", param.span);
      this.scopes[0]?.set(param.name, local.id);
      this.root_place(local);
      params.push({ name: param.name, local: local.id, type: param.type, mutable: param.mutable, span: param.span });
    }
    const body_value = this.lower_block(this.fn.decl.body, true);
    if (!this.terminated()) {
      const result_type = this.fn.result;
      const value = body_value !== undefined && !is_void_like(result_type) ? body_value : undefined;
      this.terminate({
        kind: "return",
        value: value?.place ?? null,
        span: this.fn.span,
      });
    }
    const blocks: SemanticBlock[] = this.blocks.map((block) => ({
      id: block.id,
      label: block.label,
      instructions: block.instructions,
      terminator: block.terminator ?? { kind: "unreachable", span: block.span },
      span: block.span,
    }));
    const types_complete = !has_unknown_type(this.fn.result)
      && this.fn.params.every((param) => !has_unknown_type(param.type))
      && this.locals.every((local) => !has_unknown_type(local.type))
      && this.places.every((place) => !has_unknown_type(place.type));
    return {
      id: make_function_id(this.unit.file, this.fn.name),
      symbol: make_symbol_id(this.unit.file, this.fn.name, this.fn.kind === "method" ? "method" : "function"),
      name: this.fn.name,
      params,
      result: this.fn.result,
      locals: this.locals,
      places: this.places,
      blocks,
      entry: 0,
      span: this.fn.span,
      is_unsafe: this.fn.is_unsafe,
      is_async: this.fn.is_async,
      type_complete: types_complete,
      boundaries: this.fn.is_unsafe ? ["unsafe_block"] : [],
    };
  }
}

export function lower_semantic_unit(unit: TypedUnit): SemanticIrModule {
  const symbols: SemanticSymbol[] = [];
  const symbols_seen = new Set<string>();
  const add_symbol = (symbol: SemanticSymbol): void => {
    if (symbols_seen.has(symbol.id)) return;
    symbols_seen.add(symbol.id);
    symbols.push(symbol);
  };
  for (const fn of unit.functions) {
    const kind: SemanticSymbol["kind"] = fn.kind === "method" ? "method" : "function";
    add_symbol({ id: make_symbol_id(unit.file, fn.name, kind), name: fn.name, kind, span: fn.span });
    const info = unit.module.functions.get(fn.name);
    if (info?.is_extern === true) {
      add_symbol({ id: make_symbol_id(unit.file, fn.name, "extern"), name: fn.name, kind: "extern", span: fn.span });
    } else if (info?.is_intrinsic === true) {
      add_symbol({ id: make_symbol_id(unit.file, fn.name, "intrinsic"), name: fn.name, kind: "intrinsic", span: fn.span });
    }
  }
  const functions: SemanticFunction[] = [];
  for (const fn of unit.functions) {
    const lowerer = new SemanticLowerer(fn, unit);
    functions.push(lowerer.lower());
  }
  return {
    format: SEMANTIC_IR_FORMAT,
    version: SEMANTIC_IR_VERSION,
    file: unit.file,
    symbols,
    functions,
    hir: build_codegen_hir(
      unit.program,
      unit.types,
      unit.member_targets ?? new Map(),
      unit.module.param_types,
      unit.module.descriptor_info,
    ),
  };
}

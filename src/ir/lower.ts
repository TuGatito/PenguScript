// Lowering de AST a IR tipada con CFG.
//
// La IR conserva ámbitos léxicos, declaraciones, asignaciones, movimientos y
// drops explícitos. Los tipos salen del mapa `types` del checker; si falta un
// tipo la IR usa UNKNOWN y el análisis no inventa garantías sobre él.

import type {
  Block,
  ExprNode,
  FunctionDecl,
  MethodDecl,
  Program,
  DeclNode,
  StmtNode,
} from "../frontend/ast.ts";
import { UNKNOWN, type PenguType } from "../semantic/types.ts";
import type { Span } from "../util/span.ts";
import { prepare_module } from "./summary.ts";
import type {
  IrAssign,
  IrBasicBlock,
  IrBlockId,
  IrBranch,
  IrCallEffect,
  IrDeclare,
  IrDrop,
  IrEffect,
  IrFunction,
  IrInstr,
  IrJump,
  IrModule,
  IrParam,
  IrReturn,
  IrTerminator,
  IrUnreachable,
  IrVar,
  IrVarId,
} from "./ir.ts";

export interface LowerOptions {
  readonly types?: ReadonlyMap<ExprNode, PenguType>;
}

interface MutableBlock {
  readonly id: IrBlockId;
  readonly label: string;
  readonly instructions: IrInstr[];
  terminator: IrTerminator | undefined;
  readonly span: Span;
}

interface LoopContext {
  readonly break_target: IrBlockId;
  readonly continue_target: IrBlockId;
  readonly scope_depth: number;
}

class Lowerer {
  private readonly blocks: MutableBlock[] = [];
  private readonly vars: IrVar[] = [];
  private readonly scopes: Map<string, IrVar>[] = [];
  private readonly drop_scopes: IrVar[][] = [];
  private readonly loops: LoopContext[] = [];
  private readonly param_vars: IrVar[] = [];
  private current: MutableBlock;
  private next_var = 0;
  private next_block = 0;

  constructor(
    private readonly name: string,
    private readonly span: Span,
    private readonly types: ReadonlyMap<ExprNode, PenguType> | undefined,
    params: readonly { readonly name: string; readonly type: PenguType; readonly span: Span }[],
  ) {
    this.current = this.new_block("entry", span);
    this.scopes.push(new Map());
    this.drop_scopes.push([]);
    for (const param of params) {
      const variable = this.add_var(param.name, param.type, false, param.span);
      this.param_vars.push(variable);
      this.scopes[0]?.set(param.name, variable);
    }
  }

  private type_of(expr: ExprNode | undefined): PenguType {
    if (expr === undefined) return UNKNOWN;
    return this.types?.get(expr) ?? UNKNOWN;
  }

  private new_block(label: string, span: Span): MutableBlock {
    const block: MutableBlock = {
      id: this.next_block,
      label,
      instructions: [],
      terminator: undefined,
      span,
    };
    this.next_block += 1;
    this.blocks.push(block);
    return block;
  }

  private add_var(name: string, type: PenguType, mutable: boolean, span: Span): IrVar {
    const variable: IrVar = { id: this.next_var, name, type, mutable, span };
    this.next_var += 1;
    this.vars.push(variable);
    return variable;
  }

  private lookup(name: string): IrVar | undefined {
    for (let index = this.scopes.length - 1; index >= 0; index -= 1) {
      const found = this.scopes[index]?.get(name);
      if (found !== undefined) return found;
    }
    return undefined;
  }

  private declare(name: string, type: PenguType, mutable: boolean, span: Span): IrVar {
    const variable = this.add_var(name, type, mutable, span);
    this.scopes[this.scopes.length - 1]?.set(name, variable);
    this.drop_scopes[this.drop_scopes.length - 1]?.push(variable);
    return variable;
  }

  private terminated(): boolean {
    return this.current.terminator !== undefined;
  }

  private emit(instr: IrInstr): void {
    if (!this.terminated()) this.current.instructions.push(instr);
  }

  private terminate(term: IrTerminator): void {
    if (!this.terminated()) this.current.terminator = term;
  }

  private jump(target: IrBlockId): void {
    const term: IrJump = { kind: "jump", target };
    this.terminate(term);
  }

  private uses_of(expr: unknown): IrVar[] {
    if (expr === undefined) return [];
    const found = new Map<IrVarId, IrVar>();
    const visit = (node: unknown): void => {
      if (typeof node !== "object" || node === null) return;
      if (Array.isArray(node)) {
        for (const item of node) visit(item);
        return;
      }
      const record = node as Record<string, unknown>;
      if (record.kind === "ident" && typeof record.name === "string") {
        const variable = this.lookup(record.name);
        if (variable !== undefined) found.set(variable.id, variable);
        return;
      }
      for (const [key, value] of Object.entries(record)) {
        if (key === "span" || key === "kind") continue;
        visit(value);
      }
    };
    visit(expr);
    return [...found.values()];
  }

  private callee_name(callee: unknown): string | undefined {
    if (typeof callee !== "object" || callee === null) return undefined;
    const record = callee as Record<string, unknown>;
    if (record.kind === "ident" && typeof record.name === "string") return record.name;
    if (record.kind === "path") {
      const parts = record.parts;
      if (Array.isArray(parts) && parts.every((part) => typeof part === "string")) {
        return parts.join("::");
      }
    }
    return undefined;
  }

  private call_effects(expr: ExprNode): { readonly calls: readonly IrCallEffect[]; readonly uses: readonly IrVar[] } {
    const calls: IrCallEffect[] = [];
    const uses = this.uses_of(expr);
    const visit = (node: unknown): void => {
      if (typeof node !== "object" || node === null) return;
      if (Array.isArray(node)) {
        for (const item of node) visit(item);
        return;
      }
      const record = node as Record<string, unknown>;
      if (record.kind === "call") {
        const callee = this.callee_name(record.callee);
        const raw_args = Array.isArray(record.args) ? record.args : [];
        if (callee !== undefined) {
          const args: { readonly var: IrVar; readonly mode: "value" | "shared" | "mutable"; readonly unique: boolean }[] = [];
          for (const raw of raw_args) {
            const arg = raw as { readonly expr?: ExprNode; readonly mutable?: boolean };
            if (arg.expr === undefined) continue;
            let mode: "value" | "shared" | "mutable" = "value";
            let source: unknown = arg.expr;
            const inner = arg.expr as unknown as Record<string, unknown>;
            if (inner.kind === "unary" && inner.op === "&") {
              mode = "shared";
              source = inner.operand;
            } else if (inner.kind === "call" && this.callee_name(inner.callee) === "ref") {
              const inner_args = Array.isArray(inner.args) ? inner.args : [];
              const first = inner_args[0] as { readonly expr?: ExprNode; readonly mutable?: boolean } | undefined;
              mode = arg.mutable === true || first?.mutable === true ? "mutable" : "shared";
              source = first?.expr;
            }
            const unique = mode === "value" && this.type_of(arg.expr).kind === "unique";
            for (const variable of this.uses_of(source)) args.push({ var: variable, mode, unique });
          }
          calls.push({ callee, args });
        }
      }
      for (const [key, value] of Object.entries(record)) {
        if (key === "span" || key === "kind") continue;
        visit(value);
      }
    };
    visit(expr);
    return { calls, uses };
  }

  private effect(expr: ExprNode): void {
    const { calls, uses } = this.call_effects(expr);
    const instr: IrEffect = {
      kind: "effect",
      description: expr.kind,
      uses,
      span: expr.span,
      calls,
    };
    this.emit(instr);
  }

  private emit_drops(vars: readonly IrVar[]): void {
    for (let index = vars.length - 1; index >= 0; index -= 1) {
      const variable = vars[index];
      if (variable === undefined) continue;
      const drop: IrDrop = { kind: "drop", var: variable, span: variable.span };
      this.emit(drop);
    }
  }

  private emit_scope_drops(from_depth: number): void {
    for (let index = this.drop_scopes.length - 1; index >= from_depth; index -= 1) {
      this.emit_drops(this.drop_scopes[index] ?? []);
    }
  }

  private emit_all_drops(): void {
    for (let index = this.drop_scopes.length - 1; index >= 1; index -= 1) {
      this.emit_drops(this.drop_scopes[index] ?? []);
    }
  }

  lower_body(block: Block): void {
    this.lower_block(block, "body");
  }

  private lower_block(block: Block, label: string): void {
    this.scopes.push(new Map());
    this.drop_scopes.push([]);
    for (const statement of block.statements) {
      if (this.terminated()) break;
      this.lower_statement(statement);
    }
    if (!this.terminated()) {
      this.emit_drops(this.drop_scopes[this.drop_scopes.length - 1] ?? []);
    }
    this.drop_scopes.pop();
    this.scopes.pop();
    if (!this.terminated()) {
      void label;
    }
  }

  private lower_statement(statement: StmtNode): void {
    switch (statement.kind) {
      case "pass":
        return;
      case "expr_stmt": {
        this.lower_expr_control(statement.expr);
        return;
      }
      case "const_stmt": {
        this.effect(statement.value);
        const variable = this.declare(statement.name, this.type_of(statement.value), false, statement.span);
        const declare: IrDeclare = { kind: "declare", var: variable, uses: [], span: statement.span };
        this.emit(declare);
        return;
      }
      case "assign": {
        this.lower_assign(statement);
        return;
      }
      case "return": {
        if (statement.value !== undefined) this.effect(statement.value);
        const uses = this.uses_of(statement.value);
        this.emit_all_drops();
        const term: IrReturn = { kind: "return", uses, span: statement.span };
        this.terminate(term);
        return;
      }
      case "break": {
        if (statement.value !== undefined) this.effect(statement.value);
        const loop = this.loops[this.loops.length - 1];
        if (loop !== undefined) {
          this.emit_scope_drops(loop.scope_depth);
          this.jump(loop.break_target);
        } else {
          const term: IrUnreachable = { kind: "unreachable", span: statement.span };
          this.terminate(term);
        }
        return;
      }
      case "continue": {
        const loop = this.loops[this.loops.length - 1];
        if (loop !== undefined) {
          this.emit_scope_drops(loop.scope_depth);
          this.jump(loop.continue_target);
        } else {
          const term: IrUnreachable = { kind: "unreachable", span: statement.span };
          this.terminate(term);
        }
        return;
      }
      case "defer": {
        const uses = this.uses_of(statement.body);
        const effect: IrEffect = {
          kind: "effect",
          description: "defer",
          uses,
          span: statement.span,
        };
        this.emit(effect);
        return;
      }
    }
  }

  private lower_assign(statement: Extract<StmtNode, { kind: "assign" }>): void {
    this.effect(statement.value);
    const uses = this.uses_of(statement.value);
    const value_type = this.type_of(statement.value);
    statement.targets.forEach((target, index) => {
      if (target.kind !== "ident") {
        this.effect(target);
        return;
      }
      const existing = this.lookup(target.name);
      if (existing === undefined) {
        const type = statement.targets.length > 1 || statement.declared_type !== undefined
          ? value_type
          : value_type;
        const variable = this.declare(target.name, type, statement.mutable, target.span);
        const declare: IrDeclare = { kind: "declare", var: variable, uses: [], span: statement.span };
        this.emit(declare);
        return;
      }
      if (statement.op === "=") {
        const moved = value_type.kind === "unique" || (statement.targets.length === 1 && existing.type.kind === "unique");
        const assign: IrAssign = {
          kind: "assign",
          var: existing,
          uses,
          moves: moved ? [] : [],
          span: statement.span,
        };
        this.emit(assign);
        // Reasignar un `unique` lo reinicializa; mover el valor origen se
        // registra en la instrucción para el análisis de init.
        if (moved && index >= 0) {
          const move: IrAssign = { ...assign, moves: uses.filter((item) => item.type.kind === "unique") };
          (this.current.instructions[this.current.instructions.length - 1] as IrAssign | undefined) = move;
        }
      } else {
        const effect: IrEffect = {
          kind: "effect",
          description: `assign ${statement.op}`,
          uses: [existing, ...uses],
          span: statement.span,
        };
        this.emit(effect);
      }
    });
  }

  private lower_expr_control(expr: ExprNode): void {
    switch (expr.kind) {
      case "if": {
        this.effect(expr.condition);
        const then_block = this.new_block("if_then", expr.then_block.span);
        const else_block = this.new_block("if_else", expr.else_block?.span ?? expr.span);
        const join = this.new_block("if_join", expr.span);
        const cond = this.uses_of(expr.condition);
        const branch: IrBranch = {
          kind: "branch",
          condition: expr.unless ? "false" : "true",
          uses: cond,
          then_target: expr.unless ? else_block.id : then_block.id,
          else_target: expr.unless ? then_block.id : else_block.id,
          span: expr.span,
        };
        this.terminate(branch);
        this.current = then_block;
        this.lower_block(expr.then_block, "then");
        if (!this.terminated()) this.jump(join.id);
        this.current = else_block;
        if (expr.else_block !== undefined) this.lower_block(expr.else_block, "else");
        if (!this.terminated()) this.jump(join.id);
        this.current = join;
        return;
      }
      case "while": {
        const header = this.new_block("while_header", expr.span);
        const body = this.new_block("while_body", expr.body.span);
        const exit = this.new_block("while_exit", expr.span);
        this.jump(header.id);
        this.current = header;
        this.effect(expr.condition);
        const branch: IrBranch = {
          kind: "branch",
          condition: expr.until ? "false" : "true",
          uses: this.uses_of(expr.condition),
          then_target: body.id,
          else_target: exit.id,
          span: expr.span,
        };
        this.terminate(branch);
        this.current = body;
        this.loops.push({ break_target: exit.id, continue_target: header.id, scope_depth: this.drop_scopes.length });
        this.lower_block(expr.body, "while_body");
        this.loops.pop();
        if (!this.terminated()) this.jump(header.id);
        this.current = exit;
        return;
      }
      case "repeat": {
        const body = this.new_block("repeat_body", expr.body.span);
        const check = this.new_block("repeat_cond", expr.span);
        const exit = this.new_block("repeat_exit", expr.span);
        this.jump(body.id);
        this.current = body;
        this.loops.push({ break_target: exit.id, continue_target: check.id, scope_depth: this.drop_scopes.length });
        this.lower_block(expr.body, "repeat_body");
        this.loops.pop();
        if (!this.terminated()) this.jump(check.id);
        this.current = check;
        this.effect(expr.condition);
        const branch: IrBranch = {
          kind: "branch",
          condition: "true",
          uses: this.uses_of(expr.condition),
          then_target: body.id,
          else_target: exit.id,
          span: expr.span,
        };
        this.terminate(branch);
        this.current = exit;
        return;
      }
      case "for_numeric":
      case "for_iter": {
        this.effect(expr.kind === "for_numeric" ? expr.start : expr.iterable);
        const body = this.new_block("for_body", expr.body.span);
        const header = this.new_block("for_header", expr.span);
        const exit = this.new_block("for_exit", expr.span);
        const header_uses = this.uses_of(expr.kind === "for_numeric" ? expr.end : expr.iterable);
        this.jump(header.id);
        this.current = header;
        const branch: IrBranch = {
          kind: "branch",
          condition: "true",
          uses: header_uses,
          then_target: body.id,
          else_target: exit.id,
          span: expr.span,
        };
        this.terminate(branch);
        this.current = body;
        this.scopes.push(new Map());
        this.drop_scopes.push([]);
        const names = expr.kind === "for_numeric" ? [expr.variable] : expr.variables;
        for (const name of names) {
          const type = expr.kind === "for_numeric" ? (this.type_of(expr.start) ?? UNKNOWN) : UNKNOWN;
          const variable = this.declare(name, type, expr.mutable, expr.span);
          const declare: IrDeclare = { kind: "declare", var: variable, uses: [], span: expr.span };
          this.emit(declare);
        }
        this.drop_scopes.pop();
        this.scopes.pop();
        this.loops.push({ break_target: exit.id, continue_target: header.id, scope_depth: this.drop_scopes.length });
        this.lower_block(expr.body, "for_body");
        this.loops.pop();
        if (!this.terminated()) this.jump(header.id);
        this.current = exit;
        return;
      }
      case "do": {
        this.lower_block(expr.block, "do");
        return;
      }
      case "switch":
      case "match": {
        if (expr.kind === "switch") this.effect(expr.subject);
        else this.effect(expr.subject);
        const join = this.new_block("match_join", expr.span);
        const arms: readonly Block[] = expr.kind === "switch"
          ? [...expr.arms.map((arm) => arm.body), ...(expr.else_block ? [expr.else_block] : [])]
          : [...expr.arms.map((arm) => arm.body), ...(expr.else_block ? [expr.else_block] : [])];
        const arm_blocks = arms.map((arm) => this.new_block("arm", arm.span));
        const branch: IrBranch = {
          kind: "branch",
          condition: "match",
          uses: [],
          then_target: arm_blocks[0]?.id ?? join.id,
          else_target: join.id,
          span: expr.span,
        };
        this.terminate(branch);
        arm_blocks.forEach((arm_block, index) => {
          this.current = arm_block;
          const arm = arms[index];
          if (arm !== undefined) this.lower_block(arm, "arm");
          if (!this.terminated()) this.jump(join.id);
        });
        if (arm_blocks.length === 0) {
          this.current = join;
        } else {
          this.current = join;
        }
        return;
      }
      default:
        this.effect(expr);
        return;
    }
  }

  build(result_type: PenguType): IrFunction {
    if (!this.terminated()) {
      this.emit_all_drops();
      const term: IrReturn = { kind: "return", uses: [], span: this.span };
      this.terminate(term);
    }
    const blocks: IrBasicBlock[] = this.blocks.map((block) => ({
      id: block.id,
      label: block.label,
      instructions: block.instructions,
      terminator: block.terminator ?? { kind: "unreachable", span: block.span },
      span: block.span,
    }));
    const params: IrParam[] = [];
    for (const variable of this.param_vars) {
      params.push({ name: variable.name, type: variable.type, var: variable });
    }
    return {
      name: this.name,
      params,
      result: result_type,
      vars: this.vars,
      blocks,
      entry: 0,
      span: this.span,
    };
  }
}

function lower_function(
  decl: FunctionDecl | MethodDecl,
  name: string,
  span: Span,
  types: ReadonlyMap<ExprNode, PenguType> | undefined,
): IrFunction {
  const params = decl.params.map((param) => ({
    name: param.name,
    type: types?.get(param as unknown as ExprNode) ?? UNKNOWN,
    span: param.span,
  }));
  const lowerer = new Lowerer(name, span, types, params);
  lowerer.lower_body(decl.body);
  return lowerer.build(UNKNOWN);
}

export function lower_program(program: Program, options: LowerOptions = {}): IrModule {
  const functions: IrFunction[] = [];
  const visit_decl = (decl: DeclNode): void => {
    if (decl.kind === "function_decl") {
      functions.push(lower_function(decl, decl.name, decl.span, options.types));
    }
    if (decl.kind === "impl_decl") {
      for (const method of decl.methods) {
        functions.push(
          lower_function(method, `${decl.concept}::${decl.target}.${method.name}`, method.span, options.types),
        );
      }
    }
  };
  for (const decl of program.decls) visit_decl(decl);
  return prepare_module({ file: "", functions }).module;
}

export { Lowerer };

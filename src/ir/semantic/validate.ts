// Validador estructural de la IR semántica.
//
// No infiere semántica nueva: comprueba que la IR sea un grafo bien formado
// (IDs únicos, referencias existentes, CFG con bloques y terminadores válidos)
// y que las funciones marcadas como tipadas no contengan `UNKNOWN`.
// Un fallo aquí es un error interno del compilador.

import type {
  IrInternalIssue,
  Rvalue,
  SemanticFunction,
  SemanticInstruction,
  SemanticIrModule,
  SemanticPlace,
  SemanticTerminator,
} from "./ir.ts";
import { IrInternalError, SEMANTIC_IR_FORMAT, SEMANTIC_IR_VERSION, has_unknown_type } from "./ir.ts";
import { validate_codegen_hir } from "./hir.ts";

export interface ValidateOptions {
  // El checker puede bajar programas con errores de tipos; esas funciones se
  // marcan `type_complete: false`. Con `strict` se exige que todas lo sean.
  readonly strict?: boolean;
}

export function validate_semantic_ir(module: SemanticIrModule, options: ValidateOptions = {}): readonly IrInternalIssue[] {
  const issues: IrInternalIssue[] = [];
  const issue = (path: string, message: string): void => {
    issues.push({ path, message });
  };

  if (module.format !== SEMANTIC_IR_FORMAT) {
    issue("$.format", `formato inesperado «${String(module.format)}»`);
  }
  if (module.version !== SEMANTIC_IR_VERSION) {
    issue("$.version", `versión no soportada «${String(module.version)}»`);
  }
  if (typeof module.file !== "string") issue("$.file", "el archivo debe ser texto");
  if (module.hir !== undefined) {
    for (const message of validate_codegen_hir(module.hir)) issue("$.hir", message);
  }

  const symbols = new Set<string>();
  if (!Array.isArray(module.symbols)) {
    issue("$.symbols", "los símbolos deben ser una lista");
  } else {
    module.symbols.forEach((symbol, index) => {
      if (symbols.has(symbol.id)) issue(`$.symbols[${index}].id`, `símbolo duplicado «${symbol.id}»`);
      symbols.add(symbol.id);
      if (typeof symbol.name !== "string" || symbol.name.length === 0) {
        issue(`$.symbols[${index}].name`, "nombre de símbolo vacío");
      }
      if (!["function", "extern", "intrinsic", "method"].includes(symbol.kind)) {
        issue(`$.symbols[${index}].kind`, `tipo de símbolo desconocido «${String(symbol.kind)}»`);
      }
    });
  }

  const function_ids = new Set<string>();
  if (!Array.isArray(module.functions)) {
    issue("$.functions", "las funciones deben ser una lista");
    return issues;
  }

  module.functions.forEach((fn, fn_index) => {
    const base = `$.functions[${fn_index}]`;
    if (function_ids.has(fn.id)) issue(`${base}.id`, `función duplicada «${fn.id}»`);
    function_ids.add(fn.id);
    if (!symbols.has(fn.symbol)) issue(`${base}.symbol`, `símbolo inexistente «${fn.symbol}»`);
    validate_function(fn, base, issue, options.strict === true);
  });

  return issues;
}

function validate_function(
  fn: SemanticFunction,
  base: string,
  issue: (path: string, message: string) => void,
  strict: boolean,
): void {
  if (strict && !fn.type_complete) {
    issue(`${base}.type_complete`, `la función «${fn.name}» está marcada como no tipada`);
  }

  const locals = new Set<number>();
  fn.locals.forEach((local, index) => {
    const path = `${base}.locals[${index}]`;
    if (locals.has(local.id)) issue(`${path}.id`, `variable local duplicada ${local.id}`);
    locals.add(local.id);
    if (fn.type_complete && has_unknown_type(local.type)) {
      issue(`${path}.type`, `la variable «${local.name}» tiene tipo desconocido en una función tipada`);
    }
  });

  const places = new Map<number, SemanticPlace>();
  fn.places.forEach((place, index) => {
    const path = `${base}.places[${index}]`;
    if (places.has(place.id)) issue(`${path}.id`, `lugar duplicado ${place.id}`);
    places.set(place.id, place);
    if (!locals.has(place.root)) issue(`${path}.root`, `raíz local inexistente ${place.root}`);
    for (const [projection_index, projection] of place.projections.entries()) {
      if (!["field", "tuple_index", "index", "index_dynamic", "deref"].includes(projection.kind)) {
        issue(`${path}.projections[${projection_index}]`, `proyección desconocida «${String(projection.kind)}»`);
      }
      if (projection.kind === "tuple_index" && (!Number.isInteger(projection.index) || projection.index < 0)) {
        issue(`${path}.projections[${projection_index}].index`, `índice de tupla inválido ${projection.index}`);
      }
      if (projection.kind === "index" && !Number.isInteger(projection.index)) {
        issue(`${path}.projections[${projection_index}].index`, `índice inválido ${projection.index}`);
      }
    }
    if (fn.type_complete && has_unknown_type(place.type)) {
      issue(`${path}.type`, `el lugar ${place.id} tiene tipo desconocido en una función tipada`);
    }
  });

  fn.params.forEach((param, index) => {
    const path = `${base}.params[${index}]`;
    if (!locals.has(param.local)) issue(`${path}.local`, `local de parámetro inexistente ${param.local}`);
    if (fn.type_complete && has_unknown_type(param.type)) {
      issue(`${path}.type`, `el parámetro «${param.name}» tiene tipo desconocido en una función tipada`);
    }
  });
  if (fn.type_complete && has_unknown_type(fn.result)) {
    issue(`${base}.result`, `el resultado de «${fn.name}» tiene tipo desconocido en una función tipada`);
  }

  const blocks = new Set<number>();
  fn.blocks.forEach((block, index) => {
    if (blocks.has(block.id)) issue(`${base}.blocks[${index}].id`, `bloque duplicado ${block.id}`);
    blocks.add(block.id);
  });
  if (!blocks.has(fn.entry)) issue(`${base}.entry`, `bloque de entrada inexistente ${fn.entry}`);

  const check_place = (place: number, path: string): void => {
    if (!places.has(place)) issue(path, `lugar inexistente ${place}`);
  };

  const check_rvalue = (rvalue: Rvalue, path: string): void => {
    switch (rvalue.kind) {
      case "literal":
        if (fn.type_complete && has_unknown_type(rvalue.type)) issue(`${path}.type`, "literal con tipo desconocido");
        return;
      case "place":
        check_place(rvalue.place, `${path}.place`);
        return;
      case "binary":
        check_place(rvalue.left, `${path}.left`);
        check_place(rvalue.right, `${path}.right`);
        if (fn.type_complete && has_unknown_type(rvalue.type)) issue(`${path}.type`, "binaria con tipo desconocido");
        return;
      case "unary":
        check_place(rvalue.operand, `${path}.operand`);
        if (fn.type_complete && has_unknown_type(rvalue.type)) issue(`${path}.type`, "unaria con tipo desconocido");
        return;
      case "call":
        for (const [index, arg] of rvalue.args.entries()) {
          check_place(arg.place, `${path}.args[${index}].place`);
          if (!["value", "shared", "mutable"].includes(arg.mode)) {
            issue(`${path}.args[${index}].mode`, `modo de argumento inválido «${String(arg.mode)}»`);
          }
        }
        if (fn.type_complete && has_unknown_type(rvalue.type)) issue(`${path}.type`, "llamada con tipo desconocido");
        return;
      case "aggregate":
        for (const [index, item] of rvalue.items.entries()) check_place(item, `${path}.items[${index}]`);
        if (fn.type_complete && has_unknown_type(rvalue.type)) issue(`${path}.type`, "agregado con tipo desconocido");
        return;
      case "string":
        for (const [index, part] of rvalue.parts.entries()) {
          if (part.place !== undefined) check_place(part.place, `${path}.parts[${index}].place`);
        }
        if (fn.type_complete && has_unknown_type(rvalue.type)) issue(`${path}.type`, "texto con tipo desconocido");
        return;
      case "opaque":
        for (const [index, operand] of rvalue.operands.entries()) {
          check_place(operand, `${path}.operands[${index}]`);
        }
        if (fn.type_complete && has_unknown_type(rvalue.type)) issue(`${path}.type`, "operación opaca con tipo desconocido");
        return;
    }
  };

  const check_instruction = (instr: SemanticInstruction, path: string): void => {
    if (!["checked", "wrapping", "unchecked", "unsafe"].includes(instr.safety)) {
      issue(`${path}.safety`, `clasificación de seguridad inválida «${String(instr.safety)}»`);
    }
    switch (instr.kind) {
      case "storage_live":
      case "storage_dead":
        for (const [index, local] of instr.locals.entries()) {
          if (!locals.has(local)) issue(`${path}.locals[${index}]`, `local inexistente ${local}`);
        }
        return;
      case "init":
        check_place(instr.place, `${path}.place`);
        check_rvalue(instr.rvalue, `${path}.rvalue`);
        return;
      case "assign":
        check_place(instr.place, `${path}.place`);
        check_rvalue(instr.rvalue, `${path}.rvalue`);
        return;
      case "copy":
      case "move":
        check_place(instr.from, `${path}.from`);
        check_place(instr.to, `${path}.to`);
        return;
      case "drop":
        check_place(instr.place, `${path}.place`);
        return;
      case "borrow":
        check_place(instr.place, `${path}.place`);
        return;
      case "end_borrow":
      case "suspend":
        return;
      case "use":
        check_place(instr.place, `${path}.place`);
        return;
      case "effect":
        for (const [index, place] of instr.uses.entries()) check_place(place, `${path}.uses[${index}]`);
        return;
    }
  };

  const check_terminator = (term: SemanticTerminator, path: string): void => {
    switch (term.kind) {
      case "jump":
        if (!blocks.has(term.target)) issue(`${path}.target`, `bloque destino inexistente ${term.target}`);
        return;
      case "branch":
        check_place(term.condition, `${path}.condition`);
        if (!blocks.has(term.then_target)) issue(`${path}.then_target`, `bloque destino inexistente ${term.then_target}`);
        if (!blocks.has(term.else_target)) issue(`${path}.else_target`, `bloque destino inexistente ${term.else_target}`);
        return;
      case "return":
        if (term.value !== null) check_place(term.value, `${path}.value`);
        return;
      case "unreachable":
        return;
    }
  };

  fn.blocks.forEach((block, block_index) => {
    const base_block = `${base}.blocks[${block_index}]`;
    block.instructions.forEach((instr, index) => check_instruction(instr, `${base_block}.instructions[${index}]`));
    check_terminator(block.terminator, `${base_block}.terminator`);
  });
}

export function assert_valid_semantic_ir(module: SemanticIrModule, options: ValidateOptions = {}): void {
  const issues = validate_semantic_ir(module, options);
  if (issues.length > 0) throw new IrInternalError(issues, module);
}

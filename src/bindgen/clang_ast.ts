// Lectura del AST de clang para generar enlaces.
//
// `clang++ -Xclang -ast-dump=json -fsyntax-only cabecera` produce un
// árbol JSON; aquí extraemos funciones, records (con bitfields),
// enums y typedefs.

import { spawnSync } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { CallbackSignature } from "./callbacks.ts";
import { parse_function_pointer } from "./callbacks.ts";

export interface NativeParam {
  readonly name: string;
  readonly type: string;
}

export interface NativeFunction {
  readonly name: string;
  readonly params: readonly NativeParam[];
  readonly result: string;
  readonly variadic: boolean;
}

export interface NativeField {
  readonly name: string;
  readonly type: string;
  readonly bits: number | undefined;
}

export interface NativeRecord {
  readonly name: string;
  readonly is_union: boolean;
  readonly fields: readonly NativeField[];
}

export interface NativeVariant {
  readonly name: string;
  readonly value: number;
}

export interface NativeEnum {
  readonly name: string;
  readonly variants: readonly NativeVariant[];
}

export interface NativeTypedef {
  readonly name: string;
  readonly type: string;
  readonly function_pointer: boolean;
  readonly callback?: CallbackSignature;
}

export interface NativeHeader {
  readonly functions: readonly NativeFunction[];
  readonly records: readonly NativeRecord[];
  readonly enums: readonly NativeEnum[];
  readonly typedefs: readonly NativeTypedef[];
  readonly skipped: readonly string[];
}

interface AstNode {
  readonly id?: string;
  readonly kind?: string;
  readonly name?: string;
  readonly type?: { readonly qualType?: string };
  readonly decl?: { readonly id?: string; readonly kind?: string };
  readonly isImplicit?: boolean;
  readonly loc?: unknown;
  readonly isUnion?: boolean;
  readonly tagUsed?: string;
  readonly completeDefinition?: boolean;
  readonly isBitfield?: boolean;
  readonly value?: string;
  readonly variadic?: boolean;
  readonly inner?: readonly AstNode[];
}

export function find_clang(): string | undefined {
  for (const candidate of ["clang++", "clang"]) {
    const probe = spawnSync(candidate, ["--version"], { encoding: "utf8" });
    if (probe.status === 0) return candidate;
  }
  return undefined;
}

// El AST de una cabecera que incluye cabeceras del sistema puede pesar cientos
// de MiB (webui.h: ~176 MB). Por eso clang escribe el JSON en un archivo
// temporal y solo después se lee: `spawnSync` con maxBuffer abortaba con
// ENOBUFS y el mensaje se perdía. El error incluye ahora el estado del proceso,
// `error` (ENOENT, ENOBUFS, señal) y el stderr real.
export function dump_ast(
  header: string,
  clang: string,
  include_dirs: readonly string[] = [],
  preincludes: readonly string[] = [],
): unknown {
  // Pre-incluir la propia cabecera la marcaría como incluida y el AST
  // descartaría todas sus declaraciones como si vinieran de otro archivo.
  const target = resolve(header);
  const includes = [
    ...include_dirs.flatMap((dir) => ["-I", dir]),
    ...preincludes
      .filter((path) => resolve(path) !== target)
      .flatMap((path) => ["-include", path]),
  ];
  const dir = mkdtempSync(join(tmpdir(), "pengu-ast-"));
  const file = join(dir, "ast.json");
  const fd = openSync(file, "w");
  let dump: ReturnType<typeof spawnSync>;
  try {
    dump = spawnSync(
      clang,
      ["-x", "c++-header", "-std=c++20", ...includes, "-Xclang", "-ast-dump=json", "-fsyntax-only", header],
      { stdio: ["ignore", fd, "pipe"], encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
    );
  } finally {
    closeSync(fd);
  }

  try {
    if (dump.status !== 0) {
      const raw_stderr = dump.stderr;
      const stderr = (typeof raw_stderr === "string" ? raw_stderr : raw_stderr?.toString("utf8") ?? "").trim();
      const spawn_error = dump.error === undefined ? "" : String(dump.error);
      const detail = [stderr, spawn_error].filter((part) => part.length > 0).join("\n");
      throw new Error(detail || `clang terminó con estado ${String(dump.status)} sin explicación`);
    }
    const text = readFileSync(file, "utf8").trim();
    if (text.length === 0) throw new Error("clang no devolvió ningún AST");
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error(`clang devolvió un AST ilegible (${String(error.message)})`);
    }
    throw error;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function is_node(value: unknown): value is AstNode {
  return typeof value === "object" && value !== null;
}

function children(node: AstNode): readonly AstNode[] {
  return node.inner ?? [];
}

// Clang 18 envuelve el tipo de un `typedef` anónimo en `ElaboratedType`
// (`typedef enum { … } Modo;`), mientras que clang 23 lo expone directamente.
// Solo atravesamos ese envoltorio transparente: un puntero o un array no debe
// convertirse en el tipo del typedef.
function typedef_tag(node: AstNode): AstNode | undefined {
  for (const child of children(node)) {
    if (child.kind === "EnumType" || child.kind === "RecordType") return child;
    if (child.kind === "ElaboratedType") {
      const nested = typedef_tag(child);
      if (nested !== undefined) return nested;
    }
  }
  return undefined;
}

export function collect_functions(ast: unknown): NativeFunction[] {
  const functions: NativeFunction[] = [];
  const seen = new Set<string>();
  visit_nodes(ast, (node) => {
    if (node.kind !== "FunctionDecl" || node.name === undefined || node.isImplicit === true) return;
    if (!in_main_file(node)) return;
    const qual = node.type?.qualType ?? "";
    if (!qual.includes("(")) return;
    if (node.name.startsWith("operator")) return;
    const params: NativeParam[] = [];
    for (const child of children(node)) {
      if (child.kind !== "ParmVarDecl") continue;
      params.push({ name: child.name ?? `arg${params.length}`, type: child.type?.qualType ?? "int" });
    }
    // Una cabecera C++ puede traer sobrecargas del mismo nombre; PenguScript no
    // tiene sobrecarga, así que se conserva la primera firma.
    if (seen.has(node.name)) return;
    seen.add(node.name);
    functions.push({
      name: node.name,
      params,
      result: extract_result(qual),
      variadic: qual.includes("..."),
    });
  });
  return functions;
}

export function collect_header(ast: unknown): NativeHeader {
  const skipped: string[] = [];
  const enums_by_id = new Map<string, AstNode>();
  const typedef_nodes: AstNode[] = [];

  visit_nodes(ast, (node) => {
    if (node.kind === "EnumDecl" && node.id !== undefined) enums_by_id.set(node.id, node);
    if (node.kind === "TypedefDecl") typedef_nodes.push(node);
  });

  const record_names = new Map<string, string>();
  const records: NativeRecord[] = [];
  const record_seen = new Set<string>();
  visit_nodes(ast, (node) => {
    if (node.kind !== "RecordDecl" && node.kind !== "CXXRecordDecl") return;
    if (!in_main_file(node)) return;
    if (node.completeDefinition !== true || node.name === undefined) return;
    if (record_seen.has(node.name)) return;
    record_seen.add(node.name);
    if (node.id !== undefined) record_names.set(node.id, node.name);
    if (node.name.length === 0) return;
    const fields: NativeField[] = [];
    for (const child of children(node)) {
      if (child.kind !== "FieldDecl" || child.name === undefined) continue;
      fields.push({
        name: child.name,
        type: child.type?.qualType ?? "int",
        bits: child.isBitfield === true ? constant_value(child) : undefined,
      });
    }
    records.push({ name: node.name, is_union: node.isUnion === true || node.tagUsed === "union", fields });
  });

  // Un enum anónimo toma el nombre del typedef que lo envuelve
  // (`typedef enum { … } Color;`); un record con typedef se convierte
  // en un alias cuando el nombre visible es distinto del tag.
  const enum_names = new Map<string, string>();
  const typedefs: NativeTypedef[] = [];
  for (const node of typedef_nodes) {
    if (!in_main_file(node)) continue;
    const name = node.name;
    if (name === undefined || name.startsWith("__") || node.isImplicit === true) continue;
    const qual = node.type?.qualType ?? "";
    const tag = typedef_tag(node);
    if (tag?.kind === "EnumType" && tag.decl?.id !== undefined) {
      enum_names.set(tag.decl.id, name);
      continue;
    }
    if (tag?.kind === "RecordType") {
      const record_name = tag.decl?.id === undefined ? undefined : record_names.get(tag.decl.id);
      if (record_name !== undefined && record_name !== name) {
        typedefs.push({ name, type: "struct " + record_name, function_pointer: false });
      }
      continue;
    }
    const callback = parse_function_pointer(qual);
    typedefs.push({ name, type: qual, function_pointer: qual.includes("(*"), callback });
  }

  const enums: NativeEnum[] = [];
  visit_nodes(ast, (node) => {
    if (node.kind !== "EnumDecl") return;
    if (!in_main_file(node)) return;
    const name = node.name !== undefined && node.name.length > 0
      ? node.name
      : (node.id === undefined ? undefined : enum_names.get(node.id));
    if (name === undefined) {
      skipped.push("un enum anónimo sin typedef");
      return;
    }
    const variants: NativeVariant[] = [];
    let next = 0;
    for (const child of children(node)) {
      if (child.kind !== "EnumConstantDecl" || child.name === undefined) continue;
      const explicit = constant_value(child);
      const value = explicit ?? next;
      next = value + 1;
      variants.push({ name: child.name, value });
    }
    enums.push({ name, variants });
  });

  return { functions: collect_functions(ast), records, enums, typedefs, skipped };
}

// Un nodo pertenece a la cabecera enlazada cuando ninguna de sus ubicaciones
// viene de un archivo incluido. Hay que mirar también las ubicaciones anidadas
// (spellingLoc/expansionLoc) que usan las macros. El dumper omite `file` cuando
// repite archivo, así que `file` no sirve como criterio; `includedFrom` sí.
function has_included_from(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(has_included_from);
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  if ("includedFrom" in record) return true;
  return Object.values(record).some(has_included_from);
}

export function in_main_file(node: AstNode): boolean {
  return node.loc !== undefined && !has_included_from(node.loc);
}

function visit_nodes(ast: unknown, visit: (node: AstNode) => void): void {
  if (!is_node(ast)) return;
  const walk = (node: AstNode): void => {
    visit(node);
    for (const child of children(node)) walk(child);
  };
  walk(ast);
}

// El valor de un enumerador o el ancho de un bitfield vienen en el
// primer descendiente con `value` (`ConstantExpr` o `IntegerLiteral`).
function constant_value(node: AstNode): number | undefined {
  for (const child of children(node)) {
    if (child.value !== undefined && /^-?\d+$/.test(child.value)) return Number(child.value);
    const nested = constant_value(child);
    if (nested !== undefined) return nested;
  }
  return node.value !== undefined && /^-?\d+$/.test(node.value) ? Number(node.value) : undefined;
}

// El tipo de retorno es lo que queda antes del primer paréntesis.
function extract_result(qual_type: string): string {
  const index = qual_type.indexOf("(");
  if (index < 0) return "void";
  return qual_type.slice(0, index).trim() || "void";
}

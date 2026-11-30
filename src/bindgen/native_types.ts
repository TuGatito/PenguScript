// Resolución de tipos de C a tipos de PenguScript con el registro del
// encabezado: records, enums, typedefs (alias) y callbacks.

import type { NativeEnum, NativeHeader, NativeRecord } from "./clang_ast.ts";
import type { CallbackSignature } from "./callbacks.ts";
import type { BaseTypes } from "./base.ts";
import { map_c_type } from "./type_map.ts";

export interface TypeRegistry {
  /** Tipos que vienen del módulo base, cualificados con su reino. */
  readonly qualified: ReadonlyMap<string, string>;
  readonly records: ReadonlyMap<string, NativeRecord>;
  readonly enums: ReadonlyMap<string, NativeEnum>;
  readonly aliases: ReadonlyMap<string, string>;
  readonly callbacks: ReadonlyMap<string, CallbackSignature>;
}

export interface ResolvedType {
  readonly pengu: string;
  readonly ok: boolean;
  readonly note: string | undefined;
}

const MAX_DEPTH = 12;

function clean(qual_type: string): string {
  return qual_type
    .replace(/\bconst\b/g, "")
    .replace(/\bvolatile\b/g, "")
    .replace(/\brestrict\b/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(struct|class|union|enum)\s+/, "")
    .replace(/[&]+$/, "")
    .trim();
}

export function build_registry(header: NativeHeader, base?: BaseTypes): TypeRegistry {
  const qualified = new Map<string, string>();
  for (const name of base?.names ?? []) {
    // Un typedef que renombra un tipo de la base (Camera → Camera3D) se
    // cualifica con el tipo destino: `raylib::Camera3D`.
    const alias = base?.aliases.get(name);
    const target = alias !== undefined && base?.names.has(alias) ? alias : name;
    qualified.set(name, `${base?.realm ?? ""}::${target}`);
  }
  const records = new Map<string, NativeRecord>();
  for (const record of header.records) records.set(record.name, record);
  const enums = new Map<string, NativeEnum>();
  for (const item of header.enums) enums.set(item.name, item);
  const callbacks = new Map<string, CallbackSignature>();
  const aliases = new Map<string, string>();
  for (const item of header.typedefs) {
    if (item.function_pointer) {
      if (item.callback !== undefined) callbacks.set(item.name, item.callback);
    } else {
      aliases.set(item.name, item.type);
    }
  }
  return { qualified, records, enums, aliases, callbacks };
}

export function resolve_native_type(
  qual_type: string,
  registry: TypeRegistry,
  depth = 0,
): ResolvedType {
  const is_const = /\bconst\b/.test(qual_type);
  const text = clean(qual_type);
  if (depth > MAX_DEPTH) return { pengu: "raw<void>", ok: true, note: "ciclo de typedefs" };

  // Arrays: `float[4]` → `array<float, 4>`.
  const array = /^(.*)\[(\d+)\]$/.exec(text);
  if (array !== null) {
    const inner = resolve_native_type(array[1] ?? "", registry, depth + 1);
    if (!inner.ok) return inner;
    return { pengu: `array<${inner.pengu}, ${array[2]}>`, ok: true, note: undefined };
  }

  // Punteros a función: se enlazan como `raw<void>`.
  if (/\(\s*\*/.test(text)) return { pengu: "raw<void>", ok: true, note: "puntero a función" };

  // Punteros: `const char*` cruza como `string` y `char*` escribible como
  // `raw<char>` (el buffer se crea con `std/ffi::CString`); el resto como
  // `raw<T>`.
  const pointer = /^(.*?)\s*\*+$/.exec(text);
  if (pointer !== null) {
    const inner = clean(pointer[1] ?? "");
    if (inner === "char") {
      return is_const
        ? { pengu: "string", ok: true, note: undefined }
        : { pengu: "raw<char>", ok: true, note: "buffer escribible: usa ffi::CString" };
    }
    if (inner === "void") return { pengu: "raw<void>", ok: true, note: undefined };
    const inner_name = registry.qualified.get(inner) ?? inner;
    if (registry.aliases.has(inner) || registry.records.has(inner) || registry.enums.has(inner) || registry.qualified.has(inner)) {
      return { pengu: `raw<${inner_name}>`, ok: true, note: undefined };
    }
    const primitive = map_c_type(inner);
    if (primitive.ok) return { pengu: `raw<${primitive.pengu}>`, ok: true, note: undefined };
    return { pengu: "raw<void>", ok: true, note: `puntero a «${inner}»` };
  }

  // Un typedef de función es un callback: se usa su tipo `callback`, que el
  // emisor declara con la firma C exacta.
  if (registry.callbacks.has(text)) return { pengu: text, ok: true, note: undefined };
  if (registry.qualified.has(text)) {
    const qualified = registry.qualified.get(text) as string;
    return { pengu: qualified, ok: true, note: undefined };
  }
  if (registry.aliases.has(text)) return { pengu: text, ok: true, note: undefined };
  if (registry.records.has(text) || registry.enums.has(text)) {
    return { pengu: text, ok: true, note: undefined };
  }

  const primitive = map_c_type(text);
  if (primitive.ok) return { pengu: primitive.pengu, ok: true, note: undefined };
  return { pengu: "int", ok: false, note: `tipo no traducible «${text}»` };
}

// Nombre final de un tipo (deshace alias) para ordenar records.
export function final_type_name(qual_type: string, registry: TypeRegistry, depth = 0): string | undefined {
  const text = clean(qual_type);
  if (depth > MAX_DEPTH) return undefined;
  const array = /^(.*)\[(\d+)\]$/.exec(text);
  if (array !== null) return final_type_name(array[1] ?? "", registry, depth + 1);
  if (/\(\s*\*/.test(text)) return undefined;
  const pointer = /^(.*?)\s*\*+$/.exec(text);
  if (pointer !== null) return final_type_name(pointer[1] ?? "", registry, depth + 1);
  if (registry.records.has(text) || registry.enums.has(text)) return text;
  const alias = registry.aliases.get(text);
  if (alias !== undefined) return final_type_name(alias, registry, depth + 1);
  return undefined;
}

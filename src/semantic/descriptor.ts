// Descriptores de campos de runes: `descriptor<Rune>`.
//
// Un descriptor es un tuple estático con un `FieldDescriptor<Rune, V>` por
// cada campo visible del rune. El checker anota el resultado en el módulo y
// ambos backends generan accesores tipados; no hay reflexión en tiempo de
// ejecución ni acceso por nombre.

import { CODES } from "../diagnostics/codes.ts";
import { named, substitute_generics, tuple_type, type_display } from "./types.ts";
import type { PenguType } from "./types.ts";
import type { RuneInfo, TypeEnv } from "./type_env.ts";

export interface DescriptorField {
  readonly name: string;
  readonly type: PenguType;
}

export interface DescriptorInfo {
  readonly target: PenguType;
  readonly fields: readonly DescriptorField[];
}

export interface DescriptorError {
  readonly code: string;
  readonly message: string;
  readonly notes: readonly string[];
}

export interface DescriptorResolution {
  readonly info?: DescriptorInfo;
  readonly error?: DescriptorError;
}

function base_name(name: string): string {
  return name.includes("::") ? name.slice(name.lastIndexOf("::") + 2) : name;
}

function find_rune(type: PenguType, envs: readonly TypeEnv[]): { rune: RuneInfo; env: TypeEnv } | undefined {
  if (type.kind !== "named") return undefined;
  const name = base_name(type.name);
  for (const env of envs) {
    const rune = env.runes.get(name);
    if (rune !== undefined) return { rune, env };
  }
  return undefined;
}

function collect_fields(
  env: TypeEnv,
  rune: RuneInfo,
  mapping: ReadonlyMap<string, PenguType>,
  callerRealm: string,
  seen: Set<string>,
  out: DescriptorField[],
): void {
  if (seen.has(rune.name)) return;
  seen.add(rune.name);
  if (rune.parent !== undefined) {
    const parent = env.runes.get(rune.parent);
    if (parent !== undefined) collect_fields(env, parent, mapping, callerRealm, seen, out);
  }
  for (const field of rune.fields.values()) {
    if (field.is_private && field.realm !== callerRealm) continue;
    out.push({ name: field.name, type: substitute_generics(field.type, mapping) });
  }
}

export function resolve_descriptor(
  type: PenguType,
  envs: readonly TypeEnv[],
  callerRealm: string,
): DescriptorResolution {
  if (type.kind !== "named") {
    return {
      error: {
        code: CODES.invalid_descriptor,
        message: `«descriptor» espera un rune, recibió «${type_display(type)}»`,
        notes: ["escribe «descriptor<NombreDelRune>»"],
      },
    };
  }
  const found = find_rune(type, envs);
  if (found === undefined) {
    return {
      error: {
        code: CODES.invalid_descriptor,
        message: `«${type_display(type)}» no es un rune declarado`,
        notes: ["solo los runes tienen campos que describir"],
      },
    };
  }
  const { rune, env } = found;
  if (rune.meld === true) {
    return {
      error: {
        code: CODES.invalid_descriptor,
        message: `«${rune.name}» es una unión meld y no tiene un diseño de campos estable`,
        notes: ["los descriptores solo se aplican a runes con campos declarados"],
      },
    };
  }
  if (rune.is_private && rune.realm !== callerRealm) {
    return {
      error: {
        code: CODES.private_symbol,
        message: `«${rune.name}» es privado del realm «${rune.realm}»`,
        notes: [`solo puede usarse desde el realm «${rune.realm}»`],
      },
    };
  }
  const expectedArgs = rune.sigils.length;
  if (type.args.length !== expectedArgs) {
    return {
      error: {
        code: CODES.wrong_arity,
        message: `«${rune.name}» espera ${expectedArgs} argumento(s) de tipo, recibió ${type.args.length}`,
        notes: expectedArgs > 0
          ? [`instancia el rune en el descriptor, por ejemplo «descriptor<${rune.name}<...>>»`]
          : [],
      },
    };
  }
  const mapping = new Map<string, PenguType>();
  rune.sigils.forEach((sigil, index) => {
    const arg = type.args[index];
    if (arg !== undefined) mapping.set(sigil, arg);
  });
  const fields: DescriptorField[] = [];
  collect_fields(env, rune, mapping, callerRealm, new Set(), fields);
  if (fields.length === 0) {
    return {
      error: {
        code: CODES.invalid_descriptor,
        message: `«${rune.name}» no tiene campos públicos que describir`,
        notes: ["añade al menos un campo visible al realm actual"],
      },
    };
  }
  return { info: { target: type, fields } };
}

export function descriptor_tuple_type(owner: PenguType, fields: readonly DescriptorField[]): PenguType {
  return tuple_type(
    fields.map((field) => named("FieldDescriptor", [owner, field.type])),
  );
}

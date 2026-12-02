// Seguridad de hilos para valores que cruzan a `thread`.
//
// La comprobación es estructural y conservadora: no es un sistema de tipos
// `Send`/`Sync` ni demuestra nada sobre el estado interno de una biblioteca
// nativa. Un valor es ThreadSafe si copiarlo a otro hilo no comparte estado
// mutable sin sincronización.

import type { PenguType } from "./types.ts";
import { substitute_generics } from "./types.ts";
import type { TypeEnv } from "./type_env.ts";

const SYNCHRONIZATION_TYPES = new Set([
  "atomic",
  "mutex",
  "shared_mutex",
  "condition_variable",
]);

// Contenedores de valor: copiar el contenedor copia sus elementos.
const PURE_CONTAINERS = new Set([
  "vector",
  "map",
  "set",
  "unordered_map",
  "unordered_set",
  "deque",
  "list",
  "pair",
  "bitset",
]);

// Tipos de la stdlib que envuelven un recurso del sistema. Aunque sus campos
// sean enteros y cadenas, copiar el valor no crea un recurso independiente.
const THREAD_UNSAFE_STD_RUNES = new Set(["File"]);

function alias_target(env: TypeEnv, type: PenguType): PenguType | undefined {
  if (type.kind !== "named") return undefined;
  const alias = env.aliases.get(type.name);
  if (alias === undefined) return undefined;
  const mapping = new Map<string, PenguType>();
  for (let index = 0; index < alias.sigils.length; index += 1) {
    const arg = type.args[index];
    if (arg !== undefined) mapping.set(alias.sigils[index] as string, arg);
  }
  return substitute_generics(alias.target, mapping);
}

export function is_synchronization_type(env: TypeEnv, type: PenguType): boolean {
  if (type.kind !== "named") return false;
  if (SYNCHRONIZATION_TYPES.has(type.name)) return true;
  const target = alias_target(env, type);
  return target === undefined ? false : is_synchronization_type(env, target);
}

function safe_fields(
  env: TypeEnv,
  rune: { readonly parent: string | undefined; readonly fields: ReadonlyMap<string, { readonly type: PenguType }> },
  args: readonly PenguType[],
  sigils: readonly string[],
  seen: Set<string>,
): string | undefined {
  const mapping = new Map<string, PenguType>();
  for (let index = 0; index < sigils.length; index += 1) {
    const arg = args[index];
    if (arg !== undefined) mapping.set(sigils[index] as string, arg);
  }
  for (const field of rune.fields.values()) {
    const field_type = substitute_generics(field.type, mapping);
    const reason = thread_unsafe_reason(env, field_type, seen);
    if (reason !== undefined) return reason;
  }
  return undefined;
}

/**
 * Devuelve el motivo por el que un tipo no puede cruzar a un hilo, o
 * `undefined` si es ThreadSafe según la regla estructural del compilador.
 */
export function thread_unsafe_reason(
  env: TypeEnv,
  type: PenguType,
  seen: Set<string> = new Set(),
): string | undefined {
  switch (type.kind) {
    case "primitive":
      if (type.name.endsWith("_view")) {
        return `«${type.name}» es una vista no propietaria`;
      }
      return undefined;
    case "optional":
      return thread_unsafe_reason(env, type.inner, seen);
    case "array":
      return thread_unsafe_reason(env, type.element, seen);
    case "tuple": {
      for (const item of type.items) {
        const reason = thread_unsafe_reason(env, item, seen);
        if (reason !== undefined) return reason;
      }
      return undefined;
    }
    case "range":
      return thread_unsafe_reason(env, type.element, seen);
    case "ref":
      return "contiene ref<T>; la referencia podría apuntar a un valor local";
    case "raw":
      return "contiene raw<T>; su acceso no está verificado";
    case "unique":
      return "contiene unique<T>; no se puede copiar a otro hilo";
    case "weak":
      return "contiene weak<T>; el valor compartido podría no ser seguro";
    case "function":
      return "contiene una function<...>; sus capturas no son verificables";
    case "any":
      return "contiene any; el tipo real no es verificable";
    case "void":
    case "none":
    case "nullptr":
      return undefined;
    case "shared": {
      if (is_synchronization_type(env, type.inner)) return undefined;
      return "shared<T> solo es seguro cuando T es atomic, mutex, shared_mutex o condition_variable";
    }
    case "named": {
      if (THREAD_UNSAFE_STD_RUNES.has(type.name)) {
        return `«${type.name}» envuelve un recurso del sistema y no se puede compartir por copia`;
      }
      if (is_synchronization_type(env, type)) return undefined;

      const rune = env.runes.get(type.name);
      if (rune !== undefined) {
        if (rune.meld) return `«${type.name}» es una unión y su campo activo no es verificable`;
        if (rune.has_destructor) return `«${type.name}» tiene destructor propio`;
        if (seen.has(type.name)) return undefined;
        seen.add(type.name);
        let current: typeof rune | undefined = rune;
        let reason: string | undefined;
        while (current !== undefined) {
          if (current.meld) {
            reason = `«${current.name}» es una unión y su campo activo no es verificable`;
            break;
          }
          if (current.has_destructor) {
            reason = `«${current.name}» tiene destructor propio`;
            break;
          }
          reason = safe_fields(env, current, type.args, current.sigils, seen);
          if (reason !== undefined) break;
          current = current.parent === undefined ? undefined : env.runes.get(current.parent);
        }
        seen.delete(type.name);
        return reason;
      }

      const alias = env.aliases.get(type.name);
      if (alias !== undefined) {
        const target = alias_target(env, type);
        if (target === undefined) return `«${type.name}» no se puede resolver`;
        if (seen.has(type.name)) return undefined;
        seen.add(type.name);
        const reason = thread_unsafe_reason(env, target, seen);
        seen.delete(type.name);
        return reason;
      }

      const omen = env.omens.get(type.name);
      if (omen !== undefined) {
        if (seen.has(type.name)) return undefined;
        seen.add(type.name);
        const mapping = new Map<string, PenguType>();
        for (let index = 0; index < omen.sigils.length; index += 1) {
          const arg = type.args[index];
          if (arg !== undefined) mapping.set(omen.sigils[index] as string, arg);
        }
        let reason: string | undefined;
        for (const variant of omen.variants.values()) {
          for (const payload of variant.payload) {
            const payload_type = substitute_generics(payload, mapping);
            reason = thread_unsafe_reason(env, payload_type, seen);
            if (reason !== undefined) break;
          }
          if (reason !== undefined) break;
        }
        seen.delete(type.name);
        return reason;
      }

      if (PURE_CONTAINERS.has(type.name)) {
        for (const arg of type.args) {
          const reason = thread_unsafe_reason(env, arg, seen);
          if (reason !== undefined) return reason;
        }
        return undefined;
      }
      return `«${type.name}» no tiene una regla de seguridad de hilos conocida`;
    }
  }
}

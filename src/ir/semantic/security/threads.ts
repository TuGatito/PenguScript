// Auto traits `Send`/`Sync` para valores que cruzan a `thread`.
//
// La comprobación es estructural y conservadora: `Send` significa que el
// valor puede moverse a otro hilo sin compartir estado mutable sin
// sincronizar; `Sync` significa que puede compartirse por referencia entre
// hilos. No demuestra nada sobre el interior de una biblioteca nativa.

import type { PenguType } from "../../../semantic/types.ts";
import { substitute_generics } from "../../../semantic/types.ts";
import { CODES } from "../../../diagnostics/codes.ts";
import { error as make_error } from "../../../diagnostics/diagnostic.ts";
import type { Span } from "../../../util/span.ts";
import type { CheckContext } from "../../../semantic/checker_context.ts";
import type { TypeEnv } from "../../../semantic/type_env.ts";

const SYNCHRONIZATION_TYPES = new Set([
  "atomic",
  "mutex",
  "shared_mutex",
  "condition_variable",
]);

const GENERIC_SYNC_TYPES = new Set(["Mutex", "RwLock"]);

const GUARD_TYPES = new Set(["MutexGuard", "RwLockReadGuard", "RwLockWriteGuard"]);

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
const THREAD_UNSAFE_STD_RUNES = new Set(["File", "MappedFile"]);

type Mode = "send" | "sync";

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

function capability_label(mode: Mode): string {
  return mode === "send" ? "Send" : "Sync";
}

function safe_fields(
  env: TypeEnv,
  rune: { readonly parent: string | undefined; readonly fields: ReadonlyMap<string, { readonly type: PenguType }> },
  args: readonly PenguType[],
  sigils: readonly string[],
  seen: Set<string>,
  mode: Mode,
): string | undefined {
  const mapping = new Map<string, PenguType>();
  for (let index = 0; index < sigils.length; index += 1) {
    const arg = args[index];
    if (arg !== undefined) mapping.set(sigils[index] as string, arg);
  }
  for (const field of rune.fields.values()) {
    const field_type = substitute_generics(field.type, mapping);
    const reason = capability_reason(env, field_type, mode, seen);
    if (reason !== undefined) return reason;
  }
  return undefined;
}

// Un contenedor compartido solo puede cruzar hilos si su interior es una
// primitiva de sincronización o `Mutex<T>`/`RwLock<T>` con `T: Send`.
function synchronization_shared_reason(
  env: TypeEnv,
  inner: PenguType,
  seen: Set<string>,
): string | undefined {
  if (inner.kind === "named" && GENERIC_SYNC_TYPES.has(inner.name)) {
    const value = inner.args[0];
    return value === undefined ? undefined : capability_reason(env, value, "send", seen);
  }
  if (is_synchronization_type(env, inner)) return undefined;
  return "atomic, mutex, shared_mutex, condition_variable, Mutex<T> o RwLock<T>";
}

function capability_reason(
  env: TypeEnv,
  type: PenguType,
  mode: Mode,
  seen: Set<string>,
): string | undefined {
  const label = capability_label(mode);
  if (type.kind === "named") {
    if (mode === "send" && env.manual_send.has(type.name)) return undefined;
    if (mode === "sync" && env.manual_sync.has(type.name)) return undefined;
  }
  switch (type.kind) {
    case "primitive":
      if (type.name.endsWith("_view")) {
        return `«${type.name}» es una vista no propietaria y no es ${label}`;
      }
      return undefined;
    case "optional":
      return capability_reason(env, type.inner, mode, seen);
    case "array":
      return capability_reason(env, type.element, mode, seen);
    case "tuple": {
      for (const item of type.items) {
        const reason = capability_reason(env, item, mode, seen);
        if (reason !== undefined) return reason;
      }
      return undefined;
    }
    case "range":
      return capability_reason(env, type.element, mode, seen);
    case "ref":
      return "contiene ref<T>; la referencia podría apuntar a un valor local";
    case "raw":
      return "contiene raw<T>; su acceso no está verificado";
    case "unique":
      if (mode === "sync") return "unique<T> es de un solo dueño y no es Sync";
      return capability_reason(env, type.inner, "send", seen);
    case "weak": {
      const reason = synchronization_shared_reason(env, type.inner, seen);
      if (reason === undefined) return undefined;
      return `weak<T> solo es ${label} cuando T es ${reason}`;
    }
    case "function":
      return "contiene una function<...>; sus capturas no son verificables";
    case "any":
      return "contiene any; el tipo real no es verificable";
    case "void":
    case "none":
    case "nullptr":
      return undefined;
    case "shared": {
      const reason = synchronization_shared_reason(env, type.inner, seen);
      if (reason === undefined) return undefined;
      return `shared<T> solo es ${label} cuando T es ${reason}`;
    }
    case "named": {
      if (THREAD_UNSAFE_STD_RUNES.has(type.name)) {
        return `«${type.name}» envuelve un recurso del sistema y no es ${label}`;
      }
      if (GUARD_TYPES.has(type.name)) {
        return `«${type.name}» es una guarda de sincronización y no es ${label}`;
      }
      if (GENERIC_SYNC_TYPES.has(type.name)) {
        const inner = type.args[0];
        if (inner === undefined) return undefined;
        return capability_reason(env, inner, "send", seen);
      }
      if (type.name === "Channel") {
        const inner = type.args[0];
        return inner === undefined ? undefined : capability_reason(env, inner, "send", seen);
      }
      if (type.name === "ThreadPool") {
        return `«ThreadPool» administra hilos y no es ${label}`;
      }
      if (is_synchronization_type(env, type)) {
        if (type.name === "atomic" && type.args[0] !== undefined) {
          return capability_reason(env, type.args[0], "send", seen);
        }
        return undefined;
      }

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
          reason = safe_fields(env, current, type.args, current.sigils, seen, mode);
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
        const reason = capability_reason(env, target, mode, seen);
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
            reason = capability_reason(env, payload_type, mode, seen);
            if (reason !== undefined) break;
          }
          if (reason !== undefined) break;
        }
        seen.delete(type.name);
        return reason;
      }

      if (PURE_CONTAINERS.has(type.name)) {
        for (const arg of type.args) {
          const reason = capability_reason(env, arg, mode, seen);
          if (reason !== undefined) return reason;
        }
        return undefined;
      }
      return `«${type.name}» no tiene una regla de ${label} conocida`;
    }
  }
}

/** Motivo por el que un tipo no es `Send`, o `undefined` si lo es. */
export function send_reason(
  env: TypeEnv,
  type: PenguType,
  seen: Set<string> = new Set(),
): string | undefined {
  return capability_reason(env, type, "send", seen);
}

/** Motivo por el que un tipo no es `Sync`, o `undefined` si lo es. */
export function sync_reason(
  env: TypeEnv,
  type: PenguType,
  seen: Set<string> = new Set(),
): string | undefined {
  return capability_reason(env, type, "sync", seen);
}

// Emite E0609 desde el verificador con el mensaje y las notas ya descritos
// por el recorrido tipado.
export function report_thread_unsafe(
  ctx: CheckContext,
  message: string,
  span: Span,
  notes: readonly string[] = [],
): void {
  ctx.sink.add(make_error(CODES.thread_unsafe, message, span, ...notes));
}

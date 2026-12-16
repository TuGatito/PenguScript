// Protocolo de iteración personalizada: `for x in valor` usa `valor.iter()`
// y después `iterador.next()` hasta recibir `none`.

import type { PenguType } from "./types.ts";
import { is_any, type_display } from "./types.ts";
import type { MethodInfo, TypeEnv } from "./type_env.ts";

export interface IteratorProtocol {
  readonly iterMethod: MethodInfo;
  readonly iteratorType: PenguType;
  readonly nextMethod: MethodInfo;
  readonly element: PenguType;
}

export interface IteratorProtocolError {
  readonly message: string;
  readonly notes: readonly string[];
}

export interface IteratorProtocolResolution {
  readonly protocol?: IteratorProtocol;
  readonly error?: IteratorProtocolError;
}

function unwrap_iterable_type(type: PenguType): PenguType {
  if (type.kind === "ref") return unwrap_iterable_type(type.inner);
  return type;
}

function base_name(type: PenguType): string | undefined {
  if (type.kind !== "named") return undefined;
  const name = type.name;
  return name.includes("::") ? name.slice(name.lastIndexOf("::") + 2) : name;
}

function find_method(
  envs: readonly TypeEnv[],
  type: PenguType,
  name: string,
): { readonly method: MethodInfo; readonly env: TypeEnv } | undefined {
  const base = base_name(type);
  if (base === undefined) return undefined;
  for (const env of envs) {
    const rune = env.runes.get(base);
    if (rune === undefined) continue;
    const method = rune.methods.get(name);
    if (method !== undefined) return { method, env };
  }
  return undefined;
}

export function resolve_iterator_protocol(
  type: PenguType,
  envs: readonly TypeEnv[],
): IteratorProtocolResolution {
  if (is_any(type)) return {};
  const iterable = unwrap_iterable_type(type);
  if (iterable.kind !== "named" || iterable.generic === true) return {};

  const foundIter = find_method(envs, iterable, "iter");
  if (foundIter === undefined) {
    return {
      error: {
        message: `«${type_display(iterable)}» no se puede recorrer con «for»: no tiene el método «iter»`,
        notes: [
          "declara «iter = -> Iterador» con «enchanting» o «inscribe» sobre el tipo",
          "el iterador debe tener «next = -> T?» y devolver «none» al terminar",
        ],
      },
    };
  }
  const iterMethod = foundIter.method;
  if (iterMethod.mutable) {
    return {
      error: {
        message: `el método «iter» de «${type_display(iterable)}» no puede ser «mut»`,
        notes: ["el iterador se crea al entrar en el bucle: declara «iter = -> Iterador» sin «mut»"],
      },
    };
  }
  if (iterMethod.variadic || iterMethod.params.length > 0) {
    return {
      error: {
        message: `el método «iter» de «${type_display(iterable)}» debe recibir cero argumentos`,
        notes: ["declara «iter = -> Iterador» sin parámetros"],
      },
    };
  }
  const iteratorType = iterMethod.result;
  if (iteratorType.kind !== "named" || iteratorType.generic === true) {
    return {
      error: {
        message: `el método «iter» de «${type_display(iterable)}» debe devolver un rune iterador`,
        notes: ["el iterador debe ser un rune con el método «next = -> T?»"],
      },
    };
  }
  const foundNext = find_method(envs, iteratorType, "next");
  if (foundNext === undefined) {
    return {
      error: {
        message: `el iterador «${type_display(iteratorType)}» no tiene el método «next»`,
        notes: ["añade «next = -> T?» al rune iterador; devuelve «none» cuando no queden elementos"],
      },
    };
  }
  const nextMethod = foundNext.method;
  if (nextMethod.variadic || nextMethod.params.length > 0) {
    return {
      error: {
        message: `el método «next» de «${type_display(iteratorType)}» debe recibir cero argumentos`,
        notes: ["declara «next = -> T?» sin parámetros"],
      },
    };
  }
  if (nextMethod.result.kind !== "optional" && !is_any(nextMethod.result)) {
    return {
      error: {
        message: `el método «next» de «${type_display(iteratorType)}» debe devolver un opcional «T?»`,
        notes: ["devuelve el siguiente elemento como «T?» y «none» al terminar"],
      },
    };
  }
  const element = nextMethod.result.kind === "optional" ? nextMethod.result.inner : nextMethod.result;
  return {
    protocol: {
      iterMethod,
      iteratorType,
      nextMethod,
      element,
    },
  };
}

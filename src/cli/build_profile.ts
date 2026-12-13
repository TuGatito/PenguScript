// Perfil de compilación común a `build` y `run`.
//
// Los perfiles son excluyentes: no tiene sentido pedir -O0 con -O2, ni -Os
// con -O2. `--lto` exige un perfil optimizado para que el enlazador tenga
// algo que fusionar.

import { flag_bool, type ParsedArgs } from "./args.ts";

export interface BuildProfileCli {
  readonly release: boolean;
  readonly size: boolean;
  readonly debug: boolean;
  readonly lto: boolean;
  readonly pch: boolean;
}

export type BuildProfileChoice =
  | { readonly ok: true; readonly value: BuildProfileCli }
  | { readonly ok: false; readonly message: string };

export function read_build_profile(args: ParsedArgs): BuildProfileChoice {
  const release = flag_bool(args, "release");
  const size = flag_bool(args, "size");
  const debug = flag_bool(args, "debug");
  const lto = flag_bool(args, "lto");
  const pch = args.flags["no-pch"] !== true;

  if (release && size) {
    return { ok: false, message: "--release y --size son excluyentes" };
  }
  if (debug && (release || size)) {
    return { ok: false, message: "--debug no se combina con --release ni --size" };
  }
  if (lto && !release && !size) {
    return { ok: false, message: "--lto requiere --release o --size" };
  }
  return { ok: true, value: { release, size, debug, lto, pch } };
}

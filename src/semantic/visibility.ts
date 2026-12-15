// Visibilidad de símbolos (`private`): ámbito de realm.
//
// Sin modificador, todo es público. `private` oculta el símbolo a los
// módulos de otros realms (incluidos los imports selectivos y las rutas
// `alias::simbolo`); los archivos del mismo realm lo comparten.

import { CODES } from "../diagnostics/codes.ts";
import { error as make_error } from "../diagnostics/diagnostic.ts";
import type { Span } from "../util/span.ts";
import type { CheckContext } from "./checker_context.ts";
import type { ModuleInfo } from "./module_info.ts";
import type { RuneInfo } from "./type_env.ts";

export function check_private(
  ctx: CheckContext,
  is_private: boolean,
  origin_realm: string,
  name: string,
  span: Span,
): boolean {
  if (!is_private || origin_realm === ctx.module.realm) return true;
  ctx.sink.add(
    make_error(
      CODES.private_symbol,
      `«${name}» es privado del realm «${origin_realm}»`,
      span,
      `solo puede usarse desde el realm «${origin_realm}»`,
    ),
  );
  return false;
}

export function check_module_symbol_private(
  ctx: CheckContext,
  module: ModuleInfo,
  name: string,
  span: Span,
): boolean {
  const constant = module.consts.get(name);
  if (constant !== undefined) {
    return check_private(ctx, constant.decl.is_private === true, module.realm, name, span);
  }
  const fn = module.functions.get(name);
  if (fn !== undefined) {
    return check_private(ctx, fn.decl?.is_private === true, module.realm, name, span);
  }
  const rune = module.env.runes.get(name);
  if (rune !== undefined) return check_private(ctx, rune.is_private, rune.realm, name, span);
  const omen = module.env.omens.get(name);
  if (omen !== undefined) return check_private(ctx, omen.is_private, omen.realm, name, span);
  const alias = module.env.aliases.get(name);
  if (alias !== undefined) return check_private(ctx, alias.is_private, alias.realm, name, span);
  return true;
}

export function check_rune_private(
  ctx: CheckContext,
  rune: RuneInfo,
  name: string,
  span: Span,
): boolean {
  return check_private(ctx, rune.is_private, rune.realm, name, span);
}

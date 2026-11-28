// Lectura compartida de `--template` para `init` y `new`.

import { CODES } from "../diagnostics/codes.ts";
import { TEMPLATE_KINDS, is_template_kind } from "../templates/types.ts";
import type { TemplateKind } from "../templates/types.ts";
import { flag_string, type ParsedArgs } from "./args.ts";

export type TemplateChoice =
  | { readonly ok: true; readonly kind: TemplateKind }
  | { readonly ok: false; readonly output: string };

export function choose_template(args: ParsedArgs): TemplateChoice {
  const raw = flag_string(args, "template") ?? "bin";
  if (is_template_kind(raw)) return { ok: true, kind: raw };
  return {
    ok: false,
    output:
      "error[" + CODES.template_unknown + "]: plantilla desconocida «" + raw + "»; las disponibles son " +
      TEMPLATE_KINDS.join(", "),
  };
}

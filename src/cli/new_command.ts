// `pengu new <nombre>`: atajo de `init` que exige un directorio nuevo o vacío.

import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, resolve } from "node:path";
import { format_scaffold, scaffold_project } from "../templates/scaffold.ts";
import { VERSION } from "../version.ts";
import { flag_string, type ParsedArgs } from "./args.ts";
import { choose_template } from "./template_args.ts";

export interface CommandResult {
  readonly exit_code: number;
  readonly output: string;
}

export function run_new(args: ParsedArgs): CommandResult {
  const raw = args.positionals[0];
  if (raw === undefined) {
    return { exit_code: 2, output: "uso: pengu new <nombre> [--template <tipo>] [--name <paquete>]" };
  }
  const target = resolve(raw);
  const name = flag_string(args, "name") ?? basename(target);
  const choice = choose_template(args);
  if (!choice.ok) return { exit_code: 2, output: choice.output };

  if (existsSync(target)) {
    if (!statSync(target).isDirectory()) {
      return { exit_code: 1, output: "error: «" + target + "» ya existe y no es un directorio" };
    }
    if (readdirSync(target).length > 0) {
      return { exit_code: 1, output: "error: «" + target + "» no está vacío" };
    }
  }

  const result = scaffold_project({ target, name, version: VERSION, kind: choice.kind });
  if (!result.ok) return { exit_code: 1, output: "error: " + result.message };

  return { exit_code: 0, output: format_scaffold(choice.kind, target, result.files) };
}

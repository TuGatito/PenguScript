// `pengu init`: crea un proyecto o librería con una plantilla oficial.

import { existsSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { VERSION } from "../version.ts";
import { format_scaffold, scaffold_project } from "../templates/scaffold.ts";
import { flag_string, type ParsedArgs } from "./args.ts";
import { choose_template } from "./template_args.ts";

export interface CommandResult {
  readonly exit_code: number;
  readonly output: string;
}

export function run_init(args: ParsedArgs): CommandResult {
  const target = resolve(args.positionals[0] ?? ".");
  const name = flag_string(args, "name") ?? args.positionals[1] ?? basename(target);
  const choice = choose_template(args);
  if (!choice.ok) return { exit_code: 2, output: choice.output };

  if (existsSync(join(target, "pengu.toml"))) {
    return { exit_code: 1, output: "error: ya existe «" + join(target, "pengu.toml") + "»" };
  }

  const result = scaffold_project({ target, name, version: VERSION, kind: choice.kind });
  if (!result.ok) return { exit_code: 1, output: "error: " + result.message };

  return { exit_code: 0, output: format_scaffold(choice.kind, target, result.files) };
}

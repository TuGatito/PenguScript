// Comando §pengu yank§: marca una versión como no instalable en el registro.

import { yank_project } from "../packages/publish.ts";
import { flag_string, type ParsedArgs } from "./args.ts";

export interface CommandResult {
  readonly exit_code: number;
  readonly output: string;
}

const USAGE = "uso: pengu yank <nombre>@<versión> --registry <ruta>";

function split_target(raw: string): { readonly name: string; readonly version: string } | undefined {
  const at = raw.indexOf("@");
  if (at <= 0 || at === raw.length - 1) return undefined;
  return { name: raw.slice(0, at), version: raw.slice(at + 1) };
}

export function run_yank(args: ParsedArgs, cwd = process.cwd()): CommandResult {
  const registry = flag_string(args, "registry");
  if (registry === undefined) return { exit_code: 2, output: USAGE };

  const first = args.positionals[0];
  if (first === undefined) return { exit_code: 2, output: USAGE };
  let target = split_target(first);
  if (target === undefined) {
    const version = args.positionals[1];
    if (version === undefined) return { exit_code: 2, output: USAGE };
    target = { name: first, version };
  }
  if (target.name === "" || target.version === "") return { exit_code: 2, output: USAGE };

  const result = yank_project(cwd, registry, target.name, target.version);
  return { exit_code: result.ok ? 0 : 1, output: result.output };
}

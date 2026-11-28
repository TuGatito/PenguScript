// Comando §pengu install§: materializa el lock y verifica la caché.

import { install_project } from "../packages/install.ts";
import type { ParsedArgs } from "./args.ts";

export interface CommandResult {
  readonly exit_code: number;
  readonly output: string;
}

export function run_install(args: ParsedArgs, cwd = process.cwd()): CommandResult {
  const outcome = install_project(cwd, {
    frozen: args.flags.frozen === true,
    force: args.flags.force === true,
  });
  return { exit_code: outcome.ok ? 0 : 1, output: outcome.output };
}

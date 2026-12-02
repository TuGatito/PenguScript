// §pengu audit§: verifica el lock y la caché sin red ni escrituras.

import type { ParsedArgs } from "./args.ts";
import { audit_project } from "../packages/install.ts";

export interface CommandResult {
  readonly exit_code: number;
  readonly output: string;
}

export function run_audit(_args: ParsedArgs, cwd = process.cwd()): CommandResult {
  const outcome = audit_project(cwd);
  return { exit_code: outcome.ok ? 0 : 1, output: outcome.output };
}

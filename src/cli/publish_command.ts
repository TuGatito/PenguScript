// Comando §pengu publish§: publica el proyecto en un registro local estático.

import { publish_project } from "../packages/publish.ts";
import { flag_string, type ParsedArgs } from "./args.ts";

export interface CommandResult {
  readonly exit_code: number;
  readonly output: string;
}

export function run_publish(args: ParsedArgs, cwd = process.cwd()): CommandResult {
  const registry = flag_string(args, "registry");
  if (registry === undefined) {
    return {
      exit_code: 2,
      output: "uso: pengu publish --registry <ruta>",
    };
  }
  const result = publish_project(cwd, registry);
  return { exit_code: result.ok ? 0 : 1, output: result.output };
}

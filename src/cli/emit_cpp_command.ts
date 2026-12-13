// `pengu emit-cpp`: analiza un programa y escribe el C++ generado.
//
// No construye el plan nativo ni compila: Android/web compilan el resultado
// con su propio CMake/NDK o Emscripten.

import { resolve } from "node:path";
import { emit_cpp_file } from "../driver/compile.ts";
import { parse_platform, DEFAULT_PLATFORM } from "../driver/platform.ts";
import { flag_string, type ParsedArgs } from "./args.ts";
import { explain_failure } from "./build_command.ts";
import { render_entry_failure, resolve_entry } from "./entry.ts";
import type { CommandResult } from "./build_command.ts";

const DEFAULT_OUT = "build/generated";

export function run_emit_cpp(args: ParsedArgs): CommandResult {
  const resolution = resolve_entry(args.positionals);
  if (!resolution.ok) {
    return { exit_code: 1, output: render_entry_failure(resolution.failure, process.stderr.isTTY === true) };
  }
  const file = resolution.file;
  const out_flag = flag_string(args, "out");
  if (args.flags.out === true) {
    return { exit_code: 2, output: "error: --out necesita un directorio" };
  }
  const out = resolve(out_flag ?? DEFAULT_OUT);
  const platform = parse_platform(flag_string(args, "platform") ?? DEFAULT_PLATFORM);
  if (!platform.ok) {
    return { exit_code: 1, output: `error: ${platform.message}` };
  }
  const result = emit_cpp_file(file, { out, platform: platform.value });
  if (!result.ok) {
    return { exit_code: 1, output: explain_failure(result, file) };
  }
  return {
    exit_code: 0,
    output: `✓ C++ generado en ${result.cpp_path ?? out}\n  runtime: ${result.cache_dir === undefined ? out : resolve(result.cache_dir, "pengu_rt.hpp")}${result.arca_assets === undefined ? "" : `\n  arca: ${result.arca_assets.cpp_path}\n  codec: ${result.arca_assets.codec_path}`}`,
  };
}

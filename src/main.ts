#!/usr/bin/env bun
import { parse_args } from "./cli/args.ts";
import { command_help, is_command, main_help } from "./cli/help.ts";
import { run_check } from "./cli/check_command.ts";
import { run_build } from "./cli/build_command.ts";
import { run_emit_cpp } from "./cli/emit_cpp_command.ts";
import { run_run } from "./cli/run_command.ts";
import { run_test } from "./cli/test_command.ts";
import { run_doc } from "./cli/doc_command.ts";
import { run_init } from "./cli/init_command.ts";
import { run_new } from "./cli/new_command.ts";
import { run_install } from "./cli/install_command.ts";
import { run_audit } from "./cli/audit_command.ts";
import { run_add } from "./cli/add_command.ts";
import { run_remove } from "./cli/remove_command.ts";
import { run_update } from "./cli/update_command.ts";
import { run_publish } from "./cli/publish_command.ts";
import { run_yank } from "./cli/yank_command.ts";
import { run_clean } from "./cli/clean_command.ts";
import { run_arca } from "./cli/arca_command.ts";
import { run_fmt } from "./cli/fmt_command.ts";
import { run_lsp } from "./cli/lsp_command.ts";
import { run_bindgen } from "./cli/bindgen_command.ts";
import { run_ts_bindgen } from "./cli/tsbindgen_command.ts";
import { run_size } from "./cli/size_command.ts";
import { run_doctor } from "./cli/doctor_command.ts";
import { TOOL_NAME, version_line } from "./version.ts";

// Si el consumidor cierra la tubería antes de tiempo (`pengu doctor | head`),
// salir en silencio en vez de volcar un EPIPE.
function ignore_broken_pipe(stream: NodeJS.WriteStream): void {
  stream.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "EPIPE") process.exit(0);
    throw error;
  });
}

ignore_broken_pipe(process.stdout);
ignore_broken_pipe(process.stderr);

function print(text: string): void {
  process.stdout.write(`${text}\n`);
}

function print_error(text: string): void {
  process.stderr.write(`${text}\n`);
}

function main(argv: readonly string[]): number {
  const args = parse_args(argv);

  if (args.flags.version === true || args.command === "--version" || args.command === "version") {
    print(version_line());
    return 0;
  }
  if (args.flags.help === true || args.command === "help") {
    print(args.positionals[0] && is_command(args.positionals[0])
      ? command_help(args.positionals[0])
      : main_help());
    return 0;
  }
  if (args.command === "" || args.command === "--help") {
    print(main_help());
    return 0;
  }
  if (!is_command(args.command)) {
    print_error(`error: comando desconocido '${args.command}'`);
    print_error(`pista: ejecuta '${TOOL_NAME} --help' para ver los comandos disponibles`);
    return 2;
  }

  switch (args.command) {
    case "check": {
      const result = run_check(args.positionals, args.flags);
      // `--json` siempre va a stdout: es la salida para máquinas.
      if (result.exit_code === 0 || args.flags.json === true) print(result.output);
      else print_error(result.output);
      return result.exit_code;
    }
    case "build": {
      const result = run_build(args);
      if (result.exit_code === 0) print(result.output);
      else print_error(result.output);
      return result.exit_code;
    }
    case "emit-cpp": {
      const result = run_emit_cpp(args);
      if (result.exit_code === 0) print(result.output);
      else print_error(result.output);
      return result.exit_code;
    }
    case "run": {
      const result = run_run(args);
      if (result.output.length > 0) print_error(result.output);
      return result.exit_code;
    }
    case "test": {
      const result = run_test(args, process.cwd());
      if (result.exit_code === 0) print(result.output);
      else print_error(result.output);
      return result.exit_code;
    }
    case "doc": {
      const result = run_doc(args, process.cwd());
      if (result.exit_code === 0) print(result.output);
      else print_error(result.output);
      return result.exit_code;
    }
    case "fmt": {
      const result = run_fmt(args);
      if (result.exit_code === 0) print(result.output);
      else print_error(result.output);
      return result.exit_code;
    }
    case "lsp": {
      return run_lsp(args).exit_code;
    }
    case "size": {
      const result = run_size(args.positionals, args.flags);
      if (result.exit_code === 0 || args.flags.json === true) print(result.output);
      else print_error(result.output);
      return result.exit_code;
    }
    case "bindgen": {
      const result = run_bindgen(args);
      if (result.exit_code === 0) print(result.output);
      else print_error(result.output);
      return result.exit_code;
    }
    case "ts-bindgen": {
      const result = run_ts_bindgen(args);
      if (result.exit_code === 0) print(result.output);
      else print_error(result.output);
      return result.exit_code;
    }
    case "init": {
      const result = run_init(args);
      if (result.exit_code === 0) print(result.output);
      else print_error(result.output);
      return result.exit_code;
    }
    case "new": {
      const result = run_new(args);
      if (result.exit_code === 0) print(result.output);
      else print_error(result.output);
      return result.exit_code;
    }
    case "install": {
      const result = run_install(args);
      if (result.exit_code === 0) print(result.output);
      else print_error(result.output);
      return result.exit_code;
    }
    case "audit": {
      const result = run_audit(args);
      if (result.exit_code === 0) print(result.output);
      else print_error(result.output);
      return result.exit_code;
    }
    case "add": {
      const result = run_add(args);
      if (result.exit_code === 0) print(result.output);
      else print_error(result.output);
      return result.exit_code;
    }
    case "remove": {
      const result = run_remove(args);
      if (result.exit_code === 0) print(result.output);
      else print_error(result.output);
      return result.exit_code;
    }
    case "update": {
      const result = run_update(args);
      if (result.exit_code === 0) print(result.output);
      else print_error(result.output);
      return result.exit_code;
    }
    case "publish": {
      const result = run_publish(args);
      if (result.exit_code === 0) print(result.output);
      else print_error(result.output);
      return result.exit_code;
    }
    case "yank": {
      const result = run_yank(args);
      if (result.exit_code === 0) print(result.output);
      else print_error(result.output);
      return result.exit_code;
    }
    case "clean": {
      const result = run_clean(args);
      if (result.exit_code === 0) print(result.output);
      else print_error(result.output);
      return result.exit_code;
    }
    case "arca": {
      const result = run_arca(args, process.cwd());
      if (result.exit_code === 0) print(result.output);
      else print_error(result.output);
      return result.exit_code;
    }
    case "doctor": {
      const result = run_doctor(args, process.cwd());
      if (result.exit_code === 0) print(result.output);
      else print_error(result.output);
      return result.exit_code;
    }
  }
}

process.exitCode = main(process.argv.slice(2));

// Comando `pengu test`: descubre y ejecuta los archivos `*.test.pengu` de un
// proyecto.
//
// Cada archivo de prueba es un programa PenguScript completo con `main`: pasa
// si compila y termina con código 0, y falla si el checker, el compilador o la
// ejecución devuelven otra cosa. Los archivos se ejecutan en orden
// lexicográfico, uno detrás de otro y con el backend C++.
//
// La convención es explícita: solo cuenta el sufijo `.test.pengu`. Los
// directorios `.git`, `.pengu-cache`, `node_modules` y `dist` no se recorren.

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { compile_file } from "../driver/compile.ts";
import { runtime_env } from "../driver/native.ts";
import { explain_failure } from "./build_command.ts";
import type { ParsedArgs } from "./args.ts";

export interface TestCommandResult {
  readonly exit_code: number;
  readonly output: string;
}

const TEST_SUFFIX = ".test.pengu";
const IGNORED_DIRECTORIES = new Set([".git", ".pengu-cache", "node_modules", "dist"]);

function compare_paths(left: string, right: string): number {
  // Comparación por unidades UTF-16: no depende del locale del sistema.
  return left < right ? -1 : left > right ? 1 : 0;
}

function collect_tests(directory: string, found: string[]): void {
  const entries = readdirSync(directory, { withFileTypes: true });
  for (const entry of entries) {
    // No se siguen enlaces simbólicos: evita ciclos y mantiene el recorrido
    // determinista.
    if (entry.isSymbolicLink()) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (IGNORED_DIRECTORIES.has(entry.name)) continue;
      collect_tests(path, found);
      continue;
    }
    if (entry.isFile() && entry.name.endsWith(TEST_SUFFIX)) found.push(path);
  }
}

function display_path(cwd: string, file: string): string {
  const path = relative(cwd, file);
  return path.split(sep).join("/");
}

function append_indented(lines: string[], text: string): void {
  for (const line of text.replace(/\n+$/, "").split("\n")) lines.push(`  ${line}`);
}

export function run_test(args: ParsedArgs, cwd: string): TestCommandResult {
  if (args.positionals.length > 1) {
    return { exit_code: 1, output: "error: `test` acepta como máximo un directorio" };
  }
  const target = args.positionals[0] ?? ".";
  const root = resolve(cwd, target);
  if (!existsSync(root)) {
    return { exit_code: 1, output: `error: no existe el directorio «${target}»` };
  }
  if (!statSync(root).isDirectory()) {
    return { exit_code: 1, output: `error: «${target}» no es un directorio` };
  }

  const files: string[] = [];
  collect_tests(root, files);
  files.sort((left, right) => compare_paths(display_path(cwd, left), display_path(cwd, right)));

  if (files.length === 0) return { exit_code: 0, output: "0 tests" };

  const lines: string[] = [];
  let passed = 0;
  let failed = 0;

  for (const file of files) {
    const shown = display_path(cwd, file);
    const result = compile_file(file);
    if (!result.ok) {
      failed += 1;
      lines.push(`✗ ${shown}`);
      const diagnostics = explain_failure(result, file);
      if (diagnostics.length > 0) append_indented(lines, diagnostics);
      continue;
    }

    if (result.binary_path === undefined) {
      failed += 1;
      lines.push(`✗ ${shown}`);
      lines.push("  no se generó el binario del test");
      continue;
    }

    const execution = spawnSync(result.binary_path, [], {
      encoding: "utf8",
      env: result.native_plan === undefined ? process.env : runtime_env(result.native_plan, process.env),
    });
    if (execution.error !== undefined) {
      failed += 1;
      lines.push(`✗ ${shown}`);
      lines.push(`  no se pudo ejecutar el test: ${execution.error.message}`);
      continue;
    }

    const stdout = (execution.stdout ?? "").replace(/\n+$/, "");
    const stderr = (execution.stderr ?? "").replace(/\n+$/, "");
    if (execution.status === 0) {
      passed += 1;
      lines.push(`✓ ${shown}`);
      continue;
    }

    failed += 1;
    lines.push(`✗ ${shown}`);
    const reason =
      execution.status === null
        ? `terminó por la señal ${execution.signal ?? "desconocida"}`
        : `código de salida ${execution.status}`;
    lines.push(`  ${reason}`);
    if (stdout.length > 0) {
      lines.push("  stdout:");
      append_indented(lines, stdout);
    }
    if (stderr.length > 0) {
      lines.push("  stderr:");
      append_indented(lines, stderr);
    }
  }

  lines.push(`${passed} pass / ${failed} fail`);
  return { exit_code: failed === 0 ? 0 : 1, output: lines.join("\n") };
}

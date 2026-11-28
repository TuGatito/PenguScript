// E2E de las plantillas: generar, compilar, ejecutar y comprobar los targets.

import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { parse_args } from "../../src/cli/args.ts";
import { run_check } from "../../src/cli/check_command.ts";
import { run_new } from "../../src/cli/new_command.ts";
import { compile_file } from "../../src/driver/compile.ts";
import type { Target } from "../../src/driver/target.ts";

function generate(kind: string): string {
  const target = join(mkdtempSync(join(tmpdir(), "pengu_tpl_run_")), kind);
  const result = run_new(parse_args(["new", target, "--template", kind]));
  expect(result.exit_code).toBe(0);
  return target;
}

function check(file: string, target: Target): { readonly status: number; readonly output: string } {
  const result = run_check([file], { target });
  return { status: result.exit_code, output: result.output };
}

function run_cpp(file: string): { readonly status: number | null; readonly stdout: string; readonly stderr: string } {
  const result = compile_file(file);
  if (!result.ok || result.binary_path === undefined) {
    throw new Error(result.diagnostics.map((item) => item.code + ": " + item.message).join("\n"));
  }
  const run = spawnSync(result.binary_path, [], { encoding: "utf8" });
  return { status: run.status, stdout: run.stdout ?? "", stderr: run.stderr ?? "" };
}

function run_js(file: string): { readonly status: number | null; readonly stdout: string; readonly stderr: string } {
  const result = compile_file(file, { target: "js" });
  if (!result.ok || result.js_entry_path === undefined) {
    throw new Error(result.diagnostics.map((item) => item.code + ": " + item.message).join("\n"));
  }
  const run = spawnSync(process.execPath, [result.js_entry_path], { encoding: "utf8" });
  return { status: run.status, stdout: run.stdout ?? "", stderr: run.stderr ?? "" };
}

describe("plantillas E2E", () => {
  test("bin compila y ejecuta en cpp y js", () => {
    const target = generate("bin");
    const file = join(target, "src/main.pengu");
    expect(check(file, "cpp").status).toBe(0);
    expect(check(file, "js").status).toBe(0);
    expect(run_cpp(file).stdout).toContain("¡Hola, PenguScript!");
    expect(run_js(file).stdout).toContain("¡Hola, PenguScript!");
  }, 60000);

  test("pengu-lib ejecuta su ejemplo en cpp y js", () => {
    const target = generate("pengu-lib");
    const file = join(target, "examples/demo.pengu");
    expect(check(file, "cpp").status).toBe(0);
    expect(check(file, "js").status).toBe(0);
    const cpp = run_cpp(file);
    expect(cpp.stdout).toContain("hola, mundo");
    expect(cpp.stdout).toContain("2 + 3 = 5");
    const js = run_js(file);
    expect(js.stdout).toContain("hola, mundo");
    expect(js.stdout).toContain("2 + 3 = 5");
  }, 60000);

  test("js-lib compila en js y el backend cpp la rechaza", () => {
    const target = generate("js-lib");
    const file = join(target, "examples/demo.pengu");
    expect(check(file, "js").status).toBe(0);
    expect(run_js(file).stdout).toContain("hola, mundo");
    const cpp = check(join(target, "src/lib.pengu"), "cpp");
    expect(cpp.status).toBe(1);
    expect(cpp.output).toContain("E0518");
  }, 60000);

  test("cpp-lib valida sus declaraciones sin enlazar todavía", () => {
    const target = generate("cpp-lib");
    const result = check(join(target, "examples/demo.pengu"), "cpp");
    expect(result.status).toBe(0);
  }, 60000);

  test("hybrid-lib separa el núcleo de las capas cpp y js", () => {
    const target = generate("hybrid-lib");
    expect(check(join(target, "examples/app_cpp.pengu"), "cpp").status).toBe(0);
    expect(check(join(target, "examples/app_js.pengu"), "js").status).toBe(0);
    const js = run_js(join(target, "examples/app_js.pengu"));
    expect(js.stdout).toContain("sumar(2, 3) = 5");
    const wrong = check(join(target, "examples/app_js.pengu"), "cpp");
    expect(wrong.status).toBe(1);
    expect(wrong.output).toContain("E0518");
  }, 60000);
});

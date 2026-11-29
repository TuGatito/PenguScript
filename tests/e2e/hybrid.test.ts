// F7 E2E: las cuatro combinaciones del ejemplo hybrid y su plantilla.

import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { parse_args } from "../../src/cli/args.ts";
import { run_check } from "../../src/cli/check_command.ts";
import { run_new } from "../../src/cli/new_command.ts";
import { compile_file } from "../../src/driver/compile.ts";
import { find_cc } from "../../src/driver/toolchain.ts";

function generate(): string {
  const target = join(mkdtempSync(join(tmpdir(), "pengu_hybrid_e2e_")), "demo");
  const result = run_new(parse_args(["new", target, "--template", "hybrid-lib"]));
  expect(result.exit_code).toBe(0);
  return target;
}

function run_file(file: string, target: "cpp" | "js"): { status: number | null; stdout: string } {
  const result = compile_file(file, { target });
  if (!result.ok) throw new Error(result.diagnostics.map((item) => item.code + ": " + item.message).join("\n"));
  if (target === "js") {
    if (result.js_entry_path === undefined) throw new Error("sin entrada js");
    const run = spawnSync(process.execPath, [result.js_entry_path], { encoding: "utf8" });
    return { status: run.status, stdout: run.stdout ?? "" };
  }
  if (result.binary_path === undefined) throw new Error("sin binario");
  const run = spawnSync(result.binary_path, [], { encoding: "utf8" });
  return { status: run.status, stdout: run.stdout ?? "" };
}

describe("plantilla hybrid E2E", () => {
  test("cpp y js compilan sus ejemplos y rechazan la capa contraria", () => {
    if (find_cc() === undefined) return;
    const target = generate();
    const app_cpp = join(target, "examples", "app_cpp.pengu");
    const app_js = join(target, "examples", "app_js.pengu");

    expect(run_check([app_cpp], { target: "cpp" }).exit_code).toBe(0);
    expect(run_check([app_js], { target: "js" }).exit_code).toBe(0);

    const js_on_cpp = run_check([app_js], { target: "cpp" });
    expect(js_on_cpp.exit_code).toBe(1);
    expect(js_on_cpp.output).toContain("E0518");

    const cpp_on_js = run_check([app_cpp], { target: "js" });
    expect(cpp_on_js.exit_code).toBe(1);
    expect(cpp_on_js.output).toContain("E0812");

    const cpp = run_file(app_cpp, "cpp");
    expect(cpp.status).toBe(0);
    expect(cpp.stdout).toContain("sumar(2, 3) = 5");
    expect(cpp.stdout).toContain("triple(7) = 21");

    const js = run_file(app_js, "js");
    expect(js.status).toBe(0);
    expect(js.stdout).toContain("sumar(2, 3) = 5");
  }, 60000);
});

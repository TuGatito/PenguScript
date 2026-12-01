// Extremo a extremo: una closure que captura por copia puede escapar de su
// función y conserva el valor del momento en que se creó, en C++ y en JS.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { compile_file } from "../../src/driver/compile.ts";
import { find_js_runtime } from "../../src/driver/js_runner.ts";

const runtime = find_js_runtime();

interface Output {
  readonly stdout: string;
  readonly cpp: string;
}

function ejecutar(source: string, name: string, js_backend = true): Output {
  const dir = mkdtempSync(join(tmpdir(), `pengu_closure_${name}_`));
  const file = join(dir, "main.pengu");
  writeFileSync(file, source);

  const cpp = compile_file(file);
  if (!cpp.ok || cpp.binary_path === undefined) {
    throw new Error(
      cpp.diagnostics.map((item) => `${item.code}: ${item.message}`).join("\n") + "\n" + cpp.output,
    );
  }
  const cpp_run = spawnSync(cpp.binary_path, [], { encoding: "utf8" });
  expect(cpp_run.status).toBe(0);
  const cpp_source = cpp.cpp_path === undefined ? "" : readFileSync(cpp.cpp_path, "utf8");

  if (js_backend && runtime !== undefined) {
    const js = compile_file(file, { target: "js" });
    if (!js.ok || js.js_entry_path === undefined) {
      throw new Error(
        js.diagnostics.map((item) => `${item.code}: ${item.message}`).join("\n") + "\n" + js.output,
      );
    }
    const js_run = spawnSync(runtime.command, [js.js_entry_path], { encoding: "utf8" });
    expect(js_run.status).toBe(0);
    expect(js_run.stdout).toBe(cpp_run.stdout ?? "");
  }

  return { stdout: cpp_run.stdout ?? "", cpp: cpp_source };
}

describe("closures con captura por copia", () => {
  test("una closure capturada puede escapar y leer su copia", () => {
    const result = ejecutar(
      `invoke "std/io"

make = -> function<() -> int>
  x = 41
  () -> int
    x + 1

main = ->
  f = make()
  io::println("#{f()}")
`,
      "escape",
    );
    expect(result.stdout.trim()).toBe("42");
    expect(result.cpp).toContain("[x]() -> int");
  });

  test("la captura es una instantánea, no una referencia al original", () => {
    const result = ejecutar(
      `invoke "std/io"

main = ->
  mut x = 10
  f = () -> int
    x
  x = 20
  io::println("#{f()} #{x}")
`,
      "snapshot",
    );
    expect(result.stdout.trim()).toBe("10 20");
  });

  test("las lambdas anidadas capturan en cada nivel", () => {
    const result = ejecutar(
      `invoke "std/io"

main = ->
  x = 7
  outer = () -> function<() -> int>
    () -> int
      x
  f = outer()
  io::println("#{f()}")
`,
      "nested",
    );
    expect(result.stdout.trim()).toBe("7");
  });

  test("un campo función no recibe un std::hash inválido", () => {
    const result = ejecutar(
      `invoke "std/io"

rune Box
  f: function<(int) -> int>

main = ->
  b = Box((x: int) -> x + 1)
  io::println("#{b.f(2)}")
`,
      "function_field",
      false,
    );
    expect(result.stdout.trim()).toBe("3");
  });
});

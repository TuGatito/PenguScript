// Fase F: batería sistemática de paridad C++ / JavaScript para las
// construcciones añadidas en las fases de seguridad y concurrencia.

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compile_file } from "../../src/driver/compile.ts";
import { find_js_runtime } from "../../src/driver/js_runner.ts";

const runtime = find_js_runtime();

function correr(comando: string, args: readonly string[]): { stdout: string; status: number } {
  const result = spawnSync(comando, [...args], { encoding: "utf8" });
  return { stdout: result.stdout ?? "", status: result.status ?? 1 };
}

function paridad(source: string): { cpp: { stdout: string; status: number }; js: { stdout: string; status: number } } {
  const dir = mkdtempSync(join(tmpdir(), "pengu_parity_f_"));
  const file = join(dir, "main.pengu");
  writeFileSync(file, source);
  const cpp = compile_file(file, {});
  if (!cpp.ok || cpp.binary_path === undefined) {
    throw new Error(`C++ no compiló: ${cpp.diagnostics.map((d) => `${d.code}: ${d.message}`).join("; ")}`);
  }
  const js = compile_file(file, { target: "js" });
  if (!js.ok || js.js_entry_path === undefined || runtime === undefined) {
    throw new Error(`JS no compiló: ${js.diagnostics.map((d) => `${d.code}: ${d.message}`).join("; ")}`);
  }
  return {
    cpp: correr(cpp.binary_path, []),
    js: correr(runtime.command, [js.js_entry_path]),
  };
}

function expectar(source: string): void {
  const { cpp, js } = paridad(source);
  expect(js.stdout).toBe(cpp.stdout);
  expect(js.status).toBe(cpp.status);
}

describe("paridad sistemática Fase F", () => {
  test("async/await produce el mismo orden y resultado", () => {
    expectar(`invoke "std/io"

async paso = (nombre: string, n: int) -> int
  io::println("entra #{nombre}")
  io::println("sale #{nombre}")
  n * 2

async main = -> int
  a = await paso("uno", 1)
  b = await paso("dos", 2)
  io::println("total #{a + b}")
  0
`);
  }, 60000);

  test("checked, wrapping_* y try_from coinciden en rango y error", () => {
    expectar(`invoke "std/io"

main = -> int
  x: uint32_t = 4294967290
  a = uint32_t::wrapping_add(x, x)
  b = uint32_t::try_from(-1).is_none()
  c = int32_t::try_from(42).value_or(-1)
  io::println("#{a} #{b} #{c}")
  0
`);
  }, 60000);

  test("? en Result y optional conserva el flujo", () => {
    expectar(`invoke "std/io"
invoke "std/result"

elegir = (n: int) -> result::Result<int, string>
  if n > 0
    result::ok<int, string>(n)
  else
    result::err<int, string>("negativo")

procesar = (n: int) -> result::Result<int, string>
  valor = elegir(n)?
  result::ok<int, string>(valor + 1)

main = -> int
  a = procesar(4)
  b = procesar(0)
  io::println("#{a.value()} #{b.error()}")
  0
`);
  }, 60000);

  test("closures, bucles y comprensiones mantienen la salida", () => {
    expectar(`invoke "std/io"

main = -> int
  factor = 3
  aplicar = (n: int) -> int
    n * factor
  valores = [aplicar(i) for i in 1..4 if i % 2 == 1]
  mut total = 0
  for v in valores
    total += v
  io::println("total #{total}")
  0
`);
  }, 60000);
});

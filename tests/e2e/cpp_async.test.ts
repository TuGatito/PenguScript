// Fase D: async/await nativo en C++ con Task<T> y tareas del ThreadPool.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { compile_file } from "../../src/driver/compile.ts";

function ejecutar(source: string, name: string): string {
  const dir = mkdtempSync(join(tmpdir(), `pengu_cpp_async_${name}_`));
  const file = join(dir, "main.pengu");
  writeFileSync(file, source);
  const cpp = compile_file(file);
  if (!cpp.ok || cpp.binary_path === undefined) {
    throw new Error(
      cpp.diagnostics.map((item) => `${item.code}: ${item.message}`).join("\n") + "\n" + cpp.output,
    );
  }
  const run = spawnSync(cpp.binary_path, [], { encoding: "utf8", timeout: 20000 });
  expect(run.status).toBe(0);
  return run.stdout ?? "";
}

describe("async/await en C++", () => {
  test("una cadena de awaits conserva el orden y el valor", () => {
    const stdout = ejecutar(
      `realm main
invoke "std/io"

async paso = (nombre: string, resultado: int) -> int
  io::println("entra #{nombre}")
  io::println("sale #{nombre}")
  resultado

async main = -> int
  a = await paso("uno", 1)
  b = await paso("dos", 2)
  io::println("total #{a + b}")
  0
`,
      "cadena",
    );
    expect(stdout).toBe(["entra uno", "sale uno", "entra dos", "sale dos", "total 3", ""].join("\n"));
  }, 60000);

  test("lambda async, método enchanting async y await en control de flujo", () => {
    const stdout = ejecutar(
      `realm main
invoke "std/io"

rune Caja
  total: int

enchanting Caja
  async recargar = (n: int) -> int
    @.total + n

async doble = (n: int) -> int
  n * 2

async elegir = (valor: int) -> int
  if valor > 0
    await doble(valor)
  else
    0

async main = -> int
  f = async (n: int) -> int
    await doble(n)
  caja = Caja(10)
  a = await f(21)
  b = await caja.recargar(5)
  c = await elegir(3)
  io::println("#{a} #{b} #{c}")
  0
`,
      "lambda_metodo",
    );
    expect(stdout.trim()).toBe("42 15 6");
  }, 60000);

  test("ThreadPool.submit devuelve Task<T> y await espera el resultado", () => {
    const stdout = ejecutar(
      `realm main
invoke "std/io"

async triple = (n: int) -> int
  n * 3

async main = -> int
  pool = ThreadPool(2)
  tarea = pool.submit(() -> int 14)
  resultado = await tarea
  esperado = await triple(resultado)
  pool.shutdown()
  io::println("pool #{esperado}")
  0
`,
      "pool_task",
    );
    expect(stdout.trim()).toBe("pool 42");
  }, 60000);
});

// Fase 4: Mutex<T>/RwLock<T> y shared<T> inmutable en ejecución C++.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { compile_file } from "../../src/driver/compile.ts";

function ejecutar(source: string, name: string): string {
  const dir = mkdtempSync(join(tmpdir(), `pengu_sync_${name}_`));
  const file = join(dir, "main.pengu");
  writeFileSync(file, source);
  const cpp = compile_file(file);
  if (!cpp.ok || cpp.binary_path === undefined) {
    throw new Error(
      cpp.diagnostics.map((item) => `${item.code}: ${item.message}`).join("\n") + "\n" + cpp.output,
    );
  }
  const run = spawnSync(cpp.binary_path, [], { encoding: "utf8" });
  expect(run.status).toBe(0);
  return run.stdout ?? "";
}

describe("guardas de sincronización", () => {
  test("Mutex compartido entre hilos protege el incremento", () => {
    const stdout = ejecutar(
      `invoke "std/io"
invoke "std/memory"

rune Contador
  valor: int

  constructor(valor: int)
    @valor = valor

enchanting Contador
  mut sumar = -> void
    @valor = @valor + 1

  leer = -> int
    @valor

incrementar = (estado: shared<Mutex<Contador>>) -> void
  mut g = estado.get().lock()
  g.get_mut().sumar()

trabajar = (estado: shared<Mutex<Contador>>) -> void
  for i in 0..<100
    incrementar(estado)

main = -> void
  estado = shared<Mutex<Contador>>(Mutex<Contador>(0))
  mut a = thread(() -> void trabajar(estado))
  mut b = thread(() -> void trabajar(estado))
  a.join()
  b.join()
  guard = estado.get().lock()
  io::println("total: #{guard.get().leer()}")
`,
      "mutex_threads",
    );
    expect(stdout.trim()).toBe("total: 200");
  }, 60000);

  test("RwLock permite lectura y escritura en ámbitos separados", () => {
    const stdout = ejecutar(
      `invoke "std/io"

main = -> void
  estado = RwLock<int>(1)
  if true
    r = estado.read()
    io::println("lee: #{r.get()}")
  if true
    mut w = estado.write()
    w.set(9)
  if true
    r2 = estado.read()
    io::println("lee2: #{r2.get()}")
`,
      "rwlock",
    );
    expect(stdout).toContain("lee: 1");
    expect(stdout).toContain("lee2: 9");
  }, 60000);
});

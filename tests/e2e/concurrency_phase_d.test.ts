// Fase D: ejecución real de Channel<T>, ThreadPool y condition_variable.wait.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { compile_file } from "../../src/driver/compile.ts";

function ejecutar(source: string, name: string): string {
  const dir = mkdtempSync(join(tmpdir(), `pengu_phase_d_${name}_`));
  const file = join(dir, "main.pengu");
  writeFileSync(file, source);
  const cpp = compile_file(file);
  if (!cpp.ok || cpp.binary_path === undefined) {
    throw new Error(
      cpp.diagnostics.map((item) => `${item.code}: ${item.message}`).join("\n") + "\n" + cpp.output,
    );
  }
  const run = spawnSync(cpp.binary_path, [], { encoding: "utf8", timeout: 15000 });
  expect(run.status).toBe(0);
  return run.stdout ?? "";
}

describe("concurrencia Fase D", () => {
  test("Channel<T> transfiere valores entre hilos", () => {
    const stdout = ejecutar(
      `realm main
invoke "std/io"

enviar = (c: Channel<int>) -> void
  c.send(20)
  c.send(22)

main = -> void
  canal = Channel<int>()
  mut hilo = thread(() -> void enviar(canal))
  a = canal.recv()
  b = canal.try_recv().value_or(0)
  c = canal.try_recv().value_or(99)
  hilo.join()
  io::println(a + b + c)
`,
      "channel",
    );
    expect(stdout.trim()).toBe("141");
  }, 60000);

  test("ThreadPool ejecuta tareas enviadas al pool", () => {
    const stdout = ejecutar(
      `realm main
invoke "std/io"

main = -> void
  canal = Channel<int>()
  pool = ThreadPool(2)
  pool.submit(() -> void canal.send(1))
  pool.submit(() -> void canal.send(2))
  pool.submit(() -> void canal.send(3))
  pool.submit(() -> void canal.send(4))
  total = canal.recv() + canal.recv() + canal.recv() + canal.recv()
  pool.shutdown()
  io::println(total)
`,
      "pool",
    );
    expect(stdout.trim()).toBe("10");
  }, 60000);

  test("condition_variable.wait con MutexGuard coordina dos hilos", () => {
    const stdout = ejecutar(
      `realm main
invoke "std/io"
invoke "std/memory"

trabajar = (estado: shared<Mutex<int>>, aviso: shared<condition_variable>, fase: shared<atomic<int>>) -> void
  mut g = estado.get().lock()
  fase.get().store(1)
  aviso.get().notify_one()
  while fase.get().load() == 1
    aviso.get().wait(g)
  g.set(7)
  fase.get().store(3)
  aviso.get().notify_one()

main = -> void
  estado = shared<Mutex<int>>(Mutex<int>(0))
  aviso = shared<condition_variable>(condition_variable())
  fase = shared<atomic<int>>(atomic<int>(0))
  mut hilo = thread(() -> void trabajar(estado, aviso, fase))
  mut g2 = estado.get().lock()
  while fase.get().load() != 1
    aviso.get().wait(g2)
  fase.get().store(2)
  aviso.get().notify_one()
  while fase.get().load() != 3
    aviso.get().wait(g2)
  g2.set(8)
  hilo.join()
  io::println(g2.get())
`,
      "condvar",
    );
    expect(stdout.trim()).toBe("8");
  }, 60000);
});

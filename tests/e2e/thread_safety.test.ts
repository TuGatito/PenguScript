// Fase 3: un hilo puede capturar por copia valores seguros y ejecutarse.
// `thread` solo existe en el backend C++.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { compile_file } from "../../src/driver/compile.ts";

function ejecutar(source: string, name: string): string {
  const dir = mkdtempSync(join(tmpdir(), `pengu_thread_${name}_`));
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

describe("hilos con capturas seguras", () => {
  test("captura un int por copia y lo imprime desde el hilo", () => {
    const stdout = ejecutar(
      `invoke "std/io"

main = -> void
  n = 41
  mut t = thread(() -> void
    io::println("#{n + 1}")
  )
  t.join()
`,
      "int",
    );
    expect(stdout.trim()).toBe("42");
  });

  test("captura un vector por copia y lo usa desde el hilo", () => {
    const stdout = ejecutar(
      `invoke "std/io"

main = -> void
  xs = [2, 4, 6]
  mut t = thread(() -> void
    io::println("#{xs[1]}")
  )
  t.join()
`,
      "vector",
    );
    expect(stdout.trim()).toBe("4");
  });
  test("mueve un unique<T> a un hilo y lo consume", () => {
    const stdout = ejecutar(
      `invoke "std/io"
invoke "std/memory"

rune Tarea
  id: int
  constructor(id: int)
    @id = id

enchanting Tarea
  to_string = -> string
    "tarea #{@id}"

main = -> void
  const tarea = unique<Tarea>(7)
  mut t = thread(() -> void
    io::println("en hilo: #{tarea.get()}")
  )
  t.join()
`,
      "unique_move",
    );
    expect(stdout.trim()).toBe("en hilo: tarea 7");
  });
});

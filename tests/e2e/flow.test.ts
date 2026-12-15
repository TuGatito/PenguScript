// Fase 15.1/15.2: reasignar un `unique<T>` tras moverlo es válido y el
// binario conserva la semántica de movimiento (no copia ni deja colgando el
// recurso anterior).

import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { compile_file } from "../../src/driver/compile.ts";

function run_source(source: string): string {
  const dir = mkdtempSync(join(tmpdir(), "pengu_flow_"));
  const file = join(dir, "main.pengu");
  writeFileSync(file, source);
  const result = compile_file(file);
  if (!result.ok || result.binary_path === undefined) {
    throw new Error(
      result.diagnostics.map((item) => `${item.code}: ${item.message}`).join("\n") + "\n" + result.output,
    );
  }
  const run = spawnSync(result.binary_path, [], { encoding: "utf8" });
  expect(run.status).toBe(0);
  return run.stdout;
}

describe("flujo de movimientos en ejecución", () => {
  test("reasignar un unique movido libera el estado y conserva ambos valores", () => {
    const stdout = run_source(`invoke "std/io"

rune Caja
  valor: int

consumir = (c: unique<Caja>) -> int
  c.valor

main = ->
  mut c = unique<Caja>(1)
  const a = consumir(c)
  c = unique<Caja>(2)
  const b = consumir(c)
  io::println("#{a + b}")
`);
    expect(stdout.trim()).toBe("3");
  });
});

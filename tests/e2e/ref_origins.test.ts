// Extremo a extremo: una referencia con origen prestado por el llamante
// se compila y se lee sin usar memoria muerta.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { compile_file } from "../../src/driver/compile.ts";

function run_source(name: string, source: string): string {
  const dir = mkdtempSync(join(tmpdir(), `pengu_ref_${name}_`));
  const file = join(dir, "main.pengu");
  writeFileSync(file, source);
  const result = compile_file(file);
  if (!result.ok) {
    throw new Error(result.diagnostics.map((item) => `${item.code}: ${item.message}`).join("\n") + "\n" + result.output);
  }
  const run = spawnSync(result.binary_path ?? "", [], { encoding: "utf8" });
  expect(run.status).toBe(0);
  return run.stdout;
}

describe("referencias con origen válido", () => {
  test("un parámetro ref puede volver al llamante", () => {
    const output = run_source(
      "param",
      `invoke "std/io"

get = (x: ref<int>) -> ref<int>
  x

main = ->
  mut n = 7
  r = get(ref(n))
  io::println("#{r}")
`,
    );
    expect(output.trim()).toBe("7");
  });

  test("un método puede devolver una referencia a su receptor", () => {
    const output = run_source(
      "self",
      `invoke "std/io"

rune Holder
  x: int

  constructor(x: int)

enchanting Holder
  get = -> ref<int>
    ref(@x)

main = ->
  mut h = Holder(9)
  r = h.get()
  io::println("#{r}")
`,
    );
    expect(output.trim()).toBe("9");
  });
});

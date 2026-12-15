// Extremo a extremo: las referencias almacenadas en runes, contenedores y
// omens se representan con un wrapper C++ sin punteros colgantes.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { compile_file } from "../../src/driver/compile.ts";

function run_source(name: string, source: string): string {
  const dir = mkdtempSync(join(tmpdir(), `pengu_stored_ref_${name}_`));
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

describe("referencias almacenadas", () => {
  test("campo de rune, vector y payload de omen", () => {
    const output = run_source(
      "mixed",
      `invoke "std/io"

rune Caja
  valor: ref<int>

omen Valor
  Ref(ref<int>)

leer = (c: Caja) -> int
  *c.valor

main = ->
  mut a = 5
  mut b = 7
  mut r = ref(a)
  r = ref(b)
  c = Caja(ref(a))
  xs: vector<ref<int>> = [ref(a), ref(b)]
  v = Valor::Ref(ref(b))
  io::println("#{r} #{leer(c)} #{*xs[0]} #{*xs[1]}")
`,
    );
    expect(output.trim()).toBe("7 5 5 7");
  });
});

// Encadenamiento de métodos en varias líneas, ejecutado de verdad.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { compile_file } from "../../src/driver/compile.ts";

function run_source(name: string, source: string): string {
  const dir = mkdtempSync(join(tmpdir(), `pengu_chain_${name}_`));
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

describe("encadenamiento", () => {
  test("métodos en varias líneas sobre una runa", () => {
    const out = run_source(
      "multiline",
      `invoke "std/io"

rune Box
  value: int

enchanting Box
  add = (n: int) -> Box
    Box(@value + n)
  get = -> int
    @value

main = ->
  const b = Box(1)
  const r = b
    .add(2)
    .add(3)
    .get()
  io::println("resultado=#{r}")
`,
    );
    expect(out).toContain("resultado=6");
  });
});

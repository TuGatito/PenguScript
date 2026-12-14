// Retornos por referencia y `return @` en métodos de runas.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { compile_file } from "../../src/driver/compile.ts";
import { find_executable } from "../../src/driver/platform.ts";

const node = find_executable("node");

const source = `invoke "std/io"

rune Counter
  value: int

enchanting Counter
  mut add = (n: int) -> mut ref<Counter>
    @value += n
    return @

  get = -> int
    @value

  peek = -> ref<Counter>
    return @

main = ->
  mut c = Counter(0)
  c.add(1).add(2)
  io::println("mut=#{c.get()}")
  r = c.peek()
  io::println("ref=#{r.get()}")
`;

function write_project(name: string): string {
  const dir = mkdtempSync(join(tmpdir(), `pengu_ref_${name}_`));
  const file = join(dir, "main.pengu");
  writeFileSync(file, source);
  return file;
}

function expect_ok(result: ReturnType<typeof compile_file>): void {
  if (!result.ok) {
    throw new Error(result.diagnostics.map((item) => `${item.code}: ${item.message}`).join("\n") + "\n" + result.output);
  }
}

function expect_code(result: ReturnType<typeof compile_file>, code: string): void {
  if (result.ok) throw new Error("se esperaba un error de compilación");
  expect(result.diagnostics.some((item) => item.code === code)).toBe(true);
}

describe("retornos por referencia", () => {
  test("una cadena de métodos muta el receptor original", () => {
    const result = compile_file(write_project("cpp"));
    expect_ok(result);
    const run = spawnSync(result.binary_path ?? "", [], { encoding: "utf8" });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("mut=3");
    expect(run.stdout).toContain("ref=3");
  });

  test.skipIf(node === undefined)("la misma cadena funciona en JavaScript", () => {
    const dir = mkdtempSync(join(tmpdir(), "pengu_ref_js_"));
    const file = write_project("js");
    const result = compile_file(file, { target: "js", out: dir });
    expect_ok(result);
    const run = spawnSync(node ?? "node", [join(dir, "index.mjs")], { encoding: "utf8" });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("mut=3");
    expect(run.stdout).toContain("ref=3");
  });

  test("un método inmutable no puede devolver «mut ref»", () => {
    const dir = mkdtempSync(join(tmpdir(), "pengu_ref_bad_"));
    const file = join(dir, "main.pengu");
    writeFileSync(file, `rune Counter
  value: int

enchanting Counter
  bad = -> mut ref<Counter>
    return @
`);
    expect_code(compile_file(file), "E0406");
  });

  test("una referencia inmutable no puede llamar a un método mut", () => {
    const dir = mkdtempSync(join(tmpdir(), "pengu_ref_mut_"));
    const file = join(dir, "main.pengu");
    writeFileSync(file, source.replace("  r = c.peek()\n  io::println(\"ref=#{r.get()}\")", "  r = c.peek()\n  r.add(1)"));
    expect_code(compile_file(file), "E0710");
  });
});

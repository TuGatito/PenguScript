// Pipes de funciones: sintaxis, comprobación de tipos y ejecución.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { compile_file } from "../../src/driver/compile.ts";
import { find_executable } from "../../src/driver/platform.ts";

const node = find_executable("node");

const source = `invoke "std/io"

double = (x: int) -> int
  x * 2

add = (x: int, y: int) -> int
  x + y

show = (x: int, prefix: string) -> string
  "#{prefix}#{x}"

main = ->
  r = 1
    pipe double()
    pipe add(3)
  io::println("r=#{r}")
  s = 5
    pipe show("n=")
  io::println(s)
`;

function write_project(name: string, text = source): string {
  const dir = mkdtempSync(join(tmpdir(), `pengu_pipe_${name}_`));
  const file = join(dir, "main.pengu");
  writeFileSync(file, text);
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

describe("pipes", () => {
  test("anida funciones y ejecuta el resultado en C++", () => {
    const result = compile_file(write_project("cpp"));
    expect_ok(result);
    const run = spawnSync(result.binary_path ?? "", [], { encoding: "utf8" });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("r=5");
    expect(run.stdout).toContain("n=5");
  });

  test.skipIf(node === undefined)("anida funciones y ejecuta el resultado en JavaScript", () => {
    const dir = mkdtempSync(join(tmpdir(), "pengu_pipe_js_"));
    const file = write_project("js");
    const result = compile_file(file, { target: "js", out: dir });
    expect_ok(result);
    const run = spawnSync(node ?? "node", [join(dir, "index.mjs")], { encoding: "utf8" });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("r=5");
    expect(run.stdout).toContain("n=5");
  });

  test("el primer argumento debe encajar con el valor anterior", () => {
    const file = write_project("wrong", `add = (x: string) -> string
  x

main = ->
  1
    pipe add()
`);
    expect_code(compile_file(file), "E0501");
  });

  test("un pipe no puede aportar un argumento mut", () => {
    const file = write_project("mut", `bump = (mut x: int) -> int
  x

main = ->
  1
    pipe bump()
`);
    expect_code(compile_file(file), "E0406");
  });

  test("rechaza pipes sobre métodos", () => {
    const file = write_project("method", `rune Box
  value: int

enchanting Box
  get = -> int
    @value

main = ->
  b = Box(1)
  b
    pipe b.get()
`);
    expect_code(compile_file(file), "E0203");
  });
});

// Regresiones de codegen que necesita `bruma`: tipos recursivos, constructores
// de omens, métodos de omens genéricos, funciones asociadas y fusión de
// archivos que reabren un realm en el backend JavaScript.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { compile_file } from "../../src/driver/compile.ts";

function cpp(name: string, source: string): string {
  const dir = mkdtempSync(join(tmpdir(), `pengu_rec_${name}_`));
  const file = join(dir, "main.pengu");
  writeFileSync(file, source);
  const result = compile_file(file, { target: "cpp" });
  if (!result.ok || result.binary_path === undefined) {
    throw new Error(result.diagnostics.map((item) => item.code + ": " + item.message).join("\n"));
  }
  const run = spawnSync(result.binary_path, [], { encoding: "utf8" });
  expect(run.status).toBe(0);
  return run.stdout;
}

function js(name: string, source: string): string {
  const dir = mkdtempSync(join(tmpdir(), `pengu_rec_js_${name}_`));
  const file = join(dir, "main.pengu");
  writeFileSync(file, source);
  const result = compile_file(file, { target: "js", out: join(dir, "out") });
  if (!result.ok || result.js_entry_path === undefined) {
    throw new Error(result.diagnostics.map((item) => item.code + ": " + item.message).join("\n"));
  }
  const run = spawnSync(process.execPath, [result.js_entry_path], { encoding: "utf8" });
  expect(run.status).toBe(0);
  return run.stdout;
}

const RECURSIVE = `invoke "std/io"

realm main

omen Node
  Leaf
  Box(vector<Item>)

rune Item
  name: string
  value: Node

rune Options
  depth: int

enchanting Options
  default = -> Options
    Options(7)

build = -> Node
  Node::Box(vector<Item>[Item("a", Node::Leaf)])

main = ->
  opciones = Options::default()
  nodo = build()
  match nodo
    when Box(items) then
      for item in items
        io::println(item.name)
      io::println("#{opciones.depth}")
    when Leaf then io::println("hoja")
`;

const GENERIC_OMEN = `invoke "std/io"

realm main

omen Pair<A, B>
  One(A)
  Two(A, B)

enchanting Pair<A, B>
  first = -> A
    match @
      when One(a) then a
      when Two(a, _) then a

main = ->
  par: Pair<int, string> = Pair<int, string>::Two(42, "x")
  io::println("#{par.first()}")
`;

describe("regresiones de tipos recursivos", () => {
  test("rune recursiva + omen + constructor + función asociada en C++", () => {
    expect(cpp("recursive", RECURSIVE)).toBe("a\n7\n");
  }, 60000);

  test("el mismo programa en JavaScript", () => {
    expect(js("recursive", RECURSIVE)).toBe("a\n7\n");
  }, 60000);

  test("métodos de omens genéricos en ambos backends", () => {
    expect(cpp("generic", GENERIC_OMEN)).toBe("42\n");
    expect(js("generic", GENERIC_OMEN)).toBe("42\n");
  }, 60000);

  test("el backend JS fusiona archivos del mismo realm", () => {
    const dir = mkdtempSync(join(tmpdir(), "pengu_rec_realm_"));
    writeFileSync(join(dir, "a.pengu"), 'realm demo\nalpha = -> int\n  1\n');
    writeFileSync(join(dir, "b.pengu"), 'realm demo\ninvoke "./a"\nbeta = -> int\n  alpha() + 1\n');
    const entry = join(dir, "main.pengu");
    writeFileSync(
      entry,
      'invoke "std/io"\ninvoke "./b"\nmain = ->\n  io::println("#{demo::beta()} #{demo::alpha()}")\n',
    );
    const result = compile_file(entry, { target: "js", out: join(dir, "out") });
    if (!result.ok || result.js_entry_path === undefined) {
      throw new Error(result.diagnostics.map((item) => item.code + ": " + item.message).join("\n"));
    }
    const run = spawnSync(process.execPath, [result.js_entry_path], { encoding: "utf8" });
    expect(run.status).toBe(0);
    expect(run.stdout).toBe("2 1\n");
  }, 60000);
});

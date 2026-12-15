// Callbacks: bindgen emite `callback` con la firma C y una función de
// PenguScript de nivel superior cruza la ABI (incluidos los `string`).

import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { run_bindgen } from "../../src/cli/bindgen_command.ts";
import { parse_args } from "../../src/cli/args.ts";
import { find_clang } from "../../src/bindgen/clang_ast.ts";
import { parse_function_pointer } from "../../src/bindgen/callbacks.ts";
import { compile_file } from "../../src/driver/compile.ts";
import { build_object, c_compiler } from "./native.ts";

const HEADER = [
  "#include <stddef.h>",
  "typedef int (*BinOp)(int a, int b);",
  "typedef size_t (*Length)(const char* s);",
  "int apply(BinOp op, int value);",
  "size_t measure(Length cb, const char* text);",
  "void inline_cb(int (*cb)(const char* text));",
  "",
].join("\n");

const IMPLEMENTATION = [
  '#include "callbacks.h"',
  "int apply(BinOp op, int value) { return op(value, value); }",
  "size_t measure(Length cb, const char* text) { return cb(text); }",
  "void inline_cb(int (*cb)(const char* text)) { (void)cb; }",
  "",
].join("\n");

describe("bindgen callbacks", () => {
  test("parsea punteros a función y sus parámetros anidados", () => {
    expect(parse_function_pointer("int (*)(int, int)")).toEqual({
      result: "int",
      params: ["int", "int"],
      variadic: false,
    });
    expect(parse_function_pointer("void (*)(const char *, void *)")).toEqual({
      result: "void",
      params: ["const char *", "void *"],
      variadic: false,
    });
    expect(parse_function_pointer("int (*)(int (*)(int), int)")).toEqual({
      result: "int",
      params: ["int (*)(int)", "int"],
      variadic: false,
    });
    expect(parse_function_pointer("int")).toBeUndefined();
  });

  test("emite callback y una función de nivel superior cruza la ABI", () => {
    if (find_clang() === undefined) return;
    const compiler = c_compiler();
    if (compiler === undefined) return;

    const dir = mkdtempSync(join(tmpdir(), "pengu-callbacks-"));
    try {
      const header = join(dir, "callbacks.h");
      writeFileSync(header, HEADER);
      const binding = join(dir, "callbacks.d.pengu");
      const generated = run_bindgen(parse_args(["bindgen", header, "--out", binding, "--realm", "cb"]));
      expect(generated.exit_code).toBe(0);
      const text = readFileSync(binding, "utf8");
      expect(text).toContain("callback BinOp = (a0: int, a1: int) -> int");
      expect(text).toContain("callback Length = (a0: string) -> size_t");
      expect(text).toContain("callback inline_cb_cb_callback = (a0: string) -> int");
      expect(text).toContain("apply = (op: BinOp, value: int) -> int");
      expect(text).toContain("measure = (cb: Length, text: string) -> size_t");
      expect(text).not.toContain("raw<void>");

      const object = build_object(compiler, dir, "callbacks", IMPLEMENTATION);
      const source = join(dir, "main.pengu");
      writeFileSync(
        source,
        [
          'invoke "std/io"',
          'invoke "' + binding.replace(/\.pengu$/, "") + '"',
          "",
          "suma = (a: int, b: int) -> int",
          "  a + b",
          "",
          "longitud = (texto: string) -> size_t",
          "  #texto",
          "",
          "main = -> void",
          "  texto = \"pengu\"",
          '  unsafe',
          '    io::println("apply: #{cb::apply(suma, 21)}")',
          '    io::println("measure: #{cb::measure(longitud, texto)}")',
          '    io::println("literal: #{cb::apply((a: int, b: int) -> int',
          "      a * b",
          '    , 4)}")',
          "",
        ].join("\n"),
      );

      const result = compile_file(source, { link: [object] });
      if (!result.ok) throw new Error(result.output);
      if (result.binary_path === undefined) throw new Error("sin binario");
      const run = spawnSync(result.binary_path, [], { encoding: "utf8" });
      expect(run.status).toBe(0);
      expect(run.stdout).toBe("apply: 42\nmeasure: 5\nliteral: 16\n");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

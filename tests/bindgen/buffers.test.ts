// F5/F3: un `char*` escribible cruza como `ref<ffi::CString>`; el buffer se
// crea con `ffi::cstring` y el codegen pasa `.ptr()` en la llamada, sin
// `unsafe` en el sitio de uso.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { run_bindgen } from "../../src/cli/bindgen_command.ts";
import { parse_args } from "../../src/cli/args.ts";
import { find_clang } from "../../src/bindgen/clang_ast.ts";
import { compile_file } from "../../src/driver/compile.ts";
import { format_text } from "../../src/formatter/format_tokens.ts";
import { build_object, c_compiler } from "./native.ts";

const HEADER = [
  "#include <stddef.h>",
  "void rellenar(char *texto, int n);",
  "int medir(const char *texto);",
  "void copiar(char *destino, const char *origen);",
  "",
].join("\n");

const IMPLEMENTATION = [
  '#include "chars.h"',
  "#include <string.h>",
  "void rellenar(char *p, int n) { for (int i = 0; i < n; i++) p[i] = (char)('a' + i); p[n] = 0; }",
  "int medir(const char *p) { return (int)strlen(p); }",
  "void copiar(char *destino, const char *origen) { strcpy(destino, origen); }",
  "",
].join("\n");

describe("bindgen buffers", () => {
  test("char* escribible como ref<ffi::CString> y const char* como string", () => {
    if (find_clang() === undefined) return;
    const compiler = c_compiler();
    if (compiler === undefined) return;

    const dir = mkdtempSync(join(tmpdir(), "pengu-f5-"));
    try {
      const header = join(dir, "chars.h");
      writeFileSync(header, HEADER);
      const binding = join(dir, "chars.d.pengu");
      const generated = run_bindgen(parse_args(["bindgen", header, "--out", binding, "--realm", "chars"]));
      expect(generated.exit_code).toBe(0);
      const text = readFileSync(binding, "utf8");
      expect(text).toContain('invoke "std/ffi"');
      expect(text).toContain("rellenar = ( mut texto: ref<ffi::CString>, n: int) -> void");
      expect(text).toContain("medir = (texto: string) -> int");
      expect(text).toContain("copiar = ( mut destino: ref<ffi::CString>, origen: string) -> void");
      expect(format_text(binding, text)).toBe(text);

      const object = build_object(compiler, dir, "chars", IMPLEMENTATION);

      const source = join(dir, "main.pengu");
      writeFileSync(
        source,
        [
          'invoke "std/io"',
          'invoke "std/ffi"',
          `invoke "${binding.replace(/\.pengu$/, "")}"`,
          "",
          "main = -> void",
          '  mut buffer = ffi::cstring("hola", size_t::from(8))',
          '  io::println("texto: #{buffer.text()} len: #{buffer.len()} cap: #{buffer.capacity()}")',
          "  unsafe",
          "    chars::rellenar(mut ref(buffer), 5)",
          '  io::println("tras C: #{buffer.text()}")',
          "  unsafe",
          '    chars::copiar(mut ref(buffer), "pengu")',
          '  io::println("copia: #{buffer.text()}")',
          '  buffer.set("otra cosa")',
          '  unsafe',
          '    io::println("set: #{buffer.text()} medida: #{chars::medir(buffer.text())}")',
          "",
        ].join("\n"),
      );

      const result = compile_file(source, { link: [object] });
      if (!result.ok) throw new Error(result.output);
      if (result.binary_path === undefined) throw new Error("sin binario");
      const run = spawnSync(result.binary_path, [], { encoding: "utf8" });
      expect(run.status).toBe(0);
      expect(run.stdout).toBe(
        "texto: hola len: 4 cap: 9\ntras C: abcde\ncopia: pengu\nset: otra cosa medida: 9\n",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

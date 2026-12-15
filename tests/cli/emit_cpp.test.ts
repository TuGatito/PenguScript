// `pengu emit-cpp`: genera C++ sin plan nativo ni compilador. Es la base de
// los builds Android/Web, donde el enlace lo hace CMake/NDK o Emscripten.

import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse_args } from "../../src/cli/args.ts";
import { run_emit_cpp } from "../../src/cli/emit_cpp_command.ts";
import { emit_cpp_file } from "../../src/driver/compile.ts";

const HELLO = `invoke "std/io"

main = ->
  io::println("hola emit-cpp")
`;

function project(source: string, manifest?: string): string {
  const root = mkdtempSync(join(tmpdir(), "pengu_emit_"));
  writeFileSync(join(root, "main.pengu"), source);
  if (manifest !== undefined) writeFileSync(join(root, "pengu.toml"), manifest);
  return root;
}

describe("emit-cpp", () => {
  test("escribe module.cpp y pengu_rt.hpp sin compilar", () => {
    const root = project(HELLO);
    try {
      const out = join(root, "salida", "anidada");
      const result = emit_cpp_file(join(root, "main.pengu"), { out });
      if (!result.ok) throw new Error(result.output);
      expect(result.cpp_path).toBe(join(out, "module.cpp"));
      expect(existsSync(join(out, "module.cpp"))).toBe(true);
      expect(existsSync(join(out, "pengu_rt.hpp"))).toBe(true);
      expect(readFileSync(join(out, "module.cpp"), "utf8")).toContain("int main");
      expect(result.binary_path).toBeUndefined();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("no valida [native]: un manifiesto con una librería inexistente no bloquea", () => {
    const root = project(
      `extern "C"
  demo = (x: int) -> int

main = -> int
  unsafe
    demo(1)
`,
      `[package]
name = "emit-native"
version = "0.1.0"
type = "bin"
kind = "pengu"
entry = "main.pengu"

[native]
static_libs = ["no-existe-jamas.a"]
`,
    );
    try {
      const result = emit_cpp_file(join(root, "main.pengu"), { out: join(root, "out") });
      if (!result.ok) throw new Error(result.output);
      expect(existsSync(join(root, "out", "module.cpp"))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("el comando usa --out y devuelve 0", () => {
    const root = project(HELLO);
    try {
      const out = join(root, "generated");
      const result = run_emit_cpp(parse_args(["emit-cpp", join(root, "main.pengu"), "--out", out]));
      expect(result.exit_code).toBe(0);
      expect(result.output).toContain("C++ generado");
      expect(existsSync(join(out, "module.cpp"))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("un error de análisis se reporta y no escribe nada", () => {
    const root = project(`main = -> void\n  valor: int = "no"\n`);
    try {
      const out = join(root, "generated");
      const result = run_emit_cpp(parse_args(["emit-cpp", join(root, "main.pengu"), "--out", out]));
      expect(result.exit_code).toBe(1);
      expect(result.output).toContain("E0501");
      expect(existsSync(join(out, "module.cpp"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("--out sin valor es un error de uso", () => {
    const root = project(HELLO);
    try {
      const result = run_emit_cpp(parse_args(["emit-cpp", join(root, "main.pengu"), "--out"]));
      expect(result.exit_code).toBe(2);
      expect(result.output).toContain("--out necesita un directorio");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

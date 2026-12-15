// Fase 4: la aritmética entera comprobada convierte UB de C++ en un panic
// determinista, sin perder la salida que el programa ya había escrito.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { compile_file } from "../../src/driver/compile.ts";

function ejecutar(source: string, name: string) {
  const dir = mkdtempSync(join(tmpdir(), `pengu_arith_${name}_`));
  const file = join(dir, "main.pengu");
  writeFileSync(file, source);

  const cpp = compile_file(file);
  if (!cpp.ok || cpp.binary_path === undefined) {
    throw new Error(
      cpp.diagnostics.map((item) => `${item.code}: ${item.message}`).join("\n") + "\n" + cpp.output,
    );
  }
  return spawnSync(cpp.binary_path, [], { encoding: "utf8" });
}

describe("aritmética entera comprobada", () => {
  test("la aritmética normal y el wrap explícito sin signo funcionan", () => {
    const run = ejecutar(
      `invoke "std/io"

main = -> void
  a: int32_t = 1 + 2 * 3
  b: uint32_t = 4294967295
  io::println("#{a}")
  io::println("#{uint32_t::wrapping_add(b, b)}")
`,
      "normal",
    );
    expect(run.status).toBe(0);
    expect(run.stdout.trim()).toBe("7\n4294967294");
  });

  test("el desbordamiento sin signo hace panic y el wrap explícito no", () => {
    const run = ejecutar(
      `invoke "std/io"

main = -> void
  a: uint32_t = 4294967295
  uno: uint32_t = 1
  io::println("antes")
  io::println("#{a + uno}")
`,
      "unsigned",
    );
    expect(run.status).toBe(1);
    expect(run.stdout).toContain("antes");
    expect(run.stderr).toContain("desbordamiento en suma de enteros");
  });

  test("el desbordamiento con signo hace panic y conserva la salida previa", () => {
    const run = ejecutar(
      `invoke "std/io"

main = -> void
  x: int32_t = 2147483647
  io::println("antes")
  io::println("#{x + 1}")
`,
      "suma",
    );
    expect(run.status).toBe(1);
    expect(run.stdout).toContain("antes");
    expect(run.stderr).toContain("desbordamiento en suma de enteros");
  });

  test("dividir por cero hace panic", () => {
    const run = ejecutar(
      `invoke "std/io"

main = -> void
  x: int32_t = 10
  d: int32_t = 0
  io::println("#{x / d}")
`,
      "division",
    );
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("división por cero");
  });

  test("INT_MIN / -1 hace panic en vez de SIGFPE", () => {
    const run = ejecutar(
      `invoke "std/io"

main = -> void
  x: int32_t = -2147483647 - 1
  io::println("#{x / -1}")
`,
      "min_div",
    );
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("desbordamiento en división de enteros");
  });

  test("negar INT_MIN hace panic", () => {
    const run = ejecutar(
      `invoke "std/io"

main = -> void
  x: int32_t = -2147483647 - 1
  io::println("#{-x}")
`,
      "min_neg",
    );
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("desbordamiento en negación de enteros");
  });

  test("un desplazamiento fuera de rango hace panic", () => {
    const run = ejecutar(
      `invoke "std/io"

main = -> void
  x: int32_t = 1
  n = 32
  io::println("#{x << n}")
`,
      "shift",
    );
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("desplazamiento fuera de rango");
  });

  test("el desplazamiento a la derecha con signo redondea hacia abajo", () => {
    const run = ejecutar(
      `invoke "std/io"

main = -> void
  x: int32_t = -1
  io::println("#{x >> 1}")
`,
      "shift_neg",
    );
    expect(run.status).toBe(0);
    expect(run.stdout.trim()).toBe("-1");
  });
});

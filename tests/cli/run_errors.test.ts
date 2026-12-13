// F0: `pengu run` nunca debe fallar en silencio cuando el backend C++ no
// compila o el enlazador rechaza el plan nativo. El resultado del comando debe
// incluir el diagnóstico E08xx para que el usuario sepa qué arreglar.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse_args } from "../../src/cli/args.ts";
import { run_run } from "../../src/cli/run_command.ts";

describe("errores de `pengu run`", () => {
  test("--out no se ignora en silencio", () => {
    const dir = mkdtempSync(join(tmpdir(), "pengu-run-out-"));
    try {
      const source = join(dir, "main.pengu");
      writeFileSync(source, "main = ->\n  0\n");
      const result = run_run(parse_args(["run", source, "--out", join(dir, "program")]));
      expect(result.exit_code).toBe(1);
      expect(result.output).toContain("--out solo se aplica a `pengu build`");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("un compilador de C++ inexistente no oculta E0803", () => {
    const dir = mkdtempSync(join(tmpdir(), "pengu-run-compiler-"));
    try {
      const source = join(dir, "main.pengu");
      writeFileSync(
        source,
        ['invoke "std/io"', "", "main = -> void", '  io::println("ok")', ""].join("\n"),
      );
      const args = parse_args(["run", source, "--compiler", join(dir, "no-existe-gxx")]);
      const result = run_run(args);
      expect(result.exit_code).not.toBe(0);
      expect(result.output).toContain("E0803");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60000);

  test("un fallo del enlazador se muestra como E0811", () => {
    const dir = mkdtempSync(join(tmpdir(), "pengu-run-error-"));
    try {
      const source = join(dir, "main.pengu");
      writeFileSync(
        source,
        ['invoke "std/io"', "", "main = -> void", '  io::println("ok")', ""].join("\n"),
      );
      const args = parse_args(["run", source, "--link", "pengu_missing_library_f0"]);
      const result = run_run(args);
      expect(result.exit_code).not.toBe(0);
      expect(result.output).toContain("E0811");
      expect(result.output.length).toBeGreaterThan(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60000);
});

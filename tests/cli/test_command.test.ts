// Fase 6: `pengu test` descubre programas `*.test.pengu`, los ejecuta en
// orden y resume el resultado. Un archivo de prueba es un programa normal:
// compila y ejecuta con código 0 o cuenta como fallo.

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse_args } from "../../src/cli/args.ts";
import { COMMANDS, command_help, main_help } from "../../src/cli/help.ts";
import { run_test } from "../../src/cli/test_command.ts";

const PASSING = `invoke "std/test"

main = -> void
  test::is_true(true)
  test::equal<int>(2 + 2, 4)
`;

function project(): string {
  return mkdtempSync(join(tmpdir(), "pengu_test_cmd_"));
}

function write(root: string, path: string, text: string): void {
  const file = join(root, path);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, text);
}

function run(root: string, positionals: readonly string[] = []): { exit_code: number; output: string } {
  return run_test(parse_args(["test", ...positionals]), root);
}

describe("pengu test", () => {
  test("un programa de prueba que pasa termina en 0", () => {
    const root = project();
    try {
      write(root, "demo.test.pengu", PASSING);
      const result = run(root);
      expect(result.exit_code).toBe(0);
      expect(result.output).toContain("✓ demo.test.pengu");
      expect(result.output).toContain("1 pass / 0 fail");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60000);

  test("una aserción fallida termina en 1 y muestra el motivo", () => {
    const root = project();
    try {
      write(
        root,
        "falla.test.pengu",
        `invoke "std/test"

main = -> void
  test::equal<int>(1, 2, "uno no es dos")
`,
      );
      const result = run(root);
      expect(result.exit_code).toBe(1);
      expect(result.output).toContain("✗ falla.test.pengu");
      expect(result.output).toContain("uno no es dos");
      expect(result.output).toContain("0 pass / 1 fail");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60000);

  test("un error de compilación cuenta como test fallido", () => {
    const root = project();
    try {
      write(root, "roto.test.pengu", `main = -> void\n  valor: int = "no"\n`);
      const result = run(root);
      expect(result.exit_code).toBe(1);
      expect(result.output).toContain("✗ roto.test.pengu");
      expect(result.output).toContain("E0501");
      expect(result.output).toContain("0 pass / 1 fail");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60000);

  test("descubre en orden y no entra en los directorios ignorados", () => {
    const root = project();
    try {
      write(root, "a.test.pengu", PASSING);
      write(root, "tests/b.test.pengu", PASSING);
      const roto = `main = -> void\n  valor: int = "no"\n`;
      for (const ignored of [".git", ".pengu-cache", "node_modules", "dist"]) {
        write(root, join(ignored, "oculto.test.pengu"), roto);
      }

      const result = run(root);
      expect(result.exit_code).toBe(0);
      expect(result.output).toContain("2 pass / 0 fail");
      expect(result.output).not.toContain("oculto.test.pengu");

      const first = result.output.indexOf("✓ a.test.pengu");
      const second = result.output.indexOf("✓ tests/b.test.pengu");
      expect(first).toBeGreaterThanOrEqual(0);
      expect(second).toBeGreaterThan(first);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60000);

  test("sin archivos de prueba imprime 0 tests y sale con 0", () => {
    const root = project();
    try {
      const result = run(root);
      expect(result.exit_code).toBe(0);
      expect(result.output).toBe("0 tests");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60000);

  test("un directorio inexistente es un error de uso", () => {
    const root = project();
    try {
      const result = run(root, ["no-existe"]);
      expect(result.exit_code).toBe(1);
      expect(result.output).toContain("no existe el directorio");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60000);
});

describe("ayuda de `pengu test`", () => {
  test("el comando figura en la ayuda general y tiene ayuda propia", () => {
    expect(COMMANDS).toContain("test");
    expect(main_help()).toContain("pengu test");
    expect(command_help("test")).toContain("*.test.pengu");
    expect(command_help("test")).toContain("0 tests");
  });
});

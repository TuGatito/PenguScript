// `pengu fmt` comparte el formateador con el LSP: `--check` no escribe y
// devuelve 1 si algún archivo cambiaría; sin `--check` normaliza en su sitio.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse_args } from "../../src/cli/args.ts";
import { run_fmt } from "../../src/cli/fmt_command.ts";

const UNFORMATTED = "main = ->\n  -- dentro\n  if true\n    pass";

function project(): string {
  return mkdtempSync(join(tmpdir(), "pengu_fmt_cmd_"));
}

function write(root: string, path: string, text: string): string {
  const file = join(root, path);
  writeFileSync(file, text);
  return file;
}

function run(target: string, flags: readonly string[] = []): { exit_code: number; output: string } {
  return run_fmt(parse_args(["fmt", ...flags, target]));
}

describe("pengu fmt", () => {
  test("--check detecta un archivo sin formatear y no lo escribe", () => {
    const root = project();
    try {
      const file = write(root, "demo.pengu", UNFORMATTED);
      const result = run(root, ["--check"]);
      expect(result.exit_code).toBe(1);
      expect(result.output).toContain("demo.pengu");
      expect(readFileSync(file, "utf8")).toBe(UNFORMATTED);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("formatea en su sitio y la segunda pasada ya está limpia", () => {
    const root = project();
    try {
      const file = write(root, "demo.pengu", UNFORMATTED);
      const first = run(root);
      expect(first.exit_code).toBe(0);
      expect(readFileSync(file, "utf8")).toBe("main = ->\n  -- dentro\n  if true\n    pass\n");

      const second = run(root, ["--check"]);
      expect(second.exit_code).toBe(0);
      expect(second.output).toContain("1 archivo(s) ya formateados.");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("--check informa de todos los archivos pendientes", () => {
    const root = project();
    try {
      write(root, "uno.pengu", "x=1\n");
      write(root, "dos.pengu", "y=2");
      const result = run(root, ["--check"]);
      expect(result.exit_code).toBe(1);
      expect(result.output).toContain("uno.pengu");
      expect(result.output).toContain("dos.pengu");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

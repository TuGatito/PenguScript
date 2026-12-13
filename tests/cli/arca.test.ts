// F12.A: `pengu arca` lista y valida el catálogo sin generar archivos.

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse_args } from "../../src/cli/args.ts";
import { run_arca } from "../../src/cli/arca_command.ts";

function project(with_arca: boolean): string {
  const root = mkdtempSync(join(tmpdir(), "pengu_arca_cli_"));
  const manifest = [
    "[package]",
    'name = "demo"',
    'version = "0.1.0"',
    'entry = "src/main.pengu"',
    "",
    ...(with_arca ? ["[arca]", 'dir = "resources"'] : []),
    "",
  ].join("\n");
  writeFileSync(join(root, "pengu.toml"), manifest);
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "src", "main.pengu"), "main = -> void\n  0\n");
  mkdirSync(join(root, "resources"));
  writeFileSync(join(root, "resources", "hello.txt"), "hola");
  writeFileSync(join(root, "resources", "logo.bin"), Buffer.from([0, 1, 2]));
  return root;
}

function run(root: string, argv: readonly string[]) {
  return run_arca(parse_args(["arca", ...argv]), root);
}

describe("pengu arca", () => {
  test("lista los recursos", () => {
    const result = run(project(true), ["list"]);
    expect(result.exit_code).toBe(0);
    expect(result.output).toContain("hello.txt");
    expect(result.output).toContain("logo.bin");
    expect(result.output).toContain("digest:");
  });

  test("--json es estable y parseable", () => {
    const result = run(project(true), ["list", "--json"]);
    expect(result.exit_code).toBe(0);
    const data = JSON.parse(result.output);
    expect(data.ok).toBe(true);
    expect(data.compress).toBe("none");
    expect(data.count).toBe(2);
    expect(data.assets.map((asset: { name: string }) => asset.name)).toEqual(["hello.txt", "logo.bin"]);
  });

  test("check valida y muestra el digest", () => {
    const result = run(project(true), ["check"]);
    expect(result.exit_code).toBe(0);
    expect(result.output).toContain("✓ 2 recurso(s)");
    expect(result.output).toContain("compresión none");
    expect(result.output).toMatch(/digest [0-9a-f]{64}/);
  });

  test("un proyecto sin [arca] falla con una pista", () => {
    const result = run(project(false), ["list"]);
    expect(result.exit_code).toBe(1);
    expect(result.output).toContain("[arca]");
  });

  test("una acción desconocida falla", () => {
    const result = run(project(true), ["generate"]);
    expect(result.exit_code).toBe(1);
    expect(result.output).toContain("list|check");
  });

  test("--json solo vale para list", () => {
    const result = run(project(true), ["check", "--json"]);
    expect(result.exit_code).toBe(1);
    expect(result.output).toContain("--json");
  });
});

// El CLI no puede caer en silencio a main.pengu cuando el manifiesto existe
// pero está mal: el error de pengu.toml es el diagnóstico, no E0005.

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const root = new URL("../..", import.meta.url).pathname;

interface CliResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function run_cli(cwd: string, argv: readonly string[]): CliResult {
  const result = spawnSync("bun", ["run", join(root, "src/main.ts"), ...argv], { cwd, encoding: "utf8" });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function project(manifest: string): string {
  const dir = mkdtempSync(join(tmpdir(), "pengu_manifest_"));
  writeFileSync(join(dir, "pengu.toml"), manifest);
  writeFileSync(join(dir, "main.pengu"), 'invoke "std/io"\n\nmain = ->\n  io::println("hola")\n');
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src", "app.pengu"), 'invoke "std/io"\n\nmain = ->\n  io::println("app")\n');
  return dir;
}

describe("manifiesto en el CLI", () => {
  test("check --json reporta E0310 y no compila main.pengu", () => {
    const dir = project('[package]\nname = "demo"\nversion = "0.1.0"\n');
    const result = run_cli(dir, ["check", "--json"]);
    expect(result.status).toBe(1);
    const payload = JSON.parse(result.stdout) as {
      ok: boolean;
      diagnostics: readonly { code: string; line: number; file: string }[];
    };
    expect(payload.ok).toBe(false);
    expect(payload.diagnostics.map((item) => item.code)).toContain("E0310");
    expect(payload.diagnostics[0]?.file.endsWith("pengu.toml")).toBe(true);
    expect(payload.diagnostics[0]?.line).toBe(1);
  });

  test("check sin --json pinta el caret del manifiesto", () => {
    const dir = project('[package]\nname = "demo"\nversion = "1"\nentry = "src/app.pengu"\n');
    const result = run_cli(dir, ["check"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("pengu.toml:3");
    expect(result.stderr).toContain("E0310");
    expect(result.stderr).toContain("^");
  });

  test("un TOML roto se reporta con E0309", () => {
    const dir = project('[package\nname = "demo"\n');
    const result = run_cli(dir, ["check", "--json"]);
    expect(result.status).toBe(1);
    const payload = JSON.parse(result.stdout) as { diagnostics: readonly { code: string }[] };
    expect(payload.diagnostics.map((item) => item.code)).toContain("E0309");
  });

  test("build falla con el diagnóstico del manifiesto", () => {
    const dir = project('[package]\nname = "demo"\nversion = "0.1.0"\n');
    const result = run_cli(dir, ["build"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("E0310");
    expect(result.stderr).toContain("pengu.toml:1");
  });

  test("run falla con el diagnóstico del manifiesto", () => {
    const dir = project('[package]\nname = "demo"\nversion = "0.1.0"\n');
    const result = run_cli(dir, ["run"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("E0310");
  });

  test("un manifiesto válido usa su propio entry", () => {
    const dir = project('[package]\nname = "demo"\nversion = "0.1.0"\nentry = "src/app.pengu"\n');
    const result = run_cli(dir, ["check", "--json"]);
    expect(result.status).toBe(0);
    const payload = JSON.parse(result.stdout) as { ok: boolean; diagnostics: readonly unknown[] };
    expect(payload.ok).toBe(true);
    expect(payload.diagnostics).toEqual([]);
  });
});

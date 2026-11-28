// E2E del comando install: lock, frozen, force y errores del manifiesto.

import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { parse_args } from "../../src/cli/args.ts";
import { run_install } from "../../src/cli/install_command.ts";

const previous_cache = process.env.PENGU_CACHE_DIR;

afterAll(() => {
  if (previous_cache === undefined) delete process.env.PENGU_CACHE_DIR;
  else process.env.PENGU_CACHE_DIR = previous_cache;
});

function git(args: readonly string[], cwd: string): void {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
}

function setup(): { root: string; cache: string } {
  const base = mkdtempSync(join(tmpdir(), "pengu_install_e2e_"));
  const repo = join(base, "dep");
  mkdirSync(join(repo, "src"), { recursive: true });
  writeFileSync(
    join(repo, "pengu.toml"),
    '[package]\nname = "dep"\nversion = "0.1.0"\ntype = "lib"\nkind = "pengu"\nentry = "src/lib.pengu"\n',
  );
  writeFileSync(join(repo, "src", "lib.pengu"), "realm dep\n\nsumar = (a: int, b: int) -> int\n  a + b\n");
  git(["init", "-q"], repo);
  git(["add", "."], repo);
  git(["-c", "user.name=Pengu", "-c", "user.email=pengu@example.com", "commit", "-qm", "init"], repo);
  git(["tag", "v1.0.0"], repo);

  const root = join(base, "app");
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(
    join(root, "pengu.toml"),
    [
      "[package]",
      'name = "app"',
      'version = "0.1.0"',
      'type = "bin"',
      'kind = "pengu"',
      'entry = "src/main.pengu"',
      "",
      "[dependencies.dep]",
      'git = "' + pathToFileURL(repo).href + '"',
      'ref = "v1.0.0"',
      "",
    ].join("\n"),
  );
  writeFileSync(join(root, "src", "main.pengu"), 'invoke "std/io"\n\nmain = ->\n  io::println("ok")\n');

  const cache = join(base, "cache");
  process.env.PENGU_CACHE_DIR = cache;
  return { root, cache };
}

describe("pengu install E2E", () => {
  test("genera el lock, lo verifica y falla con --frozen ante deriva", () => {
    const { root } = setup();
    const first = run_install(parse_args(["install"]), root);
    expect(first.exit_code).toBe(0);
    expect(first.output).toContain("pengu.lock actualizado");
    expect(existsSync(join(root, "pengu.lock"))).toBe(true);

    const frozen = run_install(parse_args(["install", "--frozen"]), root);
    expect(frozen.exit_code).toBe(0);
    expect(frozen.output).toContain("al día");

    writeFileSync(join(root, "pengu.toml"), readFileSync(join(root, "pengu.toml"), "utf8") + "\n# cambio\n");
    const drifted = run_install(parse_args(["install", "--frozen"]), root);
    expect(drifted.exit_code).toBe(1);
    expect(drifted.output).toContain("E0312");

    const repaired = run_install(parse_args(["install", "--force"]), root);
    expect(repaired.exit_code).toBe(0);
  }, 60000);

  test("un manifiesto inválido se pinta con su caret", () => {
    const { root } = setup();
    writeFileSync(join(root, "pengu.toml"), "[package]\nname = \"app\"\nversion = \"0.1.0\"\n");
    const result = run_install(parse_args(["install"]), root);
    expect(result.exit_code).toBe(1);
    expect(result.output).toContain("E0310");
    expect(result.output).toContain("falta");
  });
});

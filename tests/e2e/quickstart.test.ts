// F8: recorrido real new → add → install --frozen → run con un repo local.

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

const root = new URL("../..", import.meta.url).pathname;

function run_cli(cwd: string, argv: readonly string[], cache: string): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync("bun", ["run", join(root, "src/main.ts"), ...argv], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, PENGU_CACHE_DIR: cache },
  });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function write(path: string, text: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}

function git(args: readonly string[], cwd: string): void {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
}

describe("quickstart de paquetes", () => {
  test("crea, añade, instala con --frozen y ejecuta", () => {
    const base = mkdtempSync(join(tmpdir(), "pengu_quickstart_"));
    const cache = join(base, "cache");
    const repo = join(base, "demo");
    write(
      join(repo, "pengu.toml"),
      '[package]\nname = "demo"\nversion = "0.1.0"\ntype = "lib"\nkind = "pengu"\nentry = "src/lib.pengu"\n',
    );
    write(join(repo, "src", "lib.pengu"), "realm demo\n\nsumar = (a: int, b: int) -> int\n  a + b\n");
    git(["init", "-q"], repo);
    git(["add", "."], repo);
    git(["-c", "user.name=Pengu", "-c", "user.email=pengu@example.com", "commit", "-qm", "init"], repo);
    git(["tag", "v1.0.0"], repo);

    const apps = join(base, "apps");
    mkdirSync(apps, { recursive: true });
    const created = run_cli(apps, ["new", "app"], cache);
    expect(created.status).toBe(0);
    const app = join(apps, "app");

    const spec = pathToFileURL(repo).href + "#v1.0.0";
    const added = run_cli(app, ["add", spec], cache);
    expect(added.status).toBe(0);
    expect(readFileSync(join(app, "pengu.toml"), "utf8")).toContain("[dependencies.demo]");
    const lock = readFileSync(join(app, "pengu.lock"), "utf8");

    const added_again = run_cli(app, ["add", spec], cache);
    expect(added_again.status).toBe(0);
    expect(readFileSync(join(app, "pengu.lock"), "utf8")).toBe(lock);

    const frozen = run_cli(app, ["install", "--frozen"], cache);
    expect(frozen.status).toBe(0);

    write(
      join(app, "src", "main.pengu"),
      'invoke "std/io"\ninvoke "demo"\n\nmain = ->\n  io::println("#{demo::sumar(2, 3)}")\n',
    );
    const run = run_cli(app, ["run"], cache);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("5");
  }, 120000);
});

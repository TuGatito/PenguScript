// Registro estático: formato determinista, publish idempotente y conflictos.

import { describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { tree_checksum } from "../../src/packages/checksum.ts";
import { publish_project, yank_project } from "../../src/packages/publish.ts";
import {
  format_registry_index,
  load_registry,
  sort_registry_entries,
} from "../../src/packages/registry.ts";
import { parse_args } from "../../src/cli/args.ts";
import { run_publish } from "../../src/cli/publish_command.ts";
import { run_yank } from "../../src/cli/yank_command.ts";

function temp(): string {
  return mkdtempSync(join(tmpdir(), "pengu_registry_"));
}

function git(args: readonly string[], cwd: string): string {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error("git falló: " + result.stderr);
  return result.stdout.trim();
}

interface Repo {
  readonly path: string;
  readonly commit: string;
}

function make_repo(base: string, origin: string | undefined, version = "1.0.0"): Repo {
  const path = join(base, "demo");
  mkdirSync(join(path, "src"), { recursive: true });
  writeFileSync(
    join(path, "pengu.toml"),
    [
      "[package]",
      'name = "demo"',
      'version = "' + version + '"',
      'type = "lib"',
      'kind = "pengu"',
      'entry = "src/lib.pengu"',
      "",
    ].join("\n"),
  );
  writeFileSync(join(path, "src", "lib.pengu"), "realm demo\n\ndoble = (x: int) -> int\n  x * 2\n");
  git(["init", "-q"], path);
  if (origin !== undefined) git(["remote", "add", "origin", origin], path);
  git(["add", "."], path);
  git(["-c", "user.name=Pengu", "-c", "user.email=pengu@example.com", "commit", "-qm", "init"], path);
  git(["tag", "v" + version], path);
  return { path, commit: git(["rev-parse", "HEAD"], path) };
}

describe("registro estático", () => {
  test("publica un índice determinista sin rutas del registro ni temporales", () => {
    const base = temp();
    const repo = make_repo(base, "https://example.invalid/demo");
    const registry = join(base, "registry");

    const first = publish_project(repo.path, registry);
    expect(first.ok).toBe(true);
    const index = readFileSync(join(registry, "index.json"), "utf8");
    const expected =
      JSON.stringify(
        {
          schema: 1,
          packages: [
            {
              name: "demo",
              version: "1.0.0",
              source: "https://example.invalid/demo",
              commit: repo.commit,
              tag: "v1.0.0",
              subpath: ".",
              checksum: tree_checksum(repo.path),
              yanked: false,
            },
          ],
        },
        null,
        2,
      ) + "\n";
    expect(index).toBe(expected);
    expect(index).not.toContain(base);
    expect(index).not.toContain(registry);
    expect(index).not.toContain(".tmp");

    const second = publish_project(repo.path, registry);
    expect(second.ok).toBe(true);
    expect(second.output).toContain("mismo checksum");
    expect(readFileSync(join(registry, "index.json"), "utf8")).toBe(index);
  });

  test("un paquete en un subdirectorio publica su subpath y su checksum", () => {
    const base = temp();
    const repo = join(base, "mono");
    const sub = join(repo, "packages", "demo");
    mkdirSync(join(sub, "src"), { recursive: true });
    writeFileSync(join(repo, "README.md"), "mono\n");
    writeFileSync(
      join(sub, "pengu.toml"),
      '[package]\nname = "demo"\nversion = "1.0.0"\ntype = "lib"\nkind = "pengu"\nentry = "src/lib.pengu"\n',
    );
    writeFileSync(join(sub, "src", "lib.pengu"), "realm demo\n");
    git(["init", "-q"], repo);
    git(["remote", "add", "origin", "https://example.invalid/mono"], repo);
    git(["add", "."], repo);
    git(["-c", "user.name=Pengu", "-c", "user.email=pengu@example.com", "commit", "-qm", "init"], repo);
    git(["tag", "v1.0.0"], sub);

    const registry = join(base, "registry");
    const published = publish_project(sub, registry);
    expect(published.ok).toBe(true);
    const loaded = load_registry(registry);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.index.entries[0]?.subpath).toBe("packages/demo");
    expect(loaded.index.entries[0]?.checksum).toBe(tree_checksum(sub));
  });

  test("republicar la misma versión con otro checksum falla con E0324", () => {
    const base = temp();
    const repo = make_repo(base, pathToFileURL(join(base, "demo")).href);
    const registry = join(base, "registry");
    expect(publish_project(repo.path, registry).ok).toBe(true);

    appendFileSync(join(repo.path, "src", "lib.pengu"), "\n-- cambio\n");
    git(["add", "."], repo.path);
    git(["-c", "user.name=Pengu", "-c", "user.email=pengu@example.com", "commit", "-qm", "cambio"], repo.path);
    const conflict = publish_project(repo.path, registry);
    expect(conflict.ok).toBe(false);
    expect(conflict.output).toContain("E0324");
    expect(conflict.output).toContain("otro checksum");
  });

  test("un repositorio sucio no se publica", () => {
    const base = temp();
    const repo = make_repo(base, "https://example.invalid/demo");
    writeFileSync(join(repo.path, "nota.txt"), "sin commit\n");
    const result = publish_project(repo.path, join(base, "registry"));
    expect(result.ok).toBe(false);
    expect(result.output).toContain("E0324");
    expect(result.output).toContain("no está limpio");
  });

  test("sin remoto origin falla con E0324", () => {
    const base = temp();
    const repo = make_repo(base, undefined);
    const result = publish_project(repo.path, join(base, "registry"));
    expect(result.ok).toBe(false);
    expect(result.output).toContain("E0324");
    expect(result.output).toContain("origin");
  });

  test("los comandos publish y yank comparten el registro", () => {
    const base = temp();
    const repo = make_repo(base, pathToFileURL(join(base, "demo")).href);
    const registry = join(base, "registry");
    const published = run_publish(parse_args(["publish", "--registry", registry]), repo.path);
    expect(published.exit_code).toBe(0);

    const yanked = run_yank(parse_args(["yank", "demo@1.0.0", "--registry", registry]), repo.path);
    expect(yanked.exit_code).toBe(0);
    expect(yanked.output).toContain("yanked");
    const loaded = load_registry(registry);
    expect(loaded.ok).toBe(true);
    if (loaded.ok) expect(loaded.index.entries[0]?.yanked).toBe(true);

    const again = yank_project(repo.path, registry, "demo", "1.0.0");
    expect(again.ok).toBe(true);
    expect(again.output).toContain("ya estaba");
    const missing = yank_project(repo.path, registry, "demo", "9.9.9");
    expect(missing.ok).toBe(false);
    expect(missing.output).toContain("E0325");
  });

  test("el formato ordena por nombre y versión y rechaza duplicados", () => {
    const base = temp();
    const registry = join(base, "registry");
    const source = "https://example.invalid/demo";
    const checksum = "sha256:" + "1".repeat(64);
    const commit = "a".repeat(40);
    const text = JSON.stringify({
      schema: 1,
      packages: [
        { name: "zeta", version: "1.0.0", source, commit, subpath: ".", checksum, yanked: false },
        { name: "alfa", version: "2.0.0", source, commit, subpath: ".", checksum, yanked: false },
        { name: "alfa", version: "1.0.0", source, commit, subpath: ".", checksum, yanked: false },
      ],
    });
    mkdirSync(registry, { recursive: true });
    writeFileSync(join(registry, "index.json"), text);
    const loaded = load_registry(registry);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.index.entries.map((entry) => entry.name + "@" + entry.version)).toEqual([
      "alfa@1.0.0",
      "alfa@2.0.0",
      "zeta@1.0.0",
    ]);
    const sorted = format_registry_index({ schema: 1, entries: sort_registry_entries(loaded.index.entries) });
    expect(sorted.indexOf("alfa")).toBeLessThan(sorted.indexOf("zeta"));

    writeFileSync(
      join(registry, "index.json"),
      JSON.stringify({
        schema: 1,
        packages: [
          { name: "alfa", version: "1.0.0", source, commit, subpath: ".", checksum, yanked: false },
          { name: "alfa", version: "1.0.0", source, commit, subpath: ".", checksum, yanked: false },
        ],
      }),
    );
    const duplicate = load_registry(registry);
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) expect(duplicate.code).toBe("E0321");
  });
});

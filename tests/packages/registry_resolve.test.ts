// E2E local: publicar versiones en un registro estático y resolverlas por rango.

import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { run_check } from "../../src/cli/check_command.ts";
import { install_project } from "../../src/packages/install.ts";
import { parse_lock } from "../../src/packages/lock.ts";
import { publish_project, yank_project } from "../../src/packages/publish.ts";

function temp(): string {
  return mkdtempSync(join(tmpdir(), "pengu_registry_resolve_"));
}

function git(args: readonly string[], cwd: string): string {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error("git falló: " + result.stderr);
  return result.stdout.trim();
}

interface Fixture {
  readonly base: string;
  readonly repo: string;
  readonly registry: string;
  readonly cache: string;
}

function write_manifest(repo: string, version: string): void {
  writeFileSync(
    join(repo, "pengu.toml"),
    [
      "[package]",
      'name = "mi-lib"',
      'version = "' + version + '"',
      'type = "lib"',
      'kind = "pengu"',
      'entry = "src/lib.pengu"',
      "",
    ].join("\n"),
  );
}

function publish_version(fixture: Fixture, version: string): void {
  write_manifest(fixture.repo, version);
  writeFileSync(
    join(fixture.repo, "src", "lib.pengu"),
    "realm mi_lib\n\nsumar = (a: int, b: int) -> int\n  a + b + " + version.replace(/\./g, "") + "\n",
  );
  git(["add", "."], fixture.repo);
  git(["-c", "user.name=Pengu", "-c", "user.email=pengu@example.com", "commit", "-qm", "v" + version], fixture.repo);
  git(["tag", "v" + version], fixture.repo);
  const published = publish_project(fixture.repo, fixture.registry);
  if (!published.ok) throw new Error(published.output);
}

let root_counter = 0;

function make_root(fixture: Fixture, fields: readonly string[], registry = true): string {
  root_counter += 1;
  const root = join(fixture.base, "app-" + root_counter);
  mkdirSync(join(root, "src"), { recursive: true });
  const lines = [
    "[package]",
    'name = "app"',
    'version = "0.1.0"',
    'type = "bin"',
    'kind = "pengu"',
    'entry = "src/main.pengu"',
    "",
  ];
  if (registry) {
    lines.push("[registry]", 'url = "' + pathToFileURL(fixture.registry).href + '"', "");
  }
  lines.push("[dependencies.mi-lib]", ...fields, "");
  writeFileSync(join(root, "pengu.toml"), lines.join("\n"));
  writeFileSync(
    join(root, "src", "main.pengu"),
    'invoke "std/io"\ninvoke "mi-lib"\n\nmain = ->\n  io::println("#{mi_lib::sumar(2, 3)}")\n',
  );
  return root;
}

function setup(): Fixture {
  const base = temp();
  const repo = join(base, "mi-lib");
  const registry = join(base, "registry");
  mkdirSync(join(repo, "src"), { recursive: true });
  write_manifest(repo, "1.0.0");
  writeFileSync(join(repo, "src", "lib.pengu"), "realm mi_lib\n\nsumar = (a: int, b: int) -> int\n  a + b\n");
  git(["init", "-q"], repo);
  git(["remote", "add", "origin", pathToFileURL(repo).href], repo);
  git(["add", "."], repo);
  git(["-c", "user.name=Pengu", "-c", "user.email=pengu@example.com", "commit", "-qm", "v1.0.0"], repo);
  git(["tag", "v1.0.0"], repo);
  const fixture: Fixture = { base, repo, registry, cache: join(base, "cache") };
  const first = publish_project(repo, registry);
  if (!first.ok) throw new Error(first.output);
  publish_version(fixture, "1.2.0");
  return fixture;
}

function lock_package(root: string) {
  const text = readFileSync(join(root, "pengu.lock"), "utf8");
  const parsed = parse_lock(join(root, "pengu.lock"), text);
  if (!parsed.ok) throw new Error(parsed.diagnostics.map((item) => item.message).join("\n"));
  const pkg = [...parsed.lock.packages.values()][0];
  if (pkg === undefined) throw new Error("el lock no tiene paquetes");
  return { text, pkg };
}

function index_entries(registry: string): Array<Record<string, unknown>> {
  const raw = JSON.parse(readFileSync(join(registry, "index.json"), "utf8")) as {
    packages: Array<Record<string, unknown>>;
  };
  return raw.packages;
}

describe("resolución desde registro estático", () => {
  test("publish + install elige la mayor, verifica checksum y escribe el lock", () => {
    const fixture = setup();
    const root = make_root(fixture, ['version = "^1.0.0"']);
    const installed = install_project(root, { frozen: false, force: false, cache: fixture.cache });
    expect(installed.ok).toBe(true);
    if (!installed.ok) throw new Error(installed.output);

    const { text, pkg } = lock_package(root);
    const entry = index_entries(fixture.registry).find(
      (item) => item.name === "mi-lib" && item.version === "1.2.0",
    );
    expect(entry).toBeDefined();
    expect(pkg.version).toBe("1.2.0");
    expect(pkg.ref).toBe("v1.2.0");
    expect(pkg.source).toBe(pathToFileURL(fixture.repo).href);
    expect(pkg.commit).toBe(entry?.commit as string);
    expect(pkg.checksum).toBe(entry?.checksum as string);
    expect(pkg.registry).toBe(pathToFileURL(fixture.registry).href);
    expect(text).toContain('registry = "' + pathToFileURL(fixture.registry).href + '"');
    expect(text).toContain('version = "1.2.0"');

    const entry_file = join(root, "src", "main.pengu");
    const previous_cache = process.env.PENGU_CACHE_DIR;
    process.env.PENGU_CACHE_DIR = fixture.cache;
    try {
      expect(run_check([entry_file], { target: "cpp" }).exit_code).toBe(0);
      expect(run_check([entry_file], { target: "js" }).exit_code).toBe(0);
    } finally {
      if (previous_cache === undefined) delete process.env.PENGU_CACHE_DIR;
      else process.env.PENGU_CACHE_DIR = previous_cache;
    }
  }, 60000);

  test("las versiones yanked se ignoran y un rango exacto yanked falla con E0322", () => {
    const fixture = setup();
    const yanked = yank_project(fixture.base, fixture.registry, "mi-lib", "1.2.0");
    expect(yanked.ok).toBe(true);

    const root = make_root(fixture, ['version = "^1.0.0"']);
    const installed = install_project(root, { frozen: false, force: false, cache: fixture.cache });
    expect(installed.ok).toBe(true);
    if (!installed.ok) throw new Error(installed.output);
    expect(lock_package(root).pkg.version).toBe("1.0.0");

    const exact = make_root(fixture, ['version = "1.2.0"']);
    const result = install_project(exact, { frozen: false, force: false, cache: fixture.cache });
    expect(result.ok).toBe(false);
    expect(result.output).toContain("E0322");
    expect(result.output).toContain("yanked");
  });

  test("un checksum manipulado falla con E0323 antes de escribir el lock", () => {
    const fixture = setup();
    const path = join(fixture.registry, "index.json");
    const raw = JSON.parse(readFileSync(path, "utf8")) as { packages: Array<Record<string, unknown>> };
    for (const entry of raw.packages) {
      if (entry.name === "mi-lib" && entry.version === "1.2.0") {
        entry.checksum = "sha256:" + "0".repeat(64);
      }
    }
    writeFileSync(path, JSON.stringify(raw, null, 2) + "\n");
    const root = make_root(fixture, ['version = "^1.0.0"']);

    const result = install_project(root, { frozen: false, force: false, cache: fixture.cache });
    expect(result.ok).toBe(false);
    expect(result.output).toContain("E0323");
    expect(result.output).toContain("checksum");
    expect(existsSync(join(root, "pengu.lock"))).toBe(false);
  });

  test("registro ausente, ruta ausente, paquete ausente y rango sin versión son claros", () => {
    const fixture = setup();

    const without_registry = make_root(fixture, ['version = "^1.0.0"'], false);
    const missing_config = install_project(without_registry, {
      frozen: false,
      force: false,
      cache: fixture.cache,
    });
    expect(missing_config.ok).toBe(false);
    expect(missing_config.output).toContain("E0320");
    expect(missing_config.output).toContain("[registry]");

    const missing_path = make_root(fixture, ['version = "^1.0.0"']);
    writeFileSync(
      join(missing_path, "pengu.toml"),
      '[package]\nname = "app"\nversion = "0.1.0"\nentry = "src/main.pengu"\n\n[registry]\nurl = "' +
        pathToFileURL(join(fixture.base, "no-existe")).href +
        '"\n\n[dependencies.mi-lib]\nversion = "^1.0.0"\n',
    );
    const no_index = install_project(missing_path, { frozen: false, force: false, cache: fixture.cache });
    expect(no_index.ok).toBe(false);
    expect(no_index.output).toContain("E0320");

    const absent_root = make_root(fixture, ['version = "^1.0.0"']);
    writeFileSync(
      join(absent_root, "pengu.toml"),
      readFileSync(join(absent_root, "pengu.toml"), "utf8").replace(
        "[dependencies.mi-lib]",
        "[dependencies.otro]",
      ),
    );
    const absent = install_project(absent_root, { frozen: false, force: false, cache: fixture.cache });
    expect(absent.ok).toBe(false);
    expect(absent.output).toContain("E0322");
    expect(absent.output).toContain("no existe");

    const no_match = make_root(fixture, ['version = "^3.0.0"']);
    const range = install_project(no_match, { frozen: false, force: false, cache: fixture.cache });
    expect(range.ok).toBe(false);
    expect(range.output).toContain("E0322");
    expect(range.output).toContain("ninguna versión");
  });

  test("el lock es reproducible y --frozen lo verifica sin registro", () => {
    const fixture = setup();
    const root = make_root(fixture, ['version = "~1.0.0"']);
    expect(install_project(root, { frozen: false, force: false, cache: fixture.cache }).ok).toBe(true);
    const first = readFileSync(join(root, "pengu.lock"), "utf8");
    rmSync(join(root, "pengu.lock"));
    expect(install_project(root, { frozen: false, force: false, cache: fixture.cache }).ok).toBe(true);
    expect(readFileSync(join(root, "pengu.lock"), "utf8")).toBe(first);
    const frozen = install_project(root, { frozen: true, force: false, cache: fixture.cache });
    expect(frozen.ok).toBe(true);
    expect(frozen.output).toContain("al día");
  });
});

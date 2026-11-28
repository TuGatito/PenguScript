// Caché Git e instalación: mirrors, checkouts, lock, frozen y checksums.

import { describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { checkout_path } from "../../src/packages/cache.ts";
import { install_project } from "../../src/packages/install.ts";
import { parse_lock } from "../../src/packages/lock.ts";

function temp(): string {
  return mkdtempSync(join(tmpdir(), "pengu_pkg_"));
}

function git(args: readonly string[], cwd: string): string {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error("git falló: " + result.stderr);
  return result.stdout;
}

interface Repo {
  readonly path: string;
  readonly url: string;
}

function make_repo(base: string, name = "dep", extra = ""): Repo {
  const path = join(base, name);
  mkdirSync(join(path, "src"), { recursive: true });
  const manifest = [
    "[package]",
    'name = "' + name + '"',
    'version = "0.1.0"',
    'type = "lib"',
    'kind = "pengu"',
    'entry = "src/lib.pengu"',
    extra,
    "",
  ].join("\n");
  const source = "realm " + name.replace(/-/g, "_") + "\n\nsumar = (a: int, b: int) -> int\n  a + b\n";
  writeFileSync(join(path, "pengu.toml"), manifest);
  writeFileSync(join(path, "src", "lib.pengu"), source);
  git(["init", "-q"], path);
  git(["add", "."], path);
  git(["-c", "user.name=Pengu", "-c", "user.email=pengu@example.com", "commit", "-qm", "init"], path);
  git(["tag", "v1.0.0"], path);
  return { path, url: pathToFileURL(path).href };
}

function add_dependency(repo: Repo, alias: string, url: string): void {
  appendFileSync(
    join(repo.path, "pengu.toml"),
    "\n[dependencies." + alias + "]\ngit = \"" + url + "\"\nref = \"v1.0.0\"\n",
  );
  git(["add", "."], repo.path);
  git(["-c", "user.name=Pengu", "-c", "user.email=pengu@example.com", "commit", "--amend", "-qm", "dep"], repo.path);
  git(["tag", "-f", "v1.0.0"], repo.path);
}

function second_commit(repo: Repo): void {
  appendFileSync(join(repo.path, "src", "lib.pengu"), "\n-- v2\n");
  git(["add", "."], repo.path);
  git(["-c", "user.name=Pengu", "-c", "user.email=pengu@example.com", "commit", "-qm", "v2"], repo.path);
  git(["tag", "v2.0.0"], repo.path);
}

function make_root(base: string, url: string, dependency = "dep"): string {
  const root = join(base, "app");
  mkdirSync(join(root, "src"), { recursive: true });
  const manifest = [
    "[package]",
    'name = "app"',
    'version = "0.1.0"',
    'type = "bin"',
    'kind = "pengu"',
    'entry = "src/main.pengu"',
    "",
    "[dependencies." + dependency + "]",
    'git = "' + url + '"',
    'ref = "v1.0.0"',
    "",
  ].join("\n");
  writeFileSync(join(root, "pengu.toml"), manifest);
  writeFileSync(join(root, "src", "main.pengu"), 'invoke "std/io"\n\nmain = ->\n  io::println("ok")\n');
  return root;
}

function lock_of(root: string) {
  const text = readFileSync(join(root, "pengu.lock"), "utf8");
  const parsed = parse_lock(join(root, "pengu.lock"), text);
  if (!parsed.ok) throw new Error(parsed.diagnostics.map((item) => item.message).join("\n"));
  return { text, lock: parsed.lock };
}

describe("caché Git e install", () => {
  test("instala, reutiliza el checkout y escribe el lock una sola vez", () => {
    const base = temp();
    const repo = make_repo(base);
    const root = make_root(base, repo.url);
    const cache = join(base, "cache");

    const first = install_project(root, { frozen: false, force: false, cache });
    expect(first.ok).toBe(true);
    expect(first.output).toContain("1 paquete");
    const { text, lock } = lock_of(root);
    const pkg = [...lock.packages.values()][0];
    expect(pkg?.name).toBe("dep");
    expect(pkg?.ref).toBe("v1.0.0");
    expect(pkg?.commit).toHaveLength(40);
    expect(pkg?.checksum.startsWith("sha256:")).toBe(true);
    expect(existsSync(checkout_path(pkg?.commit ?? "", pkg?.subpath ?? ".", cache))).toBe(true);

    const second = install_project(root, { frozen: false, force: false, cache });
    expect(second.ok).toBe(true);
    expect(second.output).toContain("al día");
    expect(readFileSync(join(root, "pengu.lock"), "utf8")).toBe(text);
  });

  test("--frozen funciona sin el repositorio remoto", () => {
    const base = temp();
    const repo = make_repo(base);
    const root = make_root(base, repo.url);
    const cache = join(base, "cache");
    expect(install_project(root, { frozen: false, force: false, cache }).ok).toBe(true);
    rmSync(repo.path, { recursive: true, force: true });

    const frozen = install_project(root, { frozen: true, force: false, cache });
    expect(frozen.ok).toBe(true);
    expect(frozen.output).toContain("al día");
  });

  test("--frozen detecta que el manifiesto cambió", () => {
    const base = temp();
    const repo = make_repo(base);
    const root = make_root(base, repo.url);
    const cache = join(base, "cache");
    expect(install_project(root, { frozen: false, force: false, cache }).ok).toBe(true);
    appendFileSync(join(root, "pengu.toml"), "\n# cambio\n");

    const frozen = install_project(root, { frozen: true, force: false, cache });
    expect(frozen.ok).toBe(false);
    expect(frozen.output).toContain("E0312");
    expect(install_project(root, { frozen: false, force: false, cache }).ok).toBe(true);
  });

  test("detecta un checkout manipulado y --force lo repara", () => {
    const base = temp();
    const repo = make_repo(base);
    const root = make_root(base, repo.url);
    const cache = join(base, "cache");
    expect(install_project(root, { frozen: false, force: false, cache }).ok).toBe(true);
    const { lock } = lock_of(root);
    const pkg = [...lock.packages.values()][0];
    const checkout = checkout_path(pkg?.commit ?? "", pkg?.subpath ?? ".", cache);
    appendFileSync(join(checkout, "src", "lib.pengu"), "\n-- roto\n");

    const broken = install_project(root, { frozen: false, force: false, cache });
    expect(broken.ok).toBe(false);
    expect(broken.output).toContain("E0312");
    expect(broken.output).toContain("--force");

    const fixed = install_project(root, { frozen: false, force: true, cache });
    expect(fixed.ok).toBe(true);
    expect(install_project(root, { frozen: false, force: false, cache }).ok).toBe(true);
  });

  test("--frozen sin lock y con checkout ausente falla", () => {
    const base = temp();
    const repo = make_repo(base);
    const root = make_root(base, repo.url);
    const cache = join(base, "cache");
    const no_lock = install_project(root, { frozen: true, force: false, cache });
    expect(no_lock.ok).toBe(false);
    expect(no_lock.output).toContain("E0312");

    expect(install_project(root, { frozen: false, force: false, cache }).ok).toBe(true);
    const { lock } = lock_of(root);
    const pkg = [...lock.packages.values()][0];
    rmSync(checkout_path(pkg?.commit ?? "", pkg?.subpath ?? ".", cache), { recursive: true, force: true });
    const missing = install_project(root, { frozen: true, force: false, cache });
    expect(missing.ok).toBe(false);
    expect(missing.output).toContain("E0312");
  });

  test("resuelve dependencias transitivas y las guarda por paquete", () => {
    const base = temp();
    const util = make_repo(base, "util");
    const dep = make_repo(
      base,
      "dep",
      '[dependencies.util]\ngit = "' + util.url + '"\nref = "v1.0.0"',
    );
    const root = make_root(base, dep.url);
    const cache = join(base, "cache");
    const result = install_project(root, { frozen: false, force: false, cache });
    expect(result.ok).toBe(true);
    const { lock } = lock_of(root);
    expect(lock.packages.size).toBe(2);
    const dep_id = lock.root_requires.get("dep");
    const util_id = lock.root_requires.get("util");
    expect(dep_id).toBeDefined();
    expect(util_id).toBeUndefined();
    expect(lock.packages.get(dep_id ?? "")?.requires.get("util")).toBeDefined();
  });

  test("mismo source con dos commits distintos es E0313", () => {
    const base = temp();
    const repo = make_repo(base);
    second_commit(repo);
    const root = make_root(base, repo.url);
    appendFileSync(join(root, "pengu.toml"), '\n[dependencies.otro]\ngit = "' + repo.url + '"\nref = "v2.0.0"\n');
    const result = install_project(root, { frozen: false, force: false, cache: join(base, "cache") });
    expect(result.ok).toBe(false);
    expect(result.output).toContain("E0313");
  });

  test("detecta ciclos de paquetes con E0313", () => {
    const base = temp();
    const a = make_repo(base, "a");
    const b = make_repo(base, "b");
    add_dependency(a, "b", b.url);
    add_dependency(b, "a", a.url);
    const root = make_root(base, a.url);
    const result = install_project(root, { frozen: false, force: false, cache: join(base, "cache") });
    expect(result.ok).toBe(false);
    expect(result.output).toContain("E0313");
    expect(result.output).toContain("ciclo");
  });

  test("un subpath inexistente reporta E0319", () => {
    const base = temp();
    const repo = make_repo(base);
    const root = make_root(base, repo.url);
    const text = readFileSync(join(root, "pengu.toml"), "utf8").replace(
      'ref = "v1.0.0"',
      'ref = "v1.0.0"\nsubpath = "no-existe"',
    );
    writeFileSync(join(root, "pengu.toml"), text);
    const result = install_project(root, { frozen: false, force: false, cache: join(base, "cache") });
    expect(result.ok).toBe(false);
    expect(result.output).toContain("E0319");
  });
});

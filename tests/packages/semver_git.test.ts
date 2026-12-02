// Resolución semver contra repositorios Git locales: tags reales y lock.

import { describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { install_project } from "../../src/packages/install.ts";
import { parse_lock } from "../../src/packages/lock.ts";

function temp(): string {
  return mkdtempSync(join(tmpdir(), "pengu_semver_"));
}

function git(args: readonly string[], cwd: string): string {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error("git falló: " + result.stderr);
  return result.stdout.trim();
}

interface Repo {
  readonly path: string;
  readonly url: string;
}

function make_repo(base: string, name = "dep"): Repo {
  const path = join(base, name);
  mkdirSync(join(path, "src"), { recursive: true });
  writeFileSync(
    join(path, "pengu.toml"),
    [
      "[package]",
      'name = "' + name + '"',
      'version = "0.1.0"',
      'type = "lib"',
      'kind = "pengu"',
      'entry = "src/lib.pengu"',
      "",
    ].join("\n"),
  );
  writeFileSync(join(path, "src", "lib.pengu"), "realm " + name + "\n\nsumar = (a: int, b: int) -> int\n  a + b\n");
  git(["init", "-q"], path);
  git(["add", "."], path);
  git(["-c", "user.name=Pengu", "-c", "user.email=pengu@example.com", "commit", "-qm", "init"], path);
  return { path, url: pathToFileURL(path).href };
}

function new_commit(repo: Repo): string {
  appendFileSync(join(repo.path, "src", "lib.pengu"), "\n-- nuevo\n");
  git(["add", "."], repo.path);
  git(["-c", "user.name=Pengu", "-c", "user.email=pengu@example.com", "commit", "-qm", "nuevo"], repo.path);
  return git(["rev-parse", "HEAD"], repo.path);
}

function make_root(base: string, url: string, fields: readonly string[]): string {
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
    "[dependencies.dep]",
    'git = "' + url + '"',
    ...fields,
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
  const pkg = [...parsed.lock.packages.values()][0];
  if (pkg === undefined) throw new Error("el lock no tiene paquetes");
  return { text, pkg };
}

describe("resolución semver de dependencias Git", () => {
  test("elige el mayor tag estable y guarda versión, ref y commit", () => {
    const base = temp();
    const repo = make_repo(base);
    git(["tag", "v1.0.0"], repo.path);
    const one_two = new_commit(repo);
    git(["tag", "v1.2.0"], repo.path);
    const one_three = new_commit(repo);
    git(
      ["-c", "user.name=Pengu", "-c", "user.email=pengu@example.com", "tag", "-a", "v1.3.0", "-m", "v1.3.0"],
      repo.path,
    );
    git(["tag", "latest", one_two], repo.path);
    git(["tag", "v2.0.0-beta.1"], repo.path);
    const root = make_root(base, repo.url, ['version = "^1.0.0"']);

    const result = install_project(root, { frozen: false, force: false, cache: join(base, "cache") });
    expect(result.ok).toBe(true);
    const { text, pkg } = lock_of(root);
    expect(pkg.version).toBe("1.3.0");
    expect(pkg.ref).toBe("v1.3.0");
    expect(pkg.commit).toBe(one_three);
    expect(text).toContain('version = "1.3.0"');
    expect(text).toContain('ref = "v1.3.0"');
  });

  test("acepta tags sin prefijo v", () => {
    const base = temp();
    const repo = make_repo(base);
    git(["tag", "1.0.0"], repo.path);
    const latest = new_commit(repo);
    git(["tag", "1.2.0"], repo.path);
    const root = make_root(base, repo.url, ['version = "^1.0.0"']);

    expect(install_project(root, { frozen: false, force: false, cache: join(base, "cache") }).ok).toBe(true);
    const { pkg } = lock_of(root);
    expect(pkg.version).toBe("1.2.0");
    expect(pkg.ref).toBe("1.2.0");
    expect(pkg.commit).toBe(latest);
  });

  test("excluye pre-releases por defecto", () => {
    const base = temp();
    const repo = make_repo(base);
    git(["tag", "v1.0.0"], repo.path);
    new_commit(repo);
    git(["tag", "v2.0.0-beta.1"], repo.path);
    const root = make_root(base, repo.url, ['version = "*"']);

    expect(install_project(root, { frozen: false, force: false, cache: join(base, "cache") }).ok).toBe(true);
    const { pkg } = lock_of(root);
    expect(pkg.version).toBe("1.0.0");
    expect(pkg.ref).toBe("v1.0.0");
  });

  test("sin coincidencia falla con E0311 y lista los tags disponibles", () => {
    const base = temp();
    const repo = make_repo(base);
    git(["tag", "v1.0.0"], repo.path);
    const root = make_root(base, repo.url, ['version = "^2.0.0"']);

    const result = install_project(root, { frozen: false, force: false, cache: join(base, "cache") });
    expect(result.ok).toBe(false);
    expect(result.output).toContain("E0311");
    expect(result.output).toContain("ningún tag");
    expect(result.output).toContain("v1.0.0");
  });

  test("un rango inválido se rechaza en el manifiesto con E0310", () => {
    const base = temp();
    const repo = make_repo(base);
    git(["tag", "v1.0.0"], repo.path);
    const root = make_root(base, repo.url, ['version = "1.2"']);

    const result = install_project(root, { frozen: false, force: false, cache: join(base, "cache") });
    expect(result.ok).toBe(false);
    expect(result.output).toContain("E0310");
    expect(result.output).toContain("rango de versión no válido");
  });

  test("una dependencia por ref conserva su comportamiento", () => {
    const base = temp();
    const repo = make_repo(base);
    git(["tag", "v1.0.0"], repo.path);
    const root = make_root(base, repo.url, ['ref = "v1.0.0"']);

    expect(install_project(root, { frozen: false, force: false, cache: join(base, "cache") }).ok).toBe(true);
    const { text, pkg } = lock_of(root);
    expect(pkg.ref).toBe("v1.0.0");
    expect(pkg.version).toBe("");
    expect(text).not.toContain("\nversion =");
  });

  test("el lock es reproducible al re-resolver el mismo rango", () => {
    const base = temp();
    const repo = make_repo(base);
    git(["tag", "v1.0.0"], repo.path);
    new_commit(repo);
    git(["tag", "v1.2.0"], repo.path);
    new_commit(repo);
    git(["tag", "v1.3.0"], repo.path);
    const root = make_root(base, repo.url, ['version = "~1.2.0"']);
    const cache = join(base, "cache");

    expect(install_project(root, { frozen: false, force: false, cache }).ok).toBe(true);
    const first = readFileSync(join(root, "pengu.lock"), "utf8");
    rmSync(join(root, "pengu.lock"));
    expect(install_project(root, { frozen: false, force: false, cache }).ok).toBe(true);
    expect(readFileSync(join(root, "pengu.lock"), "utf8")).toBe(first);
  });

  test("un tag que no apunta a un commit falla con E0314", () => {
    const base = temp();
    const repo = make_repo(base);
    git(["tag", "v1.0.0"], repo.path);
    const blob = git(["hash-object", "-w", "pengu.toml"], repo.path);
    git(["tag", "v9.0.0", blob], repo.path);
    const root = make_root(base, repo.url, ['version = "*"']);

    const result = install_project(root, { frozen: false, force: false, cache: join(base, "cache") });
    expect(result.ok).toBe(false);
    expect(result.output).toContain("E0314");
    expect(result.output).toContain("no apunta a un commit");
  });

  test("dos tags para la misma versión son ambiguos y fallan con E0311", () => {
    const base = temp();
    const repo = make_repo(base);
    git(["tag", "v1.2.0"], repo.path);
    git(["tag", "1.2.0"], repo.path);
    const root = make_root(base, repo.url, ['version = "^1.0.0"']);

    const result = install_project(root, { frozen: false, force: false, cache: join(base, "cache") });
    expect(result.ok).toBe(false);
    expect(result.output).toContain("E0311");
    expect(result.output).toContain("misma versión");
    expect(result.output).toContain("v1.2.0");
  });
});

// E2E de add/remove/update: edición segura, dev, subpath, ramas y precisión.

import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { parse_args } from "../../src/cli/args.ts";
import { run_add } from "../../src/cli/add_command.ts";
import { run_audit } from "../../src/cli/audit_command.ts";
import { run_install } from "../../src/cli/install_command.ts";
import { run_remove } from "../../src/cli/remove_command.ts";
import { run_update } from "../../src/cli/update_command.ts";
import { parse_lock } from "../../src/packages/lock.ts";

const previous_cache = process.env.PENGU_CACHE_DIR;
afterAll(() => {
  if (previous_cache === undefined) delete process.env.PENGU_CACHE_DIR;
  else process.env.PENGU_CACHE_DIR = previous_cache;
});

function git(args: readonly string[], cwd: string): string {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}

interface Repo {
  readonly path: string;
  readonly url: string;
  readonly commit: string;
}

function make_repo(base: string, name: string, subpath = ""): Repo {
  const root = join(base, name);
  const package_root = subpath === "" ? root : join(root, subpath);
  mkdirSync(join(package_root, "src"), { recursive: true });
  writeFileSync(
    join(package_root, "pengu.toml"),
    '[package]\nname = "' + name + '"\nversion = "0.1.0"\ntype = "lib"\nkind = "pengu"\nentry = "src/lib.pengu"\n',
  );
  writeFileSync(join(package_root, "src", "lib.pengu"), "realm " + name + "\n\nsumar = (a: int, b: int) -> int\n  a + b\n");
  git(["init", "-q"], root);
  git(["branch", "-M", "main"], root);
  git(["add", "."], root);
  git(["-c", "user.name=Pengu", "-c", "user.email=pengu@example.com", "commit", "-qm", "init"], root);
  git(["tag", "v1.0.0"], root);
  return { path: root, url: pathToFileURL(root).href, commit: git(["rev-parse", "HEAD"], root) };
}

function make_cpp_repo(base: string, repo_name: string, package_name: string): Repo {
  const root = join(base, repo_name);
  mkdirSync(join(root, "src"), { recursive: true });
  mkdirSync(join(root, "native", "lib"), { recursive: true });
  writeFileSync(
    join(root, "pengu.toml"),
    '[package]\nname = "' + package_name + '"\nversion = "0.1.0"\ntype = "lib"\nkind = "cpp"\nentry = "src/lib.pengu"\n\n[native]\nstatic_libs = ["native/lib/libdemo.a"]\n',
  );
  writeFileSync(join(root, "src", "lib.pengu"), "realm " + package_name.replace(/-/g, "_") + "\n");
  writeFileSync(join(root, "native", "demo.d.pengu"), 'realm demo\n\nextern "C"\n  demo_value = -> int\n');
  writeFileSync(join(root, "native", "lib", "libdemo.a"), "placeholder");
  git(["init", "-q"], root);
  git(["branch", "-M", "main"], root);
  git(["add", "."], root);
  git(["-c", "user.name=Pengu", "-c", "user.email=pengu@example.com", "commit", "-qm", "init"], root);
  return { path: root, url: pathToFileURL(root).href, commit: git(["rev-parse", "HEAD"], root) };
}

function new_commit(repo: Repo, tag?: string): string {
  writeFileSync(join(repo.path, "src", "lib.pengu"), "\n-- nuevo\n", { flag: "a" });
  git(["add", "."], repo.path);
  git(["-c", "user.name=Pengu", "-c", "user.email=pengu@example.com", "commit", "-qm", "nuevo"], repo.path);
  if (tag !== undefined) git(["tag", tag], repo.path);
  return git(["rev-parse", "HEAD"], repo.path);
}

function make_project(base: string): string {
  const root = join(base, "app");
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(
    join(root, "pengu.toml"),
    '[package]\nname = "app"\nversion = "0.1.0"\ntype = "bin"\nkind = "pengu"\nentry = "src/main.pengu"\n\n# fin\n',
  );
  writeFileSync(join(root, "src", "main.pengu"), 'invoke "std/io"\nmain = ->\n  io::println("ok")\n');
  process.env.PENGU_CACHE_DIR = join(base, "cache");
  return root;
}

function setup(): { base: string; root: string; repo: Repo } {
  const base = mkdtempSync(join(tmpdir(), "pengu_cmds_"));
  const root = make_project(base);
  return { base, root, repo: make_repo(base, "dep") };
}

function lock_commit(root: string, alias: string): string | undefined {
  const parsed = parse_lock(join(root, "pengu.lock"), readFileSync(join(root, "pengu.lock"), "utf8"));
  if (!parsed.ok) throw new Error(parsed.diagnostics.map((item) => item.message).join("\n"));
  const id = parsed.lock.root_requires.get(alias) ?? parsed.lock.root_dev_requires.get(alias);
  return id === undefined ? undefined : parsed.lock.packages.get(id)?.commit;
}

describe("pengu add/remove/update", () => {
  test("add guarda source canónico, lock y bloques dev/subpath/name", () => {
    const { base, root, repo } = setup();
    const first = run_add(parse_args(["add", repo.url]), root);
    expect(first.exit_code).toBe(0);
    expect(first.output).toContain("dep");
    expect(readFileSync(join(root, "pengu.toml"), "utf8")).toContain("[dependencies.dep]");
    expect(existsSync(join(root, "pengu.lock"))).toBe(true);
    expect(lock_commit(root, "dep")).toBe(repo.commit);

    const sub = make_repo(base, "sub", "packages/core");
    const second = run_add(parse_args(["add", sub.url, "--subpath", "packages/core", "--name", "core", "--dev"]), root);
    expect(second.exit_code).toBe(0);
    const manifest = readFileSync(join(root, "pengu.toml"), "utf8");
    expect(manifest).toContain("[dev-dependencies.core]");
    expect(manifest).toContain('subpath = "packages/core"');
    expect(lock_commit(root, "core")).toBe(sub.commit);
  }, 60000);

  test("add acepta un binding cpp, deriva el alias y el lock queda auditable", () => {
    const { base, root } = setup();
    const binding = make_cpp_repo(base, "mi-binding-pgk", "mi-binding");
    const added = run_add(parse_args(["add", binding.url]), root);
    expect(added.exit_code).toBe(0);
    expect(added.output).toContain("mi_binding_pgk");
    const manifest = readFileSync(join(root, "pengu.toml"), "utf8");
    expect(manifest).toContain("[dependencies.mi_binding_pgk]");
    expect(manifest).toContain('git = "' + binding.url + '"');

    const lock = parse_lock(join(root, "pengu.lock"), readFileSync(join(root, "pengu.lock"), "utf8"));
    if (!lock.ok) throw new Error(lock.diagnostics.map((item) => item.message).join("\n"));
    const id = lock.lock.root_requires.get("mi_binding_pgk");
    expect(id).toBeDefined();
    if (id === undefined) return;
    const pkg = lock.lock.packages.get(id);
    expect(pkg?.kind).toBe("cpp");
    expect(pkg?.name).toBe("mi-binding");
    expect(pkg?.commit).toBe(binding.commit);

    const installed = run_install(parse_args(["install", "--frozen"]), root);
    expect(installed.exit_code).toBe(0);
    const audited = run_audit(parse_args(["audit"]), root);
    expect(audited.exit_code).toBe(0);
  }, 60000);

  test("add --version declara un rango y el lock fija el tag mayor", () => {
    const { root, repo } = setup();
    const latest = new_commit(repo, "v1.2.0");
    const added = run_add(parse_args(["add", repo.url, "--version", "^1.0.0"]), root);
    expect(added.exit_code).toBe(0);
    expect(readFileSync(join(root, "pengu.toml"), "utf8")).toContain('version = "^1.0.0"');
    expect(lock_commit(root, "dep")).toBe(latest);
  }, 60000);

  test("add rechaza combinar una ref del spec con --version", () => {
    const { root, repo } = setup();
    const before = readFileSync(join(root, "pengu.toml"), "utf8");
    const result = run_add(parse_args(["add", repo.url + "#v1.0.0", "--version", "^1.0.0"]), root);
    expect(result.exit_code).toBe(1);
    expect(result.output).toContain("E0311");
    expect(readFileSync(join(root, "pengu.toml"), "utf8")).toBe(before);
  }, 60000);

  test("--precise no se aplica a una dependencia por rango", () => {
    const { root, repo } = setup();
    expect(run_add(parse_args(["add", repo.url, "--version", "^1.0.0"]), root).exit_code).toBe(0);
    const before = readFileSync(join(root, "pengu.toml"), "utf8");
    const updated = run_update(parse_args(["update", "dep", "--precise", "v1.0.0"]), root);
    expect(updated.exit_code).toBe(1);
    expect(updated.output).toContain("E0311");
    expect(readFileSync(join(root, "pengu.toml"), "utf8")).toBe(before);
  }, 60000);

  test("remove elimina el bloque y deja el lock sin paquetes", () => {
    const { root, repo } = setup();
    expect(run_add(parse_args(["add", repo.url]), root).exit_code).toBe(0);
    const removed = run_remove(parse_args(["remove", "dep"]), root);
    expect(removed.exit_code).toBe(0);
    expect(readFileSync(join(root, "pengu.toml"), "utf8")).not.toContain("[dependencies.dep]");
    const parsed = parse_lock(join(root, "pengu.lock"), readFileSync(join(root, "pengu.lock"), "utf8"));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.lock.packages.size).toBe(0);
  }, 60000);

  test("update de una rama mueve solo ese requerimiento", () => {
    const { root, repo } = setup();
    expect(run_add(parse_args(["add", repo.url]), root).exit_code).toBe(0);
    const before = lock_commit(root, "dep");
    const next = new_commit(repo);
    expect(next).not.toBe(before);
    const updated = run_update(parse_args(["update", "dep"]), root);
    expect(updated.exit_code).toBe(0);
    expect(lock_commit(root, "dep")).toBe(next);
  }, 60000);

  test("update de un alias conserva el commit de los demás", () => {
    const { base, root, repo } = setup();
    const other = make_repo(base, "otro");
    expect(run_add(parse_args(["add", repo.url]), root).exit_code).toBe(0);
    expect(run_add(parse_args(["add", other.url]), root).exit_code).toBe(0);
    const other_before = lock_commit(root, "otro");
    const next = new_commit(repo);
    expect(run_update(parse_args(["update", "dep"]), root).exit_code).toBe(0);
    expect(lock_commit(root, "dep")).toBe(next);
    expect(lock_commit(root, "otro")).toBe(other_before);
  }, 60000);

  test("--precise reescribe la ref del manifiesto", () => {
    const { root, repo } = setup();
    expect(run_add(parse_args(["add", repo.url + "#v1.0.0"]), root).exit_code).toBe(0);
    const next = new_commit(repo, "v2.0.0");
    const updated = run_update(parse_args(["update", "dep", "--precise", "v2.0.0"]), root);
    expect(updated.exit_code).toBe(0);
    expect(readFileSync(join(root, "pengu.toml"), "utf8")).toContain('ref = "v2.0.0"');
    expect(lock_commit(root, "dep")).toBe(next);
  }, 60000);

  test("un alias en la otra tabla es E0313 y no escribe nada", () => {
    const { base, root, repo } = setup();
    expect(run_add(parse_args(["add", repo.url]), root).exit_code).toBe(0);
    const before_manifest = readFileSync(join(root, "pengu.toml"), "utf8");
    const before_lock = readFileSync(join(root, "pengu.lock"), "utf8");
    const other = make_repo(base, "otro");
    const conflict = run_add(parse_args(["add", other.url, "--dev", "--name", "dep"]), root);
    expect(conflict.exit_code).toBe(1);
    expect(conflict.output).toContain("E0313");
    expect(readFileSync(join(root, "pengu.toml"), "utf8")).toBe(before_manifest);
    expect(readFileSync(join(root, "pengu.lock"), "utf8")).toBe(before_lock);
  }, 60000);

  test("si la resolución falla, manifiesto y lock quedan intactos", () => {
    const { base, root } = setup();
    const before_manifest = readFileSync(join(root, "pengu.toml"), "utf8");
    const missing = pathToFileURL(join(base, "no-existe")).href;
    const result = run_add(parse_args(["add", missing]), root);
    expect(result.exit_code).toBe(1);
    expect(readFileSync(join(root, "pengu.toml"), "utf8")).toBe(before_manifest);
    expect(existsSync(join(root, "pengu.lock"))).toBe(false);
  }, 60000);
});

// Operaciones Git del gestor de paquetes. Todo pasa por spawnSync con
// argumentos separados: nunca se construye una orden de shell.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, renameSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { mirror_path } from "./cache.ts";

export interface GitRun {
  readonly ok: boolean;
  readonly stdout: string;
  readonly stderr: string;
  readonly status: number | null;
}

export type GitStep<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly message: string; readonly stderr?: string };

function git_env(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  env.GIT_TERMINAL_PROMPT = "0";
  env.GIT_ASKPASS = "echo";
  env.LC_ALL = "C";
  return env;
}

export function run_git(args: readonly string[], cwd?: string, extra_env?: Record<string, string>): GitRun {
  const env = git_env();
  if (extra_env !== undefined) Object.assign(env, extra_env);
  const result = spawnSync("git", args, { cwd, env, encoding: "utf8", timeout: 120000, maxBuffer: 4 * 1024 * 1024 });
  return {
    ok: result.status === 0,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    status: result.status,
  };
}

export function git_available(): boolean {
  return run_git(["--version"]).ok;
}

function short_error(stderr: string): string {
  const text = stderr.trim();
  return text.length > 4000 ? text.slice(0, 4000) + "…" : text;
}

export function ensure_mirror(source: string, root: string): GitStep<string> {
  const path = mirror_path(source, root);
  if (!git_available()) {
    return { ok: false, message: "git no está instalado o no está en PATH" };
  }
  try {
    mkdirSync(dirname(path), { recursive: true });
  } catch (error) {
    return { ok: false, message: "no se pudo crear la caché de git: " + String(error) };
  }
  if (!existsSync(path)) {
    const init = run_git(["init", "--bare", path]);
    if (!init.ok) return { ok: false, message: "no se pudo inicializar el mirror", stderr: short_error(init.stderr) };
    const remote = run_git(["--git-dir", path, "remote", "add", "origin", source]);
    if (!remote.ok) return { ok: false, message: "no se pudo configurar el mirror", stderr: short_error(remote.stderr) };
  }
  const fetch = run_git([
    "--git-dir",
    path,
    "fetch",
    "--prune",
    "origin",
    "+refs/heads/*:refs/heads/*",
    "+refs/tags/*:refs/tags/*",
  ]);
  if (!fetch.ok) {
    return { ok: false, message: "no se pudo actualizar «" + source + "»", stderr: short_error(fetch.stderr) };
  }
  return { ok: true, value: path };
}

export function has_commit(mirror: string, commit: string): boolean {
  return run_git(["--git-dir", mirror, "cat-file", "-e", commit + "^{commit}"]).ok;
}

export function list_tags(mirror: string, source: string): GitStep<readonly string[]> {
  const result = run_git(["--git-dir", mirror, "for-each-ref", "--format=%(refname:short)", "refs/tags"]);
  if (!result.ok) {
    return {
      ok: false,
      message: "no se pudieron listar los tags de «" + source + "»",
      stderr: short_error(result.stderr),
    };
  }
  const tags = result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  return { ok: true, value: tags };
}

export function resolve_tag_commit(mirror: string, source: string, tag: string): GitStep<string> {
  const result = run_git(["--git-dir", mirror, "rev-parse", "--verify", "--quiet", "refs/tags/" + tag + "^{commit}"]);
  const sha = result.stdout.trim();
  if (result.ok && /^[0-9a-f]{40}$/.test(sha)) return { ok: true, value: sha };
  return {
    ok: false,
    message: "el tag «" + tag + "» de «" + source + "» no apunta a un commit válido",
    stderr: short_error(result.stderr),
  };
}

export function resolve_ref(mirror: string, source: string, ref: string): GitStep<string> {  if (ref === "") {
    const remote = run_git(["ls-remote", "--symref", source, "HEAD"]);
    if (!remote.ok) {
      return { ok: false, message: "no se pudo consultar HEAD de «" + source + "»", stderr: short_error(remote.stderr) };
    }
    const lines = remote.stdout.split(/\r?\n/).filter((line) => line.length > 0);
    const head = lines.find((line) => line.endsWith("\tHEAD") && !line.startsWith("ref: "));
    const sha = head?.split(/\s+/)[0] ?? "";
    if (!/^[0-9a-f]{40}$/.test(sha)) {
      return { ok: false, message: "«" + source + "» no tiene una rama por defecto resoluble" };
    }
    return { ok: true, value: sha };
  }
  if (/^[0-9a-f]{40}$/.test(ref)) {
    return has_commit(mirror, ref)
      ? { ok: true, value: ref }
      : { ok: false, message: "el commit " + ref + " no existe en la caché" };
  }
  const candidates = ["refs/tags/" + ref, "refs/heads/" + ref, ref];
  for (const candidate of candidates) {
    const result = run_git(["--git-dir", mirror, "rev-parse", "--verify", "--quiet", candidate + "^{commit}"]);
    const sha = result.stdout.trim();
    if (result.ok && /^[0-9a-f]{40}$/.test(sha)) return { ok: true, value: sha };
  }
  return { ok: false, message: "no se encontró la ref «" + ref + "» en «" + source + "»" };
}

export function ensure_commit(mirror: string, source: string, commit: string): GitStep<string> {
  if (has_commit(mirror, commit)) return { ok: true, value: commit };
  const fetch = run_git(["--git-dir", mirror, "fetch", "origin", commit]);
  if (!fetch.ok) {
    return { ok: false, message: "no se pudo descargar el commit " + commit + " de «" + source + "»", stderr: short_error(fetch.stderr) };
  }
  return has_commit(mirror, commit)
    ? { ok: true, value: commit }
    : { ok: false, message: "el commit " + commit + " sigue ausente tras el fetch" };
}

export function extract_checkout(mirror: string, commit: string, destination: string): GitStep<string> {
  const parent = dirname(destination);
  try {
    mkdirSync(parent, { recursive: true });
  } catch (error) {
    return { ok: false, message: "no se pudo crear el directorio de checkouts: " + String(error) };
  }
  let temporary: string;
  try {
    temporary = mkdtempSync(join(parent, ".extract-"));
  } catch (error) {
    return { ok: false, message: "no se pudo crear el directorio temporal: " + String(error) };
  }
  // El índice vive fuera del árbol extraído: dentro contaminaría el checksum.
  const index = temporary + ".index";
  try {
    const read = run_git(
      ["--git-dir", mirror, "--work-tree", temporary, "read-tree", commit],
      undefined,
      { GIT_INDEX_FILE: index },
    );
    if (!read.ok) {
      return { ok: false, message: "no se pudo leer el árbol de " + commit, stderr: short_error(read.stderr) };
    }
    const checkout = run_git(
      ["--git-dir", mirror, "--work-tree", temporary, "checkout-index", "-a", "-f"],
      undefined,
      { GIT_INDEX_FILE: index },
    );
    if (!checkout.ok) {
      return { ok: false, message: "no se pudo extraer el árbol de " + commit, stderr: short_error(checkout.stderr) };
    }
    rmSync(destination, { recursive: true, force: true });
    renameSync(temporary, destination);
    return { ok: true, value: destination };
  } catch (error) {
    return { ok: false, message: "no se pudo extraer el checkout: " + String(error) };
  } finally {
    try {
      unlinkSync(index);
    } catch {
      // El índice temporal desaparece con el rename o ya no existe.
    }
    if (existsSync(temporary)) rmSync(temporary, { recursive: true, force: true });
  }
}
